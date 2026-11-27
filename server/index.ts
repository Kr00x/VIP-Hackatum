import 'dotenv/config';
import { readFile, readdir } from 'node:fs/promises';
import express from 'express';
import type { ErrorRequestHandler, Request, Response } from 'express';
import type { CaseFile, CaseSummary, ChatRequest, Health, PatientState, SessionLog } from '../shared/types';
import { mockChat, requiredToolCalls } from './mock';
import { createOpenAI } from './openai';
import { heuristicReport } from './report';
import { createTextBackend } from './text';

const key = process.env.OPENAI_API_KEY?.trim();
const textBaseUrl = process.env.TEXT_BASE_URL?.trim();
const textModel = process.env.TEXT_MODEL?.trim() || process.env.OPENAI_TEXT_MODEL?.trim() || 'gpt-5-mini';
const textBackend = textBaseUrl || key ? createTextBackend({
  baseUrl: textBaseUrl || 'https://api.openai.com/v1',
  key: process.env.TEXT_API_KEY?.trim() || key,
  model: textModel,
}) : undefined;
const health: Health = {
  openai: Boolean(key),
  realtimeModel: process.env.OPENAI_REALTIME_MODEL?.trim() || 'gpt-realtime-2.1-mini',
  textModel: textBackend?.label ?? 'mock',
};
const openai = key ? createOpenAI({
  key, realtimeModel: health.realtimeModel,
  transcribeModel: process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || 'gpt-4o-mini-transcribe',
}) : undefined;
const casesDir = new URL('../cases/', import.meta.url);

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
  return isRecord(value) && typeof value.trust === 'number' &&
    Array.isArray(value.allowedFactIds) && value.allowedFactIds.every(id => typeof id === 'string') &&
    typeof value.relativePresent === 'boolean' && typeof value.badNewsDelivered === 'boolean' &&
    typeof value.shouldLeave === 'boolean' && (value.nonverbalNote === undefined || typeof value.nonverbalNote === 'string');
}

// Limits keep the paid LLM proxy and the mock regexes cheap.
const MAX_MESSAGES = 80;
const MAX_MESSAGE_CHARS = 2000;

function isChatRequest(value: unknown): value is ChatRequest {
  return isRecord(value) && typeof value.caseId === 'string' && isState(value.state) &&
    Array.isArray(value.messages) && value.messages.length <= MAX_MESSAGES &&
    value.messages.every(message => isRecord(message) &&
      (message.role === 'student' || message.role === 'patient') && typeof message.text === 'string' &&
      message.text.length <= MAX_MESSAGE_CHARS);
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
    typeof body.sdp !== 'string' || !body.sdp.trim()) {
    res.status(400).json({ error: 'Expected an SDP offer, caseId, and patient state.' });
    return;
  }
  if (!openai) {
    res.status(503).json({ error: 'Voice is unavailable. Use text chat.' });
    return;
  }
  const c = await findCase(body.caseId, res);
  if (!c) return;
  try {
    const sdp = await openai.realtime(c, body.state, body.sdp);
    res.type('text/plain').send(sdp);
  } catch (error) {
    console.error('[realtime] Session setup failed:', error);
    res.status(502).json({ error: 'Voice setup failed. Use text chat.' });
  }
});

app.post('/api/chat', async (req: Request, res) => {
  const body: unknown = req.body;
  if (!isChatRequest(body)) {
    res.status(400).json({ error: 'Expected a caseId, patient state, and chat messages.' });
    return;
  }
  const c = await findCase(body.caseId, res);
  if (!c) return;
  if (textBackend) {
    try {
      const answer = await textBackend.chat(c, body);
      for (const call of requiredToolCalls(c, body)) {
        if (!answer.toolCalls.some(existing => existing.name === call.name)) answer.toolCalls.push(call);
      }
      res.json(answer);
      return;
    } catch (error) {
      console.error('[chat] Using the scripted patient:', error);
    }
  }
  res.json(mockChat(c, body));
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
  if (textBackend) {
    try {
      res.json(await textBackend.grade(c, log, report));
      return;
    } catch (error) {
      console.error('[report] Using heuristic grading:', error);
    }
  }
  res.json(report);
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
