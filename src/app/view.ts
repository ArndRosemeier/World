/**
 * What the eye sees of the simulation in M0: the map, a marker per place and one per agent, read straight from the
 * shared state each frame at the display time (agents' legs are in closed form, so any time can be drawn).
 */
import { Color, CylinderGeometry, InstancedBufferAttribute, InstancedMesh, Mesh, PlaneGeometry } from 'three/webgpu';
import type { Link } from '../host/link';
import { ACT, CONSUMED, NEEDS, positionAt, stockAt, TRAVEL, WANDER, type SimState } from '../sim';
import { GROUND, MAP_HALF, MARKER } from './materials';

// Colours picked by eye, in sRGB (three's Color(hex) converts them to linear).
const AGENT_IDLE = new Color('#e4ddcc');
const AGENT_ROAM = new Color('#b9b195');
/** Per need: walking to meet it, and meeting it. */
const AGENT_ERRAND = [new Color('#4b9be0'), new Color('#e0683f'), new Color('#9a7bd0')];
const AGENT_ACT = [new Color('#9fd0ff'), new Color('#ffb08a'), new Color('#d2c2ff')];
const PLACE = [new Color('#2a74c4'), new Color('#c2402a'), new Color('#7a5a3a')];
const PLACE_EMPTY = new Color('#3b2b25');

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
  private readonly pos = new Float64Array(2);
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
  }

  /** Moves every marker to game time `t`. Returns whether the read of the state was clean (no commit meanwhile). */
  update(t: number, eyeHeight: number): boolean {
    const s = markerScale(eyeHeight, 0.6, 4), ps = markerScale(eyeHeight, 8, 5);
    const clean = this.link.readConsistent(() => this.readAgents(t, s));
    this.agents.instanceMatrix.needsUpdate = true;
    this.agents.instanceColor!.needsUpdate = true;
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
    const a = this.state.agents, m = this.agents.instanceMatrix.array as Float32Array, c = this.agents.instanceColor!.array as Float32Array;
    for (let i = 0; i < this.state.agentCount; i++) {
      positionAt(a, i, t, this.pos);
      writeMatrix(m, i, this.pos[0]!, this.pos[1]!, s);
      const mode = a.mode[i]!, act = a.act[i]!;
      const col = act === WANDER || act >= NEEDS ? (mode === TRAVEL ? AGENT_ROAM : AGENT_IDLE) : mode === ACT ? AGENT_ACT[act]! : AGENT_ERRAND[act]!;
      c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    }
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

/** A uniform scale and a translation, column-major, at instance `i`. */
function writeMatrix(m: Float32Array, i: number, x: number, z: number, s: number): void {
  const o = i * 16;
  m[o] = s; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
  m[o + 4] = 0; m[o + 5] = s; m[o + 6] = 0; m[o + 7] = 0;
  m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = s; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = 0; m[o + 14] = z; m[o + 15] = 1;
}
