// HDR post-processing: render -> selective-looking bloom (only HDR neon/lamps exceed the threshold) -> ACES output.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export class PostFX {
  constructor(renderer, scene, camera, { strength = .62, radius = .42, threshold = .88, scale = .5 } = {}) {
    this.scale = scale;
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), strength, radius, threshold);
    const set = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => set(Math.max(1, Math.round(w * this.scale)), Math.max(1, Math.round(h * this.scale)));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }
  setSize(w, h, pr) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); }
  render(dt) { this.composer.render(dt); }
  dispose() { this.composer.dispose(); this.bloom.dispose(); }
}
