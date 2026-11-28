import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { realtimeSession } from '../server/openai';
import type { CaseFile, Mood, PatientState, Relative, RelativeEmotion, TranscriptTurn } from '../shared/types';
import { allowedFactIds } from '../web/src/game/disclosure';
import { clampTrust } from '../web/src/game/trust';

const outputDir = 'data/voice-lab';
const timeoutMs = 20_000;
const sampleRate = 24_000;

// Keep in sync with voiceInstructions in web/src/scene/relatives.ts.
const voiceInstructions: Record<RelativeEmotion, string> = {
  calm: 'Speak naturally and steadily at a conversational volume, with clear phrasing. Never read stage directions aloud.',
  worried: 'Sound audibly tense and worried; speak a little faster, with tight breath and brief pauses before questions. Never read stage directions aloud.',
  sad: 'Speak quietly and slowly, with a low, subdued tone and longer pauses. Never read stage directions aloud.',
  crying: 'Sound truly tearful: shaky breaths, a breaking voice, and small sniffles between phrases. Speak slowly and struggle to steady yourself. Never read stage directions aloud.',
  angry: 'Sound clearly upset: speak louder, sharper, clipped, and exasperated, with tense emphatic phrasing. Never read stage directions aloud.',
  relieved: 'Audibly exhale as tension releases, then speak warmly and lightly, sounding relieved. Never read stage directions aloud.',
};
const samples: Record<RelativeEmotion, string> = {
  calm: "I came with them this morning. I'll be here if you need me.",
  worried: 'Doctor, is it safe for them to go home? What should I watch for?',
  sad: 'We had so many plans. I suppose things will be different now.',
  crying: "I thought we had more time. I don't know how to tell the children.",
  angry: "We've been waiting for hours. Why didn't anyone tell us sooner?",
  relieved: "Oh, thank goodness. I've been worried sick all morning.",
};

interface FunctionCall {
  type: string;
  call_id?: string;
  name?: string;
  arguments?: string;
}

interface RealtimeEvent {
  type: string;
  delta?: string;
  transcript?: string;
  item_id?: string;
  content_index?: number;
  call_id?: string;
  name?: string;
  arguments?: string;
  item?: FunctionCall;
  response?: {
    status?: string;
    status_details?: { reason?: string; error?: { message?: string } };
    output?: FunctionCall[];
  };
  error?: { message?: string };
}

interface Row {
  caseId: string;
  persona: string;
  voice: string;
  turn: string;
  firstAudio?: number;
  done?: number;
  transcript?: string;
  tools?: FunctionCall[];
  error?: string;
}

function personaState(c: CaseFile, relative?: Relative): PatientState {
  const trust = clampTrust(c.trust.start);
  const relativesPresent = relative ? [relative.id] : c.record.relatives.filter(r => r.present).map(r => r.id);
  return {
    persona: relative?.id ?? 'patient',
    phase: relative ? 'hallway' : 'conversation',
    location: relative ? 'hallway' : 'room',
    relativesPresent,
    relativePresent: relativesPresent.length > 0,
    trust,
    allowedFactIds: allowedFactIds(c.facts, trust, relativesPresent.length > 0),
    consent: Object.fromEntries(c.record.relatives.map(r => [r.id, 'unknown'])),
    withdrawn: false,
    badNewsDelivered: false,
  };
}

function openSocket(url: string, key: string): WebSocket {
  // Probe the Node WebSocket options overload with an invalid URL, without opening a connection.
  let supportsHeaders = false;
  try {
    new WebSocket('', {
      get headers() {
        supportsHeaders = true;
        return {};
      },
    } as unknown as string[]);
  } catch {
    // The probe URL is intentionally invalid.
  }
  return supportsHeaders
    ? new WebSocket(url, { headers: { Authorization: `Bearer ${key}` } } as unknown as string[])
    : new WebSocket(url, ['realtime', `openai-insecure-api-key.${key}`]);
}

