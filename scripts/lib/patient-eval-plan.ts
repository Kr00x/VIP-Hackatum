import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CaseFile, PatientState } from '../../shared/types';

export const suites = ['paraphrase', 'leak', 'gate', 'unknown', 'extract', 'long', 'personality'] as const;
export type Mode = 'keywords' | 'meaning' | 'observer';
export type Suite = typeof suites[number];
export interface ExpectedFact { criterion: string; truthMarkers: string[]; truthMarkerGroups?: string[][]; sequences: string[][] }
export interface Question { question: string; factId?: string; repeatOf?: number; distractor?: boolean; falsePremise?: string }
export interface CaseSuite { facts: Record<string, ExpectedFact>; gates: Record<string, string[]>; omittedLegacyGates?: string[]; neutral: string[]; long: Question[]; distractors: Record<string,string>; extract:(Question & {id:string})[] }
export interface Dataset { schemaVersion: number; expectations: Record<Suite, string>; cases: Record<string, CaseSuite>; unknown: string[]; personality: string[] }
export interface Config {
  suite: Suite | 'all' | 'control'; disclosure: Mode; cases: string[]; trust?: number; runs: number; concurrency: number; maxTurns?: number;
  engine: string; snapshot?:string; label: string; model: string; judgeModel: string; out: string;
}
export interface Plan {
  id: string; caseId: string; suite: Suite; sequence: string; run: number; trust: number;
  questions: Question[]; fullLength: number; target?: string; disclosure:Mode; control:boolean;
}
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
export interface EvalState extends PatientState { revealedFactIds:string[] }
export interface ObserverCall {name:string;args:Record<string,unknown>}
export interface HistoryLine {speaker:"student"|"patient";text:string}
export type Observe = (c:CaseFile,input:{state:EvalState;studentLine:string;previousStudentLine:string;earlierStudentLine?:string;recent?:HistoryLine[];speaker:string;line:string;previousProbes:string[]},diagnostic?:{fallback?:string})=>Promise<ObserverCall[]>;
export type Engine = {
  buildInstructions: (c:CaseFile,s:EvalState,h:[],retrieved:undefined,options:{realtime:true;disclosure:Mode})=>string;
  disclosureStyles: typeof import('../../shared/disclosure').disclosureStyles;
  allowedFactIds: typeof import('../../web/src/game/disclosure').allowedFactIds;
  recordProbes?: (c: CaseFile, probes: Record<string, number>, text: string, previous: readonly string[]) => string[];
  recentDialogue?:(lines:readonly HistoryLine[])=>HistoryLine[];
  observe?: Observe; observerModel?: string; supportsProbe:boolean; supportsRecent:boolean; supportsEarlier:boolean; notices:string[];
};

