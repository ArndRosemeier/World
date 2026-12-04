/**
 * The surface's one vertex layout (surface.ts): every mesh it draws carries position, normal, uv, color, look,
 * skinIndex and skinWeight, and is drawn as instances (iM0..iM3, iColor, iBone), one or many. Three keys a shader
 * by the attributes a mesh has, so one layout for all is what keeps the surface one shader. The vertex attributes are
 * interleaved in one buffer and the instance attributes in another (WebGPU allows a draw 8 vertex buffers).
 */
import { BufferGeometry, Float32BufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InterleavedBuffer, InterleavedBufferAttribute, Mesh, type Material, type Matrix4 } from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** A piece of a thing: its geometry and its look (a person: skin, eyes, tunic, belt), and its bones if skinned. */
export interface Piece {
  readonly geometry: BufferGeometry;
  readonly look: number;
}

/** A geometry with every surface attribute: what a piece lacks is filled (white colour, zero uv, rigid). */
function complete(g: BufferGeometry, look: number): BufferGeometry {
  const out = (g.index ? g.toNonIndexed() : g.clone());
  const n = out.getAttribute('position').count;
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  if (!out.getAttribute('uv')) out.setAttribute('uv', new Float32BufferAttribute(new Float32Array(n * 2), 2));
  if (!out.getAttribute('color')) out.setAttribute('color', new Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  out.setAttribute('look', new Float32BufferAttribute(new Float32Array(n).fill(look), 1));
  if (!out.getAttribute('skinIndex')) out.setAttribute('skinIndex', new Float32BufferAttribute(new Float32Array(n * 4), 4));
  if (!out.getAttribute('skinWeight')) out.setAttribute('skinWeight', new Float32BufferAttribute(new Float32Array(n * 4), 4));
  for (const name of Object.keys(out.attributes)) if (!SURFACE_ATTRIBUTES.includes(name)) out.deleteAttribute(name);
  return out;
}

/** The vertex attributes and their widths, in their order in the interleaved buffer. */
const VERTEX: readonly (readonly [string, number])[] = [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['look', 1], ['skinIndex', 4], ['skinWeight', 4]];
export const SURFACE_ATTRIBUTES = VERTEX.map(([name]) => name);
/** The instance attributes: the matrix's columns, the tint, the skeleton's first bone row. */
const INSTANCE: readonly (readonly [string, number])[] = [['iM0', 4], ['iM1', 4], ['iM2', 4], ['iM3', 4], ['iColor', 3], ['iBone', 1]];
const stride = (list: readonly (readonly [string, number])[]): number => list.reduce((n, [, w]) => n + w, 0);
const VERTEX_STRIDE = stride(VERTEX), INSTANCE_STRIDE = stride(INSTANCE);

/**
 * Instances of one thing made of pieces, drawn by the surface: each instance has a matrix, a tint and the first row
 * of its skeleton in the bone table (0: rigid). Skinned pieces carry skinIndex as a float attribute.
 */
export class SurfaceDraw {
  readonly mesh: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly instances: InstancedInterleavedBuffer;

  constructor(pieces: readonly Piece[], readonly capacity: number, material: Material) {
    const merged = mergeGeometries(pieces.map((p) => complete(p.geometry, p.look)));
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
