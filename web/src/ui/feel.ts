// Makes every control feel the same, including controls added later:
// - "Disinfect hands [H]" / "Patient record (R)" -> label + <kbd class="vip-key">H</kbd>
// - light under the pointer (CSS vars --mx/--my) on buttons and case cards
// Styling itself lives in ui.css; this file only adds markup hooks.

const KEY_HINT = /\s*[[(]([A-Z0-9])[\])]\s*$/;
const LIT = 'button, .vip-option, .vip-case-card';

function upgradeButton(btn: HTMLButtonElement): void {
  if (btn.querySelector('.vip-key')) return;
  const last = btn.lastChild;
  if (!last || last.nodeType !== Node.TEXT_NODE) return;
  const text = last.textContent ?? '';
  const m = text.match(KEY_HINT);
  if (!m) return;
  last.textContent = text.slice(0, m.index);
  const kbd = document.createElement('kbd');
  kbd.className = 'vip-key';
  kbd.textContent = m[1];
  kbd.setAttribute('aria-hidden', 'true');
  btn.append(kbd);
}

function upgradeTree(node: ParentNode): void {
  if (node instanceof HTMLButtonElement) upgradeButton(node);
  node.querySelectorAll?.('button').forEach((b) => upgradeButton(b as HTMLButtonElement));
}

export function installFeel(root: HTMLElement): void {
  upgradeTree(root);
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') {
        const btn = r.target.parentElement?.closest('button');
        if (btn) upgradeButton(btn as HTMLButtonElement);
        continue;
      }
      r.addedNodes.forEach((n) => {
        if (n.nodeType === Node.ELEMENT_NODE) upgradeTree(n as Element);
        else if (n.nodeType === Node.TEXT_NODE) {
          const btn = n.parentElement?.closest('button');
          if (btn) upgradeButton(btn as HTMLButtonElement);
        }
      });
    }
  }).observe(root, { subtree: true, childList: true, characterData: true });

  root.addEventListener('pointermove', (e) => {
    const el = (e.target as Element | null)?.closest?.(LIT) as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
}
