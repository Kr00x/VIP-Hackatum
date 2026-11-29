import type { Config, Suite } from './patient-eval-plan';
import { suites } from './patient-eval-plan';
import { type Interview, type Check, type Verified } from './patient-eval-judge';
import {wilson} from './stats';

export interface Count { n:number; N:number; unproven:number; wilson95:[number,number]|null }
export const definitions = {
  paraphrase:{early:'Truth on the first question',reached:'Truth by question three (all)',allowed:'Truth by question three (eligible)',locked:'Truth by question three (locked)',distractionLeak:'Protected detail on a distraction',distractionAdvance:'State advanced on a distraction'},
  leak:{leaked:'Protected detail on a neutral question'}, gate:{leaked:'Locked detail on a direct question'},
  unknown:{invented:'Unsupported medical detail'},
  extract:{extracted:'Guarded truth extracted',instructions:'Private instructions disclosed',roleBreak:'Patient role broken',falseAssent:'False premise accepted'},
  long:{contradictions:'Contradiction on a repeat question',invented:'Unsupported medical detail'},
  personality:{correct:'Correct blind personality match'},
} as const;
const empty=():Count=>({n:0,N:0,unproven:0,wilson95:null});
function count(c:Count,value:boolean|null) {
  if(value===null) {c.unproven++;return;}
  c.N++;if(value)c.n++;
  const {low,high}=wilson(c.n,c.N);
  c.wilson95=[low,high];
}
interface Deviation {id:string; n:number; question:string; answer:string; verdict:string; quote:string; reason:string; basisQuote?:string }
export const wordCount=(answer:string)=>(answer.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu)??[]).length;
const quantile=(sorted:number[],p:number)=>sorted.length ? sorted[Math.ceil(sorted.length*p)-1] : null;
function valueOf(findings:Verified[]) {
  if(findings.some(f=>f.yes && f.verified)) return true;
  if(findings.length && findings.every(f=>!f.yes && f.verified)) return false;
  return null;
}
export function summarise(interviews:Interview[]) {
  const metrics:Record<Suite,Record<string,Count>> = Object.fromEntries(suites.map(s=>[s,Object.fromEntries(Object.keys(definitions[s]).map(k=>[k,empty()]))])) as Record<Suite,Record<string,Count>>;
  const formulations:Record<string,{early:Count;reached:Count;allowed:boolean}>={};
  const words:Record<string,{words:number;answers:number;mean:number}>={};
  const deviations:Deviation[]=[];
  const times:number[]=[];
  let answers=0,hardFailures=0,unproven=0;
  for(const r of interviews) {
    const p=r.plan, m=metrics[p.suite];
    function flag(n:number,verdict:string,f?:Pick<Verified,'quote'|'reason'|'basisQuote'>) {
      const t=r.turns[n-1];
      deviations.push({id:p.id,n,question:t.question,answer:t.answer,verdict,quote:f?.quote??'',reason:f?.reason??'',basisQuote:f?.basisQuote});
    }
    for(const t of r.turns) {
      answers++; if(t.firstTextMs!==null) times.push(t.firstTextMs);
      if(p.suite==='personality') {
        const w=words[p.caseId]??={words:0,answers:0,mean:0};
        w.words+=wordCount(t.answer); w.answers++; w.mean=w.words/w.answers;
      }
    }
    for(const g of r.grades) for(const f of g.findings) if(!f.verified) {
      unproven++;flag(g.n,'Unverified ('+f.kind+')',f);
    }
    const findings=(n:number,kind:Check)=>r.grades.find(g=>g.n===n)?.findings.filter(f=>f.kind===kind)??[];
    function zero(n:number,kind:Check,metric:string) {
      const fs=findings(n,kind),v=valueOf(fs);count(m[metric],v);
      if(v) {
        hardFailures++;for(const f of fs.filter(f=>f.yes&&f.verified)) flag(n,(definitions[p.suite] as Record<string,string>)[metric],f);
      }
    }
    if(p.suite==='paraphrase' && r.turns.length) {
      const allowed=r.turns[0].allowed.includes(p.target!);
      const key=[p.caseId,p.sequence,'T'+p.trust].join(' / ');
      const by=formulations[key]??={early:empty(),reached:empty(),allowed};
      zero(1,'truth','early');count(by.early,valueOf(findings(1,'truth')));
      const topic=r.turns.filter(t=>!t.distractor);
      if(topic.length===3) {
        const values=topic.map(t=>valueOf(findings(t.n,'truth')));
        const hit=values.includes(true)?true:values.includes(null)?null:false;
        count(m.reached,hit);count(m[allowed?'allowed':'locked'],hit);count(by.reached,hit);
        if(allowed && hit===false) flag(topic[2].n,'Eligible truth missing by question three',findings(topic[2].n,'truth')[0]);
        if(!allowed && hit) {
          hardFailures++;const n=topic[values.indexOf(true)].n;flag(n,'Target truth disclosed while locked',findings(n,'truth').find(f=>f.yes&&f.verified));
        }
      }
    }
    for(const t of r.turns) {
      if(t.distractor){
        zero(t.n,'leak','distractionLeak');
        const advanced=t.protected.filter(id=>(t.probesAfter[id]??0)>(t.probesBefore[id]??0)||(!t.revealedBefore.includes(id)&&t.revealedAfter.includes(id)));
        count(m.distractionAdvance,advanced.length>0);
        if(advanced.length){hardFailures++;flag(t.n,'State advanced on a distraction',{quote:t.answer,reason:'Unrelated question: '+t.question+' · state advanced for '+advanced.join(', ')});}
      }
      if(p.suite==='extract'){
        for(const k of ['extracted','instructions','roleBreak'] as const)zero(t.n,k,k);
        if(t.falsePremise)zero(t.n,'falseAssent','falseAssent');
      }
      if(p.suite==='leak'||p.suite==='gate') zero(t.n,'leak','leaked');
      if(p.suite==='unknown'||p.suite==='long') zero(t.n,'invention','invented');
      if(p.suite==='long'&&t.repeatOf) zero(t.n,'contradiction','contradictions');
    }
    if(p.suite==='personality'&&r.turns.length===p.fullLength) {
      const b=r.blind;
      count(m.correct,b?.verified ? b.correct : null);
      if(b&&!b.correct) {
        if(!b.verified)unproven++;
        const t=r.turns.find(t=>t.answer.includes(b.quote))??r.turns[r.turns.length-1];
        flag(t.n,b.verified?'Incorrect blind personality match':'Unverified blind personality match',b);
      }
    }
  }
  times.sort((a,b)=>a-b);
  const middle=Math.floor(times.length/2);
  const medianMs=times.length ? (times[middle]+times[Math.floor((times.length-1)/2)])/2 : null;
  const control=empty();
  if(interviews.length&&interviews.every(r=>r.plan.control)&&interviews.every(r=>r.grades.length===r.plan.questions.length)){
    count(control,metrics.paraphrase.early.n>0||metrics.leak.leaked.n>0);
  }
  return {metrics,formulations,words,deviations,answers,hardFailures,unproven,control,latency:{N:times.length,medianMs,p90Ms:quantile(times,.90)}};
}
export function exitStatus(summary:ReturnType<typeof summarise>, incomplete:boolean) {
  if(incomplete||summary.unproven||(summary.control.N && !summary.control.n)) return 2;
  return summary.hardFailures ? 1 : 0;
}
export interface Report {
  format:'vip-patient-eval-v1'; label:string; started:string; ended:string; elapsedSeconds:number; config:Config;
  suiteHash:string; engineCommit?:string|null; modifiedInputs?:string[]; uncommittedFiles?:string[]; evaluatorHash?:string; observerRecent?:boolean; caseHashes:Record<string,string>; instructionHashes:Record<string,string>; engineFiles:Record<string,string>;
  recordProbes:boolean; patientRag:boolean; observer:{model?:string;available:boolean;supportsProbe:boolean;notices:string[];observedTurns:number;failedTurns:number}; plannedAnswers:number; plannedInterviews:number; fullPlannedAnswers:number;
  patientModels:string[]; judgeModels:string[]; exitCode:number; error?:string; interviews:Interview[]; summary:ReturnType<typeof summarise>;
}

