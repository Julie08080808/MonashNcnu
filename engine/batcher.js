// Static batching: merges thousands of procedural parts into a few draw calls.
//  - props are merged per spatial chunk + material (palette proxies share one material via vertex colours)
//  - buildings / trees ("self") are merged per object so they can fade when they hide the player
//  - objects flagged userData.dynamic (steam, spinning icons) stay live
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const KEEP = new Set(['position', 'normal', 'uv']);
// invisible in the colour pass (writes nothing) but rendered into the shadow map
const SHADOW_MAT = new THREE.MeshBasicMaterial({ color: 0, colorWrite: false, depthWrite: false });

function prep(mesh, palette) {
  const g = mesh.geometry.clone();
  g.applyMatrix4(mesh.matrixWorld);
  for (const k of Object.keys(g.attributes)) if (!KEEP.has(k)) g.deleteAttribute(k);
  g.morphAttributes = {};
  g.clearGroups();
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (palette) {
    const c = mesh.material.userData.vc, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  return g;
}

function walk(node, fn) {
  for (const ch of [...node.children]) {
    if (ch.userData.dynamic) { fn(ch, true); continue; }
    fn(ch, false);
    walk(ch, fn);
  }
}

export function batchAssets(assets, { chunk = 20 } = {}) {
  const root = new THREE.Group(); root.name = 'world-static';
  const dynamic = new THREE.Group(); dynamic.name = 'world-dynamic'; root.add(dynamic);
  const buckets = new Map(), lights = [], anims = [], occluders = [], live = [];
  const v = new THREE.Vector3();

  for (const a of assets) {
    a.updateMatrixWorld(true);
    const ud = a.userData || {};
    for (const l of ud.lights || []) lights.push({ ...l, p: v.set(...l.p).applyMatrix4(a.matrixWorld).clone() });
    for (const an of ud.anims || []) anims.push(an);
    if (ud.batch === 'none') { root.add(a); live.push(a); continue; }
    let target = root, base;
    if (ud.batch === 'self') {
      target = new THREE.Group(); target.userData = { kind: ud.kind, occluder: ud.occluder, id: ud.id };
      root.add(target); base = 'a' + a.id;
      if (ud.occluder) occluders.push({ group: target, kind: ud.kind });
    } else base = 'c' + Math.floor(a.position.x / chunk) + ',' + Math.floor(a.position.z / chunk);

    walk(a, (o, isDyn) => {
      if (isDyn) { dynamic.attach(o); return; }
      if (!o.isMesh || !o.visible) return;
      if (o.userData.shadowProxy) {
        const sp = new THREE.Mesh(o.geometry, SHADOW_MAT); sp.matrixAutoUpdate = false; sp.matrix.copy(o.matrixWorld); sp.matrixWorld.copy(o.matrixWorld);
        sp.castShadow = true; sp.receiveShadow = false; sp.userData.shadowProxy = true; sp.renderOrder = -1; target.add(sp); target.userData.hasProxy = true; return;
      }
      const mat = o.material, palette = mat.userData?.palette;
      const m = palette || mat;
      const key = base + '|' + m.uuid;
      let b = buckets.get(key);
      if (!b) { b = { mat: m, palette: !!palette, geos: [], target, indexed: true }; buckets.set(key, b); }
      const g = prep(o, !!palette);
      if (!g.index) b.indexed = false;
      b.geos.push(g);
    });
  }

  for (const b of buckets.values()) {
    let geos = b.geos;
    if (!b.indexed) geos = geos.map(g => { const n = g.index ? g.toNonIndexed() : g; return n; });
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) { console.warn('[batcher] merge failed for', b.mat.name); continue; }
    if (geos.length > 1) for (const g of b.geos) g.dispose();
    merged.computeBoundingSphere(); merged.computeBoundingBox();
    const mesh = new THREE.Mesh(merged, b.mat);
    const basic = b.mat.isMeshBasicMaterial;
    mesh.castShadow = !basic && !b.mat.transparent && !b.mat.userData.noShadow && !b.target.userData.hasProxy;
    mesh.receiveShadow = !basic;
    if (b.mat.transparent) mesh.renderOrder = b.mat.depthWrite === false ? 2 : 1;
    b.target.add(mesh);
  }

  for (const o of occluders) { o.box = new THREE.Box3().setFromObject(o.group); o.opacity = 1; }
  for (const l of live) l.traverse(o => { if (o.isMesh) { o.castShadow = !o.material.isMeshBasicMaterial && !o.material.transparent; o.receiveShadow = true; } });
  return { root, dynamic, lights, anims, occluders };
}