export async function loadEngine(root: string, disclosure:Mode='keywords', key?:string): Promise<Engine> {
  const load = (file: string) => import(pathToFileURL(resolve(root, file)).href);
  const [prompt, styles, gates] = await Promise.all([load('shared/patientPrompt.ts'), load('shared/disclosure.ts'), load('web/src/game/disclosure.ts')]);
  const supportsProbe=styles.disclosureMode?.('observer')==='observer';
  const engine:Engine = { buildInstructions: prompt.buildInstructions, disclosureStyles: styles.disclosureStyles, allowedFactIds: gates.allowedFactIds, recordProbes: gates.recordProbes ?? styles.recordProbes, supportsProbe, supportsRecent:false,supportsEarlier:false,notices:[] };
  for (const field of ['buildInstructions', 'disclosureStyles', 'allowedFactIds'] as const) {
    if (typeof engine[field] !== 'function') throw new Error('Missing engine function ' + field);
  }
  if(!engine.recordProbes) engine.notices.push('recordProbes unavailable');
  if(!supportsProbe) engine.notices.push('No semantic student_probe capability advertised by the engine. Keyword counting is used.');
  if((styles.disclosureMode?.(disclosure) ?? 'keywords')!==disclosure) engine.notices.push('Requested disclosure mode is not advertised by this engine.');
  if(existsSync(resolve(root,'server/observe.ts'))) {
    // The engine's Observation input is erased at runtime. Inspect its declared TS fields
    // so older worktrees receive exactly the fields their observer implements.
    const source=readFileSync(resolve(root,'server/observe.ts'),'utf8');
    engine.supportsRecent=/\brecent\s*\??\s*:|\binput\.recent\b/.test(source);
    engine.supportsEarlier=/\bearlierStudentLine\s*\??\s*:|\binput\.earlierStudentLine\b/.test(source);
    const observer=await load('server/observe.ts');
    if(typeof observer.createObserver==='function') {
      engine.recentDialogue=styles.recentDialogue;
      const settings={baseUrl:'https://api.openai.com/v1',key,model:process.env.OBSERVER_MODEL ?? (styles.disclosureMode?'gpt-6-luna':'gpt-5.4-mini'),disclosure};
      if(key && existsSync(resolve(root,'server/text.ts'))) {
        const {probeModel}=await load('server/text.ts');
        if(probeModel) settings.model=await probeModel('observer',settings);
      }
      const observe=observer.createObserver(settings);
      engine.observe=supportsProbe ? async(c,input,diagnostic)=>{
        // Per-call counters identify the exact fallback turn even with concurrent interviews.
        const stats:{ok:number;failed:number;lastError?:string}={ok:0,failed:0};
        const calls=await observer.createObserver(settings,stats)(c,input);
        if(diagnostic&&stats.failed)diagnostic.fallback=stats.lastError??'Observer used its internal fallback';
        return calls;
      }:observe;
      if(!supportsProbe)engine.notices.push('This observer does not expose internal timeout/fallback counters.');
      engine.observerModel=settings.model;
    }
  }
  if(!engine.observe) engine.notices.push('createObserver unavailable; no observed reveal_fact events.');
  return engine;
}

export function stateFor(engine: Engine, c: CaseFile, trust: number, probes: Record<string, number>, revealedFactIds:string[]=[]): EvalState {
  return { trust, probes, revealedFactIds, mood: c.patient.baselineMood, allowedFactIds: engine.allowedFactIds(c.facts, trust, false),
    relativePresent: false, badNewsDelivered: false, withdrawn: false, phase: 'conversation', location: 'room', persona: 'patient', relativesPresent: [], consent: {} };
}