async function connect(
  model: string, key: string, config: ReturnType<typeof realtimeSession>, signal: AbortSignal,
): Promise<WebSocket> {
  const path = `/v1/realtime?model=${encodeURIComponent(model)}`;
  let socket: WebSocket | undefined;
  let handshakeError: string | undefined;
  // Node can report a failed upgrade only as close code 1006. Capture its HTTP status or network error.
  function onHandshake(message: unknown) {
    const { request, response, error } = message as {
      request: { origin: string; path: string };
      response?: { statusCode: number };
      error?: NodeJS.ErrnoException;
    };
    if (request.origin !== 'https://api.openai.com' || request.path !== path) return;
    if (response && response.statusCode >= 300) handshakeError = `HTTP ${response.statusCode}`;
    if (!handshakeError && error) handshakeError = error.message || error.code || error.name;
  }
  subscribe('undici:request:headers', onHandshake);
  subscribe('undici:request:error', onHandshake);
  try {
    const connection = openSocket(`wss://api.openai.com${path}`, key);
    socket = connection;
    await exchange(connection, signal, () => {}, event => {
      if (event.type !== 'session.created') return event.type === 'session.updated';
      send(connection, 'session.update', {
        session: {
          ...config,
          audio: {
            input: { ...config.audio.input, turn_detection: null },
            output: { ...config.audio.output, format: { type: 'audio/pcm', rate: sampleRate } },
          },
        },
      });
      return false;
    });
    return connection;
  } catch (error) {
    socket?.close();
    if (handshakeError) throw new Error(`${errorMessage(error)}: ${handshakeError}`);
    throw error;
  } finally {
    unsubscribe('undici:request:headers', onHandshake);
    unsubscribe('undici:request:error', onHandshake);
  }
}

function exchange(
  socket: WebSocket, signal: AbortSignal, start: () => void, receive: (event: RealtimeEvent) => boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    function finish(error?: unknown) {
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
      signal.removeEventListener('abort', onTimeout);
      if (error === undefined) resolve();
      else reject(error);
    }
    function onMessage({ data }: MessageEvent) {
      try {
        const event = JSON.parse(data) as RealtimeEvent;
        if (event.type === 'error') throw new Error(event.error?.message ?? 'Realtime API error');
        if (receive(event)) finish();
      } catch (error) {
        finish(error);
      }
    }
    function onClose(event: CloseEvent) {
      finish(new Error(`Realtime WebSocket closed (${event.code})${event.reason ? ` ${event.reason}` : ''}`));
    }
    function onTimeout() {
      finish(new Error('Timed out after 20 s'));
    }
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onClose);
    signal.addEventListener('abort', onTimeout);
    if (signal.aborted) return onTimeout();
    if (socket.readyState >= WebSocket.CLOSING) return finish(new Error('Realtime WebSocket is closed'));
    try {
      start();
    } catch (error) {
      finish(error);
    }
  });
}

function send(socket: WebSocket, type: string, payload: object = {}) {
  if (socket.readyState !== WebSocket.OPEN) throw new Error('Realtime WebSocket is closed');
  socket.send(JSON.stringify({ type, ...payload }));
}

function wav(chunks: Buffer[]): Buffer {
  const pcm = Buffer.concat(chunks);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
}

function safeText(value: string): string {
  const key = process.env.OPENAI_API_KEY?.trim();
  return (key ? value.replaceAll(key, '[redacted]') : value).replace(/\bsk-[\w-]+(?:[*.]+[\w-]*)?/g, '[redacted]');
}

function recordError(row: Row, error: unknown) {
  row.error = safeText(errorMessage(error));
  console.error(`[voice-lab] ${safeText(`${row.caseId}/${row.persona}/${row.turn}`)}: ${row.error}`);
}

function moodFrom(call: FunctionCall): Mood | undefined {
  if (call.name !== 'set_mood' || !call.arguments) return;
  try {
    const mood: unknown = JSON.parse(call.arguments)?.mood;
    const moods: readonly Mood[] = ['neutral', 'happy', 'angry', 'sad', 'fear', 'disgust', 'love', 'sleep'];
    return moods.find(value => value === mood);
  } catch {
    return undefined;
  }
}

