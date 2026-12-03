/**
 * Layer 1, reflex: every frame, for the agents near enough to the eye to be seen as people, a small steering offset
 * that keeps them from walking through each other, and the way they face. Visual only: it never feeds back into the
 * simulation (the legs stay the truth), so it may run on the render thread at any frame rate.
 *
 * For n agents it builds a small spatial hash of their positions and pushes each away from up to a few neighbours.
 */

/** Two people closer than this push apart, metres. */
export const PERSONAL_SPACE = 1.2;
const CELL = 2;
const MAX_NEIGHBOURS = 6;
const TABLE = 4096;

export class Reflexes {
  private head = new Int32Array(TABLE);
  private next = new Int32Array(0);

  /**
   * `pos`: [x0, z0, x1, z1, ...] of n agents; `vel`: their walking direction per second (same layout).
   * Writes into `offset` (same layout) the push away from neighbours, and into `heading` the angle each faces.
   */
  step(n: number, pos: Float32Array, vel: Float32Array, offset: Float32Array, heading: Float32Array): void {
    if (this.next.length < n) this.next = new Int32Array(n);
    this.head.fill(-1);
    for (let i = 0; i < n; i++) {
      const h = cellHash(Math.floor(pos[i * 2]! / CELL), Math.floor(pos[i * 2 + 1]! / CELL));
      this.next[i] = this.head[h]!;
      this.head[h] = i;
    }
    for (let i = 0; i < n; i++) {
      const x = pos[i * 2]!, z = pos[i * 2 + 1]!, cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      let ox = 0, oz = 0, found = 0;
      for (let dz = -1; dz <= 1 && found < MAX_NEIGHBOURS; dz++) {
        for (let dx = -1; dx <= 1 && found < MAX_NEIGHBOURS; dx++) {
          for (let j = this.head[cellHash(cx + dx, cz + dz)]!; j >= 0 && found < MAX_NEIGHBOURS; j = this.next[j]!) {
            if (j === i) continue;
            const ex = x - pos[j * 2]!, ez = z - pos[j * 2 + 1]!, d2 = ex * ex + ez * ez;
            if (d2 >= PERSONAL_SPACE * PERSONAL_SPACE || d2 === 0) continue;
            const d = Math.sqrt(d2), push = (PERSONAL_SPACE - d) / PERSONAL_SPACE / d;
            ox += ex * push * 0.5; oz += ez * push * 0.5;
            found++;
          }
        }
      }
      offset[i * 2] = ox; offset[i * 2 + 1] = oz;
      const vx = vel[i * 2]!, vz = vel[i * 2 + 1]!;
      if (vx * vx + vz * vz > 1e-6) heading[i] = Math.atan2(vx, vz);
    }
  }
}

function cellHash(cx: number, cz: number): number {
  return (Math.imul(cx, 0x27d4eb2d) ^ Math.imul(cz, 0x165667b1)) >>> 20 & (TABLE - 1);
}
