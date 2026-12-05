// 照片 → AI 場景描述（/api/scene）→ 3D 場景
//
//   renderScene3D(canvas, scene) → { stop() }
//
// 依描述蓋房間：地板、牆、天花板燈板，再把家具照「左中右、遠近」擺進去。
// 不放人或任何動物（shared/scene.js 過濾）。認不出來的物件用標了名稱的方塊代替。
// 風格：寫實、明亮，鏡頭像遊戲開場一樣慢慢繞房間（可以用手指左右拖曳轉視角）。
import * as THREE from '../three/three.module.js';
import { withoutLivingThings } from '../shared/scene.js';

// 房間大小（公尺）
const RW = 16, RD = 12, RH = 3.2;

export function renderScene3D(canvas, rawScene) {
  const scene0 = withoutLivingThings(rawScene);
  const rand = seeded(JSON.stringify(scene0.objects).length + scene0.sceneType);
  const disposables = [];
  const keep = x => (disposables.push(x), x);

  // ── 基本設定 ──
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 3 / 4, 0.05, 100);

  // ── 顏色：從描述裡找地板、牆的顏色，找不到就用主色 ──
  const find = re => scene0.objects.find(o => re.test(o.name));
  const pal = scene0.palette || [];
  const floorColor = (find(/地板|地面|地毯/) || {}).color || pal[0] || '#8a8a8a';
  const wallColor = (find(/牆/) || {}).color || lightest(pal) || '#f2f2f0';
  scene.background = new THREE.Color(wallColor);

  // ── 光線：天花板燈＝明亮、平均，從上往下 ──
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8c9096, 1.25));
  const key = new THREE.DirectionalLight(0xfffaf2, 1.7);
  key.position.set(2.5, 9, 3);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -RW / 2, right: RW / 2, top: RD / 2, bottom: -RD / 2, near: 1, far: 20 });
  key.shadow.bias = -0.0005;
  key.shadow.radius = 4;
  scene.add(key);

  // ── 房間：地板、四面牆、天花板 ──
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(RW, RD)),
    keep(new THREE.MeshStandardMaterial({ map: keep(floorTexture(floorColor)), roughness: .75 })));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const wallMat = keep(new THREE.MeshStandardMaterial({ color: new THREE.Color(wallColor), roughness: .95 }));
  const walls = [
    { w: RW, pos: [0, RH / 2, -RD / 2], rot: 0 },          // 後牆
    { w: RW, pos: [0, RH / 2, RD / 2], rot: Math.PI },     // 前牆
    { w: RD, pos: [-RW / 2, RH / 2, 0], rot: Math.PI / 2 },  // 左牆
    { w: RD, pos: [RW / 2, RH / 2, 0], rot: -Math.PI / 2 },  // 右牆
  ];
  const baseMat = keep(new THREE.MeshStandardMaterial({ color: 0x4a4a4e, roughness: .8 }));
  for (const w of walls) {
    const m = new THREE.Mesh(keep(new THREE.PlaneGeometry(w.w, RH)), wallMat);
    m.position.set(...w.pos);
    m.rotation.y = w.rot;
    m.receiveShadow = true;
    scene.add(m);
    // 踢腳板
    const b = new THREE.Mesh(keep(new THREE.BoxGeometry(w.w, .1, .02)), baseMat);
    b.position.set(w.pos[0], .05, w.pos[2]);
    b.rotation.y = w.rot;
    b.translateZ(.01);
    scene.add(b);
  }
  const ceiling = new THREE.Mesh(keep(new THREE.PlaneGeometry(RW, RD)),
    keep(new THREE.MeshStandardMaterial({ map: keep(ceilingTexture()), roughness: 1 })));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = RH;
  scene.add(ceiling);

  // 天花板燈板：數量照描述（最多 16 片），排成格子
  const lights = find(/燈/);
  const nLights = Math.max(4, Math.min(16, lights ? lights.count : 8));
  const cols = Math.max(2, Math.round(Math.sqrt(nLights * RW / RD)));
  const rows = Math.ceil(nLights / cols);
  const panelMat = keep(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2.2 }));
  const panelGeo = keep(new THREE.BoxGeometry(1.2, .04, .6));
  for (let i = 0; i < nLights; i++) {
    const c = i % cols, r = Math.floor(i / cols);
    const p = new THREE.Mesh(panelGeo, panelMat);
    p.position.set((c - (cols - 1) / 2) * (RW / cols), RH - .02, (r - (rows - 1) / 2) * (RD / rows));
    scene.add(p);
  }

  // ── 家具：先放桌子，再把椅子、筆電、背包擺在桌子附近 ──
  const occ = new Occupancy();
  const placed = [];                 // { obj, delay }
  const tables = [];
  const add = (obj, x, z, rotY = 0) => {
    obj.position.set(x, obj.position.y, z);
    obj.rotation.y = rotY;
    obj.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    scene.add(obj);
    placed.push({ obj, delay: 300 + placed.length * 60 });
    return obj;
  };
  const objects = scene0.objects.filter(o => !/牆|地板|地面|地毯|天花板|燈/.test(o.name));
  const order = o => /桌/.test(o.name) ? 0 : /椅/.test(o.name) ? 1 : 2;
  objects.sort((a, b) => order(a) - order(b));

  for (const o of objects) {
    const n = Math.min(o.count, 24);
    const zone = zoneOf(o);
    for (let i = 0; i < n; i++) {
      if (/桌/.test(o.name)) {
        const spot = occ.place(zone, 1.8, 1.0, rand) || occ.place(ROOM, 1.8, 1.0, rand);
        if (spot) tables.push(add(makeTable(o.color, keep), spot.x, spot.z, spot.rot90 ? Math.PI / 2 : 0));
      } else if (/椅/.test(o.name)) {
        let ok = false;
        // 優先擺在某張桌子的前後
        for (let t = 0; t < tables.length && !ok; t++) {
          const tb = tables[(i + t) % tables.length];
          for (const [dx, dz, face] of [[-.45, .75, Math.PI], [.45, .75, Math.PI], [-.45, -.75, 0], [.45, -.75, 0]]) {
            const v = new THREE.Vector3(dx, 0, dz).applyAxisAngle(new THREE.Vector3(0, 1, 0), tb.rotation.y);
            const x = tb.position.x + v.x, z = tb.position.z + v.z;
            if (occ.free(x, z, .5, .5)) { occ.mark(x, z, .5, .5); add(makeChair(o.color, keep), x, z, tb.rotation.y + face); ok = true; break; }
          }
        }
        if (!ok) {
          const spot = occ.place(zone, .6, .6, rand) || occ.place(ROOM, .6, .6, rand);
          if (spot) add(makeChair(o.color, keep), spot.x, spot.z, rand() * Math.PI * 2);
        }
      } else if (/電腦|筆電|螢幕|平板/.test(o.name) && tables.length) {
        const tb = tables[i % tables.length];
        const k = Math.floor(i / tables.length);
        const v = new THREE.Vector3((k % 2 ? .45 : -.45), 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), tb.rotation.y);
        const lap = makeLaptop(o.color, keep);
        lap.position.y = .77;
        add(lap, tb.position.x + v.x, tb.position.z + v.z, tb.rotation.y + (k % 2 ? Math.PI : 0) + (rand() - .5) * .4);
      } else if (/瓶|杯|水壺/.test(o.name) && tables.length) {
        const tb = tables[(i + 1) % tables.length];
        const b = makeBottle(o.color, keep);
        b.position.y = .77;
        add(b, tb.position.x + (rand() - .5) * 1.2, tb.position.z + (rand() - .5) * .5);
      } else if (/門/.test(o.name)) {
        if (i === 0) addDoor(o);
      } else if (/窗/.test(o.name)) {
        if (i < 4) addWindow(o, i);
      } else {
        const bag = /包/.test(o.name);
        const spot = occ.place(zone, bag ? .5 : .8, bag ? .4 : .8, rand) || occ.place(ROOM, .8, .8, rand);
        if (!spot) continue;
        add(bag ? makeBackpack(o.color, keep) : makeLabeledBox(o, keep), spot.x, spot.z, rand() * Math.PI * 2);
      }
    }
  }

  function addDoor(o) {
    const x = o.position === 'left' ? -RW / 4 : o.position === 'right' ? RW / 4 : 0;
    const g = new THREE.Group();
    const frame = new THREE.Mesh(keep(new THREE.BoxGeometry(1.3, 2.3, .08)), keep(new THREE.MeshStandardMaterial({ color: 0x3b3b3f, roughness: .6 })));
    frame.position.y = 1.15;
    const panel = new THREE.Mesh(keep(new THREE.BoxGeometry(1.1, 2.15, .05)), keep(new THREE.MeshStandardMaterial({ color: new THREE.Color(o.color || '#b08a5a'), roughness: .55 })));
    panel.position.set(0, 1.1, .03);
    const glass = new THREE.Mesh(keep(new THREE.PlaneGeometry(.18, 1.2)), keep(new THREE.MeshStandardMaterial({ color: 0xbfd6e6, roughness: .1, metalness: .2 })));
    glass.position.set(.3, 1.3, .06);
    const handle = new THREE.Mesh(keep(new THREE.BoxGeometry(.04, .3, .04)), keep(new THREE.MeshStandardMaterial({ color: 0xcfd2d6, metalness: .8, roughness: .3 })));
    handle.position.set(-.4, 1.05, .08);
    g.add(frame, panel, glass, handle);
    g.position.set(x, 0, -RD / 2 + .04);
    scene.add(g);
  }

  function addWindow(o, i) {
    const g = new THREE.Group();
    const glass = new THREE.Mesh(keep(new THREE.PlaneGeometry(2.2, 1.3)), keep(new THREE.MeshStandardMaterial({ color: 0xdff1ff, emissive: 0xcfe8ff, emissiveIntensity: .9 })));
    const frame = new THREE.Mesh(keep(new THREE.BoxGeometry(2.36, 1.46, .04)), keep(new THREE.MeshStandardMaterial({ color: 0xe8e8e6 })));
    frame.position.z = -.03;
    g.add(frame, glass);
    g.position.set(-RW / 2 + .04, 1.7, -3.5 + i * 2.8);
    g.rotation.y = Math.PI / 2;
    scene.add(g);
  }

  // ── 鏡頭：開場從房間前方高處推進，之後慢慢繞；可以拖曳轉視角 ──
  let dragOffset = 0, dragging = false, lastX = 0;
  const onDown = e => { dragging = true; lastX = e.clientX; };
  const onMove = e => { if (dragging) { dragOffset += (e.clientX - lastX) * .006; lastX = e.clientX; } };
  const onUp = () => { dragging = false; };
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);

  const resize = () => {
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 400;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  const INTRO = 2400;
  const look = new THREE.Vector3(0, .8, -.5);
  const start = new THREE.Vector3(0, 2.9, RD / 2 - .4);
  const t0 = performance.now();
  let raf = 0;
  const frame = now => {
    const t = now - t0;
    // 家具一件件「長」出來
    for (const p of placed) {
      const k = Math.max(0, Math.min(1, (t - p.delay) / 450));
      p.obj.scale.setScalar(easeOutBack(k) || .0001);
    }
    const a = Math.PI / 2 + (Math.max(0, t - INTRO) / 1000) * .1 + dragOffset;
    const orbit = new THREE.Vector3(Math.cos(a) * RW * .34, 1.9 + Math.sin(t / 3000) * .12, Math.sin(a) * RD * .34);
    if (t < INTRO) camera.position.lerpVectors(start, orbit, easeInOut(t / INTRO));
    else camera.position.copy(orbit);
    camera.lookAt(look);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    stop() {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('resize', resize);
      for (const d of disposables) d.dispose && d.dispose();
      renderer.dispose();
    },
    objectCount: placed.length,
  };
}