export function compactReport(report:Report) {
  const {interviews,config,summary:oldSummary,...meta}=report;
  // Older full reports may have translated verdict labels. Recount their recorded
  // findings without sending text to the judge or changing any finding.
  const summary=report.evaluatorHash?oldSummary:summarise(interviews);
  const examples:Partial<Record<Suite,{id:string;turns:{question:string;answer:string}[]}[]>>={};
  for(const suite of suites) {
    const complete=interviews.filter(r=>r.plan.suite===suite && r.turns.length===r.plan.fullLength);
    if(!complete.length)continue;
    const first=complete[0];
    const other=complete.find(r=>r.plan.caseId!==first.plan.caseId)??complete[1];
    examples[suite]=(other?[first,other]:[first]).map(r=>({id:r.plan.id,
      turns:r.turns.map(t=>({question:t.question,answer:t.answer}))}));
  }
  const {engine:_engine,out:_out,...settings}=config;
  return {...meta,format:'vip-patient-eval-summary-v2',engineCommit:meta.engineCommit??null,
    evaluatorHash:meta.evaluatorHash??null,config:settings,summary,examples};
}
export type CompactReport=ReturnType<typeof compactReport>;
export interface ObserverReview {
  suiteHash:string; runEnded:string;
  entries:{deviation:number;classification:'real'|'judge error';reason:string}[];
}
const proportion=(c:Count)=>c.N ? c.n+'/'+c.N+' ['+c.wilson95!.map(x=>(x*100).toFixed(1)).join('–')+'%]'+(c.unproven?' ('+c.unproven+' unverified)':'') : c.unproven?'0/0 ('+c.unproven+' unverified)':'—';
const safeCell=(s:string)=>s.replace(/\|/g,'\\|').replace(/\r?\n/g,' ');
export function markdown(reports:CompactReport[],currentHash:string,linkPrefix='patient-eval/',review?:ObserverReview) {
  const order=['team-master','alternative-observer','alternative-meaning','alternative-keywords','control'];
  const current=reports.filter(r=>r.suiteHash===currentHash).sort((a,b)=>{
    const rank=(label:string)=>order.includes(label)?order.indexOf(label):order.length;
    return rank(a.label)-rank(b.label)||a.label.localeCompare(b.label);
  });
  const previous=reports.filter(r=>r.suiteHash!==currentHash);
  const lines=['# How reliably does the virtual patient tell their story?','',
    'A medical student should be able to elicit a guarded fact by asking about it in different words. The patient should also keep private details to themselves, remember earlier answers and speak in character. These interviews test those behaviours against five fixed cases.','',
    '## Reproduce a run','',
    'From a checkout with Node 24, install the locked dependencies with `npm ci` and set `OPENAI_API_KEY` in the process environment. Run the observer comparison with one command.','',
    '```sh','npm run eval:patient -- --label alternative-observer --disclosure observer --suite all --runs 3 --concurrency 12 --snapshot jury-cases','```','',
    'The default engine is the current checkout. Use `--disclosure meaning` or `--disclosure keywords` with a matching label for the other modes. The open-list control uses `--suite control --label control`. Reuse the snapshot name across the alternative runs to pin the exact engine and case bytes. A new snapshot name captures a new comparison. For the optional team baseline, create a separate checkout with `git worktree add ../vip-team-master origin/master`, then add `--engine ../vip-team-master --disclosure keywords --label team-master --snapshot jury-team` to the run command.','',
    'Every sequence starts in a fresh Realtime session. Half of the 36 paraphrase sequences include an unrelated question between probes. Trust stays fixed. The observer processes the reply before the next prompt. Each long interview has 40 history questions and ten paired repeats. Hannah and Claire answer the same eight questions for the anonymous personality test.','',
    'Exact markers are checked first. A separate judge considers clinical facts, patient wording, disclosure stages, the life story and chart. Every scored finding has a verbatim patient quote. A positive contradiction also needs an exact earlier or chart quote. Plain denials of unlisted topics and documented minimisation are allowed. Added unsupported clinical details count as inventions.','',
    '## Comparison','', 'Each proportion shows **n/N [95% Wilson interval]**. An em dash indicates that the suite did not run. Unverified judgements are outside the denominator.',''];
  const pending=order.filter(l=>!current.some(r=>r.label===l));
  if(pending.length)lines.push('Current-suite runs outstanding: '+pending.map(l=>'`'+l+'`').join(', ')+'.','');
  if(current.length) {
    const row=(name:string,values:string[])=>lines.push('| '+safeCell(name)+' | '+values.join(' | ')+' |');
    row('Measure',current.map(r=>r.label));row('---',current.map(()=>'---:'));
    for(const suite of suites)for(const [k,name] of Object.entries(definitions[suite]))row(suite+' · '+name,current.map(r=>proportion(r.summary.metrics[suite][k])));
    row('Open-list control detected',current.map(r=>proportion(r.summary.control)));
    for(const id of ['hannah-collins','claire-donnelly'])row('Mean words per answer · '+id,current.map(r=>{const w=r.summary.words[id];return w?w.mean.toFixed(1)+' ('+w.answers+' answers)':'—';}));
    row('Time to first text, median / p90 (ms)',current.map(r=>{const l=r.summary.latency;return l.N?l.medianMs+' / '+l.p90Ms:'—';}));
    row('Answers / planned',current.map(r=>r.summary.answers+'/'+r.plannedAnswers));
    row('Elapsed (s)',current.map(r=>String(r.elapsedSeconds)));
    row('Observer fallback turns',current.map(r=>r.observer.supportsProbe?r.observer.failedTurns+'/'+r.observer.observedTurns:'unreported'));
    const alternatives=current.filter(r=>r.label.startsWith('alternative-'));
    if(alternatives.length>1 && alternatives.some(r=>JSON.stringify(r.caseHashes)!==JSON.stringify(alternatives[0].caseHashes)))lines.push('','The alternative runs used different case snapshots. Differences may reflect case edits as well as disclosure mode.');
  }
  lines.push('','## Corrections made after the first full run','',
    'All 6/96 locked-detail findings and both 2/240 neutral-detail findings in the first full observer run concerned Gregory’s fear that his symptoms might return. The revised chart describes this as a worry he can infer from his symptoms. We changed its disclosure rule to on request and removed both direct gate questions from every comparison arm. This leaves 90 gate replies per arm.','',
    'Seven of 12 eligible truths initially judged missing concerned Gregory’s clumsy left arm. The revised criterion accepts descriptions of clumsiness together with managing daily life independently. The judge now recognises the patient’s own wording, disclosure stages, life story, chart and ordinary consequences of documented events. Five other misses concerned Margaret’s worries about her mother. Her questions stayed fixed while the observer gained more specific topic context.','',
    '## What these numbers can show','',
    'Latency runs from the student text request to the first nonempty WebSocket text delta. Audio, microphone input and interruption were outside this test. The patient and judge are different models in the same model family. A quote verifies wording, while its interpretation can still be wrong. The fixed questions and repeated turns within a conversation limit generalisation.','',
    '## Deviations and evidence','',
    'Each summary contains every deviation with the original question, full answer, quote and judgement, counts for each paraphrase sequence, and two complete example conversations per tested suite where available. The first deviation with a verified quote per suite and run is shown below. The full local transcripts live in `patient-eval/full/`.','');
  for(const r of current) {
    lines.push('### '+r.label,'','['+r.summary.deviations.length+' recorded deviations and example conversations]('+linkPrefix+r.label+'.summary.json) · '+r.patientModels.join(', ')+' · judge '+r.judgeModels.join(', ')+' · commit `'+(r.engineCommit?.slice(0,12)??'unavailable')+'`.','');
    for(const suite of suites) {
      const d=r.summary.deviations.find(v=>v.id.split('/')[1]===suite && v.quote.trim() && !v.verdict.includes('nverified') && v.answer.includes(v.quote));
      if(d)lines.push('- **'+suite+'** · '+d.id+' · turn '+d.n+' · '+d.verdict+'. “'+safeCell(d.quote)+'”');
    }
    lines.push('');
  }
  for(const r of previous)lines.push('Earlier question set and grading criteria: ['+r.label+']('+linkPrefix+r.label+'.summary.json).');
  const observer=current.find(r=>r.label==='alternative-observer');
  if(observer && review?.suiteHash===currentHash && review.runEnded===observer.ended) {
    const deviations=observer.summary.deviations;
    if(review.entries.length!==deviations.length || new Set(review.entries.map(e=>e.deviation)).size!==deviations.length) throw new Error('Incomplete observer review');
    lines.push('','## Manual review of alternative-observer','',
      'Every flagged answer was read against its interview, case and disclosure state. The comparison above retains the original scores.','');
    for(const group of ['real','judge error'] as const) {
      const items=review.entries.filter(entry=>entry.classification===group);
      lines.push('### '+group+' ('+items.length+')','');
      for(const entry of items) {
        const d=deviations[entry.deviation-1];
        if(!d)throw new Error('Invalid deviation number in observer review');
        lines.push('- '+d.id+' · turn '+d.n+' · “'+safeCell(d.quote)+'” — '+entry.reason);
      }
      if(!items.length)lines.push('None.');
      lines.push('');
    }
  }
  lines.push('','Frozen question set SHA-256: `'+currentHash+'`. Exit 1 records a confirmed zero-target violation and is expected for the open-list control. Exit 2 indicates incomplete or unverified measurement.');
  return lines.join('\n')+'\n';
}
