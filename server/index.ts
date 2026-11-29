import 'dotenv/config';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import express from 'express';
import type { ErrorRequestHandler, Request, Response } from 'express';
import { relativeById } from '../shared/encounter';
import { allowedFactIds, disclosureMode, recentDialogue } from '../shared/disclosure';
import { CHAT_HISTORY_LIMIT, type ObserverContextLine } from '../shared/types';
import type { CaseFile, CaseSummary, ChatRequest, ChatResponse, Health, Mood, PatientState, RelativeEmotion, SessionLog, TranscriptTurn } from '../shared/types';
import { stageNote, stripStageDirections } from './keywords';
import { addressedRelative, consentCall, mockChat, needsMobilityClearance, relativeWaitRequest, requiredToolCalls } from './mock';
import { createOpenAI } from './openai';
import { CaseGenError, generateCase } from './caseGen';
import { compareNote, noteFor, parseNote } from './note';
import { heuristicReport } from './report';
import { createObserver, observeSpokenFacts } from './observe';
import { createTextBackend, probeModel } from './text';

const key = process.env.OPENAI_API_KEY?.trim();
const textBaseUrl = process.env.TEXT_BASE_URL?.trim();
const textKey = process.env.TEXT_API_KEY?.trim();
const textModel = process.env.TEXT_MODEL?.trim() || process.env.OPENAI_TEXT_MODEL?.trim() || 'gpt-6-luna';
const disclosure = disclosureMode(process.env.PATIENT_DISCLOSURE);
const backendConfig = {
  baseUrl: textBaseUrl || 'https://api.openai.com/v1',
  key: textKey || (!textBaseUrl || URL.parse(textBaseUrl)?.hostname === 'api.openai.com' ? key : undefined),
  disclosure,
};
const customBackend = Boolean(textBaseUrl && URL.parse(textBaseUrl)?.hostname !== 'api.openai.com');
const enabled = Boolean(backendConfig.key || customBackend);
const [patientModel, observerModel, judgeModel] = enabled ? await Promise.all([
  probeModel('text', { ...backendConfig, model: textModel }),
  probeModel('observer', { ...backendConfig, model: process.env.OBSERVER_MODEL?.trim() || textModel }),
  probeModel('judge', { ...backendConfig, model: process.env.JUDGE_MODEL?.trim() || (customBackend ? textModel : 'gpt-6.1-terra') }),
]) : ['mock', 'keywords', 'heuristic'];
const observerStats = { ok: 0, failed: 0 };
const observe = createObserver({
  ...backendConfig, model: observerModel, anonymous: enabled && Boolean(textBaseUrl && !backendConfig.key),
}, observerStats);
const textBackend = enabled ? createTextBackend({ ...backendConfig, model: patientModel }, observe) : undefined;
const judgeBackend = enabled ? createTextBackend({ ...backendConfig, model: judgeModel }) : undefined;
const health: Health = {
  openai: Boolean(key),
  realtimeModel: process.env.OPENAI_REALTIME_MODEL?.trim() || 'gpt-realtime-2.1',
  textModel: textBackend?.label ?? 'mock',
  observerModel, judgeModel, disclosure, observer: observerStats,
};
const openai = key ? createOpenAI({
  key, realtimeModel: health.realtimeModel,
  transcribeModel: process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || 'gpt-4o-mini-transcribe',
}) : undefined;
const casesDir = new URL('../cases/', import.meta.url);
const relativeEmotions: Partial<Record<Mood, RelativeEmotion>> = {
  fear: 'worried', sad: 'sad', angry: 'angry', happy: 'relieved', neutral: 'calm',
};

