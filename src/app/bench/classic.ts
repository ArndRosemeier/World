// @ts-nocheck -- three's TSL typings infer vector widths poorly; checked by rendering (as @futuremagic/instances).
/**
 * The bench's other way (bench/shaders.ts): one material per look, as games build them today (a registry kind each,
 * MasterWorld src/render/materials.ts): the look's numbers written into its own node graph, a standard material
 * unless it needs clear coat or sheen, an alpha test only where it cuts. Its pattern layers are the surface's
 * (surface/patterns.ts), each compiled in for its look alone.
 */
import { float, mix, normalWorld, positionGeometry, texture, uv, vec3 } from 'three/tsl';
import { Color, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type DataArrayTexture, type Material } from 'three/webgpu';
import { srgbToLinear, type Look } from '../surface/looks';
import { patternMask } from '../surface/patterns';

const rgb = (hex: string) => vec3(...srgbToLinear(hex));

export function classicMaterial(look: Look, albedo: DataArrayTexture): Material {
  const physical = (look.clearcoat ?? 0) > 0 || (look.sheen ?? 0) > 0;
  const params = { roughness: look.roughness, metalness: look.metal ?? 0 };
  const m = physical
    ? new MeshPhysicalNodeMaterial({ ...params, clearcoat: look.clearcoat ?? 0, clearcoatRoughness: 0.08, sheen: look.sheen ?? 0, sheenRoughness: 0.6, sheenColor: new Color(1, 1, 1) })
    : new MeshStandardNodeMaterial(params);
  m.name = look.name;
  let color = rgb(look.color);
  let rough = float(look.roughness);
  if (look.albedo !== undefined) {
    const pic = texture(albedo, uv().mul(look.uvScale ?? 1)).depth(look.albedo);
    color = color.mul(pic.rgb);
    if (look.alphaCut) { m.opacityNode = pic.a; m.alphaTest = look.alphaCut; }
  }
  for (const p of look.patterns ?? []) {
    const k = patternMask(p.op, positionGeometry, normalWorld, float(p.scale)).mul(p.strength);
    color = mix(color, rgb(p.color), k);
    if (p.rough !== undefined) rough = mix(rough, float(p.rough), k);
  }
  m.colorNode = color;
  m.roughnessNode = rough;
  if (look.emissive) m.emissiveNode = rgb(look.emissive);
  return m;
}
