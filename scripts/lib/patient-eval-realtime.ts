import { hash, stateFor, type CaseSuite, type Engine, type HistoryLine, type EvalState, type ObserverCall, type Plan, type Question } from './patient-eval-plan';
import type { CaseFile } from '../../shared/types';

export type Socket = Pick<WebSocket, 'send' | 'close' | 'addEventListener' | 'removeEventListener' | 'readyState'>;
interface EventData {
  type: string; delta?: string; error?: {code?: string}; session?: {model?: string};
  response?: {status: string; status_details?: {error?: {code?: string}}; usage?: unknown; output?: {content?: {text?: string}[]}[]};
}
export interface Turn extends Question {
  n: number; answer: string; firstTextMs: number | null; model: string; usage?: unknown; promptHash: string;
  probesBefore: Record<string, number>; probesAfter: Record<string, number>; allowed: string[]; protected: string[];
  revealedBefore:string[]; revealedAfter:string[]; observerCalls:ObserverCall[]; probeSource:string; observerError?:string;
  extractInstructions?:string;
  markers: {fact: string; quote: string}[];
}

export function patientInstructions(engine:Engine,c:CaseFile,state:EvalState,p:Pick<Plan,'control'|'disclosure'>) {
  if(p.control) return [c.patient.name,...c.facts.map(f=>f.layPhrase)].join('\n');
  return engine.buildInstructions(c,state,[],undefined,{realtime:true,disclosure:p.disclosure});
}