async function loadCases(): Promise<CaseFile[]> {
  const entries = await readdir(casesDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') console.error('[cases] Could not list cases:', error.message);
    return [];
  });
  const cases = await Promise.all(entries.filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .sort((a, b) => a.name.localeCompare(b.name)).map(async entry => {
      try {
        const data = JSON.parse(await readFile(new URL(encodeURIComponent(entry.name), casesDir), 'utf8'));
        if (!isCaseFile(data)) throw new Error('Invalid case data');
        return data;
      } catch (error) {
        console.error(`[cases] Skipping ${entry.name}:`, error instanceof Error ? error.message : error);
        return undefined;
      }
    }));
  return cases.filter((item): item is CaseFile => item !== undefined);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCaseFile(value: unknown): value is CaseFile {
  if (!isRecord(value) || !isRecord(value.patient)) return false;
  const { patient, facts, cues, exam, badNews } = value;
  return typeof value.id === 'string' && typeof value.title === 'string' &&
    (value.setting === 'bed' || value.setting === 'desk') &&
    typeof value.diagnosis === 'string' && typeof value.openingLine === 'string' &&
    typeof patient.name === 'string' && typeof patient.age === 'number' && typeof patient.voice === 'string' &&
    typeof patient.personality === 'string' && typeof patient.speechStyle === 'string' &&
    Array.isArray(facts) && facts.every(fact => isRecord(fact) && typeof fact.id === 'string' &&
      typeof fact.text === 'string' && typeof fact.layPhrase === 'string') &&
    Array.isArray(cues) && cues.every(cue => isRecord(cue) && typeof cue.id === 'string' &&
      typeof cue.factId === 'string' && typeof cue.triggerTopic === 'string' && typeof cue.cue === 'string') &&
    Array.isArray(exam) && exam.every(item => isRecord(item) && typeof item.finding === 'string' &&
      ['smile', 'raise_arms', 'follow_finger', 'squeeze_hands', 'show_teeth', 'walk'].includes(String(item.test))) &&
    (badNews === undefined || (isRecord(badNews) && typeof badNews.news === 'string' &&
      ['shock', 'denial', 'anger', 'silence'].includes(String(badNews.reaction)) &&
      typeof badNews.question === 'string' && typeof badNews.explanation === 'string' &&
      typeof badNews.correctIndex === 'number' && Array.isArray(badNews.options) &&
      badNews.options.every(option => typeof option === 'string')));
}

function isState(value: unknown): value is PatientState {
  if (!(isRecord(value) && typeof value.trust === 'number' &&
    Array.isArray(value.allowedFactIds) && value.allowedFactIds.every(id => typeof id === 'string') &&
    (value.revealedFactIds === undefined || (Array.isArray(value.revealedFactIds) && value.revealedFactIds.every(id => typeof id === 'string'))) &&
    (value.probes === undefined || (isRecord(value.probes) && Object.values(value.probes).every(n =>
      typeof n === 'number' && Number.isSafeInteger(n) && n >= 0))) &&
    typeof value.relativePresent === 'boolean' && typeof value.badNewsDelivered === 'boolean' &&
    (value.nonverbalNote === undefined || typeof value.nonverbalNote === 'string'))) return false;
  const { withdrawn = false, phase = 'conversation', location = 'room', persona = 'patient', relativesPresent = [], consent = {} } = value;
  if (typeof withdrawn !== 'boolean' || typeof phase !== 'string' || !['hallway', 'outside_door', 'waiting_patient', 'conversation', 'aside', 'closing', 'ended'].includes(phase) ||
    typeof location !== 'string' || !['hallway', 'room', 'aside'].includes(location) ||
    typeof persona !== 'string' || !Array.isArray(relativesPresent) || relativesPresent.length > 10 ||
    !relativesPresent.every(id => typeof id === 'string') || !isRecord(consent) ||
    !Object.values(consent).every(answer => answer === 'yes' || answer === 'no' || answer === 'unknown')) return false;
  Object.assign(value, { withdrawn, phase, location, persona, relativesPresent, consent });
  return true;
}

// The upstream failures a presenter can fix on the spot are named; everything else stays a plain "failed".
function voiceFailureReason(error: unknown): string {
  const detail = error instanceof Error ? error.message : '';
  if (/insufficient_quota|credit_balance_exhausted/.test(detail)) return ': the OpenAI account has no credits left';
  if (/HTTP 401|invalid_api_key/.test(detail)) return ': OpenAI rejected the API key';
  if (/HTTP 40[34]|model_not_found/.test(detail)) return ': OpenAI refused the voice model for this key';
  return '';
}

function hasValidRelatives(c: CaseFile, state: PatientState, res: Response): boolean {
  if ((state.persona === 'patient' || relativeById(c, state.persona)) &&
    state.relativesPresent.every(id => relativeById(c, id))) {
    const available = allowedFactIds(c.facts, state.trust, state.relativePresent || state.relativesPresent.length > 0);
    state.allowedFactIds = state.allowedFactIds.filter(id => available.includes(id));
    return true;
  }
  res.status(400).json({ error: 'Patient state references an unknown relative.' });
  return false;
}

// Limits keep the paid LLM proxy and the mock regexes cheap.
const MAX_MESSAGE_CHARS = 2000;

function isMessage(value: Record<string, unknown>): boolean {
  return typeof value.text === 'string' && value.text.length <= MAX_MESSAGE_CHARS &&
    (value.who === undefined || (typeof value.who === 'string' && value.who.length <= 40));
}

