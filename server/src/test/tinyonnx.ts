/**
 * Writes a tiny stand in 3D network as an ONNX file, by hand, for the tests of the segmentation engine. It is NOT a trained model and is never offered to users.
 * The network is one step: for every voxel, score of class c = weight[c] * value + bias[c]. So the right answer for any scan can be worked out without the network.
 * The file format (protobuf) is written with the few lines below, so the tests need no Python and no extra package.
 */
const varint = (n: number): number[] => { const out: number[] = []; let v = n; while (v >= 0x80) { out.push((v % 128) | 0x80); v = Math.floor(v / 128); } out.push(v); return out; };
const bytes = (field: number, data: number[] | Buffer): number[] => [...varint((field << 3) | 2), ...varint(data.length), ...data];
const text = (field: number, s: string) => bytes(field, Buffer.from(s, 'utf8'));
const int = (field: number, n: number) => [...varint(field << 3), ...varint(n)];

function tensor(name: string, dims: number[], values: number[]): number[] {
  const raw = Buffer.alloc(values.length * 4); values.forEach((v, i) => raw.writeFloatLE(v, i * 4));
  return [...dims.flatMap((d) => int(1, d)), ...int(2, 1), ...text(8, name), ...bytes(9, raw)];   // dims, data type 1 = 32 bit float, name, the numbers
}
function valueInfo(name: string, dims: (number | string)[]): number[] {
  const shape = dims.flatMap((d) => bytes(1, typeof d === 'number' ? int(1, d) : text(2, d)));
  return [...text(1, name), ...bytes(2, bytes(1, [...int(1, 1), ...bytes(2, shape)]))];
}
/** A network with one input "scan" [1, 1, slices, rows, columns] and one output "scores" [1, classes, slices, rows, columns]. */
export function standInNetwork(weight: number[], bias: number[]): Buffer {
  const c = weight.length, node = [...text(1, 'scan'), ...text(1, 'w'), ...text(1, 'b'), ...text(2, 'scores'), ...text(3, 'pointwise'), ...text(4, 'Conv')];
  const graph = [...bytes(1, node), ...text(2, 'stand_in'), ...bytes(5, tensor('w', [c, 1, 1, 1, 1], weight)), ...bytes(5, tensor('b', [c], bias)),
    ...bytes(11, valueInfo('scan', [1, 1, 'd', 'h', 'w'])), ...bytes(12, valueInfo('scores', [1, c, 'd', 'h', 'w']))];
  return Buffer.from([...int(1, 8), ...text(2, 'dental-hub-tests'), ...bytes(7, graph), ...bytes(8, [...text(1, ''), ...int(2, 13)])]);
}
