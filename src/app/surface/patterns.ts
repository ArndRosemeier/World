// @ts-nocheck -- three's TSL typings infer vector widths poorly; checked by rendering (as @futuremagic/instances).
/**
 * The pattern layers' masks (looks.ts `Pattern`), one function for the surface shader, which picks the layer's code
 * by its opcode at run time, and for the bench's classic materials, which build one layer's code each.
 */
import { float, fract, mx_fractal_noise_float, mx_noise_float, mx_worley_noise_float, smoothstep, step } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { Op } from './looks';

/** The mask of one pattern layer (0 to 1) at object point `p` with world normal `n`, `scale` per metre. */
export function patternMask(op: Op, p: Node, n: Node, scale: Node): Node {
  const q = p.mul(scale);
  switch (op) {
    case 'fbm': return smoothstep(-0.3, 0.5, mx_fractal_noise_float(q, 3, 2.0, 0.5));
    case 'moss': return smoothstep(0.35, 0.8, n.y.add(mx_noise_float(q).mul(0.45)));
    case 'strata': return smoothstep(0.35, 0.65, fract(q.y.add(mx_noise_float(q.mul(0.35)).mul(0.6))));
    case 'cells': return float(1).sub(smoothstep(0.15, 0.45, mx_worley_noise_float(q)));
    case 'stripes': return step(0.5, fract(q.x));
  }
}