// ═════════════ 家具 ═════════════

function mat(keep, color, opts = {}) {
  return keep(new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: .6, ...opts }));
}

function makeTable(color, keep) {
  const g = new THREE.Group();
  const top = new THREE.Mesh(keep(new THREE.BoxGeometry(1.6, .05, .8)), mat(keep, color || '#e6d4b7', { roughness: .5 }));
  top.position.y = .74;
  g.add(top);
  const legMat = mat(keep, '#3a3c40', { metalness: .6, roughness: .4 });
  const legGeo = keep(new THREE.BoxGeometry(.05, .72, .05));
  for (const [x, z] of [[-.74, -.34], [.74, -.34], [-.74, .34], [.74, .34]]) {
    const l = new THREE.Mesh(legGeo, legMat);
    l.position.set(x, .36, z);
    g.add(l);
  }
  return g;
}

function makeChair(color, keep) {
  const g = new THREE.Group();
  const c = color || '#2f5fd0';
  const shell = mat(keep, c, { roughness: .45 });
  const seat = new THREE.Mesh(keep(new THREE.BoxGeometry(.46, .05, .44)), shell);
  seat.position.y = .46;
  const back = new THREE.Mesh(keep(new THREE.BoxGeometry(.46, .4, .04)), shell);
  back.position.set(0, .72, -.2);
  back.rotation.x = -.1;
  g.add(seat, back);
  const legMat = mat(keep, '#1d1e21', { metalness: .5 });
  const legGeo = keep(new THREE.CylinderGeometry(.015, .015, .46, 6));
  for (const [x, z] of [[-.2, -.18], [.2, -.18], [-.2, .18], [.2, .18]]) {
    const l = new THREE.Mesh(legGeo, legMat);
    l.position.set(x, .23, z);
    g.add(l);
  }
  return g;
}

