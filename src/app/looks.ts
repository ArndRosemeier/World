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