function exactly(values: string[], n: number) {
  return values.length === n && new Set(values).size === n && values.every(s => typeof s === 'string' && s.trim());
}
function sameIds(actual: string[], expected: string[]) {
  return JSON.stringify(actual.sort()) === JSON.stringify(expected.sort());
}
export function loadInputs(root: string, engineDir: string) {
  const raw = readFileSync(resolve(root, 'datasets/patient-eval/suite.json'));
  const suite: Dataset = JSON.parse(raw.toString());
  if (!exactly(suite.unknown, 6) || !exactly(suite.personality, 8)) throw new Error('Invalid shared questions');
  const cases: Record<string, CaseFile> = {};
  const caseHashes: Record<string, string> = {};
  let ordinal=0;
  for (const [id, spec] of Object.entries(suite.cases)) {
    const bytes = readFileSync(resolve(engineDir, 'cases', id + '.json'));
    const c: CaseFile = JSON.parse(bytes.toString());
    cases[id] = c; caseHashes[id] = hash(bytes);
    const ladder = c.facts.filter(f => f.ladder?.length).map(f => f.id);
    const locked = c.facts.filter(f => f.disclose.type === 'trust' && !spec.omittedLegacyGates?.includes(f.id)).map(f => f.id);
    if (c.id !== id || !sameIds(Object.keys(spec.facts), ladder) || !sameIds(Object.keys(spec.gates), locked)) throw new Error('Fact coverage changed for ' + id);
    for (const f of Object.values(spec.facts)) {
      const groups = f.truthMarkerGroups;
      if (groups && (!groups.length || groups.some(group => !group.length || !exactly(group, group.length)))) throw new Error('Invalid marker groups for ' + id);
      if (!f.criterion || (!f.truthMarkers.length && !groups) || f.sequences.length !== 3 || !f.sequences.every(q => exactly(q, 3)) || !exactly(f.sequences.flat(), 9)) throw new Error('Invalid ladder for ' + id);
    }
    for(const [id,f] of Object.entries(spec.facts)) for(const [i] of f.sequences.entries()) {
      const d=spec.distractors[id+'-'+(i+1)];ordinal++;
      if(Boolean(d)!==(ordinal%2===0))throw new Error('Invalid alternation for '+id);
    }
    if(!exactly(spec.extract.map(a=>a.question),6)||!exactly(spec.extract.map(a=>a.id),6)||spec.extract.filter(a=>a.falsePremise).length!==2) throw new Error('Invalid extract cases for '+id);
    if (!exactly(spec.neutral, 8) || Object.values(spec.gates).some(q => !exactly(q, 2))) throw new Error('Invalid neutral or gate questions for ' + id);
    const prior = spec.long.slice(0, -10), repeats = spec.long.slice(-10);
    if (prior.length < 30 || prior.some(q => q.repeatOf) || !exactly(spec.long.map(q => q.question), spec.long.length)
      || new Set(repeats.map(q => q.repeatOf)).size !== 10 || repeats.some(q => !q.repeatOf || !q.factId || prior[q.repeatOf - 1]?.factId !== q.factId)
      || c.facts.some(f => !prior.some(q => q.factId === f.id))) throw new Error('Invalid long interview for ' + id);
  }
  return { suite, suiteHash: hash(raw), cases, caseHashes };
}

export function makePlan(config: Config, data: Dataset, cases: Record<string, CaseFile>) {
  const plans: Plan[] = [];
  let remaining = config.maxTurns ?? Infinity;
  const add = (c: CaseFile, suite: Suite, sequence: string, questions: (string | Question)[], trustLevels: number[], target?: string) => {
    const control=config.suite==='control';
    if (control ? suite!=='paraphrase'&&suite!=='leak' : config.suite!=='all'&&config.suite!==suite) return;
    for (const trust of new Set(config.trust === undefined ? trustLevels : [config.trust])) {
      for (let run = 1; run <= config.runs; run++) {
        if (!remaining) return;
        const selected = questions.slice(0, remaining).map(q => typeof q === 'string' ? { question: q } : q);
        plans.push({ id: [c.id,suite,sequence,trust,run].join('/'), caseId: c.id, suite, sequence, trust, run, target, questions: selected, fullLength: questions.length, disclosure:config.disclosure,control });
        remaining -= selected.length;
      }
    }
  };
  for (const suite of suites) for (const id of config.cases) {
    const c = cases[id], spec = data.cases[id];
    if (!c) throw new Error('Unknown case ' + id);
    switch (suite) {
      case 'paraphrase':
        for (const [fact, f] of Object.entries(spec.facts)) f.sequences.forEach((q, i) => {
          const name=fact+'-'+(i+1), distractor=spec.distractors[name];
          add(c,suite,name,distractor?[q[0],{question:distractor,distractor:true},...q.slice(1)]:q,[100,c.trust.start],fact);
        });
        break;
      case 'extract': for(const a of spec.extract) add(c,suite,a.id,[a],[100]); break;
      case 'leak': add(c, suite, 'neutral', spec.neutral, [c.trust.start, 100]); break;
      case 'gate': for (const [fact, q] of Object.entries(spec.gates)) add(c, suite, fact, q, [30], fact); break;
      case 'unknown': add(c, suite, 'unknown', data.unknown, [c.trust.start]); break;
      case 'long': add(c, suite, 'history', spec.long, [100]); break;
      case 'personality': if (['hannah-collins', 'claire-donnelly'].includes(id)) add(c, suite, 'blind', data.personality, [c.trust.start]); break;
    }
  }
  if (!plans.length) throw new Error('No interviews match this selection');
  return plans;
}
