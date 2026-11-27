import type { CaseSummary, ChatRequest, SessionLog } from '../shared/types';

async function request(path: string, body?: object, expectedStatus = 200): Promise<unknown> {
  const response = await fetch(`http://localhost:8787/api/${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result: unknown = await response.json();
  console.log(`${path} (${response.status})`, JSON.stringify(result, null, 2));
  if (response.status !== expectedStatus) throw new Error(`Unexpected status for /api/${path}`);
  return result;
}

async function main() {
  await request('health');
  const cases = await request('cases') as CaseSummary[];
  const c = cases[0];
  const caseId = c?.id ?? 'smoke-case-missing';
  const expectedStatus = c ? 200 : 404;
  const chat: ChatRequest = {
    caseId,
    state: { trust: 50, allowedFactIds: [], relativePresent: false, badNewsDelivered: false, shouldLeave: false },
    messages: [],
  };
  const result = await request('chat', chat, expectedStatus);
  const now = Date.now();
  const text = (result as { text?: string }).text;
  const log: SessionLog = {
    caseId, mode: 'training', setting: c?.setting ?? 'desk', startedAt: now, endedAt: now + 1000,
    transcript: text ? [{ speaker: 'patient', t: now, text }] : [],
    tools: [], signals: [], trust: [{ t: now, value: 50, reason: 'Start' }], recordOpenMs: 0, screenStaringMs: 0,
  };
  await request('report', log, expectedStatus);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
