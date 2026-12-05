// 幫沒有貼圖的人形模特兒「穿衣服」：依每個頂點主要被哪根骨頭控制，塗上膚色／上衣／長褲／鞋子的顏色。
// 不需要貼圖、不用換模型。顏色寫在 characterConfig.js 的 model.outfit。
import * as THREE from 'three';

// 骨頭名稱 → 身體部位（模型來自 Quaternius Universal Animation Library）
function partOf(bone) {
  const n = (bone || '').toLowerCase();
  if (n === 'head' || n.startsWith('neck') || n.startsWith('hand_') || /^(index|middle|pinky|ring|thumb)_/.test(n)) return 'skin';
  if (n.startsWith('foot_') || n.startsWith('ball_')) return 'shoes';
  if (n.startsWith('thigh_') || n.startsWith('calf_') || n === 'pelvis' || n === 'root') return 'pants';
  return 'top'; // spine、clavicle、upperarm、lowerarm
}

/** 幫 scene 裡所有 SkinnedMesh 上色。colors = { skin, top, pants, shoes, joints }（十六進位色碼） */
export function applyOutfit(scene, colors) {
  const lin = {};
  for (const k of ['skin', 'top', 'pants', 'shoes']) lin[k] = new THREE.Color(colors[k]);
  scene.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    // 關節球那層材質：整層用單一深色
    if (mats.every(m => m.name === 'M_Joints')) { o.material = mats.map(m => { const c = m.clone(); c.color.set(colors.joints); return c; })[0]; return; }
    const g = o.geometry, idx = g.attributes.skinIndex, w = g.attributes.skinWeight;
    if (!idx || !w) return;
    const bones = o.skeleton.bones, count = idx.count, col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) { const wk = w.getComponent(i, k); if (wk > bw) { bw = wk; best = idx.getComponent(i, k); } }
      const c = lin[partOf(bones[best]?.name)];
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = (Array.isArray(o.material) ? o.material[0] : o.material).clone();
    m.color.set(0xffffff); m.vertexColors = true; m.roughness = .72; m.needsUpdate = true;
    o.material = m;
  });
}