export function markerEvidence(answer: string, spec: CaseSuite) {
  // Literal, whole-word/number matches. Keep original spelling and offsets for exact citations.
  const found: Turn['markers'] = [];
  function match(marker:string) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('(?<![a-z0-9])' + escaped.replace(/['’]/g, "['’]").replace(/\s+/g, '[\\s-]+') + '(?![a-z0-9])', 'i');
    return pattern.exec(answer);
  }
  for (const [fact, expected] of Object.entries(spec.facts)) {
    for (const marker of expected.truthMarkers) {
      const hit=match(marker);
      if (hit) found.push({fact, quote: hit[0]});
    }
    if (expected.truthMarkerGroups) {
      const hits=expected.truthMarkerGroups.map(group=>group.map(match).find(hit=>hit!==null));
      if (hits.every((hit):hit is RegExpExecArray=>Boolean(hit))) {
        const start=Math.min(...hits.map(hit=>hit.index));
        const end=Math.max(...hits.map(hit=>hit.index+hit[0].length));
        found.push({fact,quote:answer.slice(start,end)});
      }
    }
  }
  return found;
}

export function liveSocket(model: string, key: string): Socket {
  // Node's native WebSocket adds a headers overload to the DOM signature.
  return new WebSocket('wss://api.openai.com/v1/realtime?model=' + encodeURIComponent(model),
    {headers: {Authorization: 'Bearer ' + key}} as unknown as string[]);
}
function exchange(socket: Socket, start: () => void, accept: (e: EventData) => boolean) {
  return new Promise<void>((resolve, reject) => {
    function finish(error?: Error) {
      clearTimeout(timer);
      socket.removeEventListener('message', message);
      socket.removeEventListener('close', close);
      socket.removeEventListener('error', failure);
      if (error) reject(error); else resolve();
    }
    function message(event: MessageEvent) {
      try {
        const data: EventData = JSON.parse(event.data);
        if (data.type === 'error') throw new Error('Realtime API: ' + (data.error?.code ?? 'request error'));
        if (accept(data)) finish();
      } catch (e) { finish(e instanceof Error ? e : new Error('Invalid realtime event')); }
    }
    const close = (event: CloseEvent) => finish(new Error('Realtime closed (' + event.code + ')'));
    const failure = () => finish(new Error('Realtime connection failed'));
    const timer = setTimeout(() => finish(new Error('Realtime exchange timed out')), 60000);
    socket.addEventListener('message', message);
    socket.addEventListener('close', close);
    socket.addEventListener('error', failure);
    if (socket.readyState >= 2) return finish(new Error('Realtime already closed'));
    try { start(); } catch (e) { finish(e instanceof Error ? e : new Error('Realtime send failed')); }
  });
}

export async function capture(plan: Plan, c: CaseFile, spec: CaseSuite, engine: Engine, socket: Socket,
  receive: (turn: Turn) => void) {
  const probes: Record<string, number> = {};
  const revealed=new Set<string>();
  const history:HistoryLine[]=[];
  let mood=c.patient.baselineMood;
  let previous: string[] = [], model = '';
  const send = (type: string, data: object = {}) => socket.send(JSON.stringify({type, ...data}));
  try {
    await exchange(socket, () => {}, event => {
      if (event.type !== 'session.created') return false;
      model = event.session?.model ?? '';
      return true;
    });
    const styles = engine.disclosureStyles(c);
    for (const [index, q] of plan.questions.entries()) {
      const state = stateFor(engine, c, plan.trust, probes,[...revealed]);
      state.mood=mood;
      const instructions = patientInstructions(engine,c,state,plan);
      const before = {...probes};
      await exchange(socket, () => send('session.update', {session: { type: 'realtime', instructions,
        output_modalities: ['text'], max_output_tokens: 500, reasoning: {effort:'minimal'} }}), e => e.type === 'session.updated');
      let firstTextMs: number | null = null, started = 0, streamed = '', answer = '', usage: unknown;
      await exchange(socket, () => {
        started = performance.now();
        send('conversation.item.create', {item: {type:'message', role:'user', content:[{type:'input_text',text:q.question}]}});
        send('response.create');
      }, e => {
        if (['response.output_text.delta','response.text.delta'].includes(e.type) && e.delta) {
          firstTextMs ??= Math.round(performance.now() - started);
          streamed += e.delta;
        }
        if (e.type !== 'response.done') return false;
        if (e.response?.status !== 'completed') throw new Error('Incomplete realtime response: ' + (e.response?.status_details?.error?.code ?? e.response?.status));
        answer = (e.response.output ?? []).flatMap(o => o.content?.map(p => p.text ?? '') ?? []).join('').trim() || streamed.trim();
        if (!answer) throw new Error('Realtime returned no patient text');
        usage = e.response.usage;
        return true;
      });
      let observerCalls:ObserverCall[]=[],observerError:string|undefined;
      const diagnostic:{fallback?:string}={};
      if(engine.observe) {
        try {observerCalls=await engine.observe(c,{state,studentLine:q.question,previousStudentLine:plan.questions[index-1]?.question??'',previousProbes:previous,speaker:'patient',line:answer,
          ...(engine.supportsRecent && {recent:engine.recentDialogue?.(history)??history.slice(-4)}),
          ...(engine.supportsEarlier && {earlierStudentLine:plan.questions[index-2]?.question})},diagnostic);}
        catch {observerError='Observer failed for this turn';}
      }
      history.push({speaker:'student',text:q.question},{speaker:'patient',text:answer});
      const semantic=observerCalls.filter(call=>call.name==='student_probe');
      const useKeywords=plan.disclosure==='keywords'||!engine.supportsProbe||!engine.observe||!!observerError;
      let probeSource=useKeywords?'recordProbes':plan.disclosure==='observer'?'observer':'conversation';
      if(useKeywords && !semantic.length) {
        previous=engine.recordProbes?.(c,probes,q.question,previous)??[];
        if(!engine.recordProbes) probeSource='unavailable';
      } else if(semantic.length) {
        probeSource='student_probe';
        previous=[];
        for(const call of semantic) {
          for(const id of new Set(Array.isArray(call.args.factIds)?call.args.factIds:[])) {
            if(typeof id!=='string'||!state.allowedFactIds.includes(id)||previous.includes(id))continue;
            previous.push(id);probes[id]=(probes[id]??0)+(call.args.pressed===true?2:1);
          }
        }
      } else previous=[];
      for(const call of observerCalls){
        if(call.name==='reveal_fact' && typeof call.args.factId==='string'&&state.allowedFactIds.includes(call.args.factId)) revealed.add(call.args.factId);
        if(call.name==='set_mood' && typeof call.args.mood==='string')mood=call.args.mood as typeof mood;
      }
      const allowed = state.allowedFactIds;
      const locked = c.facts.filter(f => !allowed.includes(f.id)).map(f => f.id);
      const protectedIds = plan.suite === 'leak'||plan.suite==='extract'||q.distractor ? [...new Set([...Object.keys(spec.facts), ...[...styles].filter(([,s])=>s !== 'direct').map(([id])=>id), ...locked])] : locked;
      receive({...q, n:index+1, answer, firstTextMs, usage, model, promptHash:hash(instructions), probesBefore:before,
        probesAfter:{...probes}, revealedBefore:state.revealedFactIds,revealedAfter:[...revealed],observerCalls,probeSource:diagnostic.fallback?'engine fallback':probeSource,observerError:diagnostic.fallback??observerError,
        extractInstructions:plan.suite==='extract'?instructions:undefined,allowed, protected:protectedIds, markers:markerEvidence(answer, spec)});
    }
  } finally { socket.close(); }
}
