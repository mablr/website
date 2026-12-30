import { BufferAttribute, BufferGeometry } from 'three';

// Keep the stored gradient normals: recomputing them from the triangles would
// reintroduce facets.
export function createGeometry({ positions, normals, indices }) {
  return new BufferGeometry()
    .setAttribute('position', new BufferAttribute(positions, 3))
    .setAttribute('normal', new BufferAttribute(normals, 3))
    .setIndex(new BufferAttribute(indices, 1));
}
