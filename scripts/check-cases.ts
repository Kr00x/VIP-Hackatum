import { readFile, readdir } from 'node:fs/promises';
import { validateCase } from '../shared/caseValidate';

const casesDir = new URL('../cases/', import.meta.url);
const files = (await readdir(casesDir)).filter(name => name.endsWith('.json')).sort();
for (const name of files) {
  const id = name.slice(0, -5);
  try {
    validateCase(JSON.parse(await readFile(new URL(encodeURIComponent(name), casesDir), 'utf8')), id);
    console.log(`OK ${id}`);
  } catch (error) {
    console.error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
