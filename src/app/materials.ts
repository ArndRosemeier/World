/**
 * The view's material registry: every material it draws with is a kind here, so the Stage's warm-up knows every
 * shader before the first frame (@futuremagic/stage). The ground (its colours baked per vertex by the land workers),
 * the open sea beyond it, and markers for agents and places.
 */
import { Kinds } from '@futuremagic/stage';
import { Color, MeshStandardNodeMaterial } from 'three/webgpu';
import { DEEP_SEA } from '../land';

const NO_SHADOW = { cast: false, receive: false } as const;

export const KINDS = new Kinds();

/** The ground and the sea over it: lit, coloured per vertex (src/land/tile.ts paints them). */
export const TERRAIN = KINDS.define('terrain', ['position', 'normal', 'color'], () => new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }), NO_SHADOW);

/** The open sea beyond the ground's tiles, in the colour of the deep sea on them (linear, as the tiles keep it). */
export const SEA = KINDS.define('sea', ['position', 'normal'], () => new MeshStandardNodeMaterial({ color: new Color(...DEEP_SEA), roughness: 0.92, metalness: 0 }), NO_SHADOW);

/** Markers (agents, places): plain lit shapes coloured per instance. */
export const MARKER = KINDS.define('marker', ['position', 'normal'], () => new MeshStandardNodeMaterial({ roughness: 0.7, metalness: 0 }), NO_SHADOW);
