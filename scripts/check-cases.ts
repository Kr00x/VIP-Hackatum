import hallway from '../cases/stroke-son-hallway.json';
import stroke from '../cases/stroke-truck-driver.json';
import tia from '../cases/tia-teacher-anxious.json';
import { validateCase } from '../shared/caseValidate';
import type { CaseFile } from '../shared/types';

// JSON imports widen string literals. The runtime checks enforce the literal values.
type JsonShape<T> = T extends string
  ? string
  : T extends object
    ? { [K in keyof T]: JsonShape<T[K]> }
    : T;

const cases = {
  'stroke-truck-driver': stroke,
  'tia-teacher-anxious': tia,
  'stroke-son-hallway': hallway,
} satisfies Record<string, JsonShape<CaseFile>>;

for (const [id, caseFile] of Object.entries(cases)) {
  try {
    validateCase(caseFile, id);
    console.log(`OK ${id}`);
  } catch (error) {
    console.error(`${id}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
