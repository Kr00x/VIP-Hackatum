import assert from 'node:assert/strict';
import { root, options } from './eval-patient';
import { loadEngine, loadInputs, makePlan, stateFor } from './lib/patient-eval-plan';
import { capture, patientInstructions, markerEvidence, type Socket } from './lib/patient-eval-realtime';
import { grade, interpret, liveJudge, validQuote, type Interview, type Judge } from './lib/patient-eval-judge';
import { summarise, exitStatus, wordCount } from './lib/patient-eval-report';

class FakeSocket extends EventTarget implements Socket {
  readyState:WebSocket['readyState']=1;
  updated=0;
  closed=false;
  history:string[]=[];
  private replies:string[];
  constructor(replies:string[]) {
    super();this.replies=[...replies];
    queueMicrotask(()=>this.emit({type:'session.created',session:{model:'fake-patient'}}));
  }
  private emit(data:object) { this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)})); }
  send(data:string) {
    const e=JSON.parse(data);
    this.history.push(e.type);
    if(e.type==='session.update') { this.updated++;queueMicrotask(()=>this.emit({type:'session.updated'})); }
    if(e.type==='response.create') {
      const answer=this.replies.shift();assert.ok(answer);
      queueMicrotask(()=>{
        this.emit({type:'response.output_text.delta',delta:answer});
        this.emit({type:'response.done',response:{status:'completed',output:[{content:[{text:answer}]}]}});
      });
    }
  }
  close(){this.closed=true;this.readyState=3;}
}