function makeLaptop(color, keep) {
  const g = new THREE.Group();
  const body = mat(keep, color || '#3a3a3c', { metalness: .5, roughness: .35 });
  const base = new THREE.Mesh(keep(new THREE.BoxGeometry(.34, .018, .24)), body);
  base.position.y = .009;
  const lid = new THREE.Group();
  const shell = new THREE.Mesh(keep(new THREE.BoxGeometry(.34, .23, .012)), body);
  shell.position.y = .115;
  const screen = new THREE.Mesh(keep(new THREE.PlaneGeometry(.31, .2)),
    keep(new THREE.MeshStandardMaterial({ color: 0x0b1524, emissive: 0x2a6fd6, emissiveIntensity: .7 })));
  screen.position.set(0, .115, .007);
  lid.add(shell, screen);
  lid.position.set(0, .018, -.12);
  lid.rotation.x = -.25;
  g.add(base, lid);
  return g;
}

function makeBackpack(color, keep) {
  const g = new THREE.Group();
  const c = color || '#1c1c1e';
  const m = mat(keep, c === '#000000' ? '#1c1c1e' : c, { roughness: .9 });
  const bodyGeo = keep(new THREE.CapsuleGeometry(.15, .22, 4, 10));
  const b = new THREE.Mesh(bodyGeo, m);
  b.scale.set(1, 1, .65);
  b.position.y = .26;
  const pocket = new THREE.Mesh(keep(new THREE.BoxGeometry(.2, .16, .08)), m);
  pocket.position.set(0, .18, .1);
  g.add(b, pocket);
  return g;
}