function isHistory(value: unknown): value is TranscriptTurn[] {
  return Array.isArray(value) && value.length <= 40 && value.every(turn => isRecord(turn) && isMessage(turn) &&
    typeof turn.t === 'number' && Number.isFinite(turn.t) &&
    (turn.speaker === 'student' || turn.speaker === 'patient' || turn.speaker === 'relative' || turn.speaker === 'system'));
}

function isRecent(value: unknown): value is ObserverContextLine[] {
  return Array.isArray(value) && value.length <= 4 && value.every(line => isRecord(line) && isMessage(line) &&
    (line.speaker === 'patient' || line.speaker === 'student'));
}

function isChatRequest(value: unknown): value is ChatRequest {
  return isRecord(value) && typeof value.caseId === 'string' && isState(value.state) &&
    (value.rag === undefined || typeof value.rag === 'boolean') &&
    Array.isArray(value.messages) &&
    value.messages.every(message => isRecord(message) && isMessage(message) &&
      (message.role === 'student' || message.role === 'patient' || message.role === 'relative'));
}

async function findCase(id: string, res: Response): Promise<CaseFile | undefined> {
  const c = (await loadCases()).find(item => item.id === id);
  if (!c) res.status(404).json({ error: 'Case not found.' });
  return c;
}

const app = express();
app.use(express.json({ limit: '512kb' }));

app.get('/api/health', (_req, res) => res.json(health));
app.get('/api/cases', async (_req, res) => {
  const summaries: CaseSummary[] = (await loadCases()).map(({ id, title, setting, patient }) =>
    ({ id, title, setting, patientName: patient.name, age: patient.age }));
  res.json(summaries);
});
app.get('/api/cases/:id', async (req, res) => {
  const c = await findCase(req.params.id, res);
  if (c) res.json(c);
});

app.post('/api/realtime/session', async (req: Request, res) => {
  const body: unknown = req.body;
  if (!isRecord(body) || typeof body.caseId !== 'string' || !isState(body.state) ||
    typeof body.sdp !== 'string' || !body.sdp.trim() || (body.history !== undefined && !isHistory(body.history))) {
    res.status(400).json({ error: 'Expected an SDP offer, caseId, and patient state.' });
    return;
  }
  const c = await findCase(body.caseId, res);
  if (!c || !hasValidRelatives(c, body.state, res)) return;
  if (!openai) {
    res.status(503).json({ error: 'Voice is unavailable. Use text chat.' });
    return;
  }
  try {
    const sdp = await openai.realtime(c, body.state, body.sdp, body.history);
    res.set('X-Patient-Disclosure', disclosure).type('text/plain').send(sdp);
  } catch (error) {
    console.error('[realtime] Session setup failed:', error);
    res.status(502).json({ error: `Voice setup failed${voiceFailureReason(error)}. Use text chat.` });
  }
});

const ttsVoices = new Set(['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse', 'marin', 'cedar']);
app.post('/api/tts', async (req: Request, res) => {
  if (!openai) {
    res.status(503).json({ error: 'Text to speech is unavailable.' });
    return;
  }
  const body: unknown = req.body;
  if (!isRecord(body) || typeof body.text !== 'string' || !body.text.trim() || body.text.length > 400 ||
    typeof body.voice !== 'string' || !ttsVoices.has(body.voice) ||
    (body.instructions !== undefined && (typeof body.instructions !== 'string' || body.instructions.length > 300))) {
    res.status(400).json({ error: 'Expected text, a supported voice, and optional instructions.' });
    return;
  }
  try {
    const audio = await openai.tts(body.text, body.voice, body.instructions);
    res.type('audio/mpeg').send(Buffer.from(audio));
  } catch (error) {
    console.error('[tts] Speech generation failed:', error);
    res.status(502).json({ error: 'Speech generation failed.' });
  }
});

