/**
 * The view's shaders (docs/SHADERS.md): every material it draws with is one of these kinds, so the set of shaders is
 * fixed and small (the guard `material` in tools/guards/rules.json fails on a material made anywhere else).
 *
 * - The ground: the land's tiles and the open sea beyond them, coloured per vertex, the living fields and their
 *   woods laid over the soil; near the eye, pictures of grass, heath, litter, soil, sand and scree.
 * - The surface (@futuremagic/stage `Surface`): every solid thing (markers, huts, and later trees, people and
 *   animals), one shader whatever it is: what a thing looks like is a row of the look table (looks.ts), where it
 *   stands an instance (`SurfaceDraw`).
 * - The glow: the overlays' dots (overlay.ts), lights added over the view, a quad each of a fixed size in pixels.
 *
 * The people near the eye are Actors' crowd figures (figures.ts), drawn through the same surface (`SURFACE_TABLES`):
 * their looks are rows of its table, their hair layers of its albedo array, their poses frames of its atlas.
 */
import { Kinds, INSTANCE_ATTRIBUTES, Surface, SURFACE_ATTRIBUTES } from '@futuremagic/stage';
import { swayed, WIND_DIR, woodsFromAfar } from '@futuremagic/vegetation/node';
import {
  abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cos, exp, float, floor, fract, int, max, mix, normalize, normalWorld,
  positionWorld, sin, smoothstep, step, texture, time, uniform, uv, vec2, vec3, vec4, vertexColor,
} from 'three/tsl';
import {
  BufferGeometry, Color, DataArrayTexture, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, MeshBasicNodeMaterial, MeshStandardNodeMaterial, NoColorSpace,
  RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType, Vector2, Vector3, type ColorSpace, type TextureNode,
} from 'three/webgpu';
import type { GroundLayer } from '../host/textures';
import { FIELD_CELL, MAP_SIZE } from '../land';
import type { FloorColours } from '../map/paint';
import { FIELD_EDGE, FIELD_SOFT, PATCH_TEXELS, PATCH_TILE, PATCHES, patchNoise } from './floor';

const NO_SHADOW = { cast: false, receive: false } as const;

export const KINDS = new Kinds();

/** The view's own attributes on the warm-up's stand-ins (@futuremagic/stage `StageOptions.attribute`). */
export function standInAttribute(g: BufferGeometry, name: string): boolean {
  if (name !== 'plants') return false;
  g.setAttribute('plants', new Float32BufferAttribute([1, 1, 1], 1));
  return true;
}

