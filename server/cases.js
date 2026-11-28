// Case files live in /cases/*.json. See docs/CONTRACTS.md for the schema.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CASES_DIR = path.resolve(__dirname, '../cases');

export async function listCases() {
  const files = (await fsp.readdir(CASES_DIR)).filter(f => f.endsWith('.json'));
  const out = [];
  for (const f of files) {
    const c = JSON.parse(await fsp.readFile(path.join(CASES_DIR, f), 'utf8'));
    out.push({
      id: c.id,
      title: c.title,
      specialty: c.specialty,
      summary: c.scenario_card?.text || '',
      personas: (c.personas || []).map(p => ({ id: p.id, name: p.name, age: p.age, tagline: p.tagline }))
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

export async function loadCase(id) {
  if (!/^[a-z0-9_-]+$/i.test(id)) throw new Error('Invalid case id');
  const file = path.join(CASES_DIR, `${id}.json`);
  return JSON.parse(await fsp.readFile(file, 'utf8'));
}