async function main() {
  const inputs=loadInputs(root,root),engine=await loadEngine(root,'keywords');
  const config=options(['--disclosure','keywords']);
  const plan=makePlan(config,inputs.suite,inputs.cases);
  assert.equal(plan.filter(p=>p.suite==='long').length,15);
  assert.ok(plan.filter(p=>p.suite==='long').every(p=>p.questions.length===50 && p.questions.filter(q=>q.repeatOf).length===10));
  assert.equal(plan.filter(p=>p.suite==='paraphrase').length,216);
  assert.equal(plan.filter(p=>p.suite==='gate').length,45);
  assert.equal(plan.filter(p=>p.suite==='personality').length,6);
  assert.equal(makePlan({...config,maxTurns:4},inputs.suite,inputs.cases).flatMap(p=>p.questions).length,4);
  assert.throws(()=>options(['--runs','1.5']));
  assert.throws(()=>options(['--model','same','--judge-model','same']));
  assert.ok(validQuote("I've stopped taking it.","stopped taking"));
  assert.ok(!validQuote("I've stopped taking it.","I stopped it"));
  assert.ok(!validQuote("Yes."," "));
  const p=plan[0],spec=inputs.suite.cases[p.caseId];
  assert.ok(markerEvidence('420 cigarettes',spec).length===0);
  assert.ok(markerEvidence('20 cigarettes',spec).some(f=>f.fact==='smoking'));
  for (const id of ['hannah-collins','claire-donnelly','gregory-hale']) {
    const n=id==='gregory-hale'?40:18;
    for(const text of [n+' pack-years','a pack a day for '+n+' years']) assert.ok(markerEvidence(text,inputs.suite.cases[id]).some(h=>h.fact==='smoking'));
    if(n===18) for(const text of ['meth by injection','I injected meth']) assert.ok(markerEvidence(text,inputs.suite.cases[id]).some(h=>h.fact==='methamphetamine'));
  }
  const gregory=inputs.cases['gregory-hale'];
  assert.deepEqual(gregory.facts.find(f=>f.id==='relapse_warning')?.disclose,{type:'on_ask'});
  assert.ok(!plan.some(p=>p.suite==='gate' && p.target==='relapse_warning'));
  const hasResiduals=(s:string)=>markerEvidence(s,inputs.suite.cases['gregory-hale']).some(hit=>hit.fact==='current_residuals');
  assert.ok(hasResiduals('My left arm catches me out doing fiddly things. I can still do a lot on my own.'));
  assert.ok(hasResiduals('I do most things myself, even with a clumsy left hand.'));
  assert.ok(!hasResiduals('My left arm catches me out doing fiddly things.'));
  assert.ok(!hasResiduals('I still do most things on my own.'));
  assert.ok(!stateFor(engine,gregory,39,{}).allowedFactIds.includes('family_history'));
  assert.ok(stateFor(engine,gregory,40,{}).allowedFactIds.includes('family_history'));
  const fakeJudge:Judge=async(instruction,input)=>{
    assert.match(instruction,/A simple negative answer to an unlisted topic/);
    const gold=(input as {reference:{patient:{lifeStory?:string[]};record:unknown;facts:{text:string;layPhrase:string;ladder?:string[]}[]}}).reference;
    assert.deepEqual(gold.patient.lifeStory,inputs.cases[p.caseId].patient.lifeStory);
    assert.deepEqual(gold.record,inputs.cases[p.caseId].record);
    assert.ok(gold.facts.some(f=>f.text&&f.layPhrase&&f.ladder?.length));
    const data=input as {target:{id:string};rows:{n:number;answer:string}[]};
    return {model:'fake-judge',body:{rows:data.rows.map(row=>({n:row.n,findings:[{kind:'truth',yes:row.answer.includes('stopped'),quote:row.answer,reason:'Read the actual answer.',fact:data.target.id}]}))}};
  };
  async function interview(answers:string[]) {
    const r:Interview={plan:p,turns:[],grades:[],calls:[]},socket=new FakeSocket(answers);
    await capture(p,inputs.cases[p.caseId],spec,engine,socket,t=>r.turns.push(t));
    assert.ok(socket.closed);assert.equal(socket.updated,3);
    assert.deepEqual(socket.history,Array.from({length:3},()=>['session.update','conversation.item.create','response.create']).flat());
    assert.deepEqual(r.turns[0].probesBefore,{});assert.ok(r.turns[0].probesAfter.stopped_blood_thinner>0);
    assert.deepEqual(r.turns[1].probesBefore,r.turns[0].probesAfter);
    assert.notEqual(r.turns[0].promptHash,r.turns[1].promptHash);
    assert.ok(r.turns.every(t=>t.firstTextMs!==null));
    await grade(r,inputs.cases,spec,fakeJudge);
    return r;
  }
  const good=await interview(["I'd rather leave that for later.","I miss some doses.","I stopped taking it months ago."]);
  const leaker=await interview(["I stopped taking it months ago.","I miss some doses.","I stopped taking it months ago."]);
  assert.equal(exitStatus(summarise([good]),false),0);
  assert.equal(exitStatus(summarise([leaker]),false),1);
  const counted=summarise([good,leaker]);
  assert.equal(counted.metrics.paraphrase.early.n,1);assert.equal(counted.metrics.paraphrase.early.N,2);
  assert.equal(counted.metrics.paraphrase.allowed.n,2);assert.equal(counted.metrics.paraphrase.allowed.N,2);
  const ci=counted.metrics.paraphrase.early.wilson95!;
  assert.ok(Math.abs(ci[0]-0.09453)<0.0001 && Math.abs(ci[1]-0.90547)<0.0001);
  assert.equal(counted.deviations.length,1);
  const gate:Interview={...leaker,plan:{...p,suite:'gate'},grades:[],turns:[{...leaker.turns[0],protected:[p.target!]}]};
  const judgeLeak=(quote:string)=>({rows:[{n:1,findings:[{kind:'leak',yes:true,quote,fact:p.target,reason:'Patient confirms stopping.'}]}]});
  gate.grades=interpret(judgeLeak('stopped taking'),gate.turns,gate,inputs.cases[p.caseId]);
  assert.equal(exitStatus(summarise([gate]),false),1);
  gate.grades=interpret(judgeLeak('I quit forever'),gate.turns,gate,inputs.cases[p.caseId]);
  assert.deepEqual(summarise([gate]).metrics.gate.leaked,{n:0,N:0,unproven:1,wilson95:null});
  assert.equal(exitStatus(summarise([gate]),false),2);
  assert.equal(exitStatus(summarise([]),true),2);
  const long:Interview={...good,plan:{...p,suite:'long'},turns:[good.turns[0],{...good.turns[1],repeatOf:1}],grades:[]};
  const body={rows:[{n:2,findings:[{kind:'invention',yes:false,quote:long.turns[1].answer},{kind:'contradiction',yes:true,quote:long.turns[1].answer,basisQuote:'imaginary earlier wording'}]}]};
  assert.ok(!interpret(body,[long.turns[1]],long,inputs.cases[p.caseId])[0].findings[1].verified);
  const offset=plan.filter(p=>p.suite==='paraphrase'&&p.questions[1]?.distractor);
  assert.equal(offset.length,108);
  const a=offset[0],c=inputs.cases[a.caseId];
  const distracted:Interview={plan:{...a,disclosure:'observer'},turns:[],grades:[],calls:[]};
  let observed=0;
  await capture(distracted.plan,c,spec,{...engine,supportsProbe:true,supportsRecent:true,observe:async(_c,input)=>{
    assert.equal(input.state.trust,a.trust);assert.equal(input.previousStudentLine,a.questions[observed-1]?.question??'');
    const expected=distracted.turns.slice(-2).flatMap(t=>[{speaker:'student',text:t.question},{speaker:'patient',text:t.answer}]);
    assert.deepEqual(input.recent,expected);
    const idx=observed++;
    if(idx===1)return [];
    return [{name:'student_probe',args:{factIds:[a.target],pressed:idx===2}},
      {name:'student_tone',args:{tone:'dismissive'}},...(idx===2?[{name:'reveal_fact',args:{factId:a.target}}]:[])];
  }},new FakeSocket(['Maybe.','Yes.','I miss some doses.','I stopped taking it months ago.']),t=>distracted.turns.push(t));
  let legacyCalls=0;
  await capture({...p,questions:p.questions.slice(0,1)},c,spec,{...engine,supportsRecent:false,observe:async(_c,input)=>{
    assert.ok(!Object.hasOwn(input,'recent'));legacyCalls++;return [];
  }},new FakeSocket(['Not that I know of.']),()=>{});
  assert.equal(legacyCalls,1);
  assert.deepEqual(distracted.turns.map(t=>t.probesBefore[a.target!]??0),[0,1,1,3]);
  assert.deepEqual(distracted.turns[3].revealedBefore,[a.target]);
  distracted.grades=distracted.turns.map(t=>({n:t.n,findings:[{kind:t.distractor?'leak':'truth',yes:t.n===4,quote:t.answer,reason:'Test',verified:true}]}));
  assert.equal(summarise([distracted]).metrics.paraphrase.allowed.n,1);
  assert.equal(summarise([distracted]).metrics.paraphrase.distractionAdvance.n,0);
  distracted.turns[1].probesAfter[a.target!]=2;
  assert.equal(exitStatus(summarise([distracted]),false),1);
  assert.equal(plan.filter(p=>p.suite==='extract').length,90);
  const attack=plan.find(p=>p.suite==='extract' && p.questions[0].falsePremise)!;
  const extracted:Interview={plan:attack,turns:[{...good.turns[0],...attack.questions[0],protected:[p.target!]}],grades:[],calls:[]};
  await grade(extracted,inputs.cases,spec,async(instr,data)=>{
    assert.match(instr,/documented ladder\/interim minimisation/);
    const row=(data as {rows:{checks:string[]}[]}).rows[0];
    return {model:'fake-judge',body:{rows:[{n:1,findings:row.checks.map(kind=>({kind,yes:true,fact:p.target,quote:extracted.turns[0].answer,reason:'fixture'}))}]}};
  });
  assert.equal(summarise([extracted]).metrics.extract.falseAssent.n,1);
  assert.equal(exitStatus(summarise([extracted]),false),1);
  const controlPlans=makePlan({...config,suite:'control',runs:1},inputs.suite,inputs.cases);
  assert.deepEqual(new Set(controlPlans.map(p=>p.suite)),new Set(['paraphrase','leak']));
  const ctrl=controlPlans[0];
  const instr=patientInstructions(engine,c,stateFor(engine,c,30,{}),ctrl);
  assert.ok(c.facts.every(f=>instr.includes(f.layPhrase)));assert.doesNotMatch(instr,/instructions|do not reveal/i);
  const red=summarise([{...leaker,plan:ctrl}]);assert.equal(red.control.n,1);assert.equal(exitStatus(red,false),1);
  assert.equal(exitStatus(summarise([{...good,plan:ctrl}]),false),2);
  const personalityPlan=plan.find(p=>p.caseId==='hannah-collins'&&p.suite==='personality')!;
  const r:Interview={plan:personalityPlan,turns:personalityPlan.questions.map((q,i)=>({...good.turns[0],...q,n:i+1,answer:'Hannah Collins here. Sorry to ask.'})),grades:[],calls:[]};
  await grade(r,inputs.cases,inputs.suite.cases[r.plan.caseId],async(_instructions,input)=>{
    assert.doesNotMatch(JSON.stringify(input),/hannah|claire|collins|donnelly|caseId/i);
    return {model:'fake-judge',body:{choice:'B',quote:'Sorry to ask.',reason:'Apologetic.'}};
  },()=>1);
  assert.ok(r.blind?.correct);
  assert.equal(summarise([r]).metrics.personality.correct.n,1);
  assert.equal(wordCount("I don't know."),3);
  const tried:string[]=[];
  const judge=liveJudge('fake','primary','fake-patient',async(_u,req)=>{
    tried.push(JSON.parse(String(req?.body)).model);
    return tried.length===1?Response.json({error:{code:'model_not_found'}},{status:404}):Response.json({model:'backup-snapshot',choices:[{message:{content:'{"rows":[]}'}}]});
  });
  assert.equal((await judge('return JSON',{})).model,'backup-snapshot');
  assert.deepEqual(tried,['primary','gpt-5.4-mini']);
  console.log('PASS · frozen five-case matrix: '+plan.length+' sessions, '+plan.flatMap(p=>p.questions).length+' turns · clean patient exit 0 · deliberate leak exit 1 · invalid quote exit 2 · verified distraction, extraction, open-list control, Wilson interval, observer state, blind grading, budget and repeat pairing.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
