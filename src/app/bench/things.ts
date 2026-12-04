/**
 * The shader bench's village (bench/shaders.ts): the looks, the things made of them and where they stand, the same
 * for both ways of drawing them (the surface shader and one material per look), so the two can be compared.
 * Everything is built from the seed; skinned things (people, deer, wolves) are rigid parts each bound to a bone.
 */
import { Rng } from '@futuremagic/core';
import { Bone, BoxGeometry, BufferGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, Euler, Float32BufferAttribute, IcosahedronGeometry, Matrix4, PlaneGeometry, Quaternion, Skeleton, SphereGeometry, TorusGeometry, Vector3 } from 'three/webgpu';
import { LAYER } from '../surface/textures';
import type { Look } from '../surface/looks';

export const LOOKS: readonly Look[] = [
  { name: 'grass', color: '#6f8a45', roughness: 0.95, patterns: [{ op: 'fbm', scale: 0.08, strength: 0.6, color: '#8a8a50' }, { op: 'cells', scale: 0.5, strength: 0.3, color: '#4e6a30' }] },
  { name: 'granite', color: '#8a8580', roughness: 0.9, patterns: [{ op: 'fbm', scale: 1.5, strength: 0.5, color: '#5e5a56' }, { op: 'moss', scale: 2, strength: 0.8, color: '#55702e', rough: 1 }] },
  { name: 'sandstone', color: '#c49a6c', roughness: 0.85, patterns: [{ op: 'strata', scale: 3, strength: 0.6, color: '#9a6e48' }] },
  { name: 'basalt', color: '#3e3c3c', roughness: 0.8, patterns: [{ op: 'cells', scale: 6, strength: 0.4, color: '#6c6862' }] },
  { name: 'planks', color: '#ffffff', roughness: 0.8, albedo: LAYER.planks, uvScale: 2 },
  { name: 'thatch', color: '#ffffff', roughness: 1, albedo: LAYER.thatch, uvScale: 3, patterns: [{ op: 'fbm', scale: 2, strength: 0.4, color: '#5a4a2a' }] },
  { name: 'bark', color: '#5a4636', roughness: 0.95, patterns: [{ op: 'stripes', scale: 30, strength: 0.25, color: '#3a2a20' }, { op: 'moss', scale: 3, strength: 0.5, color: '#4f6a2a' }] },
  { name: 'leaves', color: '#ffffff', roughness: 0.7, sheen: 0.3, albedo: LAYER.leaf, alphaCut: 0.5 },
  { name: 'iron', color: '#5a5c60', roughness: 0.45, metal: 0.9, patterns: [{ op: 'fbm', scale: 4, strength: 0.5, color: '#7a4a2a', rough: 0.9 }] },
  { name: 'copper', color: '#c07a4a', roughness: 0.3, metal: 1, clearcoat: 0.5 },
  { name: 'skin', color: '#c89478', roughness: 0.5, sheen: 0.3 },
  { name: 'eye', color: '#2a2a30', roughness: 0.05, clearcoat: 1 },
  { name: 'linen', color: '#d8d0bc', roughness: 0.85, albedo: LAYER.weave, uvScale: 4, patterns: [{ op: 'stripes', scale: 8, strength: 0.4, color: '#7a5a8a' }] },
  { name: 'wool', color: '#6a3a2e', roughness: 0.9, sheen: 0.8, patterns: [{ op: 'fbm', scale: 6, strength: 0.3, color: '#4a2a22' }] },
  { name: 'leather', color: '#4a3020', roughness: 0.6, patterns: [{ op: 'cells', scale: 20, strength: 0.3, color: '#2a1a10' }] },
  { name: 'hair', color: '#3a2618', roughness: 0.5, sheen: 0.5 },
  { name: 'deer coat', color: '#9a6a40', roughness: 0.9, sheen: 0.4, patterns: [{ op: 'cells', scale: 5, strength: 0.7, color: '#e8dcc8' }] },
  { name: 'wolf coat', color: '#7a7470', roughness: 0.9, sheen: 0.4, patterns: [{ op: 'fbm', scale: 3, strength: 0.6, color: '#3a3634' }] },
  { name: 'marker', color: '#ffffff', roughness: 0.7 },
  { name: 'ember', color: '#200800', roughness: 0.9, emissive: '#ff7020' },
];

