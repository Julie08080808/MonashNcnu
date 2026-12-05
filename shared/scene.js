// 場景描述（/api/scene）共用的小工具：Worker 和網頁都用這一份
//
//   isLivingThing('藍色椅子') → false
//   isLivingThing('人')       → true
//   withoutLivingThings(scene) → 拿掉人和動物之後的場景

// 場景裡不放人或任何動物（使用者要求；也避免重現照片裡的人）
const PEOPLE = /^(人|人們|人群|路人|行人|學生|老師|同學|男子|女子|男生|女生|男人|女人|小孩|兒童|嬰兒|工作人員|上班族|參賽者)$/;
const LIVING = /人物|人像|人影|動物|寵物|狗|犬|貓|鳥|鴿|雞|鴨|魚|馬|牛|羊|豬|鼠|兔|猴|熊|蛇|蟲|蝴蝶/;

export function isLivingThing(name) {
  const n = String(name || '').trim();
  return PEOPLE.test(n) || LIVING.test(n);
}

export function withoutLivingThings(scene) {
  return { ...scene, objects: (scene.objects || []).filter(o => !isLivingThing(o.name)) };
}
