// VIP – Virtual Interview Patient · server
// Zero-dependency Node server (Node 18+):
//  - serves the web app (public/), shared engine (shared/) and vendor libs (node_modules)
//  - keeps the OpenAI key on the server: proxies the Realtime WebRTC SDP exchange
//    ("unified interface") and text chat completions
//  - stores session logs for later analysis
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './env.js';
import { listCases, loadCase } from './cases.js';
import { PatientEngine } from '../shared/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
loadEnv(path.join(ROOT, '.env'));

const PORT = Number(process.env.PORT || 3000);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const REALTIME_MODEL = process.env.REALTIME_MODEL || 'gpt-realtime-2.1';
const REALTIME_TRANSCRIBE_MODEL = process.env.REALTIME_TRANSCRIBE_MODEL || 'gpt-realtime-whisper';
const REALTIME_REASONING = process.env.REALTIME_REASONING || 'minimal';
const REALTIME_EAGERNESS = process.env.REALTIME_EAGERNESS || 'medium';
const TEXT_MODEL = process.env.TEXT_MODEL || 'gpt-5.4-mini';
// Optional separate OpenAI-compatible endpoint for text chat (e.g. vLLM on the HM GPU)
const TEXT_BASE_URL = (process.env.TEXT_BASE_URL || OPENAI_BASE_URL).replace(/\/$/, '');
const TEXT_API_KEY = process.env.TEXT_API_KEY || OPENAI_API_KEY;

const SESSIONS_DIR = path.join(ROOT, 'sessions');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm', '.bin': 'application/octet-stream',
  '.task': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gltf': 'model/gltf+json', '.webp': 'image/webp', '.ktx2': 'image/ktx2',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.fbx': 'application/octet-stream',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
};

// URL prefix -> directory on disk
const STATIC_MOUNTS = [
  ['/vendor/three/', path.join(ROOT, 'node_modules/three/')],
  ['/vendor/talkinghead/', path.join(ROOT, 'node_modules/@met4citizen/talkinghead/modules/')],
  ['/vendor/headaudio/', path.join(ROOT, 'node_modules/@met4citizen/headaudio/dist/')],
  ['/vendor/mediapipe/', path.join(ROOT, 'node_modules/@mediapipe/tasks-vision/')],
  ['/shared/', path.join(ROOT, 'shared/')],
  ['/', path.join(ROOT, 'public/')]
];

function send(res, status, body, headers = {}) {
  const isObj = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

async function readBody(req, limit = 5 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('Body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req) {
  const raw = await readBody(req);
  return raw ? JSON.parse(raw) : {};
}

async function serveStatic(req, res, pathname) {
  for (const [prefix, dir] of STATIC_MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    let rel = decodeURIComponent(pathname.slice(prefix.length));
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.normalize(path.join(dir, rel));
    if (!file.startsWith(dir)) return send(res, 403, 'Forbidden');
    try {
      const st = await fsp.stat(file);
      if (!st.isFile()) continue;
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': ext === '.glb' || ext === '.wasm' || ext === '.task' ? 'public, max-age=3600' : 'no-cache'
      });
      fs.createReadStream(file).pipe(res);
      return;
    } catch {
      // try next mount
    }
  }
  send(res, 404, 'Not found');
}

// ---------- API handlers ----------

function publicConfig() {
  return {
    hasKey: Boolean(OPENAI_API_KEY),
    hasTextLLM: Boolean(TEXT_API_KEY) || TEXT_BASE_URL !== 'https://api.openai.com/v1',
    realtimeModel: REALTIME_MODEL,
    textModel: TEXT_MODEL,
    modelsLocal: fs.existsSync(path.join(ROOT, 'public/models/face_landmarker.task'))
  };
}

