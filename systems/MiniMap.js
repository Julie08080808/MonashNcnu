// 小地圖（左上角）：整張地圖的俯視圖，畫出建築、所有玩家的位置（自己是青色箭頭、其他人是紅點）和地上的拍照道具（黃點）。
// 上方永遠是地圖的「北邊」；死掉等復活的玩家會變灰。每秒更新約 15 次，不影響流暢度。
import * as THREE from 'three';

const SIZE = 150;

export class MiniMap {
  constructor({ engine, session, container, signal, props = null }) {
    this.E = engine; this.session = session; this.props = props;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = SIZE * 2;   // 2 倍解析度，手機上比較清楚
    this.canvas.className = 'minimap';
    this.canvas.style.cssText = `position:absolute;left:max(10px,env(safe-area-inset-left));top:10px;width:${SIZE}px;height:${SIZE}px;z-index:45;border-radius:12px;border:2px solid rgba(255,255,255,.55);background:rgba(8,16,26,.55);pointer-events:none;box-shadow:0 2px 10px rgba(0,0,0,.45)`;
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.world = null; this.base = null; this._t = 0;
    this.frame = (dt, now) => this.update(now);
    engine.frameHooks.push(this.frame);
    signal.addEventListener('abort', () => this.dispose(), { once: true });
  }

  /** 地圖換了就重畫「底圖」（建築輪廓），之後每一幀只畫會動的東西 */
  _buildBase() {
    const w = this.E.world; this.world = w; if (!w?.worldSize) return;
    const { width, depth } = w.worldSize, S = SIZE * 2, k = Math.min(S / width, S / depth);
    this.k = k; this.ox = (S - width * k) / 2; this.oz = (S - depth * k) / 2;
    const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
    g.fillStyle = '#243b2e'; g.fillRect(this.ox, this.oz, width * k, depth * k);
    for (const o of w.objects || []) {
      if (!o.position || !o.size) continue;
      if (o.type === 'building' || o.solid) { g.fillStyle = o.type === 'building' ? '#8d98a6' : '#59636f'; g.fillRect(this.ox + (o.position[0] - o.size[0] / 2) * k, this.oz + (o.position[2] - o.size[2] / 2) * k, Math.max(2, o.size[0] * k), Math.max(2, o.size[2] * k)); }
    }
    this.base = c;
  }

  update(now) {
    if (now - this._t < 66) return; this._t = now;
    const show = this.session.phase === 'match'; this.canvas.style.display = show ? '' : 'none'; if (!show) return;
    if (this.E.world !== this.world) this._buildBase();
    const g = this.ctx, S = SIZE * 2; g.clearRect(0, 0, S, S);
    if (!this.base) return;
    g.drawImage(this.base, 0, 0);
    const X = x => this.ox + x * this.k, Z = z => this.oz + z * this.k, s = this.session;
    // 拍照道具（地上的）
    if (this.props) for (const it of this.props.items.values()) {
      const d = it.data; if (d.kind !== 'photo' || d.held || d.fly) continue;
      g.fillStyle = '#ffd84a'; g.beginPath(); g.arc(X(d.pos[0]), Z(d.pos[2]), 5, 0, 7); g.fill(); g.strokeStyle = '#000a'; g.lineWidth = 1.5; g.stroke();
    }
    // 玩家
    for (const [id, p] of this.E.players) {
      if (!s.names?.has(id)) continue;           // 只畫真的玩家（不畫膠囊靶）
      const x = X(p.mesh.position.x), z = Z(p.mesh.position.z), dead = !(p.hp > 0), me = id === this.E.localId;
      if (me) {
        const f = this.E.facing, a = Math.atan2(f.x, -f.z);   // 0＝朝北（畫面上方）
        g.save(); g.translate(x, z); g.rotate(a); g.fillStyle = dead ? '#777' : '#2ff0d8'; g.strokeStyle = '#fff'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath(); g.fill(); g.stroke(); g.restore();
      } else {
        g.fillStyle = dead ? '#777' : '#ff4d4d'; g.beginPath(); g.arc(x, z, 7, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
        g.fillStyle = '#fff'; g.font = 'bold 11px system-ui'; g.textAlign = 'center'; g.fillText(String(s.names.get(id) || '?').trim().slice(0, 1), x, z + 4);
      }
    }
  }

  dispose() {
    const i = this.E.frameHooks.indexOf(this.frame); if (i >= 0) this.E.frameHooks.splice(i, 1);
    this.canvas.remove();
  }
}
