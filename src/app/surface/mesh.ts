/**
 * The surface's one vertex layout (surface.ts): every mesh it draws carries position, normal, uv, color, look,
 * sway (the wind's weight, 1 unless a piece has its own), skinIndex and skinWeight, and is drawn as instances (iM0..iM3, iColor, iBone), one or many. Three keys a shader
 * by the attributes a mesh has, so one layout for all is what keeps the surface one shader. The vertex attributes are
 * interleaved in one buffer and the instance attributes in another (WebGPU allows a draw 8 vertex buffers).
 */
import { BufferGeometry, Float32BufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBuffer, InterleavedBufferAttribute, Mesh, type Material, type Matrix4 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * A piece of a thing: its geometry and its look (a person: skin, eyes, tunic, belt), and its bones if skinned. A
 * geometry with a `look` attribute of its own (a house: a look per building material) takes its looks from it.
 * `twoSided`: its back faces are drawn too (a hut going up is seen into over its walls), as triangles of its own, so
 * the surface stays one shader (a double-sided material is another).
 */
export interface Piece {
  readonly geometry: BufferGeometry;
  readonly look?: number;
  readonly twoSided?: boolean;
}

/** A geometry with every surface attribute: what a piece lacks is filled (white colour, zero uv, rigid). */
function complete({ geometry: g, look, twoSided }: Piece): BufferGeometry {
  let out = (g.index ? g.toNonIndexed() : g.clone());
  if (twoSided) out = withBackFaces(out);
  const n = out.getAttribute('position').count;
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  if (!out.getAttribute('uv')) out.setAttribute('uv', new Float32BufferAttribute(new Float32Array(n * 2), 2));
  if (!out.getAttribute('color')) out.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  if (look !== undefined) out.setAttribute('look', new Float32BufferAttribute(new Float32Array(n).fill(look), 1));
  else if (!out.getAttribute('look')) throw new Error('surface: a piece has neither a look nor looks of its own');
  if (!out.getAttribute('sway')) out.setAttribute('sway', new Float32BufferAttribute(new Float32Array(n).fill(1), 1));
  if (!out.getAttribute('skinIndex')) out.setAttribute('skinIndex', new Float32BufferAttribute(new Float32Array(n * 4), 4));
  if (!out.getAttribute('skinWeight')) out.setAttribute('skinWeight', new Float32BufferAttribute(new Float32Array(n * 4), 4));
  for (const name of Object.keys(out.attributes)) if (!SURFACE_ATTRIBUTES.includes(name)) out.deleteAttribute(name);
  return out;
}

/** A non-indexed geometry with each triangle again, turned round and facing the other way. */
function withBackFaces(g: BufferGeometry): BufferGeometry {
  const out = new BufferGeometry();
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name), w = a.itemSize, src = a.array as Float32Array, n = a.count, data = new Float32Array(n * 2 * w);
    data.set(src.subarray(0, n * w));
    for (let t = 0; t < n; t += 3) for (let k = 0; k < 3; k++) {
      // Corners 0, 2, 1: the back face winds the other way; its normal points the other way.
      const from = (t + [0, 2, 1][k]!) * w, to = (n + t + k) * w;
      for (let c = 0; c < w; c++) data[to + c] = name === 'normal' ? -src[from + c]! : src[from + c]!;
    }
    out.setAttribute(name, new Float32BufferAttribute(data, w));
  }
  return out;
}

/** The vertex attributes and their widths, in their order in the interleaved buffer. */
const VERTEX: readonly (readonly [string, number])[] = [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['look', 1], ['sway', 1], ['skinIndex', 4], ['skinWeight', 4]];
export const SURFACE_ATTRIBUTES = VERTEX.map(([name]) => name);
/** The instance attributes: the matrix's columns, the tint, the skeleton's first bone row. */
export const INSTANCE: readonly (readonly [string, number])[] = [['iM0', 4], ['iM1', 4], ['iM2', 4], ['iM3', 4], ['iColor', 3], ['iBone', 1]];
const stride = (list: readonly (readonly [string, number])[]): number => list.reduce((n, [, w]) => n + w, 0);
const VERTEX_STRIDE = stride(VERTEX);
/** Floats an instance takes in `SurfaceDraw.data`: the matrix (column-major) at 0, the tint at 16, the bone row at 19. */
export const INSTANCE_STRIDE = stride(INSTANCE);
export const INSTANCE_ATTRIBUTES = INSTANCE.map(([name]) => name);

/**
 * Instances of one thing made of pieces, drawn by the surface: each instance has a matrix, a tint and the first row
 * of its skeleton in the bone table (0: rigid). Skinned pieces carry skinIndex as a float attribute.
 */
export class SurfaceDraw {
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly instances: InstancedInterleavedBuffer;
  /** The instances' floats, INSTANCE_STRIDE each, for callers that write many at once (then `send`). */
  readonly data: Float32Array;

  constructor(pieces: readonly Piece[], readonly capacity: number, material: Material) {
    const merged = mergeGeometries(pieces.map(complete));
    if (!merged) throw new Error('surface: the pieces have different attributes');
    const n = merged.getAttribute('position').count, data = new Float32Array(n * VERTEX_STRIDE);
    const g = new InstancedBufferGeometry(), vertices = new InterleavedBuffer(data, VERTEX_STRIDE);
    let offset = 0;
    for (const [name, width] of VERTEX) {
      const src = merged.getAttribute(name).array;
      for (let v = 0; v < n; v++) for (let c = 0; c < width; c++) data[v * VERTEX_STRIDE + offset + c] = src[v * width + c]!;
      g.setAttribute(name, new InterleavedBufferAttribute(vertices, width, offset));
      offset += width;
    }
    const inst = new Float32Array(capacity * INSTANCE_STRIDE);
    this.instances = new InstancedInterleavedBuffer(inst, INSTANCE_STRIDE);
    this.data = inst;
    offset = 0;
    for (const [name, width] of INSTANCE) {
      g.setAttribute(name, new InterleavedBufferAttribute(this.instances, width, offset));
      offset += width;
    }
    g.instanceCount = 0;
    this.geometry = g;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
  }

  /** Instances drawn (the first `count`). */
  get count(): number { return this.geometry.instanceCount; }
  set count(n: number) {
    if (n > this.capacity) throw new Error(`surface draw: ${n} instances past its capacity ${this.capacity}`);
    this.geometry.instanceCount = n;
  }

  /** Sends `data` to the GPU again after it was written. */
  send(): void { this.instances.needsUpdate = true; }

  /** Sets instance `i`: where it stands, its tint (linear rgb) and its skeleton's first bone row. */
  set(i: number, matrix: Matrix4, tint: readonly [number, number, number] = [1, 1, 1], boneRow = 0): void {
    if (i >= this.capacity) throw new Error(`surface draw: instance ${i} past its capacity ${this.capacity}`);
    const at = i * INSTANCE_STRIDE, a = this.instances.array as Float32Array;
    a.set(matrix.elements, at);
    a.set(tint, at + 16);
    a[at + 19] = boneRow;
    this.geometry.instanceCount = Math.max(this.geometry.instanceCount, i + 1);
    this.instances.needsUpdate = true;
  }
}