// Unified interface: browser sends its SDP offer, we add the session config
// (instructions, tools, voice ...) and the API key, OpenAI returns the SDP answer.
async function realtimeSession(req, res) {
  if (!OPENAI_API_KEY) return send(res, 400, { error: 'No OPENAI_API_KEY configured on the server (.env).' });
  const body = await readJson(req);
  const { sdp, caseId, personaId, mode } = body;
  if (!sdp || !caseId) return send(res, 400, { error: 'sdp and caseId required' });
  const caseData = await loadCase(caseId);
  const engine = new PatientEngine(caseData, personaId, { mode });
  const wanted = body.model || REALTIME_MODEL;
  const models = [...new Set([wanted, 'gpt-realtime-2', 'gpt-realtime'])];
  // Attempts: full config first, then a minimal config (in case an optional field is rejected)
  const attempts = [];
  for (const model of models) {
    const full = engine.realtimeSessionConfig({ model, transcribeModel: REALTIME_TRANSCRIBE_MODEL, reasoningEffort: REALTIME_REASONING, eagerness: REALTIME_EAGERNESS });
    attempts.push({ label: `${model} (full)`, session: full });
    const minimal = JSON.parse(JSON.stringify(full));
    delete minimal.reasoning;
    delete minimal.audio.input.noise_reduction;
    delete minimal.audio.output.speed;
    minimal.audio.input.transcription = { model: 'whisper-1' };
    attempts.push({ label: `${model} (minimal)`, session: minimal });
  }
  let lastErr = '';
  for (const a of attempts) {
    // Both parts must be plain text fields (not files), or OpenAI rejects the form.
    const fd = new FormData();
    fd.set('sdp', sdp);
    fd.set('session', JSON.stringify(a.session));
    const t0 = Date.now();
    const r = await fetch(`${OPENAI_BASE_URL}/realtime/calls`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
      body: fd
    });
    const text = await r.text();
    if (r.ok) {
      const location = r.headers.get('location') || '';
      console.log(`[realtime] call created with ${a.label} in ${Date.now() - t0} ms`);
      return send(res, 200, { sdp: text, callId: location.split('/').pop() || null, model: a.session.model, config: a.label });
    }
    lastErr = `OpenAI ${r.status}: ${text.slice(0, 400)}`;
    console.error(`[realtime] ${a.label} failed: ${lastErr}`);
    // Auth / quota / rate-limit errors won't be fixed by another config
    if (r.status === 401 || r.status === 403 || r.status === 429) break;
  }
  send(res, 502, { error: lastErr });
}

// Thin proxy for chat completions (text mode, report feedback). The browser runs
// the tool loop with its local PatientEngine, so the gating stays in one place.
async function llmChat(req, res) {
  if (!TEXT_API_KEY && TEXT_BASE_URL === 'https://api.openai.com/v1') {
    return send(res, 400, { error: 'No text LLM configured (OPENAI_API_KEY or TEXT_BASE_URL).' });
  }
  const body = await readJson(req);
  const payload = {
    model: body.model || TEXT_MODEL,
    messages: body.messages,
    ...(body.tools ? { tools: body.tools, tool_choice: body.tool_choice || 'auto' } : {}),
    ...(body.response_format ? { response_format: body.response_format } : {}),
    ...(body.max_completion_tokens ? { max_completion_tokens: body.max_completion_tokens } : {})
  };
  const r = await fetch(`${TEXT_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(TEXT_API_KEY ? { Authorization: `Bearer ${TEXT_API_KEY}` } : {})
    },
    body: JSON.stringify(payload)
  });
  const text = await r.text();
  if (!r.ok) {
    console.error('[llm] error', r.status, text.slice(0, 500));
    return send(res, 502, { error: `LLM ${r.status}: ${text.slice(0, 400)}` });
  }
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

async function saveSession(req, res) {
  const body = await readJson(req);
  await fsp.mkdir(SESSIONS_DIR, { recursive: true });
  const id = `${new Date().toISOString().replace(/[:.]/g, '-')}_${(body.caseId || 'case')}_${(body.personaId || 'p')}`;
  await fsp.writeFile(path.join(SESSIONS_DIR, `${id}.json`), JSON.stringify(body, null, 2));
  send(res, 200, { ok: true, id });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  try {
    if (p === '/api/config' && req.method === 'GET') return send(res, 200, publicConfig());
    if (p === '/api/cases' && req.method === 'GET') return send(res, 200, await listCases());
    if (p.startsWith('/api/cases/') && req.method === 'GET') {
      const id = p.slice('/api/cases/'.length);
      return send(res, 200, await loadCase(id));
    }
    if (p === '/api/realtime/session' && req.method === 'POST') return await realtimeSession(req, res);
    if (p === '/api/llm/chat' && req.method === 'POST') return await llmChat(req, res);
    if (p === '/api/sessions' && req.method === 'POST') return await saveSession(req, res);
    if (p.startsWith('/api/')) return send(res, 404, { error: 'Unknown API route' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    return await serveStatic(req, res, p);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: String(err.message || err) });
  }
});

server.listen(PORT, process.env.HOST || '127.0.0.1', () => {
  const c = publicConfig();
  console.log(`VIP running on http://localhost:${PORT}`);
  console.log(`  OpenAI key: ${c.hasKey ? 'yes' : 'NO (offline mock patient only)'} · realtime model: ${REALTIME_MODEL} · text model: ${TEXT_MODEL}`);
  console.log(`  MediaPipe models: ${c.modelsLocal ? 'local (public/models)' : 'loaded from Google CDN at runtime (run `npm run fetch-models` to vendor)'}`);
});
