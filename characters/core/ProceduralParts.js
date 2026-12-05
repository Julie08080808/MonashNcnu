// Geometry helpers for sculpting stylized procedural characters: swept strands (hair locks, trims,
// ribbons), lathe shells, crystals, extruded silhouettes, canvas textures, and a per-joint merge pass
// that collapses static parts into one mesh per material to keep draw calls low.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/** Direction on a sphere: theta from +Y (0 = top), phi from +Z towards +X. */
export function sph(theta, phi, r = 1, c = null) {
  const s = Math.sin(theta);
  const v = new THREE.Vector3(s * Math.sin(phi) * r, Math.cos(theta) * r, s * Math.cos(phi) * r);
  return c ? v.add(c) : v;
}

/** LatheGeometry from [radius, y] pairs. */
export function lathe(pts, segs = 24, phiStart = 0, phiLength = Math.PI * 2) {
  // LatheGeometry faces outward only when the profile runs bottom → top
  if (pts.length > 1 && pts[0][1] > pts[pts.length - 1][1]) pts = [...pts].reverse();
  return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)), segs, phiStart, phiLength);
}

/** Ring-shaped lathe (a "torus" with an arbitrary cross-section ellipse) at radius R, height y. */
export function band(R, y, rw, rh, segs = 28, ring = 6) {
  const pts = [];
  for (let i = 0; i <= ring; i++) { const a = -Math.PI / 2 + i / ring * Math.PI * 2; pts.push([R + Math.cos(a) * rw, y + Math.sin(a) * rh]); }
  return lathe(pts, segs);
}

/**
 * Sweep an elliptical, tapering cross-section along a smooth curve.
 * @param {THREE.Vector3[]} points control points
 * @param {object} o  width/thickness (half sizes), profile(t)→scale, up: Vector3 | (P)=>Vector3 orientation reference
 */
export function strand(points, { width = .05, thickness = .02, profile = t => 1 - t * t, segs = 14, radial = 8, up = V3(0, 1, 0), closed = false } = {}) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
  const pos = [], uv = [], idx = [];
  const T = new THREE.Vector3(), side = new THREE.Vector3(), nrm = new THREE.Vector3(), ref = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, P = curve.getPoint(t); curve.getTangent(t, T);
    if (typeof up === 'function') ref.copy(up(P)); else ref.copy(up);
    side.crossVectors(T, ref); if (side.lengthSq() < 1e-8) side.set(1, 0, 0); side.normalize();
    nrm.crossVectors(side, T).normalize();
    const k = Math.max(0, profile(t));
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * Math.PI * 2, cx = Math.cos(a) * width * k, cy = Math.sin(a) * thickness * Math.max(k, .25);
      pos.push(P.x + side.x * cx + nrm.x * cy, P.y + side.y * cx + nrm.y * cy, P.z + side.z * cx + nrm.z * cy);
      uv.push(j / radial, t);
    }
  }
  const R = radial + 1;
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * R + j, b = a + R, c = b + 1, d = a + 1;
    idx.push(a, b, d, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Faceted crystal (bipyramid) — `sides` 4 gives the classic diamond gem. */
export function crystal(r, top, bottom, sides = 4) {
  const g = lathe([[0, -bottom], [r, 0], [0, top]], sides, Math.PI / sides);
  const n = g.toNonIndexed(); g.dispose(); n.computeVertexNormals();
  return n;
}

/** Flat rhombus extruded with a bevel (forehead gem, clasps). Faces +Z. */
export function rhombus(w, h, depth = .01, bevel = .004) {
  const s = new THREE.Shape();
  s.moveTo(0, h); s.lineTo(w, 0); s.lineTo(0, -h); s.lineTo(-w, 0); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 1 });
  g.translate(0, 0, -depth / 2); return g;
}

export function canvasTexture(w, h, draw, { srgb = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Deform every vertex of a geometry in place. */
export function deform(geo, fn) {
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { fn(v.fromBufferAttribute(p, i), i); p.setXYZ(i, v.x, v.y, v.z); }
  geo.computeVertexNormals();
  return geo;
}

/** Add a mesh to `parent` (position, rotation, scale) and return it. */
export function part(parent, geo, mat, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...p); m.rotation.set(...r);
  if (typeof s === 'number') m.scale.setScalar(s); else m.scale.set(...s);
  parent.add(m);
  return m;
}

function normalizeAttrs(g) {
  g = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  g.morphAttributes = {};
  g.clearGroups();
  return g;
}

/**
 * For every joint (Group) under `root`, merge its direct static Mesh children that share a material into a
 * single mesh. Meshes with userData.keep (animated / transparent decals) are left untouched.
 */
export function mergeStatic(root) {
  const joints = []; root.traverse(o => { if (!o.isMesh) joints.push(o); });
  let before = 0, after = 0;
  for (const j of joints) {
    const byMat = new Map();
    for (const c of j.children) if (c.isMesh && !c.userData.keep && c.children.length === 0) {
      if (!byMat.has(c.material)) byMat.set(c.material, []);
      byMat.get(c.material).push(c);
    }
    for (const [mat, list] of byMat) {
      before += list.length;
      if (list.length < 2) { after += list.length; continue; }
      const geos = list.map(m => { m.updateMatrix(); return normalizeAttrs(m.geometry).applyMatrix4(m.matrix); });
      const merged = mergeGeometries(geos, false);
      geos.forEach(g => g.dispose());
      if (!merged) { after += list.length; continue; }
      for (const m of list) { m.removeFromParent(); m.geometry.dispose(); }
      const mesh = new THREE.Mesh(merged, mat); mesh.name = `${j.name || 'joint'}:${mat.name || 'mat'}`;
      j.add(mesh); after++;
    }
  }
  return { before, after };
}
