// Stage: the 3D hospital room + the TalkingHead patient avatar.
// TalkingHead keeps the avatar's lowest point at y = 0, so the mattress surface is
// y = 0 and the room floor sits below it (FLOOR_Y).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TalkingHead } from 'talkinghead';

const FLOOR_Y = -0.56;
const AVATAR_Z = 0.3;
const AVATAR_ROT_Y = 0.42; // turn the patient a little towards the visitor's side (+x)

// Student viewpoints (camera position + look target). Look target is refined to the
// avatar's head once it is loaded.
let VIEWS = {
  door: { pos: [2.5, 1.12, 3.6], fov: 42, lookOffset: -0.25 },
  bedside_standing: { pos: [1.3, 1.15, 0.55], fov: 42, lookOffset: -0.12 },
  bedside_seated: { pos: [1.12, 0.62, 0.35], fov: 42, lookOffset: -0.08 }
};

const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.0, ...opts });

export class Stage {
  constructor(container) {
    this.container = container;
    this.head = null;
    this.position = 'door';
    this.cam = { from: null, to: null, t: 1, fovFrom: 42, fovTo: 42 };
    this.headTarget = new THREE.Vector3(0, 0.72, -0.4);
    this.hr = 80;
    this._hrPhase = 0;
    this._speakingUntil = 0;
    this.headaudio = null;
  }

  async init({ persona, onProgress } = {}) {
    const head = new TalkingHead(this.container, {
      ttsEndpoint: 'N/A',
      lipsyncModules: ['en'],
      lipsyncLang: 'en',
      cameraView: 'upper',
      cameraRotateEnable: false,
      cameraZoomEnable: false,
      cameraPanEnable: false,
      mixerGainSpeech: 3,
      lightAmbientIntensity: 0.35,
      lightDirectIntensity: 4,
      lightDirectColor: 0xfff4e6,
      avatarIdleEyeContact: 0.35,
      avatarSpeakingEyeContact: 0.6,
      modelFPS: 30,
      update: (dt) => this._update(dt)
    });
    this.head = head;
    window.head = head; // debugging
    if (head.renderer) {
      // Soft window shadows
      // ground the patient in the bed instead of looking pasted in.
      head.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      head.renderer.toneMappingExposure = 0.9; // ACES (tested against AgX: richer skin, less haze)
      head.renderer.shadowMap.enabled = true;
      head.renderer.shadowMap.type = THREE.PCFShadowMap;
    }
    this._buildRoom();
    await this.loadRoomModel();
    const av = persona.avatar || {};
    const opts = (url) => ({
      url,
      body: av.body || persona.sex || 'M',
      avatarMood: 'neutral',
      lipsyncLang: 'en',
      ...(av.retarget && url === av.url ? { retarget: av.retarget } : {}),
      ...(av.baseline && url === av.url ? { baseline: av.baseline } : {})
    });
    try {
      await head.showAvatar(opts(av.url || '/avatars/gerd.glb'), onProgress);
    } catch (e) {
      if (!av.fallback) throw e;
      console.warn('Avatar failed, using fallback', e);
      await head.showAvatar(opts(av.fallback), onProgress);
    }
    this._styleAvatar(av.look || {});
    head.armature.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    head.armature.position.set(0, 0, AVATAR_Z);
    head.armature.rotation.y = AVATAR_ROT_Y;
    this._sit();
    head.camera.near = 0.05;
    head.camera.far = 50;
    this.setPosition('door', { instant: true });
    // Let the pose settle, then centre the patient in the bed and fit the blanket
    await new Promise(r => setTimeout(r, 2200));
    this._fitToBed();
    setTimeout(() => this._fitToBed(), 1500);
    this._refreshHeadTarget();
  }