/** A rigid part of a skinned thing: its geometry in the rest pose and the bone it moves with. */
export interface Part { readonly geometry: BufferGeometry; readonly look: string; readonly bone?: number }

/** A bone: its parent (-1: the root), its place in the parent at rest, and how it swings (radians, per second). */
export interface BoneDef { readonly parent: number; readonly at: readonly [number, number, number]; readonly axis?: 'x' | 'z'; readonly amp?: number; readonly speed?: number }

/** A kind of thing, and where its copies stand: a matrix and a tint each. */
export interface Thing {
  readonly name: string;
  readonly parts: readonly Part[];
  readonly bones?: readonly BoneDef[];
  readonly at: readonly { readonly matrix: Matrix4; readonly tint: [number, number, number]; readonly phase: number }[];
}

const placed = (g: BufferGeometry, x: number, y: number, z: number, rx = 0, rz = 0): BufferGeometry => g.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(rx, 0, rz)).setPosition(x, y, z));

/** A lumpy rock: a sphere pushed in and out by a seeded noise. */
function rock(rng: Rng): BufferGeometry {
  const g = new IcosahedronGeometry(1, 2), p = g.getAttribute('position'), v = new Vector3(), k = [rng.float(), rng.float(), rng.float()];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const s = 1 + 0.18 * Math.sin(v.x * 3 + k[0]! * 9) * Math.cos(v.z * 2.5 + k[1]! * 9) + 0.1 * Math.sin(v.y * 5 + k[2]! * 9);
    p.setXYZ(i, v.x * s * 1.3, v.y * s * 0.8, v.z * s);
  }
  g.computeVertexNormals();
  return g;
}

/** Leaf cards round a crown: planes turned every way. */
function crown(rng: Rng): BufferGeometry[] {
  return Array.from({ length: 24 }, () => placed(new PlaneGeometry(1.2, 1.2), (rng.float() - 0.5) * 2.4, 4 + rng.float() * 2.2, (rng.float() - 0.5) * 2.4, rng.float() * 3, rng.float() * 3));
}

function scatter(rng: Rng, n: number, radius: number, scale: [number, number], tint: () => [number, number, number] = () => [1, 1, 1]): Thing['at'] {
  return Array.from({ length: n }, () => {
    const a = rng.float() * Math.PI * 2, r = Math.sqrt(rng.float()) * radius, s = scale[0] + rng.float() * (scale[1] - scale[0]);
    const m = new Matrix4().compose(new Vector3(Math.cos(a) * r, 0, Math.sin(a) * r), new Quaternion().setFromEuler(new Euler(0, rng.float() * 6.28, 0)), new Vector3(s, s, s));
    return { matrix: m, tint: tint(), phase: rng.float() * 6.28 };
  });
}

/** A four-legged beast: body, neck and head, four legs swinging. */
function beast(coat: string, size: number): { parts: Part[]; bones: BoneDef[] } {
  const legs: Part[] = [[0.35, 0.18], [0.35, -0.18], [-0.35, 0.18], [-0.35, -0.18]].map(([x, z], k) => ({ geometry: placed(new CylinderGeometry(0.06 * size, 0.04 * size, 0.7 * size), x! * size, 0.4 * size, z! * size), look: coat, bone: 2 + k }));
  return {
    parts: [
      { geometry: placed(new CapsuleGeometry(0.25 * size, 0.7 * size, 4, 10), 0, 0.85 * size, 0, 0, Math.PI / 2), look: coat, bone: 0 },
      { geometry: placed(new SphereGeometry(0.17 * size, 12, 8), 0.65 * size, 1.25 * size, 0), look: coat, bone: 1 },
      { geometry: placed(new SphereGeometry(0.03 * size, 6, 4), 0.78 * size, 1.3 * size, 0.08 * size), look: 'eye', bone: 1 },
      { geometry: placed(new SphereGeometry(0.03 * size, 6, 4), 0.78 * size, 1.3 * size, -0.08 * size), look: 'eye', bone: 1 },
      ...legs,
    ],
    bones: [
      { parent: -1, at: [0, 0, 0], axis: 'z', amp: 0.04, speed: 4 },
      { parent: 0, at: [0.5 * size, 1.0 * size, 0], axis: 'z', amp: 0.3, speed: 1.3 },
      ...[[0.35, 0.18, 1], [0.35, -0.18, -1], [-0.35, 0.18, -1], [-0.35, -0.18, 1]].map(([x, z, s]): BoneDef => ({ parent: 0, at: [x! * size, 0.75 * size, z! * size], axis: 'z', amp: 0.5 * s!, speed: 4 })),
    ],
  };
}

