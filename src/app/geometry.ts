/**
 * A geometry from the view's own arrays (a hut's merged parts, a patch of grass blades): per vertex attributes, each
 * its values and how many make a vertex, and the triangles' index (the surface's meshes are indexed: it is part of
 * its shader's key).
 */
import { BufferAttribute, BufferGeometry } from 'three/webgpu';

export function geometryOf(attributes: Readonly<Record<string, readonly [Float32Array | readonly number[], number]>>, index: Uint16Array | Uint32Array | readonly number[]): BufferGeometry {
  const g = new BufferGeometry();
  for (const [name, [values, width]] of Object.entries(attributes)) g.setAttribute(name, new BufferAttribute(values instanceof Float32Array ? values : Float32Array.from(values), width));
  g.setIndex(index instanceof Uint16Array || index instanceof Uint32Array ? new BufferAttribute(index, 1) : Array.from(index));
  return g;
}
