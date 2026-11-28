// Live to-do list (Training): every rubric item for this case, green as soon as it is done, red when a rule is broken.
import type { LiveChecklist } from '../../../shared/types';
import { element } from './report';

const MARKS = { done: '✓', kept: '✓', open: '○', missed: '✗', report: '·' } as const;
const SPOKEN = { done: 'done', kept: 'kept so far', open: 'still to do', missed: 'missed', report: 'judged in the report' } as const;

export function createChecklistPanel() {
  const panel = element('details', 'vip-panel vip-todo');
  const summary = element('summary');
  const count = element('span', 'vip-todo-count', '0%');
  summary.append('To do', count);
  const list = element('ul');
  const footer = element('p', 'vip-muted vip-todo-footer');
  panel.append(summary, list, footer);
  let shownDone = new Set<string>();

  function update(checklist: LiveChecklist) {
    count.textContent = `${checklist.percent}%`;
    const done = new Set<string>();
    list.replaceChildren(...checklist.items.map(item => {
      const row = element('li', '');
      row.dataset.status = item.status;
      row.setAttribute('aria-label', `${item.label} – ${SPOKEN[item.status]}`);
      const mark = element('span', 'vip-todo-mark', MARKS[item.status]);
      mark.setAttribute('aria-hidden', 'true');
      const label = element('span', '', item.label);
      if (item.status === 'open' || item.status === 'missed') label.title = item.hint;
      row.append(mark, label);
      if (item.status === 'done') {
        done.add(item.id);
        if (!shownDone.has(item.id)) row.classList.add('vip-todo-new');
      }
      return row;
    }));
    shownDone = done;
    footer.textContent = checklist.items.some(item => item.kind === 'report')
      ? 'Grey items (plain language, explaining the exam, involving relatives) are judged in the report.' : '';
  }

  return { element: panel, update };
}
