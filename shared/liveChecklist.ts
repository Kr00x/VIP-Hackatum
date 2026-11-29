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
  const decisions = new Map(results.map(result => [result.id, result]));
  const items: LiveChecklistItem[] = RUBRIC
    .filter(item => applies(item, c, log))
    .map(item => {
      const result = decisions.get(item.id)?.met;
      const kind: LiveChecklistItem['kind'] = KEEP_ITEMS.has(item.id) ? 'keep' : 'do';
      const status: LiveChecklistItem['status'] = result === false ? 'missed'
          : kind === 'keep' ? 'kept'
            : result === true ? 'done' : 'open';
      return { id: item.id, label: item.label, hint: item.hint ?? '', weight: item.weight, kind, status };
    });
  const complete = items.length > 0 && items.every(item => item.status === 'done' || item.status === 'kept');
  const possible = items.reduce((sum, item) => sum + item.weight, 0);
  const earned = items.reduce((sum, item) => sum + item.weight * (decisions.get(item.id)?.credit ??
    Number(item.status === 'done' || item.status === 'kept')), 0);
  // Floor, so 100 means everything is green, never "99.6 rounded up".
  const percent = complete ? 100 : possible ? Math.min(99, Math.floor(100 * earned / possible)) : 0;
  return { items, percent, complete };
}
