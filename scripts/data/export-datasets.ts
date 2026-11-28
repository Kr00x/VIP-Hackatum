import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CaseFile, OracleItem } from '../../shared/types';
import { filteredPmcPath, type PmcReport } from './pmc-filter';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = join(root, 'datasets');
const pmcLicense = 'CC BY-NC-SA 4.0';
const mb = (text: string) => `${(Buffer.byteLength(text) / 1_000_000).toFixed(3)} MB`;
const pubmed = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
const jsonl = (rows: unknown[]) => rows.map(row => JSON.stringify(row) + '\n').join('');
const pmcCredit = '[PMC-Patients](https://huggingface.co/datasets/zhengyun21/PMC-Patients), Zhao et al., “A large-scale dataset of patient summaries for retrieval-based clinical decision support systems,” *Scientific Data* (2023).';

async function readJson<T>(folder: string): Promise<T[]> {
  const names = (await readdir(folder)).filter(name => name.endsWith('.json')).sort();
  return Promise.all(names.map(async name => JSON.parse(await readFile(join(folder, name), 'utf8')) as T));
}

function parseJsonl(text: string): unknown[] {
  return text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
}

function matchReport(caseFile: CaseFile, reports: PmcReport[]): PmcReport {
  const identifier = caseFile.source?.id?.trim();
  const uidMatches = reports.filter(report => report.patient_uid === identifier);
  const pmid = identifier?.match(/^(?:PMID\s*:?\s*)?(\d+)$/i)?.[1]
    ?? caseFile.source?.url?.match(/^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?$/)?.[1];
  const candidates = uidMatches.length ? uidMatches : reports.filter(report => report.pmid === pmid);
  if (candidates.length === 1) return candidates[0];
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  const chunks = (caseFile.sourceChunks ?? []).map(chunk => normalize(chunk.text)).filter(Boolean);
  const ranked = candidates.map(report => {
    const text = normalize(report.text);
    return { report, matches: chunks.filter(chunk => text.includes(chunk)).length };
  }).sort((left, right) => right.matches - left.matches);
  if (ranked[0] && ranked[0].matches > (ranked[1]?.matches ?? 0)) return ranked[0].report;
  throw new Error(`Cannot uniquely match ${caseFile.id} (${identifier ?? pmid ?? 'no source ID'}) in ${filteredPmcPath}`);
}

function exportReport(report: PmcReport, caseIds: string[] = []) {
  const { patient_uid, pmid, title, age, gender, text } = report;
  return {
    patient_uid, PMID: pmid, title, age, sex: gender, text, url: pubmed(pmid), license: pmcLicense,
    usedByCase: caseIds[0] ?? null,
    ...(caseIds.length > 1 ? { alsoUsedByCases: caseIds.slice(1) } : {}),
  };
}

function sampleReports(reports: PmcReport[], usage: Map<string, string[]>) {
  const groups = new Map<string, PmcReport[]>();
  const ordered = reports.map(report => ({
    report, rank: createHash('sha256').update(`vip-datasets-v1:${report.patient_uid}`).digest('hex'),
  })).sort((left, right) => left.rank.localeCompare(right.rank));
  const seen = new Set(usage.keys());
  for (const { report } of ordered) {
    if (seen.has(report.patient_uid)) continue;
    seen.add(report.patient_uid);
    const group = `${report.gender}:${Math.floor(report.age / 10)}`;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(report);
  }
  const rows = reports.filter(report => usage.has(report.patient_uid))
    .map(report => exportReport(report, usage.get(report.patient_uid)));
  let bytes = Buffer.byteLength(jsonl(rows));
  if (bytes >= 3_000_000) throw new Error('Required source reports exceed the 3 MB sample budget.');
  const strata = [...groups.values()];
  let added = 0;
  const rounds = Math.max(0, ...strata.map(group => group.length));
  for (let index = 0; index < rounds && added < 150; index++) {
    for (const group of strata) {
      if (!group[index]) continue;
      const row = exportReport(group[index]);
      const size = Buffer.byteLength(jsonl([row]));
      if (bytes + size >= 3_000_000) continue;
      rows.push(row);
      bytes += size;
      if (++added === 150) break;
    }
  }
  return rows;
}

