/**
 * The living fields as the views draw them: a copy taken whole between two commits (so a picture never mixes two
 * plant steps), at most every REFRESH_MS and only when a plant step has passed; and the 3D ground's field textures
 * (materials.ts `FIELD_TEXTURES`) painted from it.
 */
import type { Link } from '../host/link';
import type { Site } from '../land/site';
import { floorColours, paintFieldTextures } from '../map/paint';
import { FIELD, PLANT_STEP, type SimState } from '../sim';
import { columns, type Frozen } from '../sim/table';
import { FIELD_TEXTURES, setFloorColours } from './materials';

/** A copy is taken again at most this often while time runs, ms (a 2D map paints in about 15 ms). */
const REFRESH_MS = 150;

export class FieldCopy {
  /** The copied fields. */
  readonly fields: Frozen<typeof FIELD>;
  /** The game time the copy was taken for. */
  t = 0;
  private readonly bytes: Uint8Array;
  private readonly shared: Uint8Array;
  private step = NaN;
  private at = -Infinity;

  constructor(private readonly state: SimState, private readonly link: Link) {
    this.shared = new Uint8Array(state.shared.field);
    const copy = new ArrayBuffer(this.shared.byteLength);
    this.bytes = new Uint8Array(copy);
    this.fields = columns(FIELD, copy, state.fieldSide * state.fieldSide);
  }

  /**
   * Copies the fields, to be shown at game time `t`, when the simulation has grown them a plant step since the last
   * copy (or `force`); returns whether it did. The simulation's own time decides, not `t`: it runs ahead of the display,
   * and while a world grows to its `from` the display waits at the start.
   */
  refresh(t: number, force = false): boolean {
    const step = Math.floor(this.state.t / PLANT_STEP), now = performance.now();
    if (!force && (step === this.step || now - this.at < REFRESH_MS)) return false;
    this.link.readConsistent(() => this.bytes.set(this.shared));
    this.step = step; this.at = now; this.t = t;
    return true;
  }
}

/** The 3D ground's colours, woods and layers from the fields: repainted into FIELD_TEXTURES as the plant steps pass. */
export class FieldTint {
  /** How many times the textures were painted (the grass standing up, grass.ts, is placed again after each). */
  painted = 0;
  private readonly copy: FieldCopy;

  constructor(state: SimState, link: Link, private readonly site: Site) {
    if (site.n !== state.fieldSide) throw new Error(`fields: the ground has ${site.n} cells a side, the fields ${state.fieldSide}`);
    const { ground } = FIELD_TEXTURES;
    if (ground.image.width !== site.n) throw new Error(`fields: the field textures are ${ground.image.width} texels a side, the fields ${site.n} cells`);
    this.copy = new FieldCopy(state, link);
  }

  update(t: number): void {
    if (!this.copy.refresh(t)) return;
    const { ground, crowns, floor } = FIELD_TEXTURES;
    paintFieldTextures(this.copy.fields, this.site, t, ground.image.data as Uint8Array, crowns.image.data as Uint8Array, floor.image.data as Uint8Array);
    ground.needsUpdate = true; crowns.needsUpdate = true; floor.needsUpdate = true;
    setFloorColours(floorColours(t));
    this.painted++;
  }
}
