import type { CaseFact } from '../../../shared/types';

export function allowedFactIds(facts: CaseFact[], trust: number, relativePresent: boolean): string[] {
  return facts.filter(({ disclose }) => {
    switch (disclose.type) {
      case 'on_ask': return true;
      case 'trust': return trust >= disclose.min;
      case 'relative_absent': return !relativePresent;
    }
  }).map(({ id }) => id);
}
