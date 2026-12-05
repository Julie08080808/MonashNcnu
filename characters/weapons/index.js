// Weapon registry. Every weapon exposes { object, mount(sockets), update(dt, ctx, character), flare(k), dispose() }
// so any character can carry any weapon; the character config picks one by `weapon.type`.
import { WindGlaive } from './WindGlaive.js';
import { FrostShield } from './FrostShield.js';
import { ThunderBow } from './ThunderBow.js';
import { FlameGauntlets } from './FlameGauntlets.js';
import { VineStaff } from './VineStaff.js';
import { VoidGrimoire } from './VoidGrimoire.js';

export const WEAPONS = {
  windGlaive: WindGlaive,
  frostShield: FrostShield,
  thunderBow: ThunderBow,
  flameGauntlets: FlameGauntlets,
  vineStaff: VineStaff,
  voidGrimoire: VoidGrimoire,
};

export function createWeapon(type, opts) {
  const W = WEAPONS[type];
  if (!W) { console.warn(`[weapons] unknown weapon "${type}"`); return null; }
  return new W(opts);
}
