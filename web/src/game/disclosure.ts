import { pressure, probeFacts } from '../../../shared/disclosure';
import type { CaseFact, CaseFile } from '../../../shared/types';

export function recordProbes(
  c: CaseFile, probes: Record<string, number>, studentText: string, previous: readonly string[],
): string[] {
  const facts = probeFacts(c, studentText, previous);
  const increment = pressure(studentText) ? 2 : 1;
  for (const id of facts) probes[id] = (Object.hasOwn(probes, id) ? probes[id] : 0) + increment;
  return facts;
}

export function allowedFactIds(facts: CaseFact[], trust: number, relativePresent: boolean): string[] {
  return facts.filter(({ disclose }) => {
    switch (disclose.type) {
      case 'on_ask': return true;
      case 'trust': return trust >= disclose.min;
      case 'relative_absent': return !relativePresent;
    }
  }).map(({ id }) => id);
}
