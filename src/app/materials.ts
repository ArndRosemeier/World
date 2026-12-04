/**
 * The view's shaders (docs/SHADERS.md): every material it draws with is one of these kinds, so the set of shaders is
 * fixed and small (the guard `material` in tools/guards/rules.json fails on a material made anywhere else).
 *
 * - The ground: the land's tiles and the open sea beyond them, coloured per vertex, the living fields and their
 *   woods laid over the soil.
 * - The surface (@futuremagic/stage `Surface`): every solid thing (markers, huts, and later trees, people and
 *   animals), one shader whatever it is: what a thing looks like is a row of the look table (looks.ts), where it
 *   stands an instance (`SurfaceDraw`).
 *
 * - The glow: the overlays' dots (overlay.ts), lights added over the view, a quad each of a fixed size in pixels.
 *
 * The people near the eye are Actors' crowd figures (figures.ts), drawn through the same surface (`SURFACE_TABLES`):
 * their looks are rows of its table, their hair layers of its albedo array, their poses frames of its atlas.
 */
import { Kinds, INSTANCE_ATTRIBUTES, Surface, SURFACE_ATTRIBUTES } from '@futuremagic/stage';
import { swayed, WIND_DIR, woodsFromAfar } from '@futuremagic/vegetation/node';
import { abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, exp, float, max, mix, normalize, normalWorld, positionWorld, step, texture, time, uniform, uv, vec3, vec4, vertexColor } from 'three/tsl';
import { BufferGeometry, DataTexture, Float32BufferAttribute, LinearFilter, MeshBasicNodeMaterial, MeshStandardNodeMaterial, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector2 } from 'three/webgpu';
import { FIELD_CELL, MAP_SIZE } from '../land';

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
 * Where the woods painted on the ground begin, by distance from the eye (m): none nearer than `start`, all from
 * `start + width` on, where the 3D trees (trees.ts) have thinned out. Until there are 3D trees, from the eye on.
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
  const far = positionWorld.sub(cameraPosition).length().sub(PAINTED_WOODS.start).div(max(PAINTED_WOODS.width, float(1e-3)));
  const woods = woodsFromAfar(floor, crowns.rgb, crowns.a.mul(living).mul(clamp(far, 0, 1)), float(TREE_SPACING), positionWorld);
  m.colorNode = woods.color;
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(normalWorld.add(woods.bump.mul(0.9))), 0)).xyz);
  return m;
}, NO_SHADOW);

/** The wind's strength: 0 calm, 1 a strong breeze, 2 a storm (@futuremagic/vegetation `swayed`). */
export const WIND = uniform(0.5);
/**
 * The view's surface: its look table (looks.ts adds the rows), albedo array (pictures 1024 a side: bark and leaves
 * are seen from a step away), pose atlas and palette. Everything on it sways in the woods' wind (@futuremagic/vegetation
 * `swayed`, its cards fluttering as much as their look says).
 */
export const SURFACE_TABLES = new Surface({
  albedoSize: 1024, windDir: WIND_DIR,
  wind: (where, dir, p, n, w) => swayed(time, WIND, where, dir, p, n, w, 1, float(0)),
});

/**
 * The surface's kind. Built when its first mesh is added (`late`: a stand-in of the warm-up would have none of its
 * instance attributes, and so be another shader).
 */
export const SURFACE = KINDS.define('surface', [...SURFACE_ATTRIBUTES, ...INSTANCE_ATTRIBUTES], () => SURFACE_TABLES.material, NO_SHADOW, true);

/** How strongly the overlays' dots show (overlay.ts sets it by the eye's height: 0 near the ground, 1 from high up). */
export const GLOW_FADE = uniform(0);
/** A dot's pixel in clip space across and up (2 / the canvas's width and height in CSS pixels, times the dots' scale). */
export const GLOW_PIXEL = uniform(new Vector2(1e-3, 1e-3));
/** How far each dot is drawn nearer the eye than it is (m): crowns do not hide the people under them, hills still do. */
const GLOW_PULL = 40;

/**
 * The overlays' dots (overlay.ts): an instanced quad each, its middle where the thing is (`iDot.xyz`), `iDot.w` pixels
 * from the middle to an edge whatever the distance, a light over the view (`iGlow`: its colour, linear, and strength): a
 * white-hot core in its colour, a soft halo, and a little cross of a lens flare; with a strength below 0, a ring of
 * light (a camp, its people's dots inside). Blended over, not added: where many crowd together they glow in their
 * colour rather than burn white; not tone-mapped, so they keep it. Built when its mesh is
 * added (`late`: a stand-in of the warm-up has no instance attributes, and so would be another shader).
 */
export const GLOW = KINDS.define('glow', ['position', 'uv', 'iDot', 'iGlow'], () => {
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const dot = attribute<'vec4'>('iDot', 'vec4'), glow = attribute<'vec4'>('iGlow', 'vec4');
  const q = uv().mul(2).sub(1);
  const seen = cameraViewMatrix.mul(vec4(dot.xyz, 1)).xyz, far = seen.length();
  const clip = cameraProjectionMatrix.mul(vec4(seen.mul(max(far.sub(GLOW_PULL), far.mul(0.5)).div(far)), 1));
  m.vertexNode = vec4(clip.xy.add(q.mul(GLOW_PIXEL).mul(dot.w).mul(clip.w)), clip.z, clip.w);
  const r2 = q.dot(q), core = exp(r2.mul(-30)), ring = step(0, glow.w.negate());
  const halo = exp(r2.mul(-5)).mul(0.4);
  const flare = exp(abs(q.x).mul(-36)).add(exp(abs(q.y).mul(-36))).mul(exp(r2.mul(-4))).mul(0.3);
  const off = r2.sqrt().sub(0.62); // squared by multiplying: WGSL's pow is undefined below 0
  const band = exp(off.mul(off).mul(-120)).add(exp(r2.mul(-4)).mul(0.12));
  m.colorNode = mix(glow.rgb, vec3(1), core.mul(0.75).mul(ring.oneMinus()));
  m.opacityNode = clamp(mix(core.add(halo).add(flare), band, ring), 0, 1).mul(abs(glow.w)).mul(GLOW_FADE);
  return m;
}, NO_SHADOW, true);