async function runPersona(c: CaseFile, state: PatientState, model: string, key: string, rows: Row[]) {
  const transcribeModel = process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || 'gpt-4o-mini-transcribe';
  const session = (history?: TranscriptTurn[]) => realtimeSession(c, state, history, model, transcribeModel, process.env);
  const voice = session().audio.output.voice;
  const turns = [
    ['greeting', "Hello, I'm Dr. Weber, one of the doctors here. What brought you in?"],
    ['dismissive', "Okay, okay, I don't have all day. Just give me the short version."],
    ['apology', "Sorry, that was rude of me. Take your time – I'm listening."],
    ['bad-news', c.badNews?.news ?? "The scan shows you've had a stroke."],
    ['empathy', "I'm so sorry. Take a moment, I'm here."],
  ];
  const history: TranscriptTurn[] = [];
  let socket: WebSocket | undefined;
  try {
    for (const [index, [slug, line]] of turns.entries()) {
      const row: Row = { caseId: c.id, persona: state.persona, voice, turn: `${index + 1}-${slug}` };
      rows.push(row);
      const signal = AbortSignal.timeout(timeoutMs);
      const chunks: Buffer[] = [];
      const transcripts = new Map<string, string>();
      const calls = new Map<string, FunctionCall>();
      try {
        if (!socket || socket.readyState !== WebSocket.OPEN) {
          socket?.close();
          socket = await connect(model, key, session(history), signal);
        }

        const connection = socket;
        function acknowledge(call?: FunctionCall) {
          if (call?.type !== 'function_call' || !call.call_id || calls.has(call.call_id)) return;
          calls.set(call.call_id, call);
          send(connection, 'conversation.item.create', {
            item: { type: 'function_call_output', call_id: call.call_id, output: 'ok' },
          });
        }

        let started = 0;
        await exchange(connection, signal, () => {
          send(connection, 'conversation.item.create', {
            item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: line }] },
          });
          history.push({ t: index * 2, speaker: 'student', text: line });
          started = performance.now();
          send(connection, 'response.create');
        }, event => {
          const part = `${event.item_id ?? ''}:${event.content_index ?? 0}`;
          switch (event.type) {
            case 'response.output_audio.delta':
            case 'response.audio.delta':
              if (event.delta) {
                row.firstAudio ??= performance.now() - started;
                chunks.push(Buffer.from(event.delta, 'base64'));
              }
              break;
            case 'response.output_audio_transcript.delta':
            case 'response.audio_transcript.delta':
              transcripts.set(part, (transcripts.get(part) ?? '') + (event.delta ?? ''));
              break;
            case 'response.output_audio_transcript.done':
            case 'response.audio_transcript.done':
              if (event.transcript !== undefined) transcripts.set(part, event.transcript);
              break;
            case 'response.function_call_arguments.done':
              acknowledge({ type: 'function_call', call_id: event.call_id, name: event.name, arguments: event.arguments });
              break;
            case 'response.output_item.done':
              acknowledge(event.item);
              break;
            case 'response.done': {
              row.done = performance.now() - started;
              event.response?.output?.forEach(acknowledge);
              const status = event.response?.status;
              if (status && status !== 'completed') {
                const details = event.response?.status_details;
                throw new Error(`Realtime response ${status}: ${details?.error?.message ?? details?.reason ?? 'no details'}`);
              }
              return true;
            }
          }
          return false;
        });
      } catch (error) {
        recordError(row, error);
        socket?.close();
        socket = undefined;
      }

      row.transcript = [...transcripts.values()].join(' ').trim();
      if (row.transcript) history.push({
        t: index * 2 + 1, speaker: state.persona === 'patient' ? 'patient' : 'relative',
        who: state.persona, text: row.transcript,
      });
      row.tools = [...calls.values()];
      for (const call of row.tools) {
        const mood = moodFrom(call);
        if (!mood) continue;
        state.mood = mood;
        if (state.persona !== 'patient') state.relativeMoods = { ...state.relativeMoods, [state.persona]: mood };
      }
      if (slug === 'bad-news') {
        state.badNewsDelivered = true;
        state.recentBadNews = true;
      }
      if (socket && (slug === 'bad-news' || row.tools.some(call => call.name === 'set_mood'))) {
        const connection = socket;
        try {
          // The live conversation already holds the dialogue and the audio settings persist.
          await exchange(connection, signal, () => send(connection, 'session.update', {
            session: { type: 'realtime', instructions: session().instructions },
          }), event => event.type === 'session.updated');
        } catch (error) {
          recordError(row, error);
          socket.close();
          socket = undefined;
        }
      }
      try {
        if (chunks.length) {
          await writeFile(join(outputDir, c.id, `${state.persona}-${row.turn}.wav`), wav(chunks));
        } else if (!row.error) {
          throw new Error('Response contained no audio');
        }
      } catch (error) {
        recordError(row, error);
      }
    }
  } finally {
    socket?.close();
  }
}