  // ---------- optional photo-real room (GLB/glTF dropped into public/rooms) ----------
  // public/rooms/active.json: { "url": "/rooms/x/scene.gltf", "scale": 1, "position": [x,y,z],
  //   "rotationY": 0, "hide": ["regex of their meshes to hide, e.g. their bed"],
  //   "keep": ["bed","blanket","lap"], "light": 1, "credit": "…" }
  // Without that file (or with ?room=off) the built-in room is used.
  async loadRoomModel() {
    if (new URLSearchParams(location.search).get('room') === 'off') return null;
    let cfg;
    try {
      const r = await fetch('/rooms/active.json', { cache: 'no-store' });
      if (!r.ok) return null;
      cfg = await r.json();
    } catch { return null; }
    if (!cfg?.url) return null;
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().loadAsync(cfg.url);
      const obj = gltf.scene;
      obj.name = 'room-model';
      obj.scale.setScalar(cfg.scale ?? 1);
      obj.rotation.y = cfg.rotationY ?? 0;
      obj.position.set(...(cfg.position || [0, FLOOR_Y, 0]));
      const hide = (cfg.hide || []).map(h => new RegExp(h, 'i'));
      obj.traverse(o => {
        if (hide.some(re => re.test(o.name))) o.visible = false;
        if (o.isMesh) {
          o.receiveShadow = true;
          o.castShadow = true;
          for (const m of [].concat(o.material)) if (m && 'envMapIntensity' in m) m.envMapIntensity = cfg.env ?? 0.6;
        }
      });
      this.head.scene.add(obj);
      this.roomModel = obj;
      // walls, floor and ceiling must not cast shadows or they block the window light
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3(), size = new THREE.Vector3();
      obj.traverse(o => {
        if (!o.isMesh) return;
        box.setFromObject(o).getSize(size);
        if (Math.max(size.x, size.y, size.z) > 2.4) o.castShadow = false;
      });
      // hide our simple walls/furniture, keep what the patient needs (bed, blanket)
      const keep = new Set(cfg.keep || ['bed', 'blanket', 'lap']);
      const keepObjs = new Set([keep.has('bed') && this.bedGroup, keep.has('blanket') && this.blanket, keep.has('lap') && this.lap].filter(Boolean));
      for (const c of this.roomGroup.children) c.visible = keepObjs.has(c);
      if (cfg.views) VIEWS = { ...VIEWS, ...cfg.views };
      if (cfg.background) this.head.scene.background = new THREE.Color(cfg.background);
      if (cfg.light != null && this.sun) this.sun.intensity *= cfg.light;
      this.roomCredit = cfg.credit || '';
      return cfg;
    } catch (e) {
      console.warn('Room model failed – keeping the built-in room', e);
      return null;
    }
  }

  // Hospital look: replace the outfit texture with a pale patterned gown.
  _gownTexture() {
    if (this._gownTex) return this._gownTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#c9dde8'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#9fbfd3';
    for (let y = 0; y < 128; y += 16) for (let x = (y / 16) % 2 ? 8 : 0; x < 128; x += 16) {
      g.beginPath(); g.moveTo(x + 4, y + 1); g.lineTo(x + 7, y + 4); g.lineTo(x + 4, y + 7); g.lineTo(x + 1, y + 4); g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 6);
    t.colorSpace = THREE.SRGBColorSpace;
    this._gownTex = t;
    return t;
  }

  _styleAvatar(look = {}) {
    this._meshInfo = [];
    this.head.armature.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      this._meshInfo.push({ mesh: o.name, mats: mats.map(m => m?.name) });
      const n = `${o.name} ${mats.map(m => m?.name).join(' ')}`.toLowerCase();
      if (look.gown && /outfit_top|outfit_bottom|look_0|wolf3d_outfit|top|shirt/.test(n) && !/shoe|foot/.test(n)) {
        for (const m of mats) {
          if (!m) continue;
          m.map = this._gownTexture();
          m.color?.set(0xffffff);
          if ('roughness' in m) m.roughness = 0.95;
          if ('metalness' in m) m.metalness = 0;
          m.normalMap = null;
          m.needsUpdate = true;
        }
      }
      if (look.hair && /hair/.test(n)) {
        for (const m of mats) { if (m?.color) { m.color.set(look.hair); m.needsUpdate = true; } }
      }
    });
  }

  // Custom "sitting up in bed" pose: TalkingHead's floor-sitting pose with the legs
  // stretched out along the mattress and the arms resting at the sides.
  _definePose() {
    const h = this.head;
    if (h.poseTemplates.inbed) return;
    const copy = (props) => {
      const out = {};
      for (const [k, v] of Object.entries(props)) {
        out[k] = k.endsWith('.quaternion') ? { x: v.x, y: v.y, z: v.z, w: v.w } : { x: v.x, y: v.y, z: v.z };
      }
      return out;
    };
    const props = copy(h.poseTemplates.sitting.props);
    const straight = copy(h.poseTemplates.straight.props);
    for (const [k, v] of Object.entries(straight)) {
      if (/^(Left|Right)(Shoulder|Arm|ForeArm|Hand)/.test(k)) props[k] = { ...v };
    }
    const L = this.legTune || { upX: -1.36, legX: -0.05, footX: 0.35, foreX: 0.0 };
    for (const side of ['Left', 'Right']) {
      const up = props[`${side}UpLeg.rotation`]; if (up) { up.x = L.upX; up.y = 0; up.z = side === 'Left' ? -3.1 : 3.1; }
      const leg = props[`${side}Leg.rotation`]; if (leg) { leg.x = L.legX; leg.y = 0; }
      const foot = props[`${side}Foot.rotation`]; if (foot) foot.x = L.footX;
      const fa = props[`${side}ForeArm.rotation`]; if (fa && L.foreX) fa.x += L.foreX;
    }
    if (props['Hips.rotation']) props['Hips.rotation'].x = this.hipTiltX ?? -0.25;
    h.poseTemplates.inbed = { standing: false, sitting: true, bend: false, kneeling: false, lying: true, props };
  }

  _sit() {
    try { this._definePose(); this.head.playPose('inbed', null, 1e6); }
    catch (e) { console.warn('pose', e); try { this.head.playPose('sitting', null, 1e6); } catch { } }
  }

  // Move the armature so the hips sit in the middle of the mattress near the pillow,
  // then stretch the blanket from hips to feet.
  _fitToBed() {
    const h = this.head;
    const w = (n) => { const b = h.armature.getObjectByName(n); const v = new THREE.Vector3(); b?.getWorldPosition(v); return v; };
    const hips = w('Hips');
    const target = new THREE.Vector3(-0.02, hips.y, -0.72);
    h.armature.position.x += target.x - hips.x;
    h.armature.position.z += target.z - hips.z;
    h.armature.updateMatrixWorld(true);
    const hp = w('Hips'), lf = w('LeftFoot'), rf = w('RightFoot'), lk = w('LeftLeg'), rk = w('RightLeg');
    const feet = lf.clone().add(rf).multiplyScalar(0.5);
    const dir = feet.clone().sub(hp); dir.y = 0;
    const len = dir.length();
    dir.normalize();
    // from just in front of the hips to a bit past the feet
    const start = hp.clone().addScaledVector(dir, -0.03);
    const end = feet.clone().addScaledVector(dir, 0.22);
    const mid = start.clone().add(end).multiplyScalar(0.5);
    const toe = (n) => w(n).y;
    const top = Math.max(lk.y + 0.1, rk.y + 0.1, toe('LeftToeBase') + 0.09, toe('RightToeBase') + 0.09, 0.2);
    const b = this.blanket;
    b.position.set(mid.x, (top - 0.03) / 2, mid.z);
    b.rotation.y = Math.atan2(dir.x, dir.z);
    b.scale.set(1, top + 0.03, Math.max(0.5, start.distanceTo(end)));
    b.visible = true;
    // folded part of the blanket over the lap (hides skinning artefacts at the hips)
    const lapTop = Math.max(top + 0.03, hp.y + 0.16);
    const lc = hp.clone().addScaledVector(dir, 0.2);
    this.lap.position.set(lc.x, lapTop / 2, lc.z);
    this.lap.rotation.y = b.rotation.y;
    this.lap.scale.set(1, lapTop, 1);
    this.lap.visible = true;
    // Replace the two boxes with a cloth that drapes over the legs
    try {
      this._buildDrape({ hp, dir, feet, w });
      this.blanket.visible = false;
      this.lap.visible = false;
    } catch (e) { console.warn('drape failed – keeping box blanket', e); }
    this._headBone = null;
  }

  // Hospital blanket as a height field over the bed: tents over thighs, knees, shins and
  // toes, sags between the legs, and hangs down over the mattress edges.
  _buildDrape({ hp, dir, feet, w }) {
    const legs = [];
    for (const side of ['Left', 'Right']) {
      const up = w(side + 'UpLeg'), knee = w(side + 'Leg'), ankle = w(side + 'Foot'), toe = w(side + 'ToeBase');
      legs.push([up, knee, 0.095, 0.08], [knee, ankle, 0.075, 0.07], [ankle, toe, 0.11, 0.12]);
    }
    const pelvisL = w('LeftUpLeg'), pelvisR = w('RightUpLeg');
    legs.push([pelvisL, pelvisR, 0.11, 0.11]);
    const across = new THREE.Vector3(dir.z, 0, -dir.x); // perpendicular in the floor plane
    const start = hp.clone().addScaledVector(dir, -0.06);
    const length = Math.max(0.9, hp.distanceTo(feet) + 0.45);
    const W = 1.08, NU = 46, NV = 64;
    const base = (v) => 0.012 - 0.035 * (v / length); // mattress sags a little towards the foot
    const segDist = (p, a, b) => {
      const ab = new THREE.Vector2(b.x - a.x, b.z - a.z), ap = new THREE.Vector2(p.x - a.x, p.z - a.z);
      const t = Math.max(0, Math.min(1, ap.dot(ab) / Math.max(1e-6, ab.lengthSq())));
      const dx = ap.x - ab.x * t, dz = ap.y - ab.y * t;
      return { d: Math.hypot(dx, dz), t };
    };
    const H = [];
    const P = new THREE.Vector3();
    for (let j = 0; j <= NV; j++) {
      const v = (j / NV) * length;
      for (let i = 0; i <= NU; i++) {
        const u = (i / NU - 0.5) * W;
        P.copy(start).addScaledVector(dir, v).addScaledVector(across, u);
        let h = base(v);
        for (const [a, b, ra, rb] of legs) {
          const { d, t } = segDist(P, a, b);
          const r = ra + (rb - ra) * t;
          const top = a.y + (b.y - a.y) * t + r * 1.1;
          // cloth slopes away from the limb (~35°) instead of hugging it
          h = Math.max(h, top - Math.max(0, d - r * 0.55) * 0.75);
        }
        // hang down over the sides of the mattress
        const edge = Math.abs(u) - 0.45;
        if (edge > 0) h = Math.min(h, base(v)) - edge * 2.6;
        H.push(h);
      }
    }
    // soften: two passes of a small blur so it reads as fabric, not a hull
    const idx = (i, j) => j * (NU + 1) + i;
    for (let pass = 0; pass < 2; pass++) {
      const C = H.slice();
      for (let j = 1; j < NV; j++) for (let i = 1; i < NU; i++) {
        H[idx(i, j)] = (C[idx(i, j)] * 4 + C[idx(i - 1, j)] + C[idx(i + 1, j)] + C[idx(i, j - 1)] + C[idx(i, j + 1)]) / 8;
      }
    }
    const pos = new Float32Array((NU + 1) * (NV + 1) * 3), uv = new Float32Array((NU + 1) * (NV + 1) * 2);
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
      const v = (j / NV) * length, u = (i / NU - 0.5) * W, k = idx(i, j);
      P.copy(start).addScaledVector(dir, v).addScaledVector(across, u);
      pos.set([P.x, H[k], P.z], k * 3);
      uv.set([i / NU * W * 3, j / NV * length * 3], k * 2);
    }
    const index = [];
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const a = idx(i, j), b = idx(i + 1, j), c = idx(i, j + 1), d = idx(i + 1, j + 1);
      index.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    if (!this.drape) {
      const m = new THREE.MeshStandardMaterial({ map: this._blanketTexture(), roughness: 0.97, metalness: 0, side: THREE.DoubleSide });
      this.drape = new THREE.Mesh(geo, m);
      this.drape.castShadow = true;
      this.drape.receiveShadow = true;
      this.head.scene.add(this.drape);
      // turned-down sheet edge at the waist
      this.sheetFold = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 16), new THREE.MeshStandardMaterial({ color: 0xf3f1ec, roughness: 0.9 }));
      this.sheetFold.castShadow = this.sheetFold.receiveShadow = true;
      this.head.scene.add(this.sheetFold);
    } else {
      this.drape.geometry.dispose();
      this.drape.geometry = geo;
    }
    // the fold follows the cloth's first row
    const row = (i) => new THREE.Vector3(pos[idx(i, 2) * 3], pos[idx(i, 2) * 3 + 1], pos[idx(i, 2) * 3 + 2]);
    const l = row(5), r = row(NU - 5), mid = l.clone().add(r).multiplyScalar(0.5);
    this.sheetFold.position.copy(mid).add(new THREE.Vector3(0, 0.012, 0));
    this.sheetFold.scale.set(1, l.distanceTo(r), 1);
    this.sheetFold.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), r.clone().sub(l).normalize());
  }

  _blanketTexture() {
    if (this._blanketTex) return this._blanketTex;
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#b8cfe0'; g.fillRect(0, 0, 256, 256);
    // waffle weave
    for (let y = 0; y < 256; y += 8) for (let x = 0; x < 256; x += 8) {
      g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x + 1, y + 1, 5, 5);
      g.fillStyle = 'rgba(60,90,120,0.10)'; g.fillRect(x, y, 8, 1); g.fillRect(x, y, 1, 8);
    }
    // slight unevenness
    for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.05})`; g.fillRect(Math.random() * 256, Math.random() * 256, 3, 3); }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this._blanketTex = t;
    return t;
  }

  _refreshHeadTarget() {
    const b = this.head?.armature?.getObjectByName('Head');
    if (b) {
      b.getWorldPosition(this.headTarget);
      this.headTarget.y += 0.05;
    }
  }

  get audioCtx() { return this.head?.audioCtx; }

  async resumeAudio() {
    this.head?.start();
    if (this.head?.audioCtx?.state !== 'running') {
      try { await Promise.race([this.head.audioCtx.resume(), new Promise(r => setTimeout(r, 2000))]); } catch (e) { console.warn(e); }
    }
  }

  // ---------- camera / position ----------
  setPosition(pos, { instant = false } = {}) {
    const v = VIEWS[pos];
    if (!v || !this.head) return;
    this.position = pos;
    const cam = this.head.camera;
    const to = new THREE.Vector3(...v.pos);
    if (instant || !this.cam.to) {
      this.cam = { from: to.clone(), to, t: 1, fovFrom: v.fov, fovTo: v.fov };
      cam.position.copy(to);
      cam.fov = v.fov; cam.updateProjectionMatrix();
    } else {
      this.cam = { from: cam.position.clone(), to, t: 0, fovFrom: cam.fov, fovTo: v.fov };
    }
  }

  // Look target follows the avatar's head bone (smoothed), so pose changes never
  // leave the camera staring at the wall.
  _lookTarget(dt) {
    const b = this._headBone || (this._headBone = this.head?.armature?.getObjectByName('Head'));
    if (b) {
      const p = new THREE.Vector3();
      b.getWorldPosition(p);
      const k = Math.min(1, dt / 400);
      this.headTarget.lerp(p, this._lookInit ? k : 1);
      this._lookInit = true;
    }
    const off = VIEWS[this.position]?.lookOffset || 0;
    return new THREE.Vector3(this.headTarget.x, this.headTarget.y + off, this.headTarget.z);
  }

  _update(dt) {
    const head = this.head;
    if (!head) return;
    const look = this._lookTarget(dt || 16);
    if (this.cam.to) {
      if (this.cam.t < 1) {
        this.cam.t = Math.min(1, this.cam.t + dt / 1600);
        const k = 0.5 - 0.5 * Math.cos(Math.PI * this.cam.t);
        head.camera.position.lerpVectors(this.cam.from, this.cam.to, k);
        head.camera.fov = this.cam.fovFrom + (this.cam.fovTo - this.cam.fovFrom) * k;
        head.camera.updateProjectionMatrix();
      } else {
        head.camera.position.copy(this.cam.to);
      }
      head.camera.lookAt(look);
      if (head.controls) head.controls.target.copy(look);
    }
    this._drawMonitor(dt);
    if (this.extraUpdate) this.extraUpdate(dt);
  }

  // ---------- room ----------
  _buildRoom() {
    const scene = this.head.scene;
    // TalkingHead's studio environment map makes a room look foggy – tone it down
    scene.environmentIntensity = 0.4;
    const room = new THREE.Group();
    room.name = 'room';
    this.roomGroup = room;
    scene.add(room);
    scene.background = new THREE.Color(0xb9c4c2);
    const add = (geo, m, x, y, z, parent = room) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };
    const wall = mat(0xd6d0c4);
    const wallAccent = mat(0x6f9a93);
    // Floor & ceiling
    add(new THREE.BoxGeometry(9, 0.02, 9), mat(0x7f8b8f, { roughness: 0.55 }), 0.5, FLOOR_Y - 0.01, 1);
    add(new THREE.BoxGeometry(9, 0.02, 9), mat(0xf4f4f0), 0.5, FLOOR_Y + 2.75, 1);
    // Walls
    add(new THREE.BoxGeometry(9, 2.8, 0.1), wall, 0.5, FLOOR_Y + 1.4, -1.65);
    add(new THREE.BoxGeometry(0.1, 2.8, 9), wall, -2.3, FLOOR_Y + 1.4, 1);
    add(new THREE.BoxGeometry(0.1, 2.8, 9), wall, 3.6, FLOOR_Y + 1.4, 1);
    add(new THREE.BoxGeometry(9, 2.8, 0.1), wall, 0.5, FLOOR_Y + 1.4, 5.2);
    // Two-tone walls: darker lower half
    const lower = mat(0xa9c2bc);
    add(new THREE.BoxGeometry(9, 0.95, 0.02), lower, 0.5, FLOOR_Y + 0.475, -1.59);
    add(new THREE.BoxGeometry(0.02, 0.95, 9), lower, -2.24, FLOOR_Y + 0.475, 1);
    add(new THREE.BoxGeometry(0.02, 0.95, 9), lower, 3.54, FLOOR_Y + 0.475, 1);
    // Wall protection rail
    add(new THREE.BoxGeometry(9, 0.12, 0.04), wallAccent, 0.5, FLOOR_Y + 0.95, -1.59);
    add(new THREE.BoxGeometry(0.04, 0.12, 9), wallAccent, -2.24, FLOOR_Y + 0.95, 1);
    // Window (left wall)
    add(new THREE.BoxGeometry(0.04, 1.2, 1.6), new THREE.MeshBasicMaterial({ color: 0xbfdcf2 }), -2.23, FLOOR_Y + 1.6, 0.6);
    add(new THREE.BoxGeometry(0.06, 1.3, 0.06), mat(0xffffff), -2.21, FLOOR_Y + 1.6, 0.6);
    add(new THREE.BoxGeometry(0.06, 0.06, 1.7), mat(0xffffff), -2.21, FLOOR_Y + 1.6, 0.6);
    // Curtain beside window
    add(new THREE.BoxGeometry(0.05, 1.9, 0.5), mat(0x9fc4c9), -2.15, FLOOR_Y + 1.5, 1.65);

    // Bed
    const bed = new THREE.Group();
    this.bedGroup = bed;
    room.add(bed);
    const frame = mat(0xb8bec4, { metalness: 0.3, roughness: 0.5 });
    add(new THREE.BoxGeometry(1.04, 0.32, 2.12), frame, 0, FLOOR_Y + 0.36, -0.35, bed);
    add(new RoundedBoxGeometry(0.98, 0.16, 2.04, 3, 0.05), mat(0xf6f7f8), 0, -0.08, -0.35, bed);
    add(new THREE.BoxGeometry(1.06, 1.05, 0.06), mat(0xd9dde0), 0, FLOOR_Y + 0.62, -1.42, bed);
    add(new THREE.BoxGeometry(1.06, 0.55, 0.05), mat(0xd9dde0), 0, FLOOR_Y + 0.45, 0.72, bed);
    for (const x of [-0.47, 0.47]) for (const z of [-1.35, 0.65]) add(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 8), frame, x, FLOOR_Y + 0.1, z, bed);
    // Side rail on the far side
    add(new THREE.BoxGeometry(0.03, 0.04, 1.1), frame, -0.53, 0.18, -0.55, bed);
    add(new THREE.BoxGeometry(0.03, 0.22, 0.03), frame, -0.53, 0.07, -1.05, bed);
    add(new THREE.BoxGeometry(0.03, 0.22, 0.03), frame, -0.53, 0.07, -0.05, bed);
    // Pillow (raised, behind the patient)
    const pillow = add(new RoundedBoxGeometry(0.62, 0.16, 0.42, 4, 0.07), mat(0xffffff), 0, 0.14, -1.13, bed);
    pillow.rotation.x = -0.9;
    // Blanket over the legs – fitted to the avatar's legs once the pose has settled
    this.blanket = add(new RoundedBoxGeometry(0.92, 1, 1, 4, 0.12), mat(0x6f97c4, { roughness: 0.95 }), 0, 0.06, -0.1);
    this.blanket.visible = false;
    this.lap = add(new RoundedBoxGeometry(0.74, 1, 0.38, 4, 0.14), mat(0x6790bd, { roughness: 0.95 }), 0, 0.15, -0.5);
    this.lap.visible = false;
    // Bedside table with water jug (far side)
    add(new RoundedBoxGeometry(0.45, 0.75, 0.45, 2, 0.02), mat(0xe9e2d6), -0.9, FLOOR_Y + 0.375, -1.0);
    add(new THREE.CylinderGeometry(0.06, 0.07, 0.22, 16), mat(0xa7d3f0, { transparent: true, opacity: 0.7 }), -0.95, FLOOR_Y + 0.86, -1.0);
    add(new THREE.CylinderGeometry(0.04, 0.035, 0.1, 16), mat(0xffffff), -0.8, FLOOR_Y + 0.8, -0.92);
    // IV pole
    add(new THREE.CylinderGeometry(0.012, 0.012, 1.9, 8), frame, -0.75, FLOOR_Y + 0.95, -1.35);
    add(new RoundedBoxGeometry(0.12, 0.2, 0.04, 2, 0.02), mat(0xeaf4ff, { transparent: true, opacity: 0.8 }), -0.75, FLOOR_Y + 1.75, -1.33);
    // Visitor chair (student side), facing the bed
    const chairMat = mat(0x5f7f8f);
    const chairG = new THREE.Group();
    chairG.position.set(1.2, 0, 0.25);
    chairG.rotation.y = -Math.PI / 2 + 0.35;
    room.add(chairG);
    add(new RoundedBoxGeometry(0.48, 0.07, 0.46, 2, 0.02), chairMat, 0, FLOOR_Y + 0.46, 0, chairG);
    add(new RoundedBoxGeometry(0.48, 0.5, 0.06, 2, 0.02), chairMat, 0, FLOOR_Y + 0.75, 0.24, chairG);
    for (const dx of [-0.2, 0.2]) for (const dz of [-0.18, 0.18]) add(new THREE.CylinderGeometry(0.015, 0.015, 0.46, 6), frame, dx, FLOOR_Y + 0.23, dz, chairG);
    // Wall monitor with heart rate (canvas texture)
    this.monitorCanvas = document.createElement('canvas');
    this.monitorCanvas.width = 256; this.monitorCanvas.height = 160;
    this.monitorTex = new THREE.CanvasTexture(this.monitorCanvas);
    this.monitorTex.colorSpace = THREE.SRGBColorSpace;
    add(new RoundedBoxGeometry(0.62, 0.42, 0.06, 2, 0.02), mat(0x2b2f33), -1.45, FLOOR_Y + 1.85, -1.57);
    add(new THREE.PlaneGeometry(0.56, 0.35), new THREE.MeshBasicMaterial({ map: this.monitorTex }), -1.45, FLOOR_Y + 1.85, -1.535);
    this._ecg = new Array(256).fill(110);
    // Name board above bed
    const board = document.createElement('canvas');
    board.width = 512; board.height = 96;
    const g = board.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 512, 96);
    g.fillStyle = '#2d4a53'; g.font = 'bold 40px sans-serif'; g.fillText('Bed 2 · Neurology', 24, 62);
    const btex = new THREE.CanvasTexture(board); btex.colorSpace = THREE.SRGBColorSpace;
    add(new THREE.PlaneGeometry(0.8, 0.15), new THREE.MeshBasicMaterial({ map: btex }), 0.2, FLOOR_Y + 1.75, -1.595);
    // Extra soft light so the room isn't dark
    scene.add(new THREE.HemisphereLight(0xf2f6ff, 0x6d7069, 0.3));
    // Daylight from the window (left) as key light, warm fill from the ceiling
    const sun = new THREE.DirectionalLight(0xeef4ff, 2.2);
    sun.position.set(-3, 2.2, 1.2);
    sun.target.position.set(0, 0.2, -0.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -1.8, right: 1.8, top: 1.8, bottom: -1.8, near: 0.5, far: 9 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 4;
    scene.add(sun, sun.target);
    this.sun = sun;
    // everything receives shadows; furniture-sized things also cast them (walls/floor don't)
    room.traverse(o => {
      if (!o.isMesh) return;
      o.receiveShadow = true;
      const g = o.geometry?.parameters || {};
      o.castShadow = !((g.width || 0) > 3 || (g.depth || 0) > 3 || (g.height || 0) > 2.5);
    });
    const ceiling = new THREE.PointLight(0xffe9cf, 1.6, 8, 1.5);
    ceiling.position.set(0.4, FLOOR_Y + 2.6, 0.4);
    scene.add(ceiling);
  }

  setHeartRate(bpm) { this.hr = Math.max(50, Math.min(150, bpm)); }

  _drawMonitor(dt) {
    if (!this.monitorCanvas) return;
    const g = this.monitorCanvas.getContext('2d');
    const beatMs = 60000 / this.hr;
    this._hrPhase = (this._hrPhase + dt) % beatMs;
    const p = this._hrPhase / beatMs;
    let y = 110;
    if (p < 0.04) y = 110 - 8 * Math.sin(p / 0.04 * Math.PI);
    else if (p > 0.12 && p < 0.14) y = 120;
    else if (p >= 0.14 && p < 0.17) y = 50;
    else if (p >= 0.17 && p < 0.2) y = 125;
    else if (p > 0.35 && p < 0.45) y = 110 - 12 * Math.sin((p - 0.35) / 0.1 * Math.PI);
    const steps = Math.max(1, Math.round(dt / 8));
    for (let i = 0; i < steps; i++) { this._ecg.shift(); this._ecg.push(y); }
    g.fillStyle = '#071a12'; g.fillRect(0, 0, 256, 160);
    g.strokeStyle = '#38f28b'; g.lineWidth = 2; g.beginPath();
    this._ecg.forEach((v, i) => (i ? g.lineTo(i, v - 20) : g.moveTo(i, v - 20)));
    g.stroke();
    g.fillStyle = '#38f28b'; g.font = 'bold 34px monospace'; g.fillText(String(Math.round(this.hr)), 180, 40);
    g.font = '14px monospace'; g.fillText('HR', 150, 22); g.fillStyle = '#7fd8ff'; g.fillText('SpO2 97', 10, 22);
    this.monitorTex.needsUpdate = true;
  }

  // ---------- avatar behaviour ----------
  setMood(mood) {
    if (!this.head) return;
    try { this.head.setMood(mood); } catch { /* unknown mood */ }
    this._sit(); // moods restart idle pose sequences – keep sitting
  }

  setEyeContact(level) {
    if (!this.head?.avatar) return;
    this.head.avatar.avatarIdleEyeContact = level;
    this.head.avatar.avatarSpeakingEyeContact = Math.min(1, level + 0.2);
  }

  lookAtStudent(ms = 1500) { try { this.head?.lookAtCamera(ms); } catch { } }

  // ---------- listening behaviour ----------
  // Feed the doctor's mic into TalkingHead's listening mode: the head reacts subtly to
  // the doctor's voice the way people do while they listen.
  startListening(stream) {
    const h = this.head;
    if (!h?.audioCtx || !stream) return;
    try {
      const src = h.audioCtx.createMediaStreamSource(stream);
      const an = h.audioCtx.createAnalyser();
      src.connect(an); // analyser only – never routed to the speakers
      this._listenSrc = src;
      h.startListening(an, { listeningSilenceThresholdLevel: 25, listeningActiveThresholdLevel: 45 });
    } catch (e) { console.warn('listening mode unavailable', e); }
    // a small, natural nod (TalkingHead's built-in 'yes' is too big for listening)
    h.animEmojis['vip-nod'] = { dt: [[250, 380], [220, 320], [260, 400]], vs: { headMove: [0], headRotateX: [[0.05, 0.08], 0.01, 0] } };
    h.animEmojis['vip-nod-small'] = { dt: [[300, 450], [300, 450]], vs: { headMove: [0], headRotateX: [[0.03, 0.05], 0] } };
  }

  stopListening() {
    try { this.head?.stopListening(); } catch { }
    try { this._listenSrc?.disconnect(); } catch { }
    clearTimeout(this._nodTimer);
  }

  stopNodding() { clearTimeout(this._nodTimer); }

  // trust 0..100 – shapes how the patient listens
  setTrust(t) { this.trust = t; }

  // Called when the doctor starts/stops talking.
  doctorSpeaking(on) {
    clearTimeout(this._nodTimer);
    if (!this.head) return;
    if (!on) {
      // brief acknowledgement when the doctor finishes, if rapport is there
      if ((this.trust ?? 50) >= 55 && Math.random() < 0.45) this._gesture('vip-nod-small', 0.9);
      return;
    }
    const t = this.trust ?? 50;
    if (t < 35) { if (Math.random() < 0.5) setTimeout(() => this.lookAway(1400), 900); return; }
    this.lookAtStudent(1800);
    const loop = () => {
      // more frequent nods with more trust; never while the patient is talking
      const every = t >= 65 ? 2600 : 4200;
      this._nodTimer = setTimeout(() => {
        if (!this.speaking) this._gesture(Math.random() < 0.6 ? 'vip-nod-small' : 'vip-nod', 1.1);
        loop();
      }, every * (0.7 + Math.random() * 0.8));
    };
    loop();
  }

  _gesture(name, dur) {
    try { this.head.playGesture(name, dur); } catch { }
  }

  lookAway(ms = 2000) {
    const el = this.container;
    try { this.head?.lookAt(el.clientWidth * 0.1, el.clientHeight * 0.85, ms); } catch { }
  }

  cue(behaviour) {
    const h = this.head;
    if (!h) return;
    switch (behaviour) {
      case 'look_away': this.lookAway(2600); break;
      case 'pause': this.lookAway(1200); break;
      case 'shrug': try { h.playGesture('shrug', 2); } catch { } break;
      case 'quieter': this.lookAway(3000); this.flashMood('sad', 6000); break;
      case 'fidget': this.lookAway(1500); this.flashMood('fear', 4000); break;
      case 'teary': this.flashMood('sad', 9000); this.lookAway(2500); break;
      case 'tense': this.flashMood('angry', 3500); break;
      default: this.lookAway(1500);
    }
  }

  flashMood(mood, ms) {
    const prev = this.head?.mood?.name || this.baseMood || 'neutral';
    this.setMood(mood);
    clearTimeout(this._moodTimer);
    this._moodTimer = setTimeout(() => this.setMood(this.baseMood || prev), ms);
  }

  exam(action, finding = 'normal') {
    const h = this.head;
    if (!h) return;
    const hold = (mt, v, ms) => { try { h.setFixedValue(mt, v); setTimeout(() => h.setFixedValue(mt, null), ms); } catch { } };
    switch (action) {
      case 'smile':
        if (/left/.test(finding) && /droop|weak/.test(finding)) { hold('mouthSmileRight', 0.9, 3000); hold('mouthSmileLeft', 0.15, 3000); }
        else if (/right/.test(finding) && /droop|weak/.test(finding)) { hold('mouthSmileLeft', 0.9, 3000); hold('mouthSmileRight', 0.15, 3000); }
        else { hold('mouthSmileLeft', 0.9, 3000); hold('mouthSmileRight', 0.9, 3000); }
        break;
      case 'raise_arms':
        // TalkingHead gestures use one hand: the default is the avatar's left, mirror = right.
        try {
          if (/left/.test(finding) && /drift|weak/.test(finding)) h.playGesture('handup', 3, true);
          else if (/right/.test(finding) && /drift|weak/.test(finding)) h.playGesture('handup', 3, false);
          else { h.playGesture('handup', 3); setTimeout(() => h.playGesture('handup', 3, true), 400); }
        } catch { }
        break;
      case 'follow_finger': {
        const el = this.container; const w = el.clientWidth, hh = el.clientHeight;
        const pts = [[0.25, 0.4], [0.75, 0.4], [0.5, 0.2], [0.5, 0.7], [0.5, 0.45]];
        pts.forEach(([x, y], i) => setTimeout(() => { try { h.lookAt(w * x, hh * y, 700); } catch { } }, i * 750));
        break;
      }
      case 'squeeze_hands': try { h.playGesture('ok', 2); } catch { } break;
      case 'show_tongue': hold('jawOpen', 0.45, 2500); hold('tongueOut', 0.9, 2500); break;
      default: break;
    }
  }

  // ---------- speech for text/offline modes (no audio stream) ----------
  // Lip-syncs the text using TalkingHead's English lip-sync on a silent buffer and
  // speaks it with the browser's speech synthesis (if available).
  speakText(text, { sex = 'M', rate = 1.0, onStart, onEnd } = {}) {
    const h = this.head;
    if (!h || !text) { onEnd?.(); return Promise.resolve(); }
    const words = text.split(/\s+/).filter(Boolean);
    const wtimes = [], wdurations = [];
    let t = 150;
    for (const w of words) {
      const d = Math.max(140, (60 + w.replace(/[^a-z]/gi, '').length * 62) / rate);
      wtimes.push(t); wdurations.push(d);
      t += d + (/[.,!?;:…–-]$/.test(w) ? 260 / rate : 40);
    }
    const total = t + 300;
    const ctx = h.audioCtx;
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * total / 1000), ctx.sampleRate);
    try {
      h.speakAudio({ audio: buf, words, wtimes, wdurations }, { lipsyncLang: 'en' });
    } catch (e) { console.warn('lipsync', e); }
    let spoke = false;
    if ('speechSynthesis' in window && !this.muteBrowserVoice) {
      try {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'en-GB';
        u.rate = rate;
        const voices = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
        const pref = sex === 'F' ? /female|woman|samantha|serena|kate|libby|sonia|zira|aria|jenny|google uk english female/i : /male|daniel|george|ryan|guy|david|mark|google uk english male/i;
        u.voice = voices.find(v => pref.test(v.name)) || voices[0] || null;
        u.pitch = sex === 'F' ? 1.1 : 0.85;
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
        spoke = true;
      } catch (e) { console.warn('speechSynthesis', e); }
    }
    onStart?.();
    this._speakingUntil = performance.now() + total;
    return new Promise(res => {
      const done = () => { clearTimeout(timer); this._speakDone = null; onEnd?.(); res(spoke); };
      const timer = setTimeout(done, total);
      this._speakDone = done; // resolved early when interrupted
    });
  }

  stopSpeaking() {
    this._speakDone?.();
    try { this.head?.stopSpeaking(); } catch { }
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch { }
  }

  // ---------- realtime audio (voice mode) ----------
  // Routes the remote WebRTC audio through TalkingHead's audio graph and drives
  // the lips with HeadAudio (audio-driven viseme detection).
  async enableHeadAudio() {
    if (this.headaudio) return this.headaudio;
    const { HeadAudio } = await import('headaudio');
    const h = this.head;
    await h.audioCtx.audioWorklet.addModule('/vendor/headaudio/headworklet.min.mjs');
    const ha = new HeadAudio(h.audioCtx, { visemeMinMs: 120 });
    try { await ha.loadModel('/vendor/headaudio/model-en-mixed.bin'); } catch (e) { console.warn('HeadAudio model', e); }
    h.audioSpeechGainNode.connect(ha);
    ha.onvalue = (key, value) => { Object.assign(h.mtAvatar[key], { newvalue: value, needsUpdate: true }); };
    const prevUpdate = h.opt.update;
    h.opt.update = (dt) => { ha.update(dt); prevUpdate?.(dt); };
    let lastEnded = 0;
    ha.onended = () => { lastEnded = Date.now(); this.onSpeechEnd?.(); };
    ha.onstarted = () => {
      if (Date.now() - lastEnded > 150) { try { h.lookAtCamera(500); h.speakWithHands(); } catch { } }
      this.onSpeechStart?.();
    };
    this.headaudio = ha;
    return ha;
  }

  disableHeadAudio() {
    const h = this.head, ha = this.headaudio;
    if (!ha) return;
    try { h.audioSpeechGainNode.disconnect(ha); } catch { }
    h.opt.update = (dt) => this._update(dt);
    this.headaudio = null;
  }

  attachRemoteStream(stream) {
    // Chrome needs an <audio> element to touch the remote stream before Web Audio processes it
    this._mutedAudio = new Audio();
    this._mutedAudio.muted = true;
    this._mutedAudio.srcObject = stream;
    const src = this.head.audioCtx.createMediaStreamSource(stream);
    src.connect(this.head.audioAnalyzerNode);
    this._remoteSrc = src;
  }

  detachRemoteStream() {
    try { this._remoteSrc?.disconnect(); } catch { }
    if (this._mutedAudio) { this._mutedAudio.srcObject = null; this._mutedAudio = null; }
  }
}
