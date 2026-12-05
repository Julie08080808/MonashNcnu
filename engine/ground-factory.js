// Ground & road builder: textured surfaces with world-space UVs, curbs, gutters, crosswalks,
// lane markings, manholes, drain grates, stains and planting beds — all data driven.
import * as THREE from 'three';
import { G, M, put, B, Bx, TEX } from './materials.js';

const PI = Math.PI;
function worldUV(geo) {
  const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i); uv[i * 2 + 1] = -p.getZ(i); }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
function rectGeo(x, z, w, d, y) {
  const g = new THREE.PlaneGeometry(w, d); g.rotateX(-PI / 2); g.translate(x + w / 2, y, z + d / 2); return worldUV(g);
}
function circleGeo(cx, cz, r, y, seg = 48) {
  const g = new THREE.CircleGeometry(r, seg); g.rotateX(-PI / 2); g.translate(cx, y, cz); return worldUV(g);
}
function ringGeo(cx, cz, r1, r2, y) { const g = new THREE.RingGeometry(r1, r2, 56); g.rotateX(-PI / 2); g.translate(cx, y, cz); return worldUV(g); }

const SURF = {
  paving: ['paving', '#ffffff', .42], plaza: ['plaza', '#ffffff', .45], sidewalk: ['sidewalk', '#ffffff', .55],
  asphalt: ['asphalt', '#ffffff', .5], concrete: ['concrete', '#c9c6cc', .7], grass: ['grass', '#ffffff', .95],
  stone: ['stone', '#ffffff', .6], dirt: ['concrete', '#6a5446', .95],
};

// Each surface -> a lightweight Group that the batcher merges per chunk.
export function buildGround(surfaces = []) {
  const out = [];
  for (const s of surfaces) {
    const g = new THREE.Group(); g.userData = { batch: 'chunk', lights: [], anims: [] };
    try {
      switch (s.kind) {
        case 'rect': {
          const [name, col, rough] = SURF[s.tex] || SURF.concrete;
          g.add(new THREE.Mesh(rectGeo(...s.rect, s.y ?? 0), M.ground(name, s.color || col, rough)));
          g.position.set(0, 0, 0);
          break;
        }
        case 'circle': {
          const [name, col, rough] = SURF[s.tex] || SURF.stone;
          g.add(new THREE.Mesh(circleGeo(s.center[0], s.center[1], s.r, s.y ?? .02), M.ground(name, s.color || col, rough)));
          break;
        }
        case 'ring': { g.add(new THREE.Mesh(ringGeo(s.center[0], s.center[1], s.r1, s.r2, s.y ?? .04), s.neon ? M.neon(s.color, s.k ?? 1.8) : M.ground('stone', s.color || '#d8d0c0', .5))); break; }
        case 'curb': {
          const [x, z, w, d] = s.rect;
          B(g, w, s.h ?? .16, d, M.tex('concrete', s.color || '#b9b4ae', .75), x + w / 2, 0, z + d / 2, .03);
          break;
        }
        case 'gutter': {
          const [x, z, w, d] = s.rect, along = w > d;
          g.add(new THREE.Mesh(rectGeo(x, z, w, d, .03), M.ground('concrete', '#5a5860', .55)));
          const L = along ? w : d;
          for (let t = 1.5; t < L - .5; t += 4.5) {
            const gx = along ? x + t : x + w / 2, gz = along ? z + d / 2 : z + t;
            put(g, G.plane(.9, .4), M.paper(TEX.grate(), 'grate'), gx, .036, gz, -PI / 2, 0, along ? 0 : PI / 2);
          }
          break;
        }
        case 'crosswalk': {
          const [x, z, w, d] = s.rect, alongX = s.dir === 'x';
          const L = alongX ? d : w, n = Math.floor(L / .9);
          for (let i = 0; i < n; i++) {
            const o = (i + .5) * L / n;
            if (alongX) g.add(new THREE.Mesh(rectGeo(x + .2, z + o - .25, w - .4, .5, .032), M.marking('#eef0ea', .88)));
            else g.add(new THREE.Mesh(rectGeo(x + o - .25, z + .2, .5, d - .4, .032), M.marking('#eef0ea', .88)));
          }
          break;
        }
        case 'line': {
          const [x, z, w, d] = s.rect;
          if (s.dash) {
            const alongX = w > d, L = alongX ? w : d;
            for (let t = 0; t < L; t += s.dash + s.gap) {
              const len = Math.min(s.dash, L - t);
              g.add(new THREE.Mesh(alongX ? rectGeo(x + t, z, len, d, .031) : rectGeo(x, z + t, w, len, .031), M.marking(s.color || '#f2f0e6', .8)));
            }
          } else g.add(new THREE.Mesh(rectGeo(x, z, w, d, .031), M.marking(s.color || '#f2f0e6', .8)));
          break;
        }
        case 'manhole': put(g, G.circle(.55, 20), M.paper(TEX.manhole(), 'manhole'), s.at[0], .034, s.at[1], -PI / 2); break;
        case 'grate': put(g, G.plane(.9, .45), M.paper(TEX.grate(), 'grate'), s.at[0], .036, s.at[1], -PI / 2, 0, s.rot || 0); break;
        case 'stain': put(g, G.plane(1, 1), M.blob(s.op ?? .22), s.at[0], .033, s.at[1], -PI / 2, 0, Math.random() * 3, s.r * 2, s.r * 1.4, 1); break;
        case 'puddle': {
          const m = put(g, G.circle(1, 20), M.glass('#141c2a'), s.at[0], .033, s.at[1], -PI / 2, 0, 0, s.r, s.r * .6, 1);
          m.material = puddleMat(); break;
        }
        case 'bed': {
          const [x, z, w, d] = s.rect;
          for (const [bx, bz, bw, bd] of [[x, z, w, .14], [x, z + d - .14, w, .14], [x, z, .14, d], [x + w - .14, z, .14, d]]) B(g, bw, .22, bd, M.tex('stone', '#a8a296', .8), bx + bw / 2, 0, bz + bd / 2, .02);
          g.add(new THREE.Mesh(rectGeo(x + .14, z + .14, w - .28, d - .28, .05), M.ground('grass', '#d8ffd8', .95)));
          break;
        }
        case 'glow': put(g, G.plane(1, 1), M.decal(s.color, s.strength ?? .4), s.at[0], .034, s.at[1], -PI / 2, 0, 0, s.r * 2, s.r * 2, 1); break;
        default: continue;
      }
    } catch (e) { console.warn('[ground] skipped surface', s, e); continue; }
    if (g.children.length) out.push(g);
  }
  return out;
}
let _puddle;
function puddleMat() { return _puddle ||= new THREE.MeshStandardMaterial({ color: '#0e1420', roughness: .02, metalness: .9, transparent: true, opacity: .55, depthWrite: false, envMapIntensity: 2 }); }

// Huge dark apron around the playable world so the camera never shows the void.
export function buildApron(width, depth) {
  const g = new THREE.Group(); g.userData = { batch: 'none' };
  const m = new THREE.Mesh(rectGeo(-260, -260, width + 520, depth + 520, -.02), M.ground('asphalt', '#7a7f90', .6));
  m.receiveShadow = true; g.add(m);
  return g;
}
