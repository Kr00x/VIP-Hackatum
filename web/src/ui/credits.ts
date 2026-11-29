import { credits, educationNotice } from '../../../shared/credits';
import { button, element } from './report';
import avatarDocumentation from '../../../docs/AVATARS.md?url';

function link(label: string, url: string) {
  const anchor = element('a', '', label);
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

export function createCredits() {
  const panel = element('dialog', 'vip-panel vip-quiz vip-credits');
  const title = element('h2', '', 'About & credits');
  title.id = 'vip-credits-title';
  panel.setAttribute('aria-labelledby', title.id);
  const open = button('About & credits', () => panel.showModal());
  open.dataset.variant = 'quiet';
  const close = button('Close', () => panel.close());
  const head = element('div', 'vip-credits-heading');
  head.append(title, close);
  panel.append(head, element('p', 'vip-muted', educationNotice));
  for (const { group, items } of credits) {
    const section = element('details', 'vip-credits-group');
    section.open = group === 'Room and characters';
    section.append(element('summary', '', group));
    if (group === 'Fonts') {
      section.append(element('p', 'vip-muted', 'Fonts load from Google Fonts. When they are unavailable offline, the browser uses system fonts.'));
    }
    for (const item of items) {
      const entry = element('div', 'vip-credit');
      const attribution = element('p', 'vip-muted');
      attribution.append(item.author + ' · ', item.licenseUrl ? link(item.license, item.licenseUrl) : item.license);
      entry.append(link(item.name, item.url), attribution, element('p', '', item.changes));
      section.append(entry);
    }
    if (group === 'Room and characters') {
      const documentation = element('p', 'vip-credit');
      documentation.append(link('Avatar sources and preparation', avatarDocumentation));
      section.append(documentation);
    }
    panel.append(section);
  }
  return { open, panel };
}
