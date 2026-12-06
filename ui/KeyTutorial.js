// 電腦版的鍵盤新手教學：對戰一開始跳出一張按鍵說明卡，按任意鍵／點一下／等 15 秒就會收起來。
// 手機（觸控）不會顯示，手機有自己的搖桿和按鈕。
const KEYS = [
  [['W', 'A', 'S', 'D'], '移動（也可以用方向鍵）'],
  [['Shift'], '按住奔跑'],
  [['Space'], '跳躍'],
  [['J'], '普通攻擊（拿著道具時是揮道具）'],
  [['G'], '撿起／放下 附近的道具'],
  [['K'], '把手上的道具丟出去'],
  [['E'], '使用拍照道具的屬性效果'],
  [['F'], '靠近車子上車／再按一次下車'],
  [['R'], '走到店門口進店（輪盤／洗衣店有秘密）'],
  [['滑鼠拖曳'], '轉動視角（滾輪＝拉近／拉遠）'],
];

export class KeyTutorial {
  constructor(container) {
    this.el = document.createElement('div');
    this.el.style.cssText = 'position:absolute;inset:0;z-index:70;display:none;place-items:center;background:rgba(5,10,18,.62);backdrop-filter:blur(2px);cursor:pointer';
    this.el.innerHTML = `<div style="width:min(520px,92%);padding:22px 26px;border-radius:16px;background:linear-gradient(#132a3d,#0e1d2b);border:1px solid #2fe0c4;box-shadow:0 20px 60px #000a;color:#eef8ff;font:15px/1.5 system-ui,sans-serif">
      <h2 style="margin:0 0 12px;font-size:20px">新手教學 · 按鍵說明</h2>
      <div style="display:grid;gap:9px">${KEYS.map(([ks, t]) => `<div style="display:flex;align-items:center;gap:12px"><span style="min-width:150px;display:flex;gap:5px;flex-wrap:wrap">${ks.map(k => `<kbd style="padding:3px 9px;border-radius:7px;border:1px solid #6ea2b8;border-bottom-width:3px;background:#1d3a4e;font:700 14px ui-monospace,Consolas,system-ui,sans-serif">${k}</kbd>`).join('')}</span><span>${t}</span></div>`).join('')}</div>
      <p style="margin:14px 0 0;color:#9fb8c8;font-size:13px">按任意鍵或點一下開始 · 地圖上黃色圓點是拍照道具，頭上的雷達會指路</p></div>`;
    container.appendChild(this.el);
    this._close = () => this.hide();
  }
  show() {
    if (matchMedia('(pointer: coarse)').matches) return;   // 手機不顯示
    this.el.style.display = 'grid';
    this._t = setTimeout(this._close, 15000);
    setTimeout(() => { this.el.addEventListener('pointerdown', this._close, { once: true }); window.addEventListener('keydown', this._close, { once: true }); }, 600);   // 稍等一下，避免一進來就被誤觸關掉
  }
  hide() { clearTimeout(this._t); this.el.style.display = 'none'; this.el.removeEventListener('pointerdown', this._close); window.removeEventListener('keydown', this._close); }
  dispose() { this.hide(); this.el.remove(); }
}
