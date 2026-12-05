// Optional GLB/GLTF models. A procedural fallback is always built first; a model only replaces it
// once it has loaded, and any loading error just keeps the fallback (the game never breaks).
import * as THREE from 'three';

const cache = new Map();
let loaderPromise;
function getLoader() {
  loaderPromise ||= import('three/addons/loaders/GLTFLoader.js').then(m => new m.GLTFLoader());
  return loaderPromise;
}
export function loadModel(url) {
  if (!cache.has(url)) cache.set(url, getLoader().then(l => l.loadAsync(url)).then(g => g.scene));
  return cache.get(url);
}
export function attachModel(group, url, footprint = [1, 1, 1]) {
  if (typeof url !== 'string' || !/\.(glb|gltf)$/i.test(url)) return Promise.resolve(false);
  return loadModel(url).then(scene => {
    if (!group.parent) return false;
    const m = scene.clone(true), box = new THREE.Box3().setFromObject(m), size = box.getSize(new THREE.Vector3());
    const s = Math.min(footprint[0] / Math.max(size.x, 1e-3), footprint[2] / Math.max(size.z, 1e-3), (footprint[1] || 99) / Math.max(size.y, 1e-3));
    m.scale.setScalar(s);
    const b2 = new THREE.Box3().setFromObject(m), c = b2.getCenter(new THREE.Vector3());
    m.position.set(-c.x, -b2.min.y, -c.z);
    m.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    for (const ch of group.children) ch.visible = false;
    group.add(m);
    return true;
  }).catch(err => { console.warn('[model-library] using procedural fallback for', url, err?.message || err); return false; });
}
