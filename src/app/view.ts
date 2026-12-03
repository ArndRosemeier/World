/**
 * What the eye sees of the simulation in M0: the map, a marker per place and one per agent, read straight from the
 * shared state each frame at the display time (agents' legs are in closed form, so any time can be drawn).
 */
import { Color, ConeGeometry, CylinderGeometry, InstancedBufferAttribute, InstancedMesh, Mesh, PlaneGeometry, RingGeometry } from 'three/webgpu';
import type { Link } from '../host/link';
import { ACT, CONSUMED, dragonAt, FLEE_SECONDS, NEEDS, positionAt, stockAt, TRAVEL, WANDER, type SimState } from '../sim';
import { GROUND, MAP_HALF, MARKER } from './materials';

// Colours picked by eye, in sRGB (three's Color(hex) converts them to linear).
const AGENT_IDLE = new Color('#e4ddcc');
const AGENT_ROAM = new Color('#b9b195');
/** Per need: walking to meet it, and meeting it. */
const AGENT_ERRAND = [new Color('#4b9be0'), new Color('#e0683f'), new Color('#9a7bd0')];
const AGENT_ACT = [new Color('#9fd0ff'), new Color('#ffb08a'), new Color('#d2c2ff')];
const PLACE = [new Color('#2a74c4'), new Color('#c2402a'), new Color('#7a5a3a')];
const PLACE_EMPTY = new Color('#3b2b25');
/** Running from a dragon; the dragon and the reach of its fright. */
const AGENT_FLEE = new Color('#ff2a1f');
const DRAGON = new Color('#3a0d0a');
const DRAGON_REACH = new Color('#e0402a');
/** How high the dragons fly, metres. */
const DRAGON_ALTITUDE = 80;

/**
 * How much a marker of `size` metres across is enlarged so it stays about `pixels` wide when the eye is `height`
 * metres up (a 50 degree view about 800 pixels tall sees about 0.00117 m per pixel per metre of height).
 */
export function markerScale(height: number, size: number, pixels: number): number {
  return Math.max(1, (height * 0.00117 * pixels) / size);
}

export class WorldView {
  readonly ground: Mesh;
  readonly agents: InstancedMesh;
  readonly places: InstancedMesh;
  /** A dart per dragon, and a ring as wide as its fright; folded away while it is not in the air. */
  readonly dragons: InstancedMesh;
  readonly reach: InstancedMesh;
  /** Agents running from a dragon at the last update. */
  frightened = 0;
  private readonly pos = new Float64Array(2);
  private readonly ahead = new Float64Array(2);
  private placesShownAt = -Infinity;
  private placesScale = -1;

