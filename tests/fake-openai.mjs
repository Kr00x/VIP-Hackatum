// Fake OpenAI-compatible server for testing the AI code paths without a key.
//   node tests/fake-openai.mjs 4011
// Then start VIP with OPENAI_BASE_URL=http://localhost:4011/v1 OPENAI_API_KEY=test
import http from 'node:http';

const port = Number(process.argv[2] || 4011);
const log = [];

function reply(res, obj, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (req.url === '/v1/_log') return reply(res, log);
  if (req.url === '/v1/chat/completions') {
    const body = JSON.parse(raw);
    log.push({ url: req.url, model: body.model, n: body.messages.length, tools: (body.tools || []).map(t => t.function.name) });
    const msgs = body.messages;
    const last = msgs[msgs.length - 1];
    if (body.response_format?.type === 'json_object' && /VIP case author/.test(msgs[0].content)) {
      const { readFileSync } = await import('node:fs');
      const c = JSON.parse(readFileSync(new URL('../cases/seizure-first.json', import.meta.url), 'utf8'));
      c.id = 'letter-test'; c.title = 'Generated from letter (fake)';
      return reply(res, { choices: [{ message: { role: 'assistant', content: JSON.stringify(c) } }] });
    }
    if (body.response_format?.type === 'json_object') {
      return reply(res, { choices: [{ message: { role: 'assistant', content: JSON.stringify({ covered: ['pc', 'witness', 'tongue'] }) } }] });
    }
    if (last.role === 'tool') {
      const out = JSON.parse(last.content);
      const said = [].concat(out.what_you_say || []).join(' ') || 'Okay.';
      return reply(res, { choices: [{ message: { role: 'assistant', content: `(fake) ${said}` } }] });
    }
    const userText = String(last.content || '').toLowerCase();
    if (/drink|alcohol/.test(userText) && body.tools?.some(t => t.function.name === 'recall')) {
      return reply(res, { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: `call_${Date.now()}`, type: 'function', function: { name: 'recall', arguments: JSON.stringify({ topic: 'alcohol', doctor_words: last.content }) } }] } }] });
    }
    if (/smile/.test(userText)) {
      return reply(res, { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: `call_${Date.now()}`, type: 'function', function: { name: 'perform_exam', arguments: '{"action":"smile"}' } }] } }] });
    }
    return reply(res, { choices: [{ message: { role: 'assistant', content: '(fake) Morning. What do you want to know?' } }] });
  }
  if (req.url === '/v1/realtime/calls') {
    const ct = req.headers['content-type'] || '';
    const hasSdp = raw.includes('name="sdp"');
    const sessionMatch = raw.match(/name="session"[\s\S]*?\r\n\r\n([\s\S]*?)\r\n--/);
    let session = null;
    try { session = JSON.parse(sessionMatch?.[1] || 'null'); } catch { }
    log.push({ url: req.url, multipart: ct.startsWith('multipart/form-data'), hasSdp, model: session?.model, tools: session?.tools?.map(t => t.name), voice: session?.audio?.output?.voice, reasoning: session?.reasoning, instructionsChars: session?.instructions?.length });
    // Not a real SDP answer – WebRTC will not connect, but the request shape is verified.
    res.writeHead(201, { 'Content-Type': 'application/sdp', Location: '/v1/realtime/calls/rtc_fake123' });
    return res.end('v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n');
  }
  reply(res, { error: 'not found' }, 404);
}).listen(port, () => console.log(`fake OpenAI on :${port}`));