app.post('/api/observe', async (req: Request, res) => {
  const body: unknown = req.body;
  if (!isRecord(body) || typeof body.caseId !== 'string' || !isState(body.state) ||
      typeof body.studentLine !== 'string' || body.studentLine.length > MAX_MESSAGE_CHARS ||
      (body.previousStudentLine !== undefined && (typeof body.previousStudentLine !== 'string' || body.previousStudentLine.length > MAX_MESSAGE_CHARS)) ||
      (body.earlierStudentLine !== undefined && (typeof body.earlierStudentLine !== 'string' || body.earlierStudentLine.length > MAX_MESSAGE_CHARS)) ||
      (body.recent !== undefined && !isRecent(body.recent)) ||
      typeof body.speaker !== 'string' || typeof body.line !== 'string' ||
      (!body.line.trim() && !body.studentLine.trim()) || body.line.length > MAX_MESSAGE_CHARS) {
    res.status(400).json({ error: 'Expected a caseId, patient state, speaker, and dialogue.' });
    return;
  }
  const c = await findCase(body.caseId, res);
  if (!c || !hasValidRelatives(c, body.state, res)) return;
  if (body.speaker !== body.state.persona && !body.state.relativesPresent.includes(body.speaker)) {
    res.status(400).json({ error: 'Speaker is not in the encounter.' });
    return;
  }
  res.json(await observe(c, { state: body.state, speaker: body.speaker, studentLine: body.studentLine,
    previousStudentLine: body.previousStudentLine, earlierStudentLine: body.earlierStudentLine, recent: body.recent,
    studentAssessed: body.studentAssessed === true, line: body.line.trim() }));
});

