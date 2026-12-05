// Collision + terrain queries for characters. Wraps the map's existing rectangle collision
// (engine/world-generator.js buildCollision) instead of duplicating it, and adds:
//  - terrain height (curbs, planting-bed borders, any ground surface with a height)
//  - extra runtime colliders (circles / rects / custom fns) for future props, enemies, skills
//  - safe spawn search

function inRect(x, z, r) { return x >= r[0] && x <= r[2] && z >= r[1] && z <= r[3]; }

export class WorldCollision {
  /**
   * @param {object} world   WorldSpec from generateWorld / JSON import
   * @param {(x:number,z:number,r:number)=>boolean} baseValid  map collision (true = free)
   */
  constructor(world, baseValid) {
    this.world = world;
    this.base = baseValid || (() => true);
    this.extra = new Set();
    this.surfaces = []; // [minX, minZ, maxX, maxZ, height]
    for (const s of world?.ground || []) {
      if (s.kind === 'curb' && s.rect) {
        const [x, z, w, d] = s.rect; this.surfaces.push([x, z, x + w, z + d, s.h ?? .16]);
      } else if (s.kind === 'bed' && s.rect) {
        const [x, z, w, d] = s.rect, b = .14;
        for (const [bx, bz, bw, bd] of [[x, z, w, b], [x, z + d - b, w, b], [x, z, b, d], [x + w - b, z, b, d]]) this.surfaces.push([bx, bz, bx + bw, bz + bd, .22]);
        this.surfaces.push([x + b, z + b, x + w - b, z + d - b, .05]);
      } else if (typeof s.height === 'number' && s.rect) {
        const [x, z, w, d] = s.rect; this.surfaces.push([x, z, x + w, z + d, s.height]);
      }
    }
    const ws = world?.worldSize || { width: 0, depth: 0 };
    this.bounds = { minX: 0, minZ: 0, maxX: ws.width, maxZ: ws.depth };
  }

  /** Ground height under a point (max over raised surfaces, 0 otherwise). */
  heightAt(x, z) {
    let h = 0;
    for (const s of this.surfaces) if (s[4] > h && inRect(x, z, s)) h = s[4];
    return h;
  }
  /** Highest ground within a radius (used so a character's feet never sink into a curb edge). */
  heightAround(x, z, r) {
    let h = 0;
    for (const s of this.surfaces) if (s[4] > h && x + r >= s[0] && x - r <= s[2] && z + r >= s[1] && z - r <= s[3]) h = s[4];
    return h;
  }

  inBounds(x, z, r = 0) { const b = this.bounds; return x >= b.minX + r && z >= b.minZ + r && x <= b.maxX - r && z <= b.maxZ - r; }

  /** true when a circle of radius r at (x, z) does not overlap any obstacle or the map edge. */
  isFree(x, z, r = .37) {
    if (!this.inBounds(x, z, r) || !this.base(x, z, r)) return false;
    for (const c of this.extra) {
      if (c.type === 'circle') { if ((x - c.x) ** 2 + (z - c.z) ** 2 < (r + c.r) ** 2) return false; }
      else if (c.type === 'rect') { if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) return false; }
      else if (c.type === 'fn') { if (c.test(x, z, r)) return false; }
    }
    return true;
  }

  /**
   * Register a runtime collider. Shapes:
   *  { type:'circle', x, z, r } | { type:'rect', minX, minZ, maxX, maxZ } | { type:'fn', test(x,z,r)=>blocked }
   * Returns a remove function.
   */
  addCollider(c) { this.extra.add(c); return () => this.extra.delete(c); }

  /** Nearest free point to `p` ([x,y,z]) on an expanding spiral; falls back to p. */
  findSafeSpawn(p, r = .37) {
    const [x0, , z0] = p;
    if (this.isFree(x0, z0, r)) return [x0, this.heightAround(x0, z0, r), z0];
    for (let rad = .5; rad <= 12; rad += .5) {
      const n = Math.max(8, Math.round(rad * 8));
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2, x = x0 + Math.cos(a) * rad, z = z0 + Math.sin(a) * rad;
        if (this.isFree(x, z, r)) return [x, this.heightAround(x, z, r), z];
      }
    }
    return [x0, 0, z0];
  }
}

/** Per-character collision shape; queries a shared WorldCollision. */
export class CharacterCollider {
  constructor({ radius = .32, height = 1.6 } = {}, stepHeight = .26) {
    this.radius = radius; this.height = height; this.stepHeight = stepHeight;
    this.world = null;
  }
  setWorld(world) { this.world = world; }
  /** Can the character stand at (x, z) given its current feet height y? */
  canOccupy(x, z, y) {
    const w = this.world; if (!w) return true;
    if (!w.isFree(x, z, this.radius)) return false;
    return w.heightAround(x, z, this.radius * .5) - y <= this.stepHeight + 1e-3;
  }
  groundAt(x, z) { return this.world ? this.world.heightAround(x, z, this.radius * .5) : 0; }
}
