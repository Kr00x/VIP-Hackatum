import { pressure, probeFacts } from '../../../shared/disclosure';
import type { CaseFile } from '../../../shared/types';
export { allowedFactIds } from '../../../shared/disclosure';

export function recordProbes(
  c: CaseFile, probes: Record<string, number>, studentText: string, previous: readonly string[],
): string[] {
  const facts = probeFacts(c, studentText, previous);
  const increment = pressure(studentText) ? 2 : 1;
  for (const id of facts) probes[id] = (Object.hasOwn(probes, id) ? probes[id] : 0) + increment;
  return facts;
}
