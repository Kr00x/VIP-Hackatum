// Live to-do list for Training mode: every rubric item that applies to this case, marked as the student goes.
import { RUBRIC } from './rubric';
import { applies } from './rubricDetect';
import type { CaseFile, LiveChecklist, LiveChecklistItem, RubricResult, SessionLog } from './types';

/** Rules to keep rather than things to do: green while kept, red once broken (most are only confirmed at the end). */
export const KEEP_ITEMS = new Set([
  'not_from_door', 'record_not_staring', 'no_interrupting', 'no_standing_over',
  'no_unauthorized_disclosure', 'no_hallway_details', 'eye_contact',
]);

export function liveChecklist(c: CaseFile, log: SessionLog, results: RubricResult[]): LiveChecklist {
  const met = new Map(results.map(result => [result.id, result.met]));
  const items: LiveChecklistItem[] = RUBRIC
    // Bad-news steps are listed from the start: otherwise 100% could be reached before the news is broken.
    .filter(item => item.applies === 'bad_news' ? Boolean(c.badNews) : applies(item, c, log))
    .map(item => {
      const result = met.get(item.id);
      const kind: LiveChecklistItem['kind'] = item.detect === 'llm' ? 'report' : KEEP_ITEMS.has(item.id) ? 'keep' : 'do';
      const status: LiveChecklistItem['status'] = kind === 'report' ? 'report'
        : result === false ? 'missed'
          : kind === 'keep' ? 'kept'
            : result === true ? 'done' : 'open';
      return { id: item.id, label: item.label, hint: item.hint ?? '', weight: item.weight, kind, status };
    });
  const counted = items.filter(item => item.kind !== 'report');
  const complete = counted.length > 0 && counted.every(item => item.status === 'done' || item.status === 'kept');
  const possible = counted.reduce((sum, item) => sum + item.weight, 0);
  const earned = counted.filter(item => item.status === 'done' || item.status === 'kept').reduce((sum, item) => sum + item.weight, 0);
  // Floor, so 100 means everything is green, never "99.6 rounded up".
  const percent = complete ? 100 : possible ? Math.min(99, Math.floor(100 * earned / possible)) : 0;
  return { items, percent, complete };
}