function makeBottle(color, keep) {
  const g = new THREE.Group();
  const b = new THREE.Mesh(keep(new THREE.CylinderGeometry(.035, .035, .2, 14)),
    mat(keep, color || '#9fd3f7', { roughness: .15, transparent: true, opacity: .85 }));
  b.position.y = .1;
  const cap = new THREE.Mesh(keep(new THREE.CylinderGeometry(.02, .02, .03, 10)), mat(keep, '#f0f0f0'));
  cap.position.y = .215;
  g.add(b, cap);
  return g;
}

// 認不出來的物件：方塊＋名稱牌
function makeLabeledBox(o, keep) {
  const g = new THREE.Group();
  const box = new THREE.Mesh(keep(new THREE.BoxGeometry(.6, .6, .6)), mat(keep, o.color || '#9aa0a6'));
  box.position.y = .3;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(20,20,24,.8)';
  x.fillRect(0, 0, 256, 64);
  x.fillStyle = '#fff';
  x.font = 'bold 32px system-ui';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(o.name, 128, 34);
  const tex = keep(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: tex })));
  label.scale.set(.8, .2, 1);
  label.position.y = .85;
  g.add(box, label);
  return g;
}

// ═════════════ 貼圖 ═════════════

// 地板：塑膠地磚，淡淡的拼接線
function floorTexture(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const x = c.getContext('2d');
  x.fillStyle = color;
  x.fillRect(0, 0, 512, 512);
  const img = x.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = (Math.random() - .5) * 10;
    img.data[i] += v; img.data[i + 1] += v; img.data[i + 2] += v;
  }
  x.putImageData(img, 0, 0);
  x.strokeStyle = 'rgba(0,0,0,.12)';
  x.lineWidth = 2;
  for (let p = 0; p <= 512; p += 128) {
    x.beginPath(); x.moveTo(p, 0); x.lineTo(p, 512); x.stroke();
    x.beginPath(); x.moveTo(0, p); x.lineTo(512, p); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(RW / 2, RD / 2);
  return t;
}