/** A villager: legs, tunic, belt, cloak, head with eyes and hair, arms swinging. */
function villager(): { parts: Part[]; bones: BoneDef[] } {
  return {
    parts: [
      { geometry: placed(new CylinderGeometry(0.08, 0.07, 0.85), 0.11, 0.43, 0), look: 'leather', bone: 1 },
      { geometry: placed(new CylinderGeometry(0.08, 0.07, 0.85), -0.11, 0.43, 0), look: 'leather', bone: 2 },
      { geometry: placed(new CylinderGeometry(0.2, 0.24, 0.65, 14), 0, 1.15, 0), look: 'linen', bone: 0 },
      { geometry: placed(new TorusGeometry(0.22, 0.03, 6, 16), 0, 0.92, 0, Math.PI / 2), look: 'leather', bone: 0 },
      { geometry: placed(new CylinderGeometry(0.23, 0.32, 0.9, 14, 1, true, Math.PI * 0.6, Math.PI * 0.8), 0, 1.05, 0), look: 'wool', bone: 0 },
      { geometry: placed(new SphereGeometry(0.13, 16, 12), 0, 1.62, 0), look: 'skin', bone: 3 },
      { geometry: placed(new SphereGeometry(0.135, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), 0, 1.64, -0.005), look: 'hair', bone: 3 },
      { geometry: placed(new SphereGeometry(0.018, 6, 4), 0.045, 1.64, 0.115), look: 'eye', bone: 3 },
      { geometry: placed(new SphereGeometry(0.018, 6, 4), -0.045, 1.64, 0.115), look: 'eye', bone: 3 },
      { geometry: placed(new CylinderGeometry(0.05, 0.045, 0.6), 0.27, 1.15, 0), look: 'skin', bone: 4 },
      { geometry: placed(new CylinderGeometry(0.05, 0.045, 0.6), -0.27, 1.15, 0), look: 'skin', bone: 5 },
    ],
    bones: [
      { parent: -1, at: [0, 0, 0], axis: 'x', amp: 0.03, speed: 5 },
      { parent: 0, at: [0.11, 0.85, 0], axis: 'x', amp: 0.45, speed: 5 },
      { parent: 0, at: [-0.11, 0.85, 0], axis: 'x', amp: -0.45, speed: 5 },
      { parent: 0, at: [0, 1.5, 0], axis: 'z', amp: 0.15, speed: 1.1 },
      { parent: 0, at: [0.27, 1.42, 0], axis: 'x', amp: -0.4, speed: 5 },
      { parent: 0, at: [-0.27, 1.42, 0], axis: 'x', amp: 0.4, speed: 5 },
    ],
  };
}

