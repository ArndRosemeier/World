/**
 * The view's material registry: every material it draws with is a kind here, so the Stage's warm-up knows every
 * shader before the first frame (@futuremagic/stage). The ground (its colours baked per vertex by the land workers,
 * the living fields laid over them), the open sea beyond it, markers for agents and places, and the huts' models.
 */
import { Kinds } from '@futuremagic/stage';
import { woodsFromAfar } from '@futuremagic/vegetation/node';
import { attribute, cameraViewMatrix, float, mix, normalize, normalWorld, positionWorld, texture, vec4, vertexColor } from 'three/tsl';
import { BufferGeometry, Color, DataTexture, DoubleSide, Float32BufferAttribute, LinearFilter, MeshStandardNodeMaterial, RGBAFormat, SRGBColorSpace, UnsignedByteType } from 'three/webgpu';
import { DEEP_SEA, FIELD_CELL, MAP_SIZE } from '../land';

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
 * The ground and the sea over it: lit, coloured per vertex (src/land/tile.ts paints them); where a vertex is soil
 * (its `plants`), the fields' ground layer instead, and their woods over it, crown by crown, as many as the canopy
 * covers (@futuremagic/vegetation `woodsFromAfar`: every spot of a jittered lattice has a seeded threshold, and a
 * tree stands there while the cover is above it, so the woods grow at their edges and none moves).
 */
export const TERRAIN = KINDS.define('terrain', ['position', 'normal', 'color', 'plants'], () => {
  const m = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const at = positionWorld.xz.div(MAP_SIZE).add(0.5);
  const ground = texture(FIELD_TEXTURES.ground, at), crowns = texture(FIELD_TEXTURES.crowns, at);
  const living = attribute<'float'>('plants', 'float').mul(ground.a);
  const floor = mix(vertexColor().rgb, ground.rgb, living);
  const woods = woodsFromAfar(floor, crowns.rgb, crowns.a.mul(living), float(TREE_SPACING), positionWorld);
  m.colorNode = woods.color;
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(normalWorld.add(woods.bump.mul(0.9))), 0)).xyz);
  return m;
}, NO_SHADOW);

/** The open sea beyond the ground's tiles, in the colour of the deep sea on them (linear, as the tiles keep it). */
export const SEA = KINDS.define('sea', ['position', 'normal'], () => new MeshStandardNodeMaterial({ color: new Color(...DEEP_SEA), roughness: 0.92, metalness: 0 }), NO_SHADOW);

/** Markers (agents, places): plain lit shapes coloured per instance. */
export const MARKER = KINDS.define('marker', ['position', 'normal'], () => new MeshStandardNodeMaterial({ roughness: 0.7, metalness: 0 }), NO_SHADOW);

/**
 * The huts' models near the eye (huts.ts): lit, coloured per vertex (each building material's colour times its tint),
 * both sides drawn (a hut going up is seen into over its walls).
 */
export const HUT_MODEL = KINDS.define('hut', ['position', 'normal', 'color'], () => new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: DoubleSide }), NO_SHADOW);