// 天花板：方形輕鋼架
function ceilingTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#eeeeec';
  x.fillRect(0, 0, 256, 256);
  x.strokeStyle = '#c9c9c6';
  x.lineWidth = 6;
  x.strokeRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(RW / .6, RD / .6);
  return t;
}

// ═════════════ 擺放 ═════════════

const ROOM = { x0: -RW / 2 + 1, x1: RW / 2 - 1, z0: -RD / 2 + 1.2, z1: RD / 2 - 2.6 };

// 描述的「左中右、遠近」→ 房間裡的一塊區域
function zoneOf(o) {
  const xs = { left: [-RW / 2 + 1, -RW / 6], center: [-RW / 6 - 1.5, RW / 6 + 1.5], right: [RW / 6, RW / 2 - 1] }[o.position] || [-RW / 3, RW / 3];
  const zs = { far: [-RD / 2 + 1.2, -RD / 6], middle: [-RD / 6 - 1, RD / 6 + .5], near: [RD / 6, RD / 2 - 2.6] }[o.depth] || [-RD / 4, RD / 4];
  return { x0: xs[0], x1: xs[1], z0: zs[0], z1: zs[1] };
}

// 簡單的佔位格（每格 0.25 公尺），避免家具疊在一起
class Occupancy {
  constructor() { this.cells = new Set(); }
  key(i, j) { return i + ',' + j; }
  each(x, z, w, d, fn) {
    const s = .25;
    for (let i = Math.floor((x - w / 2) / s); i <= Math.floor((x + w / 2) / s); i++)
      for (let j = Math.floor((z - d / 2) / s); j <= Math.floor((z + d / 2) / s); j++) if (fn(this.key(i, j)) === false) return false;
    return true;
  }
  free(x, z, w, d) {
    if (x - w / 2 < -RW / 2 + .3 || x + w / 2 > RW / 2 - .3 || z - d / 2 < -RD / 2 + .3 || z + d / 2 > RD / 2 - .3) return false;
    return this.each(x, z, w, d, k => !this.cells.has(k));
  }
  mark(x, z, w, d) { this.each(x, z, w, d, k => { this.cells.add(k); }); }
  place(zone, w, d, rand) {
    for (let t = 0; t < 60; t++) {
      const rot90 = rand() < .2;
      const [ww, dd] = rot90 ? [d, w] : [w, d];
      const x = zone.x0 + ww / 2 + rand() * Math.max(0, zone.x1 - zone.x0 - ww);
      const z = zone.z0 + dd / 2 + rand() * Math.max(0, zone.z1 - zone.z0 - dd);
      // 桌子周圍多留一圈，椅子才擺得下
      const pad = w > 1 ? .9 : .1;
      if (this.free(x, z, ww + pad, dd + pad)) { this.mark(x, z, ww + pad * .3, dd + pad * .3); return { x, z, rot90 }; }
    }
    return null;
  }
}

// ═════════════ 小工具 ═════════════

function lightest(pal) {
  const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return .299 * r + .587 * g + .114 * b; };
  return [...pal].sort((a, b) => lum(b) - lum(a))[0];
}

function seeded(seed) {
  let h = 2166136261;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function easeOutBack(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c = 1.5;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
}

function easeInOut(t) {
  return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