  constructor(private readonly state: SimState, private readonly link: Link) {
    MAP_HALF.value = state.size / 2;
    const g = new PlaneGeometry(state.size * 6, state.size * 6).rotateX(-Math.PI / 2);
    this.ground = new Mesh(g, GROUND.make());
    this.ground.frustumCulled = false;

    const person = new CylinderGeometry(0.28, 0.32, 1.8, 6).translate(0, 0.9, 0);
    this.agents = new InstancedMesh(person, MARKER.make(), state.agentCount);
    this.agents.instanceColor = new InstancedBufferAttribute(new Float32Array(state.agentCount * 3), 3);
    this.agents.frustumCulled = false;

    const disc = new CylinderGeometry(4, 4, 0.3, 14).translate(0, 0.15, 0);
    this.places = new InstancedMesh(disc, MARKER.make(), state.placeCount);
    this.places.instanceColor = new InstancedBufferAttribute(new Float32Array(state.placeCount * 3), 3);
    this.places.frustumCulled = false;

    const n = Math.max(1, state.dragonCount);
    const dart = new ConeGeometry(5, 24, 3).rotateX(Math.PI / 2);
    this.dragons = new InstancedMesh(dart, MARKER.make(), n);
    this.reach = new InstancedMesh(new RingGeometry(0.95, 1, 128).rotateX(-Math.PI / 2), MARKER.make(), n);
    for (const mesh of [this.dragons, this.reach]) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(n * 3), 3);
      const col = mesh === this.dragons ? DRAGON : DRAGON_REACH;
      for (let k = 0; k < n; k++) col.toArray(mesh.instanceColor.array, k * 3);
      mesh.frustumCulled = false;
      mesh.count = state.dragonCount;
    }
  }

  /** Everything to add to the scene. */
  meshes(): Mesh[] {
    return this.state.dragonCount ? [this.ground, this.places, this.agents, this.dragons, this.reach] : [this.ground, this.places, this.agents];
  }

  /** Moves every marker to game time `t`. Returns whether the read of the state was clean (no commit meanwhile). */
  update(t: number, eyeHeight: number): boolean {
    const s = markerScale(eyeHeight, 0.6, 4), ps = markerScale(eyeHeight, 8, 5);
    const clean = this.link.readConsistent(() => this.readAgents(t, s));
    this.agents.instanceMatrix.needsUpdate = true;
    this.agents.instanceColor!.needsUpdate = true;
    if (this.state.dragonCount) this.readDragons(t, markerScale(eyeHeight, 24, 30));
    // Places change slowly: their stock is drawn twice a game hour, or when the scale changes.
    if (Math.abs(t - this.placesShownAt) > 1_800 || ps !== this.placesScale) {
      this.readPlaces(t, ps);
      this.placesShownAt = t; this.placesScale = ps;
      this.places.instanceMatrix.needsUpdate = true;
      this.places.instanceColor!.needsUpdate = true;
    }
    return clean;
  }

  private readAgents(t: number, s: number): void {
    const a = this.state.agents, alarm = this.state.minds.alarm;
    const m = this.agents.instanceMatrix.array as Float32Array, c = this.agents.instanceColor!.array as Float32Array;
    let frightened = 0;
    for (let i = 0; i < this.state.agentCount; i++) {
      positionAt(a, i, t, this.pos);
      writeMatrix(m, i, this.pos[0]!, this.pos[1]!, s);
      const mode = a.mode[i]!, act = a.act[i]!;
      const fled = alarm[i]! <= t && t - alarm[i]! < FLEE_SECONDS;
      if (fled) frightened++;
      const col = fled ? AGENT_FLEE : act === WANDER || act >= NEEDS ? (mode === TRAVEL ? AGENT_ROAM : AGENT_IDLE) : mode === ACT ? AGENT_ACT[act]! : AGENT_ERRAND[act]!;
      c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    }
    this.frightened = frightened;
  }

  /** The dragons in the air at `t`, heading along their flight, and the reach of their fright around them. */
  private readDragons(t: number, s: number): void {
    const d = this.dragons.instanceMatrix.array as Float32Array, r = this.reach.instanceMatrix.array as Float32Array;
    for (let k = 0; k < this.state.dragonCount; k++) {
      const flying = dragonAt(this.state, k, t, this.pos);
      dragonAt(this.state, k, t + 60, this.ahead);
      const yaw = Math.atan2(this.ahead[0]! - this.pos[0]!, this.ahead[1]! - this.pos[1]!);
      writeMatrix(d, k, this.pos[0]!, this.pos[1]!, flying ? s : 0, DRAGON_ALTITUDE, yaw);
      writeMatrix(r, k, this.pos[0]!, this.pos[1]!, flying ? this.state.dragons.radius[k]! : 0, 0.5);
    }
    this.dragons.instanceMatrix.needsUpdate = true;
    this.reach.instanceMatrix.needsUpdate = true;
  }

  private readPlaces(t: number, s: number): void {
    const p = this.state.places, m = this.places.instanceMatrix.array as Float32Array, c = this.places.instanceColor!.array as Float32Array;
    for (let j = 0; j < this.state.placeCount; j++) {
      writeMatrix(m, j, p.x[j]!, p.z[j]!, s);
      const k = p.kind[j]!;
      const col = CONSUMED[k] && stockAt(p, j, t) < 1 ? PLACE_EMPTY : PLACE[k]!;
      c[j * 3] = col.r; c[j * 3 + 1] = col.g; c[j * 3 + 2] = col.b;
    }
  }
}

/** A uniform scale, a turn about +Y (`yaw`, from +Z towards +X) and a translation, column-major, at instance `i`. */
function writeMatrix(m: Float32Array, i: number, x: number, z: number, s: number, y = 0, yaw = 0): void {
  const o = i * 16, c = Math.cos(yaw) * s, n = Math.sin(yaw) * s;
  m[o] = c; m[o + 1] = 0; m[o + 2] = -n; m[o + 3] = 0;
  m[o + 4] = 0; m[o + 5] = s; m[o + 6] = 0; m[o + 7] = 0;
  m[o + 8] = n; m[o + 9] = 0; m[o + 10] = c; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
}