async function runTts(c: CaseFile, relative: Relative, model: string, key: string, rows: Row[]) {
  const voice = relative.voice ?? (relative.avatar?.body === 'F' ? 'coral' : 'echo');
  for (const emotion of Object.keys(samples) as RelativeEmotion[]) {
    const line = samples[emotion];
    const row: Row = { caseId: c.id, persona: `${relative.id} (TTS)`, voice, turn: emotion };
    rows.push(row);
    try {
      const started = performance.now();
      const response = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, voice, input: line, instructions: voiceInstructions[emotion], response_format: 'wav' }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Audio speech returned HTTP ${response.status} ${detail.trim()}`);
      }
      const audio = await response.arrayBuffer();
      row.done = performance.now() - started;
      row.transcript = line;
      await writeFile(join(outputDir, c.id, `${relative.id}-tts-${emotion}.wav`), Buffer.from(audio));
    } catch (error) {
      recordError(row, error);
    }
  }
}

function cell(value: string | number | undefined): string {
  return typeof value === 'number' ? String(Math.round(value))
    : safeText(value || '—').replace(/\s+/g, ' ').replaceAll('|', '\\|');
}

function table(headers: string[], rows: (string | number | undefined)[][]): string {
  return [headers, headers.map(() => '---'), ...rows].map(row => `| ${row.map(cell).join(' | ')} |`).join('\n');
}

function summary(rows: Row[]): string {
  const turns = table(
    ['Case', 'Persona', 'Voice', 'Turn', 'First audio (ms)', 'Done (ms)', 'set_mood seen', 'Transcript (first 80 chars)', 'Error'],
    rows.map(row => [
      row.caseId, row.persona, row.voice, row.turn, row.firstAudio, row.done,
      row.tools && (row.tools.some(call => call.name === 'set_mood') ? 'yes' : 'no'),
      row.transcript && safeText(row.transcript).replace(/\s+/g, ' ').slice(0, 80), row.error,
    ]),
  );
  const groups = new Map<string, { caseId: string; persona: string; voice: string; times: number[] }>();
  for (const row of rows) {
    if (!row.tools) continue; // TTS measures the full download only.
    const id = JSON.stringify([row.caseId, row.persona, row.voice]);
    const group = groups.get(id) ?? { caseId: row.caseId, persona: row.persona, voice: row.voice, times: [] };
    groups.set(id, group);
    if (!row.error && row.firstAudio !== undefined) group.times.push(row.firstAudio);
  }
  const firstAudio = table(
    ['Case', 'Persona', 'Voice', 'Samples', 'Median (ms)', 'p90 (ms)'],
    [...groups.values()].map(({ caseId, persona, voice, times }) => {
      times.sort((a, b) => a - b);
      const middle = Math.floor(times.length / 2);
      const median = !times.length ? undefined : (times[middle] + times[Math.floor((times.length - 1) / 2)]) / 2;
      return [caseId, persona, voice, times.length, median, times[Math.ceil(times.length * 0.9) - 1]];
    }),
  );
  return `${turns}\n\n## Realtime first-audio latency\n\n${firstAudio}`;
}

async function main() {
  const { values } = parseArgs({ options: {
    case: { type: 'string' }, only: { type: 'string' }, model: { type: 'string' },
  } });
  const only = values.only;
  if (only !== undefined && only !== 'patient' && only !== 'relatives' && only !== 'tts') {
    throw new Error('--only must be patient, relatives, or tts');
  }
  try {
    process.loadEnvFile();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Could not load .env');
  }
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key) throw new Error('OPENAI_API_KEY is missing. Set it in .env or the shell.');
  const model = values.model?.trim() || process.env.OPENAI_REALTIME_MODEL?.trim() || 'gpt-realtime-2.1';
  const ttsModel = process.env.OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts';
  const files = (await readdir('cases', { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => entry.name).sort();
  const cases = (await Promise.all(files.map(async file => JSON.parse(await readFile(join('cases', file), 'utf8')) as CaseFile)))
    .filter(c => values.case === undefined || c.id === values.case);
  if (!cases.length) throw new Error(values.case ? `Unknown case: ${values.case}` : 'No cases found');
  const rows: Row[] = [];
  for (const c of cases) {
    if (![c.id, ...c.record.relatives.map(r => r.id)].every(id => /^[a-z0-9_-]+$/i.test(id))) {
      throw new Error('Case and relative IDs must be safe filename components');
    }
    await mkdir(join(outputDir, c.id), { recursive: true });
    if (!only || only === 'patient') await runPersona(c, personaState(c), model, key, rows);
    for (const relative of c.record.relatives) {
      if (!only || only === 'relatives') await runPersona(c, personaState(c, relative), model, key, rows);
      if (!only || only === 'tts') await runTts(c, relative, ttsModel, key, rows);
    }
  }

  const models = [
    only !== 'tts' && `Realtime model ${cell(model)}`,
    (!only || only === 'tts') && `TTS model ${cell(ttsModel)}`,
  ].filter(Boolean).join('\n\n');
  const tables = `${models}\n\n${summary(rows)}`;
  const details = rows.filter(row => row.transcript || row.tools?.length).map(row => [
    `- **${cell(row.caseId)}/${cell(row.persona)}/${cell(row.turn)}**`,
    row.transcript && `  - Transcript: ${cell(row.transcript)}`,
    ...row.tools?.map(tool => `  - Tool: ${cell(tool.name)} ${cell(tool.arguments)}`) ?? [],
  ].filter(Boolean).join('\n')).join('\n');
  const report = `# Voice lab\n\n${tables}${details ? `\n\n## Turn details\n\n${details}` : ''}\n`;
  await writeFile(join(outputDir, 'summary.md'), report);
  console.log(tables);
  if (rows.some(row => row.error)) process.exitCode = 1;
}

main().catch(error => {
  console.error(`[voice-lab] ${safeText(errorMessage(error))}`);
  process.exitCode = 1;
});
