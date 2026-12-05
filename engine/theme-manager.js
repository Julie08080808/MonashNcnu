// Night lighting rig: gradient sky, deep-blue hemisphere fill, cool moonlight that casts soft shadows.
// Warm shop light / neon colour comes from the engine's point-light pool + emissive materials.
import * as THREE from 'three';

const DEFAULT_THEME = {
  name: 'stylized-neon',
  skyTop: '#070b1e', skyBottom: '#221642',
  exposure: 1.0,
  hemiSky: '#5a6cd8', hemiGround: '#2a1530', hemiIntensity: .62,
  moonColor: '#9db2ff', moonIntensity: .95, moonDir: [-.55, 1, .25],
  envIntensity: .32,
  lightBase: 8,
  bloom: { strength: .45, radius: .38, threshold: 1.1 },
  fogNear: 45, fogFar: 170,
};

export function mergeTheme(base = {}) { return { ...DEFAULT_THEME, ...base, bloom: { ...DEFAULT_THEME.bloom, ...(base.bloom || {}) } }; }

function skyTexture(top, bottom) {
  const c = document.createElement('canvas'); c.width = 4; c.height = 256;
  const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, top); g.addColorStop(1, bottom); x.fillStyle = g; x.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function applyTheme(scene, theme, holder = null) {
  const t = mergeTheme(theme);
  scene.background?.dispose?.();
  scene.background = skyTexture(t.skyTop, t.skyBottom);
  scene.fog = null;
  let moon = null;
  if (holder) {
    holder.clear();
    holder.add(new THREE.HemisphereLight(t.hemiSky, t.hemiGround, t.hemiIntensity));
    moon = new THREE.DirectionalLight(t.moonColor, t.moonIntensity);
    moon.castShadow = true;
    const s = moon.shadow;
    s.camera.left = -17; s.camera.right = 17; s.camera.top = 17; s.camera.bottom = -17; s.camera.near = 1; s.camera.far = 90;
    s.bias = -.0006; s.normalBias = .035; s.radius = 3;
    holder.add(moon); holder.add(moon.target);
  }
  return { theme: t, moon };
}
