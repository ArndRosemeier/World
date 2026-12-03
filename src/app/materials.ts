/**
 * The view's material registry: every material it draws with is a kind here, so the Stage's warm-up knows every
 * shader before the first frame (@futuremagic/stage). M0 draws a flat map with a grid and markers for agents and
 * places; the land comes with M1.
 */
import { Kinds } from '@futuremagic/stage';
import { abs, float, fract, fwidth, max, min, mix, mx_noise_float, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl';
import { MeshStandardNodeMaterial } from 'three/webgpu';

const NO_SHADOW = { cast: false, receive: false } as const;

/** Half the map's side, metres: outside it the ground is drawn darker (set by the view from the state). */
export const MAP_HALF = uniform(12_000);

export const KINDS = new Kinds();

/** Anti-aliased grid lines every `cell` metres, about `width` pixels wide: 1 on a line, 0 between. */
function gridLines(cell: number, width: number) {
  const p = positionWorld.xz.div(cell);
  const d = abs(fract(p.sub(0.5)).sub(0.5)).div(fwidth(p));
  return float(1).sub(min(min(d.x, d.y).div(width), 1));
}

/** The ground: a muted meadow tone with a kilometre grid and a 100 m grid, darker beyond the map's edge. */
export const GROUND = KINDS.define('ground', ['position', 'normal'], () => {
  const m = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  const p = positionWorld.xz;
  const vary = mx_noise_float(vec3(p.x.mul(0.0007), p.y.mul(0.0007), 0)).mul(0.5).add(0.5);
  // Colours are linear values in the shader (sRGB #6b7f4e and #7d8a57).
  const base = mix(vec3(0.147, 0.212, 0.076), vec3(0.205, 0.254, 0.095), vary);
  const outside = smoothstep(MAP_HALF, MAP_HALF.add(30), max(abs(p.x), abs(p.y)));
  const lines = max(gridLines(1_000, 1.4).mul(0.55), gridLines(100, 1).mul(0.18));
  m.colorNode = mix(mix(base, vec3(0.6, 0.6, 0.55), lines), vec3(0.03, 0.04, 0.06), outside.mul(0.85));
  return m;
}, NO_SHADOW);

/** Markers (agents, places): plain lit shapes coloured per instance. */
export const MARKER = KINDS.define('marker', ['position', 'normal'], () => new MeshStandardNodeMaterial({ roughness: 0.7, metalness: 0 }), NO_SHADOW);
