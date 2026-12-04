/**
 * The view's shaders (docs/SHADERS.md): every material it draws with is one of these kinds, so the set of shaders is
 * fixed and small (the guard `material` in tools/guards/rules.json fails on a material made anywhere else).
 *
 * - The ground: the land's tiles and the open sea beyond them, coloured per vertex, the living fields and their
 *   woods laid over the soil.
 * - The surface: every solid thing (markers, huts, and later trees, people and animals), one shader whatever it
 *   is: what a thing looks like is a row of the look table (looks.ts), where it stands an instance (surface/mesh.ts).
 *
 * The people near the eye are Actors' crowd figures, drawn with Actors' own material (figures.ts), one shader for all
 * of them, until Actors draws through the surface.
 */
import { Kinds } from '@futuremagic/stage';
import { woodsFromAfar } from '@futuremagic/vegetation/node';
import { attribute, cameraPosition, cameraViewMatrix, clamp, float, max, mix, normalize, normalWorld, positionWorld, texture, uniform, vec4, vertexColor } from 'three/tsl';
import { BufferGeometry, DataTexture, Float32BufferAttribute, LinearFilter, MeshStandardNodeMaterial, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three/webgpu';
import { FIELD_CELL, MAP_SIZE } from '../land';
import { LOOKS } from './looks';
import { BoneTable } from './surface/bones';
import { INSTANCE_ATTRIBUTES, SURFACE_ATTRIBUTES } from './surface/mesh';
import { surfaceMaterial } from './surface/surface';
import { albedoArray } from './surface/textures';

const NO_SHADOW = { cast: false, receive: false } as const;

export const KINDS = new Kinds();

/** The view's own attributes on the warm-up's stand-ins (@futuremagic/stage `StageOptions.attribute`). */
export function standInAttribute(g: BufferGeometry, name: string): boolean {
  if (name !== 'plants') return false;
  g.setAttribute('plants', new Float32BufferAttribute([1, 1, 1], 1));
  return true;
}

/** A texture a texel a field cell over the map, sRGB, blended between cells. */
function fieldTexture(): DataTexture {
  const side = MAP_SIZE / FIELD_CELL, t = new DataTexture(new Uint8Array(side * side * 4), side, side, RGBAFormat, UnsignedByteType);
  t.colorSpace = SRGBColorSpace;
  t.magFilter = LinearFilter; t.minFilter = LinearFilter; t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * The living fields as the ground reads them (src/map/paint.ts `paintFieldTextures`, repainted by fields.ts): the
 * ground layer's colour (alpha: land), and the crowns' colour (alpha: the canopy's cover). Empty (no land) until the
 * first paint, so the ground shows its own colours.
 */
export const FIELD_TEXTURES = { ground: fieldTexture(), crowns: fieldTexture() };
/** The trees' spacing in the woods drawn on the ground, metres. */
const TREE_SPACING = 7;
/**
 * Where the woods painted on the ground begin, by horizontal distance from the eye (m): none nearer than `start`,
 * all from `start + width` on (the 3D trees stand nearer). Until there are 3D trees, from the eye on.
 */
export const PAINTED_WOODS = { start: uniform(0), width: uniform(1) };

/**
 * The ground: the land's tiles and the sea round them, lit, coloured per vertex (src/land/tile.ts paints them; the
 * open sea carries its deep colour); where a vertex is soil (its `plants`), the fields' ground layer instead, and
 * their woods over it, crown by crown, as many as the canopy covers (@futuremagic/vegetation `woodsFromAfar`: every
 * spot of a jittered lattice has a seeded threshold, and a tree stands there while the cover is above it, so the
 * woods grow at their edges and none moves), from PAINTED_WOODS on.
 */
export const GROUND = KINDS.define('ground', ['position', 'normal', 'color', 'plants'], () => {
  const m = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const at = positionWorld.xz.div(MAP_SIZE).add(0.5);
  const ground = texture(FIELD_TEXTURES.ground, at), crowns = texture(FIELD_TEXTURES.crowns, at);
  const living = attribute<'float'>('plants', 'float').mul(ground.a);
  const floor = mix(vertexColor().rgb, ground.rgb, living);
  const far = positionWorld.xz.sub(cameraPosition.xz).length().sub(PAINTED_WOODS.start).div(max(PAINTED_WOODS.width, float(1e-3)));
  const woods = woodsFromAfar(floor, crowns.rgb, crowns.a.mul(living).mul(clamp(far, 0, 1)), float(TREE_SPACING), positionWorld);
  m.colorNode = woods.color;
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(normalWorld.add(woods.bump.mul(0.9))), 0)).xyz);
  return m;
}, NO_SHADOW);

/** The bone table the surface's skinned things pose from (none in the view yet: every instance is rigid, row 0). */
export const BONES = new BoneTable();
/** The albedo array's pictures are painted from this seed (the same for every world: they are materials, not land). */
const ALBEDO_SEED = 1;

/**
 * The surface: every solid thing (surface/surface.ts). Built when its first mesh is added (`late`: a stand-in of the
 * warm-up would have none of its instance attributes, and so be another shader).
 */
export const SURFACE = KINDS.define('surface', [...SURFACE_ATTRIBUTES, ...INSTANCE_ATTRIBUTES], () => surfaceMaterial(LOOKS.texture, BONES.texture, albedoArray(ALBEDO_SEED)), NO_SHADOW, true);
