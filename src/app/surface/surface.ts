// @ts-nocheck -- three's TSL typings infer vector widths poorly; checked by rendering (as @futuremagic/instances).
/**
 * The surface: the one shader every solid thing is drawn with (docs/SHADERS.md, the eight-shader proof). What a
 * thing looks like is data, a row of the look table (looks.ts) named by each vertex's `look`; where it stands and
 * how it is posed is data too: an instance matrix (iM0..iM3), a tint (iColor) and the first row of its skeleton in
 * the bone table (iBone, bones.ts), skinned by `skinIndex`/`skinWeight` (0 weights: rigid). Every mesh carries the
 * same attributes (mesh.ts), so three builds this material's code once, plus once for the shadow pass.
 *
 * Clear coat and sheen are always on (their amounts come from the table, 0 for most looks), so they never fork it.
 */
import { attribute, Break, cos, float, Fn, If, int, ivec2, Loop, mat3, mat4, max, mix, normalLocal, normalWorld, positionLocal, round, sin, texture, textureLoad, time, transformNormal, varyingProperty, vec3, vec4 } from 'three/tsl';
import { MeshPhysicalNodeMaterial, type DataArrayTexture, type DataTexture } from 'three/webgpu';
import { OP, PATTERNS, type Op } from './looks';
import { patternMask } from './patterns';

/** The bone row `row` as a matrix (four texels, a column each). */
function boneMatrix(bones: DataTexture, row) {
  const column = (c: number) => textureLoad(bones, ivec2(int(c), int(row)));
  return mat4(column(0), column(1), column(2), column(3));
}

/** The identity, for the weight a vertex's bones leave over. */
const IDENTITY = mat4(vec4(1, 0, 0, 0), vec4(0, 1, 0, 0), vec4(0, 0, 1, 0), vec4(0, 0, 0, 1));

/** Builds the surface material over a look table, a bone table and an albedo array. */
export function surfaceMaterial(looks: DataTexture, bones: DataTexture, albedo: DataArrayTexture): MeshPhysicalNodeMaterial {
  const m = new MeshPhysicalNodeMaterial({ roughness: 1, metalness: 0 });
  m.name = 'surface';
  // The object point every pattern reads: skinned but not yet placed, so a pattern stays on its thing as it moves.
  const point = varyingProperty('vec3', 'surfacePoint');

  // The vertex: skinned (a weighted sum of bone matrices plus the identity for the weight not given), then placed.
  // As the position node, so the shadow pass (which draws with a material of its own and borrows this node) places
  // and poses the casters the same.
  m.positionNode = Fn(() => {
    const w = attribute('skinWeight', 'vec4'), j = attribute('skinIndex', 'vec4'), base = attribute('iBone', 'float');
    const B = (k) => boneMatrix(bones, base.add(k));
    const rest = float(1).sub(w.x.add(w.y).add(w.z).add(w.w));
    const S = B(j.x).mul(w.x).add(B(j.y).mul(w.y)).add(B(j.z).mul(w.z)).add(B(j.w).mul(w.w)).add(IDENTITY.mul(rest)).toVar();
    const I = mat4(attribute('iM0', 'vec4'), attribute('iM1', 'vec4'), attribute('iM2', 'vec4'), attribute('iM3', 'vec4')).toVar();
    const local = S.mul(vec4(positionLocal, 1)).xyz.toVar();
    point.assign(local);
    // The wind (the look's sway times the vertex's weight: 0 at a trunk's foot, 1 at a twig's tip): sideways, growing
    // with the height over the thing's origin, its phase from where the thing stands so no two sway together. A look
    // that does not sway has 0 and stays where it is.
    const sway = textureLoad(looks, ivec2(int(2), int(round(attribute('look', 'float'))))).w.mul(attribute('sway', 'float'));
    const at = attribute('iM3', 'vec4'), phase = at.x.mul(0.37).add(at.z.mul(0.23)), bend = max(local.y, 0).mul(sway).mul(0.04);
    local.addAssign(vec3(sin(time.mul(1.3).add(phase)), 0, cos(time.mul(0.9).add(phase.mul(1.3))).mul(0.7)).mul(bend));
    normalLocal.assign(transformNormal(transformNormal(normalLocal, mat3(S)), mat3(I)));
    return I.mul(vec4(local, 1)).xyz;
  })();

  // The fragment: the look's row, then its pattern layers in a loop (colour in rgb, roughness in a).
  const id = round(attribute('look', 'float'));
  const row = (texel) => textureLoad(looks, ivec2(texel, int(id)));
  const t0 = row(int(0)), t1 = row(int(1)), t2 = row(int(2)), t3 = row(int(3));
  const pic = texture(albedo, attribute('uv', 'vec2').mul(t3.y)).depth(int(max(t3.x, 0)));
  const fromPic = float(t3.x.greaterThanEqual(0));
  const surface = Fn(() => {
    const color = t0.rgb.mul(mix(vec3(1), pic.rgb, fromPic)).mul(attribute('color', 'vec3')).mul(attribute('iColor', 'vec3')).toVar();
    const rough = t0.a.toVar();
    // Read before the loop: a node first read inside a branch is declared there, and every later read outside it
    // (the lighting's normal) would see it unset where the branch did not run.
    const n = normalWorld.toVar();
    Loop(PATTERNS, ({ i }) => {
      const a = row(int(4).add(i.mul(2))).toVar(), b = row(int(5).add(i.mul(2)));
      // Layers are packed from the first: the first empty one ends the look's list.
      If(a.x.equal(0), () => { Break(); });
      const mask = float(0).toVar();
      for (const [name, op] of Object.entries(OP) as [Op, number][]) If(a.x.equal(op), () => { mask.assign(patternMask(name, point, n, a.y)); });
      const k = mask.mul(a.z).toVar();
      color.assign(mix(color, b.rgb, k));
      If(a.w.greaterThanEqual(0), () => { rough.assign(mix(rough, a.w, k)); });
    });
    return vec4(color, rough);
  })().toVar();
  m.colorNode = vec4(surface.rgb, 1);
  m.roughnessNode = surface.a;
  m.metalnessNode = t1.x;
  m.clearcoatNode = t1.y;
  m.clearcoatRoughnessNode = float(0.08);
  m.sheenNode = vec3(t1.z);
  m.sheenRoughnessNode = float(0.6);
  m.emissiveNode = t2.rgb;
  // Cut-outs: where the picture's alpha is below the look's cut (0: nothing is cut).
  m.maskNode = mix(float(1), pic.a, float(fromPic)).greaterThanEqual(t1.w);
  return m;
}