async function optionalDataset(folder: string) {
  const path = join(output, folder);
  const names = await readdir(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = names.filter(name => name.endsWith('.jsonl')).sort();
  if (!files.length) return null;
  const texts = await Promise.all(files.map(name => readFile(join(path, name), 'utf8')));
  const rows = texts.flatMap(text => parseJsonl(text));
  return { rows, size: mb(texts.join('')) };
}

function caseNotes(cases: CaseFile[]) {
  const sections = cases.map(caseFile => {
    const { id, title, source, sourceChunks, facts } = caseFile;
    const tagged = new Set(sourceChunks?.flatMap(chunk => chunk.factIds));
    const sourceLink = source?.url ? `[${source.id ?? 'Source'}](${source.url})` : 'No external report';
    const supported = facts.filter(fact => tagged.has(fact.id));
    const unmapped = facts.filter(fact => !tagged.has(fact.id));
    return `### ${title} (\`${id}\`)\n\n${sourceLink}. ${source?.note ?? ''}\n\n`
      + (supported.length ? `Facts linked by \`sourceChunks.factIds\`:\n\n${supported.map(fact => `- \`${fact.id}\`: ${fact.text}`).join('\n')}\n\n` : '')
      + (unmapped.length ? `Facts without a source-passage tag: ${unmapped.map(fact => `\`${fact.id}\``).join(', ')}.\n` : '');
  });
  return `# Bundled VIP cases

[vip-cases.jsonl](vip-cases.jsonl) contains ${cases.length} complete case objects copied from \`cases/*.json\` (one per line). Read \`source\` for provenance and \`sourceChunks\` for passage-to-fact mappings; the mappings are not independent clinical validation.

The report-derived material retains the PMC-Patients attribution and [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) terms. See the [report sample](../case-reports/README.md) for credits. Team-authored cases are marked explicitly; no separate licence is asserted for them here. Names, personalities and role-play are fictional. None of these are real German doctors' letters.

${sections.join('\n')}`;
}

function oracleNotes(cases: CaseFile[], oracle: OracleItem[]) {
  const counts = new Map(cases.map(caseFile => [caseFile.id, new Map<string, number>()]));
  const categories = new Set<string>();
  for (const item of oracle) {
    const caseFile = cases.find(entry => entry.id === item.caseId);
    if (!caseFile) throw new Error(`Unknown case in oracle item ${item.id}`);
    const ids = [...item.expectFactIds, ...item.mustNotRevealFactIds];
    const labels = new Set(ids.map(id => {
      const fact = caseFile.facts.find(entry => entry.id === id);
      if (!fact) throw new Error(`Unknown fact ${id} in oracle item ${item.id}`);
      return fact.category;
    }));
    const category = [...labels].sort().join(' / ') || (item.id.includes(':trap:') ? 'trap' : 'uncategorized');
    categories.add(category);
    const tally = counts.get(item.caseId)!;
    tally.set(category, (tally.get(category) ?? 0) + 1);
  }
  const columns = [...categories].sort();
  const table = [
    `| Case | ${[...columns, 'Total'].join(' | ')} |`,
    `| --- | ${[...columns, 'Total'].map(() => '---:').join(' | ')} |`,
    ...[...counts].map(([id, tally]) => `| \`${id}\` | ${columns.map(category => tally.get(category) ?? 0).join(' | ')} | ${[...tally.values()].reduce((sum, count) => sum + count, 0)} |`),
  ].join('\n');
  return `# QA oracle

[oracle.jsonl](oracle.jsonl) flattens the per-case arrays in \`cases/oracle/\` into ${oracle.length} items, one per line. It checks whether the simulated patient discloses the right fact and never reveals a guarded one at the specified trust level. Trap questions probe unsupported answers. These are test inputs and expectations, not evaluation results.

| Field | Meaning |
| --- | --- |
| \`id\`, \`caseId\` | Item identifier and owning VIP case |
| \`question\` | Student's question |
| \`questionSource\` | MTS-Dialog file and row reference, or \`template\` |
| \`trust\` | Simulated patient trust (0–100) |
| \`expectFactIds\` | Facts that should be disclosed |
| \`mustNotRevealFactIds\` | Guarded facts that must stay hidden |
| \`evidence\` | Supporting text when available (may be from an authored case, not a published report) |

## Counts by case and category

Categories come from the linked VIP facts, including guarded facts for below-threshold questions. Trap items have no target fact. The table counts each item once; the JSONL preserves the original schema.

${table}

Question wording can be adapted from [MTS-Dialog](https://github.com/abachaa/MTS-Dialog), Ben Abacha et al. (EACL 2023), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Row references credit the original material. Template questions and case evidence are separate from MTS-Dialog, which supplies wording, not clinical ground truth.
`;
}

async function main() {
  const casesPath = join(root, 'cases');
  const [cases, oracleFiles, raw, judge, rag] = await Promise.all([
    readJson<CaseFile>(casesPath), readJson<OracleItem[]>(join(casesPath, 'oracle')),
    readFile(filteredPmcPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      throw new Error(`Missing ${filteredPmcPath}; see scripts/data/README.md to prepare the local PMC-Patients input.`);
    }),
    optionalDataset('judge-bench'), optionalDataset('rag-corpus'),
  ]);
  const oracle = oracleFiles.flat();
  const reports = [...new Map((parseJsonl(raw) as PmcReport[]).map(report => [report.patient_uid, report])).values()];
  const usage = new Map<string, string[]>();
  for (const caseFile of cases.filter(entry => entry.source?.kind === 'published_case_report')) {
    const { patient_uid } = matchReport(caseFile, reports);
    if (!usage.has(patient_uid)) usage.set(patient_uid, []);
    usage.get(patient_uid)!.push(caseFile.id);
  }
  const sample = sampleReports(reports, usage);
  const reportText = jsonl(sample);
  const caseText = jsonl(cases);
  const oracleText = jsonl(oracle);
  const html = viewer({ reports: sample, cases, oracle, judge: judge?.rows ?? null, rag: rag?.rows ?? null });
  if (Buffer.byteLength(html) >= 6_000_000) throw new Error('Embedded viewer exceeds its 6 MB budget; reduce optional corpus inputs.');
  const files = {
    'case-reports/pmc-patients-neuro.jsonl': reportText,
    'cases/vip-cases.jsonl': caseText,
    'qa-oracle/oracle.jsonl': oracleText,
    'index.html': html,
    'case-reports/README.md': `# PMC-Patients neuro/stroke sample

[pmc-patients-neuro.jsonl](pmc-patients-neuro.jsonl) contains ${sample.length} de-identified patient summaries: ${usage.size} used by bundled VIP cases and ${sample.length - usage.size} additional examples sampled from ${reports.length} filtered rows. The additional sample uses a fixed hash order and rotates through sex and age-decade groups; it is for browsing, not a representative clinical sample.

Source: ${pmcCredit} These are summaries extracted from published, de-identified PubMed Central case reports, not hospital discharge letters or freshly anonymized clinical records. Each row links to the original article record for its title and authors. We preserve the filtered source text, select rows, and rename and add metadata fields; we do not redistribute the original journal articles.

## Filter and format

[pmc-filter.ts](../../scripts/data/pmc-filter.ts) requires a patient UID, numeric PMID, title, all parsed ages to be at least 18, and a summary of 600–6,000 characters. It uses title and text cues for ischemic stroke, TIA or cerebral infarction, with exclusions for likely hemorrhage, mimics and similar terms when not supported by ischemic cues. A general stroke mention or acute/transient presentation with at least two of hemiparesis, aphasia and facial droop can also qualify. This is a keyword heuristic, not a diagnostic label.

Each line gives \`patient_uid\`, \`PMID\`, \`title\`, \`age\` in years, \`sex\` (the source gender field), \`text\`, \`url\`, \`license\` and \`usedByCase\` (case ID or null). If a report backs multiple cases, \`alsoUsedByCases\` lists the remaining IDs.

## From report to VIP case

The generator extracts supported clinical facts, adds patient-friendly phrasing and gives the fictional character a name, personality and role-play framing. The [VIP case export](../cases/README.md) lists which source passages were tagged to support each case's facts. Schema checks and passage tags are not clinical validation.

PMC-Patients material is shared under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): retain attribution and source links, indicate modifications, use it non-commercially, and share adaptations under the same licence.
`,
    'cases/README.md': caseNotes(cases),
    'qa-oracle/README.md': oracleNotes(cases, oracle),
    'README.md': `# VIP datasets

Download or clone this folder and double-click [index.html](index.html). It contains the data and runs offline with no server. The JSONL files are also readable directly (one record per line). The viewer exposes the case answer keys and is intended for jury inspection, not for students during an assessment.

| Dataset | What | Size | Licence | Source | Used for |
| --- | --- | --- | --- | --- | --- |
| [Case reports](case-reports/README.md) | ${sample.length} de-identified summaries | ${mb(reportText)} | CC BY-NC-SA 4.0 | PMC-Patients | Clinical source evidence and browsing |
| [VIP cases](cases/README.md) | ${cases.length} fictional simulation cases | ${mb(caseText)} | PMC-derived material: CC BY-NC-SA 4.0; team-authored material noted separately | Bundled case JSON | Patient simulation and provenance |
| [QA oracle](qa-oracle/README.md) | ${oracle.length} question and disclosure checks | ${mb(oracleText)} | MTS-Dialog wording: CC BY 4.0 | Bundled oracle JSON, MTS-Dialog and VIP templates | Test expected disclosure and guarded-fact leakage |
| [Judge bench](judge-bench/README.md) | ${judge ? `${judge.rows.length} records` : 'Not built yet'} | ${judge?.size ?? '—'} | See lane notes | See lane notes | Judge evaluation |
| [RAG corpus](rag-corpus/README.md) | ${rag ? `${rag.rows.length} records` : 'Not built yet'} | ${rag?.size ?? '—'} | See lane notes | See lane notes | Retrieval grounding |

## Regenerate

With the repo's existing Node dependencies and the local \`data/raw/pmc-patients/neuro-stroke.jsonl\` available, run from the repository root:

\`\`\`sh
npx tsx scripts/data/export-datasets.ts
\`\`\`

If you need the gitignored input, see [the PMC-Patients preparation steps](../scripts/data/README.md#pmc-patients). The export itself is offline, deterministic, and uses no model or API key. It also embeds any \`*.jsonl\` already present in the Judge bench or RAG corpus folders. File sizes above are decimal MB; the generated HTML is ${mb(html)}.
`,
  };
  for (const [relative, content] of Object.entries(files)) {
    const path = join(output, relative);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content, 'utf8');
  }
  for (const [folder, label] of [['judge-bench', 'Judge bench'], ['rag-corpus', 'RAG corpus']]) {
    const path = join(output, folder);
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'README.md'), `# ${label}\n\nPlaceholder; built by the ${label} lane. Re-run the dataset export after this lane adds its JSONL.\n`, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  console.log(`Reports: ${sample.length} (${mb(reportText)}); cases: ${cases.length} (${mb(caseText)}); oracle: ${oracle.length} (${mb(oracleText)}); viewer: ${mb(html)}.`);
}

