/**
 * Who is near the eye: the one way the view picks what it draws in full round the point the eye looks at (the
 * people's and animals' bodies through NearCrowd, nearCrowd.ts; the huts' models, huts.ts). Slots within their reach of
 * that point, nearest first.
 */
export class NearEye {
  /** The slots found by the last `gather`, nearest first (ties by slot). */
  readonly slots: number[] = [];
  private dist = new Float64Array(0);
  private readonly pos = new Float64Array(2);

  /**
   * The slots of [0, `count`) within `reach(i)` metres of (x, z), nearest first, at most `most`: `at(i, out)` puts slot
   * `i`'s x and z into `out`, or answers false for one not there.
   */
  gather(count: number, x: number, z: number, at: (i: number, out: Float64Array) => boolean, reach: (i: number) => number, most = Infinity): readonly number[] {
    const near = this.slots;
    near.length = 0;
    if (this.dist.length < count) this.dist = new Float64Array(count);
    const dist = this.dist;
    for (let i = 0; i < count; i++) {
      if (!at(i, this.pos)) continue;
      const d = Math.hypot(this.pos[0]! - x, this.pos[1]! - z);
      if (d > reach(i)) continue;
      dist[i] = d;
      near.push(i);
    }
    near.sort((a, b) => dist[a]! - dist[b]! || a - b);
    if (near.length > most) near.length = most;
    return near;
  }

  /** Clears the slots (nothing is near). */
  clear(): readonly number[] {
    this.slots.length = 0;
    return this.slots;
  }
}