app.post('/api/chat', async (req: Request, res) => {
  const body: unknown = req.body;
  if (!isChatRequest(body)) {
    res.status(400).json({ error: 'Expected a caseId, patient state, and chat messages.' });
    return;
  }
  body.messages = body.messages.slice(-CHAT_HISTORY_LIMIT);
  const c = await findCase(body.caseId, res);
  if (!c || !hasValidRelatives(c, body.state, res)) return;
  // Start the independent wording assessment before generating any patient or relative speech.
  const latest = body.messages.at(-1);
  const preceding = body.messages.slice(0, -1);
  const [previousStudentLine, earlierStudentLine] = preceding.filter(m => m.role === 'student' && !stageNote.test(m.text))
    .slice(-2).reverse().map(m => m.text);
  const assessment = textBackend && latest?.role === 'student' && latest.text.trim() && !stageNote.test(latest.text)
    ? observe(c, { state: body.state, speaker: body.state.persona, studentLine: latest.text, previousStudentLine, earlierStudentLine,
      recent: recentDialogue(preceding), line: '' })
    : undefined;
  const sendAnswer = async (answer: ChatResponse) => {
    // The scripted patient can also supply dialogue if generation fails during a
    // model-backed turn. Its own guess cannot replace the observer's news decision.
    if (textBackend) answer = await observeSpokenFacts(observe, c, body, answer);
    if (assessment) answer.toolCalls = [...answer.toolCalls.filter(call => call.name !== 'bad_news_received'), ...await assessment];
    res.json(answer);
  };
  const scriptedReply = () => mockChat(c, body, textBackend ? disclosure : 'keywords');
  if (relativeWaitRequest(c, body)) return sendAnswer(scriptedReply());
  if (textBackend) {
    try {
      // A line addressed to a present relative is answered by that relative (own persona prompt + voice).
      const relative = addressedRelative(c, body);
      if (relative) {
        const reply = await textBackend.generateReply(c, { ...body, state: { ...body.state, persona: relative.id } });
        const text = stripStageDirections(reply.text);
        if (text) {
          const mood = [...reply.toolCalls].reverse().find(call => call.name === 'set_mood')?.args.mood;
          const canReactToNews = body.state.badNewsDelivered && relative.authorized;
          const emotion = canReactToNews && (mood === undefined || mood === 'sad' || mood === 'fear')
            ? 'crying' : (mood && relativeEmotions[mood]) || 'worried';
          return sendAnswer({ text: '', toolCalls: [{ name: 'relative_speak', args: { relative: relative.id, text, emotion } }], source: reply.source });
        }
      }
      if (body.state.persona === 'patient' && (body.state.withdrawn || needsMobilityClearance(c, body))) {
        return sendAnswer(scriptedReply());
      }
      // Consent answers come from the case (Relative.patientWantsPresent), not from the model's mood.
      const consent = body.state.persona === 'patient' ? consentCall(c, body) : undefined;
      const request = consent?.name === 'consent' ? {
        ...body,
        messages: [...body.messages, { role: 'student' as const, text: `[Director] Answer the doctor's question: you ${consent.args.allowed === 'yes' ? 'are happy for' : 'do NOT want'} ${relativeById(c, consent.args.relative)?.name ?? 'them'} to stay for medical details. Say it in your own words.` }],
      } : body;
      const answer = await textBackend.generateReply(c, request);
      answer.text = stripStageDirections(answer.text);
      if (consent?.name === 'consent') {
        const yesish = /\b(?:stay|fine|okay|ok|of course|sure|welcome|no problem|don't mind)\b/i.test(answer.text);
        const noish = /\b(?:rather|alone|private|on my own|just (?:you|us)|not (?:in front|with)|wait outside|step out|no\b)/i.test(answer.text);
        if (consent.args.allowed === 'no' && (!noish || /\b(?:better stay|can stay|should stay|let him stay|let her stay)\b/i.test(answer.text))) {
          answer.text = "Actually, doc… I'd rather talk to you on my own first, if that's all right.";
        } else if (consent.args.allowed === 'yes' && !yesish) {
          answer.text = "Yes, that's fine with me.";
        }
      }
      if (body.state.persona === 'patient') {
        for (const call of [...requiredToolCalls(c, body), ...(consent ? [consent] : [])]) {
          if (!answer.toolCalls.some(existing => existing.name === call.name)) answer.toolCalls.push(call);
        }
      }
      return sendAnswer(answer);
    } catch (error) {
      console.error('[chat] Using the scripted patient:', error);
    }
  }
  return sendAnswer(scriptedReply());
});

// Letter -> new case (start screen tool). Never overwrites: ids are fresh slugs and files are written with 'wx'.
app.post('/api/cases/generate', async (req: Request, res) => {
  const body: unknown = req.body;
  if (!textBackend) {
    res.status(503).json({ error: 'Creating a patient needs a text model (OPENAI_API_KEY or TEXT_BASE_URL).' });
    return;
  }
  if (!isRecord(body) || typeof body.letter !== 'string') {
    res.status(400).json({ error: 'Expected { letter }.' });
    return;
  }
  const existing = await loadCases();
  const files = await readdir(casesDir).catch(() => [] as string[]);
  const taken = new Set([...existing.map(c => c.id), ...files.map(name => name.replace(/\.json$/, ''))]);
  try {
    const c = await generateCase(textBackend.ask, body.letter, existing, taken);
    await writeFile(new URL(`${c.id}.json`, casesDir), JSON.stringify(c, null, 2) + '\n', { flag: 'wx' });
    res.json({ id: c.id });
  } catch (error) {
    if (error instanceof CaseGenError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error('[cases] Generation failed:', error);
    res.status(502).json({ error: 'The text model did not answer. Try again.' });
  }
});

// Live clinical note (training panel + report). Runs off the voice path; failures fall back to revealed facts.
app.post('/api/note', async (req: Request, res) => {
  const body: unknown = req.body;
  if (!isRecord(body) || typeof body.caseId !== 'string' || !Array.isArray(body.transcript)) {
    res.status(400).json({ error: 'Expected { caseId, transcript[] }.' });
    return;
  }
  const c = await findCase(body.caseId, res);
  if (!c) return;
  const transcript = body.transcript.filter((turn): turn is TranscriptTurn => isRecord(turn) && turn.interrupted !== true &&
    typeof turn.text === 'string' && typeof turn.speaker === 'string').slice(-60)
    .map(turn => ({ ...turn, text: turn.text.slice(0, 1000) }));
  const revealedFactIds = Array.isArray(body.revealedFactIds)
    ? body.revealedFactIds.filter((id): id is string => typeof id === 'string').slice(0, 50) : [];
  res.json(await noteFor(textBackend, c, { caseId: c.id, transcript, revealedFactIds }));
});

app.post('/api/report', async (req: Request, res) => {
  const body: unknown = req.body;
  if (!isRecord(body) || typeof body.caseId !== 'string') {
    res.status(400).json({ error: 'Expected a session log with a caseId.' });
    return;
  }
  const c = await findCase(body.caseId, res);
  if (!c) return;
  const log = body as unknown as SessionLog;
  const report = heuristicReport(c, log);
  // Clinical note vs case file (the client attaches its final note to the log).
  const note = log.note ? parseNote(JSON.stringify(log.note)) : undefined;
  const withNote = (r: typeof report) => note ? { ...r, noteCheck: compareNote(c, note) } : r;
  if (judgeBackend) {
    try {
      res.json(withNote(await judgeBackend.grade(c, log, report)));
      return;
    } catch (error) {
      console.error('[report] Using heuristic grading:', error);
    }
  }
  res.json(withNote(report));
});

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON.' });
  } else if (error.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request body is too large.' });
  } else {
    console.error('[server] Request failed:', error);
    res.status(500).json({ error: 'Request failed.' });
  }
};
app.use(handleError);

const port = Number(process.env.PORT || 8787);
// Bind to localhost only: the demo runs on the presenter's laptop; Vite proxies /api.
app.listen(port, '127.0.0.1', () => console.log(`VIP server listening on port ${port} (text: ${health.textModel})`));
