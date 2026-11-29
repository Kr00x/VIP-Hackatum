import { Mesh, Raycaster, Vector3, type Object3D, type PerspectiveCamera } from 'three';

export function createNameTags(stage: HTMLElement) {
  const overlay = document.createElement('div');
  Object.assign(overlay.style, { position: 'absolute', inset: '0', zIndex: '1', pointerEvents: 'none' });
  stage.append(overlay);
  const tags = new Map<string, { root: Object3D; head: Object3D; crown: Object3D; label: HTMLElement }>();
  const known = new Set<string>();
  const blockers: Mesh[] = [];
  let room: Object3D | undefined;
  const point = new Vector3();
  const direction = new Vector3();
  const ray = new Raycaster();

  return {
    reveal(id: string) {
      known.add(id);
    },
    setRoom(root: Object3D) {
      room = root;
      root.updateMatrixWorld(true);
    },
    add(id: string, name: string, role: string, root: Object3D) {
      const head = root.getObjectByName('Head');
      if (!head) return;
      const crown = root.getObjectByName('HeadTop_End') ?? head;
      const label = document.createElement('span');
      label.textContent = `${name} · ${role.charAt(0).toUpperCase()}${role.slice(1)}`;
      label.hidden = true;
      Object.assign(label.style, {
        position: 'absolute', left: '0', top: '0', boxSizing: 'border-box', maxWidth: 'calc(100% - 12px)',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', pointerEvents: 'none',
        padding: '3px 8px', border: '1px solid #a9bdc5', borderRadius: '5px',
        font: '600 13px/1.25 system-ui, sans-serif', boxShadow: '0 1px 4px #13263166',
      });
      tags.get(id)?.label.remove();
      tags.set(id, { root, head, crown, label });
    },
    update(camera: PerspectiveCamera, speaker: string | undefined, fading: boolean) {
      if (known.size === 0) return;
      const width = overlay.clientWidth;
      const height = overlay.clientHeight;
      const margin = 6;
      const boxes: { x: number; y: number; w: number; h: number }[] = [];
      blockers.length = 0;
      room?.traverseVisible(object => { if (object instanceof Mesh) blockers.push(object); });
      for (const [id, { root, head, crown, label }] of tags) {
        if (!known.has(id) || fading || !root.visible || !width || !height) {
          label.hidden = true;
          continue;
        }
        head.getWorldPosition(point);
        point.y += 0.11;
        direction.copy(point).sub(camera.position);
        ray.far = direction.length() - 0.08;
        ray.set(camera.position, direction.normalize());
        point.project(camera);
        label.hidden = Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1
          || ray.intersectObjects(blockers, false).length > 0;
        if (label.hidden) continue;
        if (!label.parentElement) {
          overlay.append(label);
          label.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
        }
        crown.getWorldPosition(point);
        point.y += crown === head ? 0.24 : 0.06;
        point.project(camera);
        const w = label.offsetWidth;
        const h = label.offsetHeight;
        const x = Math.max(margin, Math.min(width - w - margin, (point.x + 1) * width / 2 - w / 2));
        const anchor = Math.min(height - h - margin, Math.max(margin, (1 - point.y) * height / 2 - h));
        // Prefer lifting the label. If it reaches the top, try the next row below its anchor.
        let y = anchor;
        const fits = () => boxes.every(b =>
          x + w + 3 <= b.x || x >= b.x + b.w + 3 || y + h + 3 <= b.y || y >= b.y + b.h + 3);
        while (y >= margin && !fits()) y -= h + 3;
        if (y < margin) {
          y = anchor + h + 3;
          while (y + h <= height - margin && !fits()) y += h + 3;
        }
        if (y + h > height - margin) {
          label.hidden = true;
          continue;
        }
        boxes.push({ x, y, w, h });
        label.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        label.style.background = id === speaker ? '#ffe2a4' : '#172d35f2';
        label.style.color = id === speaker ? '#241d11' : '#ffffff';
        label.style.borderColor = id === speaker ? '#9a6719' : '#a9bdc5';
      }
    },
    clear() {
      room = undefined;
      blockers.length = 0;
      tags.clear();
      known.clear();
      overlay.replaceChildren();
    },
  };
}
