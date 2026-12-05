/**
 * A crowd near the eye: the one way the view keeps Actors' crowd figures for the slots round the point the eye looks
 * at (the people's bodies, figures.ts; the animals', beasts.ts). Who is near comes from NearEye; a slot keeps its body
 * (its man, Actors' word for an instance) while it stays near, a little beyond the reach it came in at (no flicker at
 * the edge), and gives it back when it leaves or its kind has no room for it.
 */
import type { CrowdFigures, CrowdMan } from '@actors/three';
import { Quaternion, Vector3 } from 'three/webgpu';
import { NearEye } from './nearEye';

/** A slot's body: its man and which way it faced last. */
export interface CrowdBody {
  readonly man: CrowdMan;
  yaw: number;
}

export abstract class NearCrowd<S extends CrowdBody> {
  /** Per slot: 1 while drawn in full (the view draws no post or block for it). */
  shown = new Uint8Array(0);
  /** Bodies drawn at the last placing. */
  count = 0;
  /** Slots near the eye at the last placing that got no body (their kind full, or not in yet): the view draws them plain. */
  crowded = 0;
  protected readonly by = new Map<number, S>();
  private readonly near = new NearEye();
  private readonly kept = new Set<number>();
  private readonly drawn: number[] = [];
  private readonly at = new Vector3();
  private readonly turn = new Quaternion();
  private readonly size = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  /** `reach`: metres round the point the eye looks at; a slot drawn keeps its body to `keep` times that. */
  protected constructor(readonly figures: CrowdFigures, private readonly reach: number, private readonly keep: number) {}

  /** Advances every body's clip by `dt` real seconds (0 while the world is paused). Once a frame, after the placing. */
  tick(dt: number): void {
    this.figures.update(dt);
  }

  /**
   * Places the bodies of `slots` slots: of the first `top`, those `at(i, out)` puts within reach of (x, z) (none when
   * `far`), nearest first, while `take(i)` gives them room, each put where it is by `show(i)`. Every other body is
   * given back.
   */
  protected placeNear(slots: number, top: number, x: number, z: number, far: boolean, at: (i: number, out: Float64Array) => boolean, take: (i: number) => boolean, show: (i: number) => void): void {
    if (this.shown.length !== slots) this.shown = new Uint8Array(slots);
    const near = far ? this.near.clear() : this.near.gather(top, x, z, at, (i) => this.reach * (this.by.has(i) ? this.keep : 1));
    const drawn = this.drawn, kept = this.kept;
    drawn.length = 0;
    kept.clear();
    for (const i of near) if (take(i)) { drawn.push(i); kept.add(i); }
    for (const i of this.by.keys()) if (!kept.has(i)) this.drop(i);
    for (const i of drawn) show(i);
    this.count = this.by.size;
    this.crowded = near.length - drawn.length;
  }

  /** Slot `i`'s body: `make()`'s the first time it is drawn. */
  protected bodyOf(i: number, make: () => S): S {
    let s = this.by.get(i);
    if (!s) {
      s = make();
      this.by.set(i, s);
      this.shown[i] = 1;
    }
    return s;
  }

  /** Gives slot `i`'s body back (nothing when it has none). */
  protected drop(i: number): void {
    const s = this.by.get(i);
    if (!s) return;
    this.figures.remove(s.man);
    this.by.delete(i);
    this.shown[i] = 0;
  }

  /** Stands body `s` at (x, y, z), turned to its yaw, `scale` times its kind's size. */
  protected stand(s: S, x: number, y: number, z: number, scale: number): void {
    this.at.set(x, y, z);
    this.turn.setFromAxisAngle(this.up, s.yaw);
    s.man.matrix.compose(this.at, this.turn, this.size.setScalar(scale));
  }
}
