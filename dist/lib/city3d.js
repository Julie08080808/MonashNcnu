// 街景 → 3D 街道動畫（three.js）
//
//   renderCity3D(canvas, maze, photo) → { stop() }
//
// 鏡頭先從空中俯衝下來（大樓一棟棟升起），再跟在一台車後面，沿迷宮最短路線開到出口。
// 風格：白天的「陽光海岸都市」——藍天、真實光影、人行道、棕櫚樹。
// 路面（深灰柏油＋淺色人行道）和建築（照片牆面＋淺色屋頂）用明顯不同的顏色，一眼分得出哪裡能走。
// 這只是 B 頁面上的預覽；遊戲裡真正的 3D 迷宮由組員 A、C 負責（可參考這份程式）。
import * as THREE from '../three/three.module.js';

const C = 4; // 一格 = 4 公尺

export function renderCity3D(canvas, m, photo) {
  const n = m.size.w;
  const pal = m.palette;
  const rand = seeded(m.seed);
  const disposables = [];
  const keep = x => (disposables.push(x), x);

  // ── 基本設定 ──
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;               // 大樓的影子落在路上，立體感差很多
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = keep(skyTexture());
  scene.fog = new THREE.Fog(0xcfe0ee, 45, 170);    // 遠處淡淡的空氣感
  const camera = new THREE.PerspectiveCamera(60, 3 / 4, 0.1, 400);

  scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x8a7a66, 1.25));
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
  sun.position.set(-45, 70, 35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const half = n * C / 2 + 8;
  Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 220 });
  sun.shadow.bias = -0.0006;
  scene.add(sun);

  const world = (x, y) => new THREE.Vector3((x - n / 2 + .5) * C, 0, (y - n / 2 + .5) * C);

  // ── 地面＋分隔線 ──
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(600, 600)), keep(new THREE.MeshStandardMaterial({ map: keep(asphaltTexture()), roughness: .95 })));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const dashes = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m.grid[y][x] !== '.') continue;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      if (!m.grid[y + dy] || m.grid[y + dy][x + dx] !== '.') continue;
      const a = world(x, y), b = world(x + dx, y + dy);
      for (const f of [.25, .75]) dashes.push({ p: a.clone().lerp(b, f), rot: dx ? Math.PI / 2 : 0 });
    }
  }
  const dashMesh = new THREE.InstancedMesh(
    keep(new THREE.PlaneGeometry(.22, 1.1).rotateX(-Math.PI / 2)),
    keep(new THREE.MeshBasicMaterial({ color: 0xffd25a })),
    Math.max(1, dashes.length));
  const tmp = new THREE.Object3D();
  dashes.forEach((d, i) => {
    tmp.position.set(d.p.x, .02, d.p.z);
    tmp.rotation.set(0, d.rot, 0);
    tmp.scale.set(1, 1, 1);
    tmp.updateMatrix();
    dashMesh.setMatrixAt(i, tmp.matrix);
  });
  dashMesh.count = dashes.length;
  scene.add(dashMesh);

  // ── 人行道：路靠牆的那一邊，鋪一條墊高的淺色人行道（路和建築的分界）──
  const curbs = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m.grid[y][x] !== '.') continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const isWall = !m.grid[y + dy] || m.grid[y + dy][x + dx] !== '.';
      if (!isWall) continue;
      const p = world(x, y);
      curbs.push({ x: p.x + dx * (C / 2 - .45), z: p.z + dy * (C / 2 - .45), rot: dx ? Math.PI / 2 : 0 });
    }
  }
  const curbMesh = new THREE.InstancedMesh(
    keep(new THREE.BoxGeometry(C + .9, .22, .9).translate(0, .11, 0)),
    keep(new THREE.MeshStandardMaterial({ color: 0xd6d0c4, roughness: .9 })),
    Math.max(1, curbs.length));
  curbs.forEach((k, i) => {
    tmp.position.set(k.x, 0, k.z);
    tmp.rotation.set(0, k.rot, 0);
    tmp.scale.set(1, 1, 1);
    tmp.updateMatrix();
    curbMesh.setMatrixAt(i, tmp.matrix);
  });
  curbMesh.count = curbs.length;
  curbMesh.receiveShadow = true;
  scene.add(curbMesh);

  // ── 棕櫚樹：種在人行道上（隨機挑一些）──
  const palms = curbs.filter(() => rand() < .09).slice(0, 26);
  const trunkMesh = new THREE.InstancedMesh(
    keep(new THREE.CylinderGeometry(.14, .24, 7, 7).translate(0, 3.5, 0)),
    keep(new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 1 })),
    Math.max(1, palms.length));
  const frondMesh = new THREE.InstancedMesh(
    keep(new THREE.ConeGeometry(.55, 3.4, 4).rotateX(Math.PI / 2).translate(0, 0, 1.7).scale(1, .25, 1)),
    keep(new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: .8 })),
    Math.max(1, palms.length * 7));
  let fi = 0;
  palms.forEach((k, i) => {
    const lean = (rand() - .5) * .18;
    tmp.position.set(k.x, .2, k.z);
    tmp.rotation.set(lean, 0, lean, 'XYZ');
    tmp.scale.set(1, .9 + rand() * .3, 1);
    tmp.updateMatrix();
    trunkMesh.setMatrixAt(i, tmp.matrix);
    const top = new THREE.Vector3(0, 7 * tmp.scale.y, 0).applyEuler(tmp.rotation).add(tmp.position);
    for (let j = 0; j < 7; j++) {
      tmp.position.copy(top);
      tmp.rotation.set(.35 + rand() * .25, j / 7 * Math.PI * 2 + rand() * .3, 0, 'YXZ');
      tmp.scale.set(1, 1, 1);
      tmp.updateMatrix();
      frondMesh.setMatrixAt(fi++, tmp.matrix);
    }
  });
  trunkMesh.count = palms.length;
  frondMesh.count = fi;
  trunkMesh.castShadow = frondMesh.castShadow = true;
  scene.add(trunkMesh, frondMesh);

  // ── 建築：牆面貼照片（切成 6 段，各棟用不同段），屋頂用 AI 給的牆色 ──
  const K = 6;
  // 屋頂：淺色水泥（從空中看，建築是淺色方塊、路是深色，一眼分得出來）
  const roofMat = keep(new THREE.MeshStandardMaterial({ color: new THREE.Color(0xc9c2b6).lerp(new THREE.Color(pal.wall), .2), roughness: .9 }));
  const bottomMat = keep(new THREE.MeshBasicMaterial({ color: 0x000000 }));
  const sideMats = Array.from({ length: K }, (_, k) => {
    const tex = keep(facadeTexture(photo, k, K));
    return keep(new THREE.MeshStandardMaterial({ map: tex, roughness: .75, metalness: .05 }));
  });
  const boxGeo = keep(new THREE.BoxGeometry(C, 1, C).translate(0, .5, 0));
  const walls = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m.grid[y][x] !== '#') continue;
    const tall = rand() < .08;
    walls.push({ x, y, k: Math.floor(rand() * K), h: tall ? 16 + rand() * 10 : 6 + rand() * 6, delay: 0 });
  }
  const center = (n - 1) / 2;
  walls.forEach(w => { w.delay = Math.hypot(w.x - center, w.y - center) / n * 1400 + rand() * 250; });
  const groups = sideMats.map((mat, k) => {
    const list = walls.filter(w => w.k === k);
    const mats = [mat, mat, roofMat, bottomMat, mat, mat];
    const mesh = new THREE.InstancedMesh(boxGeo, mats, Math.max(1, list.length));
    mesh.count = list.length;
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return { mesh, list };
  });
  const placeWalls = t => {
    for (const { mesh, list } of groups) {
      list.forEach((w, i) => {
        const r = easeOutBack(Math.max(0, Math.min(1, (t - w.delay) / 650)));
        const p = world(w.x, w.y);
        tmp.position.set(p.x, 0, p.z);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.set(1, Math.max(.001, w.h * r), 1);
        tmp.updateMatrix();
        mesh.setMatrixAt(i, tmp.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
  placeWalls(0);

  // ── 出生點、出口光柱、錯位區 ──
  const spawnMat = keep(new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: .8 }));
  const discGeo = keep(new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2));
  for (const s of m.spawns) {
    const d = new THREE.Mesh(discGeo, spawnMat);
    d.position.copy(world(s.x, s.y)).setY(.03);
    scene.add(d);
  }
  const glow = (color, opacity) => keep(new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
  }));
  const exitPos = world(m.exit.x, m.exit.y);
  const beam = new THREE.Mesh(keep(new THREE.CylinderGeometry(1, 1.3, 60, 20, 1, true).translate(0, 30, 0)), glow(0xffc35a, .45));
  beam.position.copy(exitPos);
  scene.add(beam);
  const zones = m.glitchZones.map((z, i) => {
    const r = (z.r + .5) * C * .8;
    const g = new THREE.Group();
    const outer = new THREE.Mesh(keep(new THREE.CylinderGeometry(r, r, 7, 32, 1, true).translate(0, 3.5, 0)), glow(0xff3cc8, .3));
    const inner = new THREE.Mesh(keep(new THREE.CylinderGeometry(r * .8, r * .8, 7, 32, 1, true).translate(0, 3.5, 0)), glow(0x3cf0ff, .25));
    g.add(outer, inner);
    g.position.copy(world(z.x, z.y));
    scene.add(g);
    return { g, outer, inner, phase: i * 1.7 };
  });

  // ── 車子 ──
  const car = new THREE.Group();
  const bodyMat = keep(new THREE.MeshStandardMaterial({ color: 0x2f8fe0, roughness: .3, metalness: .2 }));
  const body = new THREE.Mesh(keep(new THREE.BoxGeometry(1.7, .55, 3.4)), bodyMat);
  body.position.y = .55;
  const cabin = new THREE.Mesh(keep(new THREE.BoxGeometry(1.4, .55, 1.7)), keep(new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: .15, metalness: .3 })));
  cabin.position.set(0, 1.08, -.2);
  body.castShadow = cabin.castShadow = true;
  car.add(body, cabin);
  const wheelGeo = keep(new THREE.CylinderGeometry(.36, .36, .3, 14).rotateZ(Math.PI / 2));
  const wheelMat = keep(new THREE.MeshStandardMaterial({ color: 0x151515, roughness: .9 }));
  for (const [x, z] of [[-.85, 1.1], [.85, 1.1], [-.85, -1.1], [.85, -1.1]]) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(x, .36, z);
    car.add(w);
  }
  const lightGeo = keep(new THREE.BoxGeometry(.4, .16, .05));
  for (const x of [-.55, .55]) {
    const tail = new THREE.Mesh(lightGeo, keep(new THREE.MeshBasicMaterial({ color: 0xff2a2a })));
    tail.position.set(x, .62, -1.72);
    const head = new THREE.Mesh(lightGeo, keep(new THREE.MeshBasicMaterial({ color: 0xfff4c8 })));
    head.position.set(x, .62, 1.72);
    car.add(tail, head);
  }
  scene.add(car);

  // ── 路線：每個出生點沿最短路開到出口（用平滑曲線，轉彎比較自然）──
  const dist = bfsFrom(m.grid, m.exit);
  const runs = m.spawns.map(s => pathToExit(dist, s)).filter(p => p.length > 1)
    .map(p => {
      const curve = new THREE.CatmullRomCurve3(p.map(([x, y]) => world(x, y).setY(0)), false, 'centripetal', .3);
      return { curve, len: curve.getLength() };
    });
  const SPEED = 9; // 公尺／秒
  let runIndex = 0, runStart = 0;

  // ── 鏡頭 ──
  const aerial = new THREE.Vector3(0, n * C * 1.05, n * C * .75);
  const camLook = new THREE.Vector3();
  const desiredPos = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  camera.position.copy(aerial);
  camera.lookAt(0, 0, 0);

  const resize = () => {
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 400;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  // ── 每一格畫面 ──
  const INTRO = 2600;
  const t0 = performance.now();
  let last = t0, raf = 0, fading = 0;
  const frame = now => {
    const t = now - t0, dt = Math.min(.05, (now - last) / 1000);
    last = now;
    if (t < 2400) placeWalls(t);

    // 車子位置
    let carPos = world(m.spawns[0].x, m.spawns[0].y), tangent = new THREE.Vector3(0, 0, 1);
    if (runs.length) {
      if (!runStart) runStart = Math.max(now, t0 + INTRO * .55);
      const run = runs[runIndex % runs.length];
      const u = Math.max(0, (now - runStart) / 1000 * SPEED / run.len);
      if (u > 1.12) {
        // 到出口了 → 淡出，換下一個出生點
        runIndex++; runStart = now; fading = now;
      }
      const uu = Math.min(1, u);
      carPos = run.curve.getPointAt(uu);
      tangent = run.curve.getTangentAt(Math.min(.999, uu)).normalize();
    }
    car.position.copy(carPos);
    car.rotation.y = Math.atan2(tangent.x, tangent.z);

    // 鏡頭：開場從空中俯衝，之後跟在車後面
    desiredPos.copy(carPos).addScaledVector(tangent, -6.5).add(new THREE.Vector3(0, 4.6, 0));
    desiredLook.copy(carPos).addScaledVector(tangent, 6).setY(1.4);
    if (t < INTRO) {
      // 開場分兩段：先在高空移到車子正上方，再垂直降下來（不會穿過大樓）
      const k = t / INTRO;
      const above = desiredPos.clone().setY(48);
      if (k < .55) {
        const e = easeInOut(k / .55);
        camera.position.lerpVectors(aerial, above, e);
        camLook.lerpVectors(new THREE.Vector3(0, 0, 0), carPos, e);
      } else {
        const e = easeInOut((k - .55) / .45);
        camera.position.lerpVectors(above, desiredPos, e);
        camLook.lerpVectors(carPos, desiredLook, e);
      }
    } else {
      const f = 1 - Math.exp(-dt * 4);
      camera.position.lerp(desiredPos, f);
      camLook.lerp(desiredLook, f);
    }
    if (fading && now - fading < 60) { camera.position.copy(desiredPos); camLook.copy(desiredLook); }
    camera.lookAt(camLook);

    // 錯位區：閃爍、抖動
    for (const z of zones) {
      const s = Math.sin(now / 240 + z.phase);
      z.outer.material.opacity = .14 + .1 * s;
      z.inner.material.opacity = .1 + .08 * Math.sin(now / 170 + z.phase);
      z.g.rotation.y += dt * .8;
      z.g.position.x += (Math.random() < .04 ? (Math.random() - .5) * .6 : 0);
      z.g.scale.y = 1 + (Math.random() < .05 ? Math.random() * .4 : 0);
    }
    beam.material.opacity = .35 + .12 * Math.sin(now / 300);

    // 換路線時，畫面短暫變暗
    canvas.style.opacity = fading && now - fading < 220 ? '0.15' : '1';

    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);

  return {
    stop() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      for (const { mesh } of groups) mesh.dispose();
      for (const mesh of [dashMesh, curbMesh, trunkMesh, frondMesh]) mesh.dispose();
      for (const d of disposables) d.dispose && d.dispose();
      renderer.dispose();
      canvas.style.opacity = '1';
    },
  };
}

