// 路邊店家：走到店門口按 R，輪盤決定吃到什麼；有一間「洗衣店」其實是通往後室的門。不使用 three.js（伺服器也引用）。
// fx：heal＝回血比例、speed＝[倍率, 毫秒]、dmg＝[攻擊倍率, 毫秒]、shield＝護盾血量比例；沒有 fx＝空手而回
export const SHOP_KINDS = {
  noodle: { name: '牛肉麵店', icon: '🍜', slices: [
    { name: '牛肉麵', text: '回復 35% 生命', fx: { heal: .35 } },
    { name: '辣油牛肉麵', text: '攻擊 +40%（10 秒）', fx: { dmg: [1.4, 10000] } },
    { name: '滷蛋', text: '護盾 20%（10 秒）', fx: { shield: .2 } },
    { name: '小菜拼盤', text: '回復 15% 生命', fx: { heal: .15 } },
    { name: '加麵加湯', text: '回復 20% 並加速 6 秒', fx: { heal: .2, speed: [1.3, 6000] } },
    { name: '賣完了', text: '什麼都沒有…', fx: null },
  ] },
  tea: { name: '手搖飲料店', icon: '🧋', slices: [
    { name: '珍珠奶茶', text: '加速 +35%（8 秒）', fx: { speed: [1.35, 8000] } },
    { name: '冬瓜茶', text: '回復 15% 生命', fx: { heal: .15 } },
    { name: '檸檬愛玉', text: '護盾 25%（10 秒）', fx: { shield: .25 } },
    { name: '全糖大杯', text: '攻擊 +30%（8 秒）', fx: { dmg: [1.3, 8000] } },
    { name: '無糖綠茶', text: '回復 8% 生命', fx: { heal: .08 } },
    { name: '杯子空了', text: '什麼都沒有…', fx: null },
  ] },
  chicken: { name: '雞排店', icon: '🍗', slices: [
    { name: '超大雞排', text: '回復 30% 生命', fx: { heal: .3 } },
    { name: '辣味雞排', text: '攻擊 +40%（8 秒）', fx: { dmg: [1.4, 8000] } },
    { name: '地瓜薯條', text: '加速 +30%（8 秒）', fx: { speed: [1.3, 8000] } },
    { name: '鹽酥雞', text: '回復 15% 生命', fx: { heal: .15 } },
    { name: '甜不辣', text: '護盾 20%（10 秒）', fx: { shield: .2 } },
    { name: '剛賣完', text: '什麼都沒有…', fx: null },
  ] },
  snack: { name: '小吃攤', icon: '🥟', slices: [
    { name: '臭豆腐', text: '攻擊 +50%（6 秒）', fx: { dmg: [1.5, 6000] } },
    { name: '滷肉飯', text: '回復 30% 生命', fx: { heal: .3 } },
    { name: '蚵仔煎', text: '回復 20% 生命', fx: { heal: .2 } },
    { name: '豆花', text: '護盾 20%（10 秒）', fx: { shield: .2 } },
    { name: '愛玉冰', text: '加速 +30%（8 秒）', fx: { speed: [1.3, 8000] } },
    { name: '收攤了', text: '什麼都沒有…', fx: null },
  ] },
  backrooms: { name: '洗衣店', icon: '🧺', slices: [] },   // 後室入口：看起來只是一間洗衣店
};
export const SHOP_RANGE = 3.2, SHOP_RANGE_SERVER = 4.5, SHOP_COOLDOWN_MS = 60000;
const roulette = ['noodle', 'tea', 'chicken', 'snack'];

/** 建築的門在世界裡的位置（門在建築本地的 +z 方向，跟著旋轉） */
export function doorPos(b) {
  const P = b.params || {}, rot = b.rotation || 0, c = Math.cos(rot), s = Math.sin(rot), lx = P.doorX || 0, lz = (P.depth || b.size?.[2] || 6) / 2 + .9;
  return [b.position[0] + lx * c + lz * s, b.position[2] - lx * s + lz * c];
}
/** 從世界裡挑出會營業的店：所有麵店／飲料／雞排／小吃都能轉輪盤；另挑一間洗衣店（沒有就便利商店）當後室入口 */
export function pickShops(world, valid = () => true) {
  const ws = world?.worldSize || { width: 0, depth: 0 };
  const reachable = b => { const [x, z] = doorPos(b); return x > 1 && z > 1 && x < ws.width - 1 && z < ws.depth - 1 && valid(x, z, .4); };   // 門口要在地圖內、走得到（地圖邊緣外的背景建築不算）
  const bs = (world?.objects || []).filter(o => o.type === 'building' && o.params?.variant && reachable(o)), out = [];
  for (const b of bs) if (roulette.includes(b.params.variant)) out.push({ id: b.id, kind: b.params.variant, door: doorPos(b) });
  const cand = bs.filter(b => b.params.variant === 'laundry'), pool = cand.length ? cand : bs.filter(b => b.params.variant === 'convenience');
  if (pool.length) { const b = pool[Math.floor(Math.random() * pool.length)]; out.push({ id: b.id, kind: 'backrooms', door: doorPos(b) }); }
  return out;
}