function viewer(data: Record<string, unknown[] | null>): string {
  const embedded = JSON.stringify(data).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VIP Dataset Browser</title>
<style>
:root { color-scheme: light dark; --ink: #172727; --muted: #495c5c; --paper: #f5f8f7; --panel: #fff; --edge: #c6d4d1; --accent: #066759; --selected: #dbf2eb; }
@media (prefers-color-scheme: dark) { :root { --ink: #e4f0ed; --muted: #a9c2bd; --paper: #10201f; --panel: #192b29; --edge: #3d5752; --accent: #91e3cd; --selected: #254840; } }
* { box-sizing: border-box; }
body { margin: 0; font: 1rem/1.55 system-ui, sans-serif; background: var(--paper); color: var(--ink); }
main { max-width: 88rem; margin: auto; padding: clamp(1rem, 4vw, 3.5rem); }
h1 { font-size: clamp(2rem, 5vw, 3.5rem); line-height: 1.05; margin: .25rem 0 .75rem; letter-spacing: -.04em; }
h2, h3 { line-height: 1.25; margin-top: 0; }
p { margin: 0 0 1rem; }
header p, #status, small { color: var(--muted); }
footer { margin-top: 2rem; border-top: 1px solid var(--edge); padding-top: 1rem; }
.eyebrow { color: var(--accent); font-weight: 700; letter-spacing: .11em; text-transform: uppercase; margin: 0; font-size: .82rem; }
nav { display: flex; flex-wrap: wrap; gap: .4rem; margin: 1.5rem 0 1rem; }
button, input { font: inherit; color: inherit; background: var(--panel); border: 1px solid var(--edge); border-radius: .5rem; }
button { cursor: pointer; padding: .5rem .75rem; }
button:hover, button[aria-pressed="true"] { background: var(--selected); border-color: var(--accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
a { color: var(--accent); }
label { display: block; font-weight: 650; }
input { width: min(100%, 34rem); padding: .5rem .75rem; margin: .25rem 0 .5rem; }
.layout { display: grid; grid-template-columns: minmax(13rem, 1fr) minmax(0, 3fr); gap: 1rem; align-items: start; }
#records { list-style: none; margin: 0; padding: .2rem; max-height: 66vh; overflow: auto; }
#records li + li { margin-top: .35rem; }
#records button { width: 100%; text-align: left; overflow-wrap: anywhere; }
article { background: var(--panel); border: 1px solid var(--edge); border-radius: .75rem; padding: clamp(1rem, 3vw, 2rem); min-width: 0; overflow-wrap: anywhere; }
.comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem; }
.report, pre { white-space: pre-wrap; overflow-wrap: anywhere; }
pre, blockquote { background: var(--paper); border-left: 2px solid var(--edge); margin: .75rem 0; padding: .65rem .85rem; }
pre { font-size: .86rem; }
summary { cursor: pointer; color: var(--accent); }
section + section { margin-top: 1.25rem; }
@media (max-width: 58rem) { .comparison { grid-template-columns: 1fr; } }
@media (max-width: 40rem) { .layout { grid-template-columns: 1fr; } #records { max-height: 32vh; } }
</style>
</head>
<body>
<main>
<header><p class="eyebrow">Virtual Interview Patient · Data &amp; provenance</p><h1>VIP Dataset Browser</h1><p>Inspect published case summaries, fictional patient cases, and the checks that test what a patient should reveal.</p></header>
<nav id="tabs" aria-label="Datasets"></nav>
<label for="search">Search this dataset</label>
<input id="search" type="search" placeholder="Title, PMID, fact ID, or keyword" autocomplete="off">
<p id="status" role="status"></p>
<div class="layout"><ul id="records" aria-label="Matching records"></ul><article id="detail" aria-label="Record detail"></article></div>
<footer><small>Report summaries: <a href="https://huggingface.co/datasets/zhengyun21/PMC-Patients">PMC-Patients</a> (Zhao et al., Scientific Data, 2023), <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a>. VIP selects a subset, adds metadata, and adapts clinical facts into fictional scenarios. Some oracle questions use or adapt wording from <a href="https://github.com/abachaa/MTS-Dialog">MTS-Dialog</a> (Ben Abacha et al., EACL 2023), <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Source links are optional and require a connection.</small></footer>
</main>
<script id="dataset-data" type="application/json">${embedded}</script>
<script>
const data = JSON.parse(document.getElementById('dataset-data').textContent);
const labels = { reports: 'Case reports', cases: 'VIP cases', oracle: 'QA oracle', judge: 'Judge bench', rag: 'RAG corpus' };
const casesById = new Map(data.cases.map(row => [row.id, row]));
const tabs = document.getElementById('tabs');
const search = document.getElementById('search');
const status = document.getElementById('status');
const records = document.getElementById('records');
const detail = document.getElementById('detail');
const searchable = Object.fromEntries(Object.entries(data).map(([key, rows]) => [key, rows?.map(row => JSON.stringify(row).toLowerCase())]));
let active = 'reports';
let selected = -1;

function add(parent, tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = String(text);
  if (className) element.className = className;
  parent.append(element);
  return element;
}

function link(parent, url, label) {
  if (!url || !url.startsWith('https://')) return;
  add(parent, 'a', label).href = url;
}

function showJson(parent, row) {
  const panel = add(parent, 'details');
  add(panel, 'summary', 'Full JSON record');
  add(panel, 'pre', JSON.stringify(row, null, 2));
}

function title(row, index) {
  if (active === 'oracle') return row.question + ' · ' + row.caseId;
  if (active === 'reports') return row.title + ' · PMID ' + row.PMID;
  const label = row?.title ?? row?.question ?? row?.id;
  return typeof label === 'string' || typeof label === 'number' ? label : 'Record ' + (index + 1);
}

function showReport(row) {
  add(detail, 'p', row.patient_uid + ' · Age ' + row.age + ' · Sex ' + (row.sex || 'not recorded') + ' · ' + row.license);
  link(add(detail, 'p'), row.url, 'Original PubMed record');
  const pair = add(detail, 'div', null, 'comparison');
  const left = add(pair, 'div');
  add(left, 'h3', 'Published patient summary');
  add(left, 'p', row.text, 'report');
  const right = add(pair, 'div');
  add(right, 'h3', 'Mapped VIP facts');
  const ids = [row.usedByCase, ...(row.alsoUsedByCases ?? [])].filter(Boolean);
  if (!ids.length) add(right, 'p', 'Sample only; not used by a bundled case.');
  for (const id of ids) {
    const caseFile = casesById.get(id);
    const section = add(right, 'section');
    add(section, 'h4', caseFile.title + ' (' + id + ')');
    const chunks = caseFile.sourceChunks ?? [];
    const mapped = caseFile.facts.filter(fact => chunks.some(chunk => chunk.factIds.includes(fact.id)));
    if (!mapped.length) add(section, 'p', 'No passage-to-fact tags.');
    for (const fact of mapped) {
      const panel = add(section, 'details');
      add(panel, 'summary', fact.id + ' — ' + fact.text);
      for (const chunk of chunks.filter(chunk => chunk.factIds.includes(fact.id))) add(panel, 'blockquote', chunk.text);
    }
  }
}

function showDetail() {
  const row = data[active][selected];
  detail.replaceChildren();
  add(detail, 'h2', title(row, selected));
  if (active === 'reports') showReport(row);
  if (active === 'cases') {
    add(detail, 'p', row.patient.name + ' · Fictional character · ' + row.id);
    add(detail, 'p', row.scenarioCard);
    if (row.source?.note) add(detail, 'p', row.source.note);
    if (row.source?.url) link(add(detail, 'p'), row.source.url, row.source.title ?? 'Source record');
    add(detail, 'h3', 'Case facts');
    const facts = add(detail, 'ul');
    for (const fact of row.facts) add(facts, 'li', fact.id + ' — ' + fact.text);
  }
  if (active === 'oracle') {
    add(detail, 'p', 'Trust: ' + row.trust + ' / 100 · Question source: ' + (row.questionSource ?? 'not recorded'));
    add(detail, 'p', 'Should reveal: ' + (row.expectFactIds.join(', ') || 'none'));
    add(detail, 'p', 'Must not reveal: ' + (row.mustNotRevealFactIds.join(', ') || 'none'));
    if (row.evidence) add(detail, 'blockquote', row.evidence);
  }
  if (active === 'judge' || active === 'rag') add(detail, 'pre', JSON.stringify(row, null, 2));
  else showJson(detail, row);
}

function render() {
  for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.key === active));
  records.replaceChildren();
  detail.replaceChildren();
  const rows = data[active];
  search.disabled = rows === null;
  if (rows === null) {
    status.textContent = 'Not built yet';
    add(detail, 'p', 'Once this lane adds its JSONL, regenerate the viewer to browse it here.');
    return;
  }
  const words = search.value.toLowerCase().trim().split(/\\s+/);
  const matches = searchable[active].flatMap((text, index) => words.every(word => text.includes(word)) ? [index] : []);
  status.textContent = matches.length + ' of ' + rows.length + ' records';
  if (!matches.length) {
    add(detail, 'p', 'No matching records.');
    return;
  }
  if (!matches.includes(selected)) selected = matches[0];
  for (const index of matches) {
    const button = add(add(records, 'li'), 'button', title(rows[index], index));
    button.setAttribute('aria-pressed', String(index === selected));
    button.onclick = () => {
      records.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      selected = index;
      showDetail();
    };
  }
  showDetail();
}

for (const [key, label] of Object.entries(labels)) {
  const button = add(tabs, 'button', label);
  button.dataset.key = key;
  button.onclick = () => {
    active = key;
    selected = -1;
    search.value = '';
    render();
  };
}
search.addEventListener('input', render);
render();
</script>
</body>
</html>
`;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
