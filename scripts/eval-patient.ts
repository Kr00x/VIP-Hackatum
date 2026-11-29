import {execFileSync} from 'node:child_process';
import { parseArgs } from 'node:util';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { hash, loadEngine, loadInputs, makePlan, stateFor, suites, type Config, type Mode, type Suite } from './lib/patient-eval-plan';
import { capture, liveSocket, patientInstructions } from './lib/patient-eval-realtime';
import { grade, liveJudge, type Interview } from './lib/patient-eval-judge';
import { exitStatus, compactReport, markdown, summarise, type CompactReport, type ObserverReview, type Report } from './lib/patient-eval-report';

export const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
function integer(raw:string|undefined,fallback:number,name:string,min=1,max=Number.MAX_SAFE_INTEGER) {
  const v=raw===undefined?fallback:Number(raw);
  if(raw?.trim()===''||!Number.isSafeInteger(v)||v<min||v>max) throw new Error('Invalid --'+name);
  return v;
}
export function options(args:string[]):Config {
  const keys=['engine','snapshot','label','suite','disclosure','runs','cases','trust','model','judge-model','concurrency','max-turns','out'] as const;
  const {values:v}=parseArgs({args,strict:true,options:Object.fromEntries(keys.map(k=>[k,{type:'string' as const}]))}) as {values:Record<string,string|undefined>};
  const suite=v.suite??'all',label=v.label??'marco-alternative';
  if(suite!=='all'&&suite!=='control'&&!suites.includes(suite as Suite)) throw new Error('Unknown suite '+suite);
  const engine=resolve(v.engine??root);
  const disclosure=v.disclosure??(label==='team-master'?'keywords':process.env.PATIENT_DISCLOSURE??'observer');
  if(!['keywords','meaning','observer'].includes(disclosure))throw new Error('Unknown disclosure mode '+disclosure);
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(label)) throw new Error('Invalid label');
  if(v.snapshot && !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(v.snapshot)) throw new Error('Invalid snapshot name');
  const model=v.model??'gpt-realtime-2.1',judgeModel=v['judge-model']??'gpt-6.1-terra';
  if(!model.trim()||!judgeModel.trim()||model===judgeModel) throw new Error('Select distinct patient and judge models');
  const cases=v.cases?.split(',').map(s=>s.trim())??['stroke-truck-driver','tia-teacher-anxious','hannah-collins','claire-donnelly','gregory-hale'];
  if(new Set(cases).size!==cases.length) throw new Error('Duplicate --cases entry');
  return {engine,snapshot:v.snapshot,disclosure:disclosure as Mode,label,suite:suite as Config['suite'],runs:integer(v.runs,3,'runs'),cases,
    model,judgeModel,trust:v.trust===undefined?undefined:integer(v.trust,0,'trust',0,100),concurrency:integer(v.concurrency,3,'concurrency'),
    maxTurns:v['max-turns']===undefined?undefined:integer(v['max-turns'],1,'max-turns'),out:resolve(v.out??join(root,'docs','patient-eval'))};
}
function atomic(path:string,body:string) {
  const tmp=path+'.'+process.pid+'.tmp';
  writeFileSync(tmp,body); renameSync(tmp,path);
}
function read<T>(path:string):T {return JSON.parse(readFileSync(path,'utf8')) as T;}
const engineFiles=['shared/patientPrompt.ts','shared/disclosure.ts','web/src/game/disclosure.ts'];
const evaluatorFiles=['eval-patient.ts',...['plan','realtime','judge','report'].map(s=>'lib/patient-eval-'+s+'.ts')];
function provenance(dir:string,paths:string[]) {
  const hashes:Record<string,string>={};
  function visit(file:string) {
    if(Object.hasOwn(hashes,file)||!existsSync(join(dir,file)))return;
    const bytes=readFileSync(join(dir,file));
    hashes[file]=hash(bytes);
    const imports=bytes.toString().matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g);
    for(const match of imports){
      const base=resolve(dir,dirname(file),match[1]);
      for(const candidate of [base+'.ts',join(base,'index.ts')])if(existsSync(candidate))visit(relative(dir,candidate).split(sep).join('/'));
    }
  }
  paths.forEach(visit);
  let engineCommit:string|null=null;
  let modifiedInputs:string[]=[];
  let uncommittedFiles:string[]=[];
  try {
    const git=(args:string[])=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
    engineCommit=git(['rev-parse','HEAD']);
    const dirty=git(['status','--porcelain','--',...Object.keys(hashes),'cases']);
    modifiedInputs=dirty?dirty.split(/\r?\n/):[];
    const status=git(['status','--porcelain','--untracked-files=all']);
    uncommittedFiles=status?status.split(/\r?\n/):[];
  } catch { /* Copies without Git still have exact source hashes. */ }
  return {engineCommit,modifiedInputs,uncommittedFiles,hashes};
}
interface Snapshot {
  origin:string; engineCommit:string|null; modifiedInputs:string[]; uncommittedFiles:string[];
  hashes:Record<string,string>; cases:Record<string,string>;
}
export function inputsForRun(config:Config) {
  const entries=[...engineFiles,'server/observe.ts','server/text.ts','package.json','docs/STANDARDS.md'];
  if(!config.snapshot)return {dir:config.engine,...provenance(config.engine,entries)};
  const dir=join(config.out,'full','inputs',config.snapshot);
  const manifest=join(dir,'manifest.json');
  if(!existsSync(manifest)) {
    const {engineCommit,modifiedInputs,uncommittedFiles,hashes}=provenance(config.engine,entries);
    const {caseHashes}=loadInputs(root,config.engine);
    // Publish only a complete snapshot. Separate processes cannot interleave copies.
    const staging=dir+'.'+process.pid+'.tmp';
    mkdirSync(staging,{recursive:true});
    const files={...hashes,...Object.fromEntries(Object.entries(caseHashes).map(([id,h])=>['cases/'+id+'.json',h]))};
    try {
      for(const [file,expected] of Object.entries(files)) {
        const bytes=readFileSync(join(config.engine,file));
        if(hash(bytes)!==expected)throw new Error('Source changed while freezing '+file);
        mkdirSync(dirname(join(staging,file)),{recursive:true});
        writeFileSync(join(staging,file),bytes);
      }
      const snapshot:Snapshot={origin:config.engine,engineCommit,modifiedInputs,uncommittedFiles,hashes,cases:caseHashes};
      writeFileSync(join(staging,'manifest.json'),JSON.stringify(snapshot));
      try {renameSync(staging,dir);}catch(e){if(!existsSync(manifest))throw e;}
    } finally {
      if(existsSync(staging))rmSync(staging,{recursive:true});
    }
  }
  const frozen=read<Snapshot>(manifest);
  if(frozen.origin!==config.engine)throw new Error('Snapshot name belongs to a different engine');
  const files={...frozen.hashes,...Object.fromEntries(Object.entries(frozen.cases).map(([id,h])=>['cases/'+id+'.json',h]))};
  for(const [file,expected] of Object.entries(files))if(hash(readFileSync(join(dir,file)))!==expected)throw new Error('Snapshot mismatch in '+file);
  return {dir,engineCommit:frozen.engineCommit,modifiedInputs:frozen.modifiedInputs,uncommittedFiles:frozen.uncommittedFiles,hashes:frozen.hashes};
}

