/**
 * The bone table: the pose of every skeleton drawn by the surface shader, a bone a row of a float texture (its matrix,
 * a column a texel). An instance names the first row of its skeleton (`iBone`), so a herd or a crowd of one mesh,
 * each in its own pose, is one draw; no SkinnedMesh, so skinned and rigid things share the shader.
 */
import { DataTexture, FloatType, NearestFilter, RGBAFormat, type Matrix4 } from 'three/webgpu';

export const BONE_ROWS = 4096;

export class BoneTable {
  readonly texture: DataTexture;
  private readonly data = new Float32Array(BONE_ROWS * 16);
  private used = 1; // row 0: the identity, for instances without a skeleton

  constructor() {
    this.texture = new DataTexture(this.data, 4, BONE_ROWS, RGBAFormat, FloatType);
    this.texture.magFilter = NearestFilter;
    this.texture.minFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.data.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    this.texture.needsUpdate = true;
  }

  /** Rows for a skeleton of `bones` bones: the first one's number. */
  alloc(bones: number): number {
    if (this.used + bones > BONE_ROWS) throw new Error(`the bone table is full (${BONE_ROWS} bones)`);
    const base = this.used;
    this.used += bones;
    return base;
  }

  /** Sets a bone's skinning matrix (bone world × inverse bind, in the mesh's own frame). */
  set(row: number, m: Matrix4): void {
    this.data.set(m.elements, row * 16);
  }

  /** Sends the poses to the GPU (once a frame, after every `set`). */
  upload(): void {
    this.texture.needsUpdate = true;
  }
}
