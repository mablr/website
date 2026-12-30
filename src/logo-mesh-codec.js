// Compact mesh format. Positions are stored in 1/32767 units and normals as
// 12-bit octahedral pairs. Each column is delta coded, and vertices are numbered
// by first use so an index only stores its distance from the newest vertex.
// The low and high bytes are split into two planes, which gzip compresses well.
const MAGIC = 0x4c4f4734;
const HEADER_BYTES = 12;
const COLUMNS = 5; // x, y, z, and the two octahedral normal coordinates
const POSITION_STEPS = 32767;
const NORMAL_STEPS = 2047;

const zigzag = value => (value << 1) ^ (value >> 31);
const unzigzag = value => (value >>> 1) ^ -(value & 1);
const fold = (a, b) => (1 - Math.abs(b)) * (a < 0 ? -1 : 1);

function encodeNormal(x, y, z) {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z);
  const u = x / sum, v = y / sum;
  return (z < 0 ? [fold(u, v), fold(v, u)] : [u, v]).map(value => Math.round(value * NORMAL_STEPS));
}

function decodeNormal(u, v) {
  u /= NORMAL_STEPS;
  v /= NORMAL_STEPS;
  const z = 1 - Math.abs(u) - Math.abs(v);
  const [x, y] = z < 0 ? [fold(u, v), fold(v, u)] : [u, v];
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/** Pack `{ positions, normals, indices }`; vertices must be ordered by first use. */
export function packMesh({ positions, normals, indices }) {
  const vertexCount = positions.length / 3;
  const words = new Uint16Array(vertexCount * COLUMNS + indices.length);
  const previous = new Array(COLUMNS).fill(0);
  for (let i = 0; i < vertexCount; i++) {
    const row = [
      ...Array.from(positions.subarray(i * 3, i * 3 + 3), value => Math.round(value * POSITION_STEPS)),
      ...encodeNormal(...normals.subarray(i * 3, i * 3 + 3)),
    ];
    row.forEach((value, column) => {
      words[column * vertexCount + i] = zigzag((value - previous[column]) << 16 >> 16);
      previous[column] = value;
    });
  }
  let next = 0;
  indices.forEach((index, i) => {
    if (index > next) throw new Error('Vertices are not ordered by first use');
    words[vertexCount * COLUMNS + i] = next - index;
    if (index === next) next++;
  });

  const bytes = new Uint8Array(HEADER_BYTES + words.length * 2);
  new Uint32Array(bytes.buffer, 0, 3).set([MAGIC, vertexCount, indices.length]);
  words.forEach((word, i) => {
    bytes[HEADER_BYTES + i] = word;
    bytes[HEADER_BYTES + words.length + i] = word >>> 8;
  });
  return bytes;
}

export function unpackMesh(buffer) {
  if (buffer.byteLength < HEADER_BYTES) throw new Error('Truncated logo mesh');
  const [magic, vertexCount, indexCount] = new Uint32Array(buffer, 0, 3);
  if (magic !== MAGIC || vertexCount > 0x10000) throw new Error('Invalid logo mesh');
  const wordCount = vertexCount * COLUMNS + indexCount;
  if (buffer.byteLength !== HEADER_BYTES + wordCount * 2) throw new Error('Truncated logo mesh');

  const bytes = new Uint8Array(buffer, HEADER_BYTES);
  const word = i => bytes[i] | bytes[wordCount + i] << 8;
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const row = new Int16Array(COLUMNS); // Wraps around exactly like the encoder's deltas.
  for (let i = 0; i < vertexCount; i++) {
    for (let column = 0; column < COLUMNS; column++) row[column] += unzigzag(word(column * vertexCount + i));
    const [x, y, z, u, v] = row;
    positions.set([x / POSITION_STEPS, y / POSITION_STEPS, z / POSITION_STEPS], i * 3);
    normals.set(decodeNormal(u, v), i * 3);
  }
  const indices = new Uint16Array(indexCount);
  let next = 0;
  for (let i = 0; i < indexCount; i++) {
    const index = next - word(vertexCount * COLUMNS + i);
    if (index < 0 || index >= vertexCount) throw new Error('Invalid logo mesh index');
    indices[i] = index;
    if (index === next) next++;
  }
  return { positions, normals, indices };
}

export async function decodeMesh(buffer) {
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return unpackMesh(await new Response(stream).arrayBuffer());
}