/** A texture a texel a field cell over the map, blended between cells: colours (sRGB) or shares (`NoColorSpace`). */
function fieldTexture(space: ColorSpace = SRGBColorSpace): DataTexture {
  const side = MAP_SIZE / FIELD_CELL, t = new DataTexture(new Uint8Array(side * side * 4), side, side, RGBAFormat, UnsignedByteType);
  t.colorSpace = space;
  t.magFilter = LinearFilter; t.minFilter = LinearFilter; t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/**
 * The living fields as the ground reads them (src/map/paint.ts `paintFieldTextures`, repainted by fields.ts): the
 * ground layer's colour (alpha: land), the crowns' colour (alpha: the canopy's cover), and the ground layer's shares
 * in grass, heath and litter (the rest bare soil). Empty (no land) until the first paint, so the ground shows its own
 * colours.
 */
export const FIELD_TEXTURES = { ground: fieldTexture(), crowns: fieldTexture(), floor: fieldTexture(NoColorSpace) };
/** The trees' spacing in the woods drawn on the ground, metres. */
const TREE_SPACING = 7;
/**
 * Where the woods painted on the ground begin, by distance from the eye (m): none nearer than `start`, all from
 * `start + width` on, where the 3D trees (trees.ts) have thinned out. Until there are 3D trees, from the eye on.
 */
export const PAINTED_WOODS = { start: uniform(0), width: uniform(1) };

/**
 * The ground's pictures near the eye, in this order (texgen's natural layers, made by a worker: src/host/textures.ts
 * `groundLayers`): the fields' grass, heath, litter and bare soil, then sand and scree where there is no soil.
 */
export const GROUND_LAYERS = ['wildGrass', 'heather', 'forestFloor', 'mud', 'sand', 'scree'] as const;
const LIVING = 4;
/** The pictures a field shows again: what stands on it is the grass's, its ploughed soil the bare soil's (mud). */
const GRASS_PICTURE = 0, SOIL_PICTURE = 3;
/** A furrow's width (m: ridge to ridge), and how much its sides tilt the light. */
const FURROW = 0.8, FURROW_TILT = 0.35;
/** How light the ground under standing crops is (their shade). */
const UNDER_CROPS = 0.65;
/** Texels a side of each picture. */
export const GROUND_PICTURE = 512;
/** The ground is its pictures within DETAIL_FULL metres of the eye, and the fields' colours alone from DETAIL_END on. */
const DETAIL_FULL = 60, DETAIL_END = 200;
/** How much a picture's relief decides which layer shows where two meet (a tuft of grass over soil, not a blur). */
const RELIEF = 0.5;
/**
 * The patches the ground's layers lie in near the eye (floor.ts `patchNoise`): a tile of noise over PATCH_TILE metres,
 * read between texels; the grass standing up (grass.ts) reads the same bytes, so it grows in the ground's grass patches.
 */
export const PATCH_NOISE = new DataTexture(patchNoise(), PATCH_TEXELS, PATCH_TEXELS, RGBAFormat, UnsignedByteType);
PATCH_NOISE.colorSpace = NoColorSpace;
PATCH_NOISE.wrapS = RepeatWrapping; PATCH_NOISE.wrapT = RepeatWrapping;
PATCH_NOISE.magFilter = LinearFilter; PATCH_NOISE.minFilter = LinearFilter; PATCH_NOISE.generateMipmaps = false;
PATCH_NOISE.needsUpdate = true;

/** A texture array of the ground's pictures: colours (sRGB) or normals and relief (`NoColorSpace`), mipmapped. */
function pictures(data: Uint8Array, size: number, space: ColorSpace): DataArrayTexture {
  const t = new DataArrayTexture(data, size, size, GROUND_LAYERS.length);
  t.type = UnsignedByteType;
  t.colorSpace = space;
  t.wrapS = RepeatWrapping; t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter; t.minFilter = size > 4 ? LinearMipmapLinearFilter : LinearFilter;
  t.generateMipmaps = size > 4;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}
const blank = (): Uint8Array => new Uint8Array(4 * 4 * 4 * GROUND_LAYERS.length).fill(128);

/** The ground near the eye: its pictures and the colours they stand for. */
export const GROUND_DETAIL = {
  /** 1 once the pictures are made (`showGroundPictures`); until then the ground is its colours alone. */
  on: uniform(0),
  /** The colours the fields' grass, heath, litter and soil stand for now (linear; fields.ts sets them as the seasons turn). */
  colour: Array.from({ length: LIVING }, () => uniform(new Vector3(1, 1, 1))),
  /** The fields now (src/map/paint.ts `cropAt`): a field's colour from afar, what stands on it (its colour, and how much of the ground it covers), the ploughed soil (linear). */
  crop: { far: uniform(new Vector3(1, 1, 1)), colour: uniform(new Vector3(1, 1, 1)), stand: uniform(0), ploughed: uniform(new Vector3(1, 1, 1)) },
  /** Each picture's mean colour (linear), and the metres it spans. */
  mean: GROUND_LAYERS.map(() => uniform(new Vector3(1, 1, 1))),
  metres: GROUND_LAYERS.map(() => uniform(3)),
  /** The pictures' nodes in the shader (the placeholders are swapped for the pictures when they are made). */
  nodes: { albedo: [] as TextureNode[], normal: [] as TextureNode[] },
};
const PLACEHOLDER = { albedo: pictures(blank(), 4, SRGBColorSpace), normal: pictures(blank(), 4, NoColorSpace) };

/** The ground's pictures, made (in GROUND_LAYERS' order): the ground near the eye shows them from now on. */
export function showGroundPictures(layers: readonly GroundLayer[], size: number): void {
  if (layers.length !== GROUND_LAYERS.length) throw new Error(`ground: ${layers.length} pictures made, the ground draws ${GROUND_LAYERS.length}`);
  const bytes = size * size * 4, albedo = new Uint8Array(bytes * layers.length), normal = new Uint8Array(bytes * layers.length);
  layers.forEach((l, k) => {
    if (l.albedo.length !== bytes || l.normal.length !== bytes) throw new Error(`ground: picture ${GROUND_LAYERS[k]} is not ${size} texels a side`);
    albedo.set(l.albedo, k * bytes); normal.set(l.normal, k * bytes);
    GROUND_DETAIL.mean[k]!.value.set(l.mean[0], l.mean[1], l.mean[2]);
    GROUND_DETAIL.metres[k]!.value = l.metres;
  });
  const a = pictures(albedo, size, SRGBColorSpace), n = pictures(normal, size, NoColorSpace);
  for (const node of GROUND_DETAIL.nodes.albedo) node.value = a;
  for (const node of GROUND_DETAIL.nodes.normal) node.value = n;
  GROUND_DETAIL.on.value = 1;
}

/** The colours the fields' grass, heath, litter and soil stand for, and their crops (sRGB, 0..255: src/map/paint.ts `floorColours`). */
export function setFloorColours(c: FloorColours): void {
  const linear = new Color(), set = (rgb: readonly number[], to: Vector3): void => {
    linear.setRGB(rgb[0]! / 255, rgb[1]! / 255, rgb[2]! / 255, SRGBColorSpace);
    to.set(linear.r, linear.g, linear.b);
  };
  [c.grass, c.heath, c.litter, c.soil].forEach((rgb, k) => set(rgb, GROUND_DETAIL.colour[k]!.value));
  const crop = GROUND_DETAIL.crop;
  set(c.crop.far, crop.far.value); set(c.crop.colour, crop.colour.value); set(c.ploughed, crop.ploughed.value);
  crop.stand.value = c.crop.stand;
}

/**
 * The ground: the land's tiles and the sea round them, lit, coloured per vertex (src/land/tile.ts paints them; the
 * open sea carries its deep colour); where a vertex is soil (its `plants`), the fields' ground layer instead, and
 * their woods over it, crown by crown, as many as the canopy covers (@futuremagic/vegetation `woodsFromAfar`: every
 * spot of a jittered lattice has a seeded threshold, and a tree stands there while the cover is above it, so the
 * woods grow at their edges and none moves), from PAINTED_WOODS on.
 *
 * Near the eye the ground is pictures (GROUND_LAYERS): the fields' grass, heath, litter and soil by their shares in
 * patches that wander round them (noise), sand and scree where there is no soil; where two meet, the one whose relief
 * stands higher shows. Each picture is tinted to the colour its layer stands for, and all by how far the fields'
 * own colour is from what their shares would give (a burn, rock under thin soil, a crop), so near and far agree.
 */
export const GROUND = KINDS.define('ground', ['position', 'normal', 'color', 'plants'], () => {
  const m = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const at = positionWorld.xz.div(MAP_SIZE).add(0.5);
  const ground = texture(FIELD_TEXTURES.ground, at), crowns = texture(FIELD_TEXTURES.crowns, at), share = texture(FIELD_TEXTURES.floor, at);
  const living = attribute<'float'>('plants', 'float').mul(ground.a);
  const own = vec3(vertexColor().rgb);
  const afar = mix(own, ground.rgb, living);
  const dist = positionWorld.sub(cameraPosition).length();

  // Near the eye: each layer's share, in patches, and its picture.
  const p = positionWorld.xz, D = GROUND_DETAIL, colour = D.colour, mean = D.mean;
  const near = D.on.mul(float(1).sub(smoothstep(DETAIL_FULL, DETAIL_END, dist)));
  const soil = clamp(float(1).sub(share.r).sub(share.g).sub(share.b), 0, 1);
  const shares = [share.r, share.g, share.b, soil];
  const patch = texture(PATCH_NOISE, p.div(PATCH_TILE)), a = patch.r.mul(2).sub(1).mul(PATCHES), b = patch.g.mul(2).sub(1).mul(PATCHES);
  // The fields (floor.ts `fieldOf`: sharp-edged, the crops standing up there, crops.ts), outside them the wild layers.
  const edge = patch.b.mul(2).sub(1).mul(FIELD_EDGE).add(0.5), field = smoothstep(edge.sub(FIELD_SOFT), edge.add(FIELD_SOFT), share.a);
  const wild = float(1).sub(field).mul(living), tilled = field.mul(living), crop = D.crop;
  // Where there is no soil: sand (yellow) or scree (grey); water (blue: a river's bed, a lake's) stays its colour.
  const sandy = smoothstep(0.05, 0.25, own.r.sub(own.b)), bare = float(1).sub(living), wet = smoothstep(0.01, 0.06, own.b.sub(own.r));
  const weight = [
    share.r.mul(a.add(1)).mul(wild), share.g.mul(b.add(1)).mul(wild), share.b.mul(float(1).sub(b)).mul(wild), soil.mul(float(1).sub(a)).mul(wild),
    bare.mul(sandy), bare.mul(float(1).sub(sandy)),
    // A field: what stands on it (the grass's picture in the crop's colour), and between, its ploughed soil (the mud's, furrowed).
    tilled.mul(crop.stand), tilled.mul(float(1).sub(crop.stand)),
  ];
  const pictured = GROUND_LAYERS.map((_, k) => {
    const where = p.div(D.metres[k]!), albedo = texture(PLACEHOLDER.albedo, where), normal = texture(PLACEHOLDER.normal, where);
    albedo.depthNode = int(k); normal.depthNode = int(k);
    D.nodes.albedo.push(albedo); D.nodes.normal.push(normal);
    return { albedo, normal };
  });
  const pics = [...pictured, pictured[GRASS_PICTURE]!, pictured[SOIL_PICTURE]!];
  // Furrows: each hectare ploughed its own way, ridges FURROW metres apart.
  const cell = floor(at.mul(MAP_SIZE / FIELD_CELL)), way = fract(sin(cell.x.mul(12.9898).add(cell.y.mul(78.233))).mul(43758.5453)).mul(Math.PI);
  const across = vec2(cos(way), sin(way)), phase = p.dot(across).mul((2 * Math.PI) / FURROW), ridge = sin(phase);
  // Where layers meet, the higher relief shows (each layer's height over its share; an absent layer never).
  const height = weight.map((w, k) => w.add(pics[k]!.normal.b.mul(RELIEF)).sub(step(w, 1e-3).mul(10)));
  const top = height.reduce((x, y) => max(x, y));
  const show = height.map((h) => max(h.sub(top).add(0.15), 0));
  const total = show.reduce((x, y) => x.add(y));
  // Tinted: a living layer to its colour now, and by how far the fields' colour is from what their shares give; sand
  // and scree to the land's own colour.
  const expected = mix(shares.map((s, k) => colour[k]!.mul(s)).reduce((x, y) => x.add(y)), crop.far, share.a);
  const off = clamp(ground.rgb.div(max(expected, vec3(0.02))), 0.25, 4);
  const tint = [
    ...GROUND_LAYERS.map((_, k) => (k < LIVING ? colour[k]!.mul(off) : own).div(mean[k]!)),
    // Under the crops standing near the eye (stand.ts, to 70 m) their shade; beyond, the crop as it looks from afar.
    crop.colour.mul(off).div(mean[GRASS_PICTURE]!).mul(mix(float(UNDER_CROPS), float(1), smoothstep(45, 75, dist))),
    crop.ploughed.mul(off).div(mean[SOIL_PICTURE]!).mul(ridge.mul(0.12).add(0.95)),
  ];
  const picture = show.map((s, k) => pics[k]!.albedo.rgb.mul(tint[k]!).mul(s)).reduce((x, y) => x.add(y)).div(total);
  const shade = show.map((s, k) => pics[k]!.normal.a.mul(s)).reduce((x, y) => x.add(y)).div(total);
  const furrowed = across.mul(cos(phase).mul(FURROW_TILT).mul(show[show.length - 1]!.div(total)));
  const tilt = show.map((s, k) => pics[k]!.normal.rg.mul(2).sub(1).mul(s)).reduce((x, y) => x.add(y)).div(total).add(furrowed);
  const rough = show.map((s, k) => pics[k]!.albedo.a.mul(s)).reduce((x, y) => x.add(y)).div(total);
  const nearFloor = mix(afar, picture.mul(mix(float(1), shade, 0.7)), near.mul(float(1).sub(wet.mul(bare))));

  const far = dist.sub(PAINTED_WOODS.start).div(max(PAINTED_WOODS.width, float(1e-3)));
  const woods = woodsFromAfar(nearFloor, crowns.rgb, crowns.a.mul(living).mul(clamp(far, 0, 1)), float(TREE_SPACING), positionWorld);
  m.colorNode = woods.color;
  m.roughnessNode = mix(float(0.92), rough, near);
  const bumped = normalWorld.add(woods.bump.mul(0.9)).add(vec3(tilt.x, 0, tilt.y).mul(near.mul(0.8)));
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(bumped), 0)).xyz);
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
  // Palette rows: one per crowd body the figures and the animals have room for (about 4,100), and the rest.
  albedoSize: 1024, windDir: WIND_DIR, paletteRows: 8192,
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
