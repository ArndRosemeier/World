/**
 * The view's looks: every solid thing the view draws is drawn by the surface shader (materials.ts `SURFACE`,
 * docs/SHADERS.md), and what it looks like is a row here. A new look is a new row (`LOOKS.add`), never a new material.
 */
import { BUILDING_MAT_COUNT, BuildingMat } from '@futuremagic/settlement';
import { SURFACE_TABLES } from './materials';

/** The view's look table: the rows the surface shader reads. */
export const LOOKS = SURFACE_TABLES.looks;

/** Markers (agents, places, animals and people far off, dragons): plain, coloured per instance. */
export const MARKER_LOOK = LOOKS.add({ name: 'marker', color: '#ffffff', roughness: 0.7 });

/**
 * The building materials in the order of @futuremagic/settlement's BuildingMat (plaster, rubble, ashlar, oak, thatch,
 * tile, slate, shingle, glass): their colours (sRGB) and the patterns that make them read as what they are up close.
 * The builder's tint per vertex multiplies them.
 */
export const BUILDING_LOOKS: readonly number[] = [
  LOOKS.add({ name: 'plaster', color: '#ece6d6', roughness: 0.9, patterns: [{ op: 'fbm', scale: 1.5, strength: 0.35, color: '#c8bea8' }, { op: 'strata', scale: 0.6, strength: 0.15, color: '#a89c84' }] }),
  LOOKS.add({ name: 'rubble', color: '#8d877c', roughness: 0.95, patterns: [{ op: 'cells', scale: 3, strength: 0.6, color: '#5e5a52' }, { op: 'fbm', scale: 0.8, strength: 0.3, color: '#7a6a58' }] }),
  LOOKS.add({ name: 'ashlar', color: '#b4ad9e', roughness: 0.85, patterns: [{ op: 'cells', scale: 1.2, strength: 0.3, color: '#8e877a' }, { op: 'fbm', scale: 3, strength: 0.3, color: '#9a9282' }] }),
  LOOKS.add({ name: 'oak', color: '#b08a62', roughness: 0.8, patterns: [{ op: 'stripes', scale: 30, strength: 0.25, color: '#6e5238' }, { op: 'fbm', scale: 2, strength: 0.3, color: '#8a6a48' }] }),
  LOOKS.add({ name: 'thatch', color: '#b39558', roughness: 1, patterns: [{ op: 'stripes', scale: 40, strength: 0.25, color: '#8a7040' }, { op: 'fbm', scale: 2, strength: 0.4, color: '#5a4a2a' }, { op: 'moss', scale: 1.5, strength: 0.35, color: '#5a6a30' }] }),
  LOOKS.add({ name: 'roof tile', color: '#a4553b', roughness: 0.7, patterns: [{ op: 'cells', scale: 4, strength: 0.3, color: '#7a3a28' }] }),
  LOOKS.add({ name: 'slate', color: '#5a616b', roughness: 0.55, patterns: [{ op: 'cells', scale: 5, strength: 0.3, color: '#3e434a' }, { op: 'fbm', scale: 2, strength: 0.25, color: '#6e747c' }] }),
  LOOKS.add({ name: 'shingle', color: '#7a6a55', roughness: 0.9, patterns: [{ op: 'stripes', scale: 12, strength: 0.3, color: '#5a4a3a' }, { op: 'moss', scale: 2.5, strength: 0.4, color: '#4f6a2a' }] }),
  LOOKS.add({ name: 'glass', color: '#2a323c', roughness: 0.05, clearcoat: 1 }),
];
if (BUILDING_LOOKS.length !== BUILDING_MAT_COUNT || BuildingMat.Plaster !== 0 || BuildingMat.Glass !== 8) throw new Error('looks: the building looks are not in the order of the building materials');

/** A halfling's roof: turf where others lay thatch. */
export const TURF_LOOK = LOOKS.add({ name: 'turf', color: '#5f7a3c', roughness: 0.95, patterns: [{ op: 'fbm', scale: 3, strength: 0.5, color: '#4a6a2a' }, { op: 'cells', scale: 2, strength: 0.3, color: '#7a8a4a' }] });

/**
 * The woods' pictures in the albedo array: @futuremagic/vegetation's leaf atlas (4 × 4 cells of twig clusters) and
 * the strips of its bark atlas the woods use (woods.ts `WOOD_KINDS`: linden and maple 0, oak and chestnut 1, birch 2,
 * pine 4, shrubs 7), a layer each. Kept here (the looks need their numbers) and painted when the woods are first drawn
 * (trees.ts: the package paints them on a canvas, a second's work).
 */
export const BARK_STRIPS = [0, 1, 2, 4, 7] as const;
export const WOOD_LAYERS = {
  leaves: SURFACE_TABLES.albedo.reserve('leaves'),
  bark: new Map(BARK_STRIPS.map((strip) => [strip, SURFACE_TABLES.albedo.reserve(`bark ${strip}`)] as const)),
};

/**
 * The woods near the eye (trees.ts), from @futuremagic/vegetation's models: their bark, a look per strip; their leaf
 * cards, broadleaf and needles (as much light through them as the package lets through its own); and far off their
 * hulls' crowns (a ragged rim, clumps of shade) and trunks. The models' own colours (baked shade, each card's tint)
 * multiply them.
 */
export const BARK_LOOKS: ReadonlyMap<number, number> = new Map(BARK_STRIPS.map((strip) => [strip, LOOKS.add({ name: `bark ${strip}`, color: '#ffffff', roughness: 0.92, albedo: WOOD_LAYERS.bark.get(strip)!, sway: 1 })]));
export const LEAF_LOOK = LOOKS.add({ name: 'leaves', color: '#ffffff', roughness: 0.78, albedo: WOOD_LAYERS.leaves, alphaCut: 0.45, sway: 1, flutter: 1, translucency: 0.85 });
export const NEEDLE_LOOK = LOOKS.add({ name: 'needles', color: '#ffffff', roughness: 0.78, albedo: WOOD_LAYERS.leaves, alphaCut: 0.45, sway: 1, flutter: 1, translucency: 0.35 });
export const CROWN_FAR_LOOK = LOOKS.add({
  name: 'crown far', color: '#ffffff', roughness: 0.9, alphaCut: 0.5, sway: 1, translucency: 0.4,
  patterns: [{ op: 'fbm', scale: 0.9, strength: 0.45, color: '#0d1408' }, { op: 'fbm', scale: 2.4, strength: 0.25, color: '#2a3418' }],
});
export const TRUNK_FAR_LOOK = LOOKS.add({ name: 'trunk far', color: '#ffffff', roughness: 0.95, sway: 1 });

/**
 * The grass standing up near the eye (grass.ts): blades coloured per vertex (darker at the root), tinted per patch to
 * the colour the ground's grass shows there; a little light through them against the sun; swaying.
 */
export const GRASS_LOOK = LOOKS.add({ name: 'grass', color: '#ffffff', roughness: 0.85, sway: 1, translucency: 0.45 });
/**
 * The crops standing in the fields near the eye (crops.ts): stalks and ears coloured per vertex, tinted per patch to the
 * crop's colour now (green, then gold; the stubble straw); a little light through them; stiffer in the wind than grass.
 */
export const CROP_LOOK = LOOKS.add({ name: 'crop', color: '#ffffff', roughness: 0.8, sway: 0.6, translucency: 0.35 });