// ── 天空：白天的藍天，地平線偏暖，右上角有太陽的光暈 ──
function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#3f86d6');
  g.addColorStop(.55, '#8fc3ee');
  g.addColorStop(.82, '#d9e8f2');
  g.addColorStop(1, '#f3e2c6');
  x.fillStyle = g;
  x.fillRect(0, 0, 512, 512);
  const sun = x.createRadialGradient(400, 110, 4, 400, 110, 170);
  sun.addColorStop(0, 'rgba(255, 252, 235, 1)');
  sun.addColorStop(.08, 'rgba(255, 245, 210, .9)');
  sun.addColorStop(1, 'rgba(255, 240, 200, 0)');
  x.fillStyle = sun;
  x.fillRect(0, 0, 512, 512);
  // 幾朵淡淡的雲
  x.fillStyle = 'rgba(255,255,255,.35)';
  for (const [cx, cy, w] of [[110, 150, 90], [200, 120, 60], [300, 210, 110]]) {
    x.beginPath(); x.ellipse(cx, cy, w, w * .22, 0, 0, Math.PI * 2); x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ── 牆面貼圖：照片當牆面顏色，上面加一排排玻璃窗，最底下一層是店面 ──
function facadeTexture(photo, k, K) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 512;
  const x = c.getContext('2d');
  const sw = photo.width / K;
  x.filter = 'saturate(1.15) contrast(1.05) brightness(1.05)';
  x.drawImage(photo, k * sw, 0, sw, photo.height, 0, 0, 256, 512);
  x.filter = 'none';
  // 玻璃窗：深藍色玻璃＋上半部天空反光＋窗框
  for (let yy = 26; yy < 440; yy += 62) {
    for (let xx = 18; xx < 256; xx += 60) {
      const g = x.createLinearGradient(0, yy, 0, yy + 40);
      g.addColorStop(0, 'rgba(190, 220, 245, .85)');
      g.addColorStop(.45, 'rgba(70, 110, 150, .85)');
      g.addColorStop(1, 'rgba(25, 40, 60, .9)');
      x.fillStyle = g;
      x.fillRect(xx, yy, 40, 40);
      x.strokeStyle = 'rgba(235, 235, 230, .9)';
      x.lineWidth = 3;
      x.strokeRect(xx, yy, 40, 40);
    }
  }
  // 一樓店面：深色玻璃＋遮陽棚
  x.fillStyle = 'rgba(20, 28, 38, .85)';
  x.fillRect(0, 452, 256, 60);
  x.fillStyle = ['#c8553d', '#2f6690', '#3a7d44', '#d9a441', '#7b4b94', '#d1495b'][k % 6];
  x.fillRect(0, 440, 256, 14);
  // 牆面的明暗：上亮下暗一點
  const shadeG = x.createLinearGradient(0, 0, 0, 512);
  shadeG.addColorStop(0, 'rgba(255,255,255,.08)');
  shadeG.addColorStop(1, 'rgba(0,0,0,.18)');
  x.fillStyle = shadeG;
  x.fillRect(0, 0, 256, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ── 柏油路：深灰色加細細的顆粒 ──
function asphaltTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#4a4b50';
  x.fillRect(0, 0, 256, 256);
  const img = x.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = (Math.random() - .5) * 26;
    img.data[i] += v; img.data[i + 1] += v; img.data[i + 2] += v;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(60, 60);
  return t;
}

// ── 小工具 ──
function bfsFrom(grid, start) {
  const dist = grid.map(row => Array(row.length).fill(-1));
  const q = [[start.x, start.y]];
  dist[start.y][start.x] = 0;
  for (let i = 0; i < q.length; i++) {
    const [x, y] = q[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (grid[ny] && grid[ny][nx] === '.' && dist[ny][nx] < 0) { dist[ny][nx] = dist[y][x] + 1; q.push([nx, ny]); }
    }
  }
  return dist;
}

function pathToExit(dist, s) {
  const path = [[s.x, s.y]];
  let [x, y] = [s.x, s.y];
  while (dist[y] && dist[y][x] > 0) {
    const next = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [x + dx, y + dy])
      .find(([nx, ny]) => dist[ny] && dist[ny][nx] === dist[y][x] - 1);
    if (!next) break;
    [x, y] = next;
    path.push(next);
  }
  return path;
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
  const c = 1.4;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
}

function easeInOut(t) {
  return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