/** The village from a seed. */
export function village(seed = 1): Thing[] {
  const rng = new Rng(seed), hue = (): [number, number, number] => [0.3 + rng.float() * 0.7, 0.3 + rng.float() * 0.7, 0.3 + rng.float() * 0.7];
  const one = (m = new Matrix4()): Thing['at'] => [{ matrix: m, tint: [1, 1, 1], phase: 0 }];
  const huts = scatter(rng, 12, 30, [0.9, 1.2]);
  return [
    { name: 'ground', parts: [{ geometry: placed(new PlaneGeometry(160, 160, 8, 8), 0, 0, 0, -Math.PI / 2), look: 'grass' }], at: one() },
    { name: 'granite rocks', parts: [{ geometry: rock(rng), look: 'granite' }], at: scatter(rng, 60, 70, [0.6, 2.2]) },
    { name: 'sandstone rocks', parts: [{ geometry: rock(rng), look: 'sandstone' }], at: scatter(rng, 40, 70, [0.6, 2]) },
    { name: 'basalt rocks', parts: [{ geometry: rock(rng), look: 'basalt' }], at: scatter(rng, 40, 70, [0.5, 1.5]) },
    { name: 'hut', parts: [{ geometry: placed(new BoxGeometry(4, 2.4, 3.5), 0, 1.2, 0), look: 'planks' }, { geometry: placed(new ConeGeometry(3.4, 2.2, 8), 0, 3.5, 0), look: 'thatch' }], at: huts },
    { name: 'tree', parts: [{ geometry: placed(new CylinderGeometry(0.2, 0.35, 5, 10), 0, 2.5, 0), look: 'bark' }, ...crown(rng).map((g) => ({ geometry: g, look: 'leaves' }))], at: scatter(rng, 40, 75, [0.8, 1.4]) },
    { name: 'pot', parts: [{ geometry: placed(new SphereGeometry(0.35, 16, 10, 0, Math.PI * 2, 0.4, Math.PI - 0.4), 0, 0.35, 0), look: 'copper' }], at: scatter(rng, 12, 28, [1, 1.3]) },
    { name: 'cauldron', parts: [{ geometry: placed(new SphereGeometry(0.5, 16, 10, 0, Math.PI * 2, Math.PI * 0.4, Math.PI * 0.6), 0, 0.6, 0), look: 'iron' }], at: scatter(rng, 8, 25, [1, 1.2]) },
    { name: 'villager', ...villager(), at: scatter(rng, 30, 28, [0.9, 1.05]) },
    { name: 'deer', ...beast('deer coat', 1), at: scatter(rng, 16, 60, [0.9, 1.1]) },
    { name: 'wolf', ...beast('wolf coat', 0.7), at: scatter(rng, 10, 60, [0.9, 1.1]) },
    { name: 'marker', parts: [{ geometry: placed(new SphereGeometry(0.3, 12, 8), 0, 3, 0), look: 'marker' }], at: scatter(rng, 60, 70, [1, 1], hue) },
    { name: 'ember', parts: [{ geometry: placed(new SphereGeometry(0.12, 8, 6), 0, 0.12, 0), look: 'ember' }], at: scatter(rng, 20, 25, [1, 1.5]) },
  ];
}

/** A skinned thing's skeleton at rest (its root at the origin), to pose each frame with `pose`. */
export function skeleton(bones: readonly BoneDef[]): Skeleton {
  const made = bones.map((b) => { const bone = new Bone(); bone.position.set(...b.at); return bone; });
  bones.forEach((b, k) => { if (b.parent >= 0) made[b.parent]!.add(made[k]!); else made[k]!.position.set(...b.at); });
  for (const b of made) if (!b.parent) b.updateMatrixWorld(true);
  return new Skeleton(made);
}

/** Poses a skeleton at time `t` (seconds) for a copy with `phase`. */
export function pose(s: Skeleton, bones: readonly BoneDef[], t: number, phase: number): void {
  bones.forEach((b, k) => {
    const r = Math.sin(t * (b.speed ?? 0) + phase) * (b.amp ?? 0), bone = s.bones[k]!;
    bone.rotation.set(b.axis === 'x' ? r : 0, 0, b.axis === 'z' ? r : 0);
  });
  for (const b of s.bones) if (!(b.parent as Bone | null)?.isBone) b.updateMatrixWorld(true);
}

/** Skin attributes for a part bound wholly to one bone. */
export function bindTo(g: BufferGeometry, bone: number): BufferGeometry {
  const n = g.getAttribute('position').count;
  g.setAttribute('skinIndex', new Float32BufferAttribute(new Float32Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? bone : 0)), 4));
  g.setAttribute('skinWeight', new Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
  return g;
}
