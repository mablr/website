import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { packMesh, unpackMesh, decodeMesh } from '../src/logo-mesh-codec.js';

const sampleMesh = () => ({
  positions: new Float32Array([0.1, -0.2, 0.3, 0.1, -0.2, -0.3, 0.4, 0.5, 0.6, -0.4, -0.5, -0.6]),
  normals: new Float32Array([1, 0, 0, 0, 0.6, -0.8, 0, 0, -1, -0.48, 0.64, 0.6]),
  indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
});

test('packing keeps triangle order and stays within the quantization step', () => {
  const original = sampleMesh();
  const { positions, normals, indices } = unpackMesh(packMesh(original).buffer);
  assert.deepEqual(indices, original.indices);
  positions.forEach((value, i) => assert.ok(Math.abs(value - original.positions[i]) <= 0.5001 / 32767));
  normals.forEach((value, i) => assert.ok(Math.abs(value - original.normals[i]) < 1e-3));
});

test('truncated and invalid packed meshes fail instead of rendering corrupt geometry', () => {
  const packed = packMesh(sampleMesh());
  assert.throws(() => unpackMesh(packed.slice(0, 8).buffer), /Truncated/);
  assert.throws(() => unpackMesh(packed.slice(0, -1).buffer), /Truncated/);
  packed[0] = 0;
  assert.throws(() => unpackMesh(packed.buffer), /Invalid/);
});

test('packing rejects vertices that are not ordered by first use', () => {
  assert.throws(() => packMesh({ ...sampleMesh(), indices: new Uint16Array([1, 0, 2]) }), /first use/);
});

test('the published mesh stays within its download and triangle budget', async () => {
  const data = readFileSync(new URL('../assets/logo-mesh.bin', import.meta.url));
  const { indices } = await decodeMesh(data);
  assert.ok(data.length < 100_000, 'Keep the mesh download below 100 kB');
  assert.ok(indices.length / 3 <= 20_000, 'Keep the mesh at or below 20,000 triangles');
});
