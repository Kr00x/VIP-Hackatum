import { relativeById } from '../shared/encounter';
import { buildInstructions, resolveToolCall } from '../shared/patientPrompt';
import { PATIENT_TOOLS, toChatTools } from '../shared/patientTools';
import type { CaseFile, ChatRequest, ChatResponse, PatientState, PatientToolCall, Report, SessionLog } from '../shared/types';
import { gradeMessages, parseReport } from './report';
import { retrieveChunks } from './rag';
import { roleBreaks, roleConfusion, stageNote, stripStageDirections } from './keywords';
import { openingGreeting, relativeInvitation } from './mock';
import { withNetworkRetry } from './openai';
import { retrieveGuidelines } from './guidelines';
import { RUBRIC } from '../shared/rubric';
import { applies } from '../shared/rubricDetect';

export type AskMessage = { role: 'system' | 'user'; content: string };
export type TextAsk = (messages: AskMessage[], opts?: { json?: boolean; timeoutMs?: number }) => Promise<string>;

export function createTextBackend(config: { baseUrl: string; key?: string; model: string }) {
  let provider: string | undefined;
  try {
    const url = new URL(config.baseUrl);
    provider = url.port === '11434' ? 'ollama' : url.hostname;
  } catch {
    // Leave an invalid URL to the request fallback so the server can still start.
  }

  async function complete(body: object, timeoutMs = 30_000) {
    const url = new URL(config.baseUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
    const headers = new Headers({ 'Content-Type': 'application/json' });
    const key = config.key?.trim() || (url.hostname === 'api.openai.com' ? process.env.OPENAI_API_KEY?.trim() : undefined);
    if (key) headers.set('Authorization', `Bearer ${key}`);
    const effort = process.env.TEXT_REASONING_EFFORT?.trim() || (url.hostname === 'api.openai.com' ? undefined : 'none');
    const response = await withNetworkRetry(() => fetch(url, {
      method: 'POST', headers, signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: config.model,
        reasoning_effort: effort,
        ...body,
      }),
    }), 2);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Chat completions returned HTTP ${response.status}`);
    }
    const result = await response.json() as { choices?: { message?: unknown }[] } | null;
    const message = result?.choices?.[0]?.message;
    if (!isRecord(message)) throw new Error('Text backend returned no completion message');
    const text = typeof message.content === 'string'
      ? message.content.replace(/<think\b[^>]*>[\s\S]*?(?:<\/think\s*>|$)/gi, '').trim()
      : '';
    return { text, calls: Array.isArray(message.tool_calls) ? message.tool_calls : [] };
  }

  return {
    label: provider && provider !== 'api.openai.com' ? `${config.model} (${provider})` : config.model,

    // Plain completion for background jobs (clinical note, case generation). json: ask for a JSON object.
    async ask(messages: AskMessage[], opts: { json?: boolean; timeoutMs?: number } = {}): Promise<string> {
      const { text } = await complete({ messages, ...(opts.json ? { response_format: { type: 'json_object' } } : {}) },
        opts.timeoutMs ?? 30_000);
      return text;
    },

    async chat(c: CaseFile, request: ChatRequest): Promise<ChatResponse> {
      const opening = openingGreeting(c, request);
      if (opening) return { text: opening, toolCalls: [], source: 'openai' };
      const { state } = request;
      const tools = toChatTools(state.persona);
      const question = [...request.messages].reverse().find(message => message.role === 'student' && !stageNote.test(message.text))?.text;
      const chunks = request.rag === true && state.persona === 'patient' && question
        ? await retrieveChunks(c, state, question) : [];
      const messages = [
        { role: 'system', content: buildInstructions(c, state, undefined, chunks) },
        ...request.messages.map(message => {
          if (stageNote.test(message.text)) return { role: 'system', content: message.text };
          if (message.role === 'relative') {
            const name = relativeById(c, message.who ?? '')?.name ?? 'Relative';
            return { role: 'assistant', content: `(${name} said: ${JSON.stringify(message.text)})` };
          }
          return { role: message.role === 'student' ? 'user' : 'assistant', content: message.text };
        }),
      ];
      if (!request.messages.length) messages.push({ role: 'user', content: 'Begin in character if you can speak here.' });
      const { text, calls } = await complete({ messages, tools });
      const invitedId = relativeInvitation(c, request)?.id;
      const toolCalls: PatientToolCall[] = [];
      for (const call of calls) {
        // Cue refs ("cue1") stand in for withheld fact IDs in the prompt; map them back here.
        const raw = parseCall(call);
        const parsed = raw && resolveToolCall(c, raw);
        if (parsed?.name === 'relative_speak') parsed.args.text = stripStageDirections(parsed.args.text);
        if (parsed && canEmit(parsed, c, state, toolCalls, invitedId)) toolCalls.push(parsed);
      }
      if (!text && toolCalls.some(call => call.name === 'relative_speak')) return { text: '', toolCalls, source: 'openai' };
      if (!text && !toolCalls.length) throw new Error('Text backend returned no patient dialogue or valid tool calls');
      let spoken = text;
      if (!spoken && calls.length) {
        // Small models often answer with tool calls only. Send the tool results back and ask for the spoken line.
        try {
          const followUp = await complete({
            messages: [
              ...messages,
              { role: 'assistant', content: '', tool_calls: calls },
              ...calls.map((call: any, i: number) => ({
                role: 'tool',
                tool_call_id: typeof call?.id === 'string' ? call.id : `call_${i}`,
                content: '{"ok":true}',
              })),
            ],
            tools,
            tool_choice: 'none',
          }, 20_000);
          spoken = followUp.text;
        } catch {
          // Keep the filler below.
        }
      }
      if (!spoken) spoken = toolCalls.some(call => call.name === 'perform_exam') ? 'Like this?' : '…';
      if (spoken.search(roleBreaks) >= 0) return { text: roleConfusion, toolCalls: [], source: 'openai' };
      return { text: spoken, toolCalls, source: 'openai' };
    },

    async grade(c: CaseFile, log: SessionLog, baseline: Report): Promise<Report> {
      // LLM judge only for the rubric items deterministic checks cannot decide (see shared/rubric.ts, docs/STANDARDS.md).
      // Each of those items gets two passages from the open guideline corpus (datasets/rag-corpus) – the same recipe
      // that scored 87.0 % vs 83.3 % on the judge bench (docs/judge-results-rag.md). REPORT_GUIDELINES=off disables it.
      const guidelines = process.env.REPORT_GUIDELINES?.trim() === 'off' ? undefined : await guidelinesFor(c, log);
      const { text } = await complete({ messages: gradeMessages(c, log, baseline, guidelines) }, 25_000);
      return parseReport(text, baseline);
    },
  };
}

// Guideline passages per (case, rubric item), cached for the server's lifetime; retrieval failures grade without them.
const guidelineCache = new Map<string, string[]>();
async function guidelinesFor(c: CaseFile, log: SessionLog): Promise<Record<string, string[]> | undefined> {
  try {
    const result: Record<string, string[]> = {};
    for (const item of RUBRIC.filter(item => item.detect === 'llm' && applies(item, c, log))) {
      const key = `${c.id}/${item.id}`;
      let passages = guidelineCache.get(key);
      if (!passages) {
        const query = [item.label, item.hint, c.studentTask,
          ...(c.objectives ?? []).filter(o => o.rubricIds.includes(item.id)).map(o => o.text)].join(' ');
        const hits = await retrieveGuidelines(query, 2, { topics: item.source.split(',').map(topic => topic.trim()) });
        passages = hits.slice(0, 2).map(({ text, sourceId }) => (sourceId ? `[${sourceId}] ` : '') + text.slice(0, 220));
        guidelineCache.set(key, passages);
      }
      if (passages.length) result[item.id] = passages;
    }
    return Object.keys(result).length ? result : undefined;
  } catch (error) {
    console.warn('[report] Guideline retrieval failed; grading without passages', error);
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCall(call: unknown): PatientToolCall | undefined {
  if (!isRecord(call) || (call.type !== undefined && call.type !== 'function') || !isRecord(call.function)) return;
  const name = call.function.name;
  const definition = PATIENT_TOOLS.find(tool => tool.name === name);
  if (!definition) return;
  try {
    const rawArgs = call.function.arguments;
    const args: unknown = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs;
    if (!isRecord(args) || !definition.parameters.required.every(key => Object.hasOwn(args, key))) return;
    // Optional arguments are validated only when supplied, including optional enums.
    for (const [key, value] of Object.entries(args)) {
      const schema = definition.parameters.properties[key];
      if (!Object.hasOwn(definition.parameters.properties, key) || typeof value !== 'string' ||
        (schema.enum && !schema.enum.includes(value))) return;
    }
    return { name: definition.name, args } as PatientToolCall;
  } catch {
    return;
  }
}

function canEmit(call: PatientToolCall, c: CaseFile, state: PatientState, previous: PatientToolCall[], invitedId?: string): boolean {
  if (state.persona && state.persona !== 'patient') return call.name === 'think' || call.name === 'set_mood';
  switch (call.name) {
    case 'relative_speak':
      return Boolean(relativeById(c, call.args.relative) && state.relativesPresent?.includes(call.args.relative) &&
        call.args.text.trim() && call.args.text.length <= 400 && call.args.text.search(roleBreaks) < 0);
    case 'relative_action':
      return Boolean(relativeById(c, call.args.relative)) &&
        (call.args.action === 'return' ? call.args.relative === invitedId :
          Boolean(state.relativesPresent?.includes(call.args.relative)));
    case 'consent': {
      const relative = relativeById(c, call.args.relative);
      const recorded = state.consent && Object.hasOwn(state.consent, call.args.relative) ? state.consent[call.args.relative] : undefined;
      return Boolean(relative && call.args.allowed === ((relative.patientWantsPresent ?? relative.authorized) ? 'yes' : 'no') &&
        (recorded === undefined || recorded === 'unknown') &&
        !previous.some(item => item.name === 'consent' && item.args.relative === call.args.relative));
    }
    case 'reveal_fact': {
      const { factId } = call.args;
      return state.allowedFactIds.includes(factId) && c.facts.some(fact => fact.id === factId);
    }
    case 'show_cue': {
      const { cue, factId } = call.args;
      return c.cues.some(item => item.cue === cue && (factId === undefined || item.factId === factId)
        && !state.allowedFactIds.includes(item.factId));
    }
    case 'perform_exam': {
      const { test } = call.args;
      return c.exam.some(finding => finding.test === test);
    }
    case 'bad_news_received':
      return !state.badNewsDelivered && c.badNews?.reaction === call.args.reaction &&
        !previous.some(item => item.name === 'bad_news_received');
    default:
      return true;
  }
}