export function writeOutputs(report:Report,out:string,currentHash:string,full=true) {
  const fullDir=join(out,'full');
  mkdirSync(fullDir,{recursive:true});
  if(full)atomic(join(fullDir,report.label+'.json'),JSON.stringify(report)+'\n');
  atomic(join(out,report.label+'.summary.json'),JSON.stringify(compactReport(report))+'\n');
  const summaries=readdirSync(out).filter(f=>f.endsWith('.summary.json')).map(f=>read<CompactReport>(join(out,f)));
  const standard=out===resolve(root,'docs','patient-eval');
  const reviewFile=join(out,'observer-review.json');
  const review=existsSync(reviewFile)?read<ObserverReview>(reviewFile):undefined;
  atomic(join(standard?dirname(out):out,'PATIENT-EVAL.md'),markdown(summaries,currentHash,standard?'patient-eval/':'',review));
}

export async function run(config:Config):Promise<Report> {
  const key=process.env.OPENAI_API_KEY;
  if(!key) throw new Error('OPENAI_API_KEY is missing');
  const {dir,engineCommit,modifiedInputs,uncommittedFiles,hashes}=inputsForRun(config);
  const engine=await loadEngine(dir,config.disclosure,key);
  const {cases,suite,suiteHash,caseHashes}=loadInputs(root,dir);
  const plan=makePlan(config,suite,cases);
  const evaluatorHash=hash(evaluatorFiles.map(f=>hash(readFileSync(join(root,'scripts',f)))).join(''));
  const instructionHashes=Object.fromEntries(Object.entries(cases).map(([id,c])=>[id,hash(patientInstructions(engine,c,stateFor(engine,c,c.trust.start,{}),{disclosure:config.disclosure,control:config.suite==='control'}))]));
  const fullDir=join(config.out,'full');
  mkdirSync(fullDir,{recursive:true});
  const checkpoint=join(fullDir,'.'+config.label+'.partial.json');
  const signature=hash(JSON.stringify({config,suiteHash,caseHashes,hashes,evaluatorHash,instructionHashes}));
  const saved=existsSync(checkpoint)?read<{signature:string;started:string;interviews:Interview[]}>(checkpoint):undefined;
  if(saved && saved.signature!==signature) throw new Error('Checkpoint differs from these settings or sources. Use a new label or move the old checkpoint aside.');
  const started=saved?.started??new Date().toISOString();
  const prior=new Map(saved?.interviews.map(r=>[r.plan.id,r]));
  const interviews:Interview[]=plan.map(p=>prior.get(p.id)??{plan:p,turns:[],grades:[],calls:[]});
  const persist=()=>atomic(checkpoint,JSON.stringify({signature,started,interviews}));
  const judge=liveJudge(key,config.judgeModel,config.model);
  const openSocket=()=>liveSocket(config.model,key);
  const plannedAnswers=plan.reduce((n,p)=>n+p.questions.length,0);
  let cursor=0,done=0,error:string|undefined;
  console.log(config.label+' · '+plan.length+' interviews · '+plannedAnswers+' patient answers · '+suiteHash);
  async function worker() {
    while(!error && cursor<interviews.length) {
      const r=interviews[cursor++],p=r.plan,spec=suite.cases[p.caseId];
      try {
        delete r.error;
        if(r.turns.length!==p.questions.length) {
          // A partial socket cannot represent one continuous interview. On resume start that interview anew.
          r.turns=[];r.grades=[];r.calls=[];delete r.blind;
          for(let attempt=0;attempt<3;attempt++) {
            try {await capture(p,cases[p.caseId],spec,engine,openSocket(),t=>r.turns.push(t));break;}
            catch(e) {if(r.turns.length || attempt===2) throw e; await sleep(1500*2**attempt);}
          }
          persist();
        }
        await grade(r,cases,spec,judge);
        persist();
        done++;
        if(done===1||done%10===0||done===plan.length) console.log(done+'/'+plan.length+' interviews · '+p.id);
      } catch(e) {
        r.error=e instanceof Error?e.message:'Evaluation failed';
        error=r.error;persist();
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(config.concurrency,plan.length)},worker));
  const summary=summarise(interviews);
  const ended=new Date().toISOString();
  const report:Report={format:'vip-patient-eval-v1',label:config.label,started,ended,elapsedSeconds:Math.round((Date.parse(ended)-Date.parse(started))/1000),
    config,suiteHash,caseHashes,instructionHashes,engineCommit,modifiedInputs,uncommittedFiles,evaluatorHash,observerRecent:engine.supportsRecent,engineFiles:hashes,recordProbes:typeof engine.recordProbes==='function',patientRag:process.env.PATIENT_RAG==='on',
    observer:{model:engine.observerModel,available:!!engine.observe,supportsProbe:engine.supportsProbe,notices:engine.notices,
      observedTurns:engine.observe?summary.answers:0,failedTurns:interviews.flatMap(r=>r.turns).filter(t=>t.observerError).length},
    plannedAnswers,plannedInterviews:plan.length,fullPlannedAnswers:makePlan({...config,maxTurns:undefined},suite,cases).reduce((n,p)=>n+p.questions.length,0),
    patientModels:[...new Set(interviews.flatMap(r=>r.turns.map(t=>t.model||config.model)))],judgeModels:[...new Set(interviews.flatMap(r=>r.calls.map(c=>c.model)))],
    exitCode:exitStatus(summary,!!error||done!==plan.length),error,interviews,summary};
  if(error){console.error('Interrupted measurement retained only in '+checkpoint+' · '+error);return report;}
  writeOutputs(report,config.out,suiteHash);
  if(!error && existsSync(checkpoint)) unlinkSync(checkpoint);
  console.log(JSON.stringify({label:config.label,answers:summary.answers,metrics:summary.metrics,latency:summary.latency,elapsedSeconds:report.elapsedSeconds,error,exit:report.exitCode}));
  return report;
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  run(options(process.argv.slice(2))).then(r=>{process.exitCode=r.exitCode;}).catch(e=>{console.error(e instanceof Error?e.message:'Patient evaluation failed');process.exitCode=2;});
}
