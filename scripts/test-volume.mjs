// Test of the CBCT volume maths (web/src/volume.ts) with plain node. Run: node scripts/test-volume.mjs
// It compiles the TypeScript file with the project's own compiler into a temp folder, then checks slice ordering, the three cuts and one length.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), out = mkdtempSync(join(tmpdir(), 'volume-test-'));
execFileSync('npx', ['tsc', join(root, 'web/src/volume.ts'), '--outDir', out, '--module', 'commonjs', '--target', 'es2022', '--skipLibCheck', '--ignoreConfig'], { cwd: join(root, 'web'), stdio: 'inherit' });
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
const v = createRequire(import.meta.url)(join(out, 'volume.js'));

// a tiny scan: 4 across (x), 3 down (y), 2 slices (z). The value of a voxel is 100*z + 10*y + x, so every cut can be checked by eye.
const slice = (z, extra) => { const values = new Float32Array(12); for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) values[y * 4 + x] = 100 * z + 10 * y + x; return { width: 4, height: 3, values, min: 100 * z, max: 100 * z + 23, spacing: [0.5, 0.25], thickness: 1, ...extra }; };
const upper = slice(1, { instance: 1, position: [0, 0, 2] }), lower = slice(0, { instance: 2, position: [0, 0, 0] });

// 1. order: by height in space first (here it disagrees with the slice numbers on purpose), then by slice number, then as given
assert.deepEqual(v.sortSlices([upper, lower]).map((s) => s.position[2]), [0, 2]);
assert.deepEqual(v.sortSlices([{ instance: 3 }, { instance: 1 }, { instance: 2 }]).map((s) => s.instance), [1, 2, 3]);
assert.deepEqual(v.sortSlices([{ id: 'b' }, { id: 'a' }]).map((s) => s.id), ['b', 'a']);

// 2. the volume: sizes, voxel size (across 0.25, down 0.5, between slices 2 from the positions, not the thickness of 1)
const vol = v.buildVolume(v.sortSlices([upper, lower]));
assert.deepEqual([vol.nx, vol.ny, vol.nz, vol.dx, vol.dy, vol.dz, vol.min, vol.max, vol.spacingKnown], [4, 3, 2, 0.25, 0.5, 2, 0, 123, true]);

// 3. the three cuts
const ax = v.axial(vol, 1); assert.deepEqual([ax.width, ax.height, ax.sx, ax.sy], [4, 3, 0.25, 0.5]); assert.deepEqual(Array.from(ax.values), [100, 101, 102, 103, 110, 111, 112, 113, 120, 121, 122, 123]);
const co = v.coronal(vol, 2); assert.deepEqual([co.width, co.height, co.sx, co.sy], [4, 2, 0.25, 2]); assert.deepEqual(Array.from(co.values), [120, 121, 122, 123, 20, 21, 22, 23], 'coronal: row y=2, highest slice on top');
const sa = v.sagittal(vol, 3); assert.deepEqual([sa.width, sa.height, sa.sx, sa.sy], [3, 2, 0.5, 2]); assert.deepEqual(Array.from(sa.values), [103, 113, 123, 3, 13, 23], 'sagittal: column x=3, highest slice on top');

// 4. a length: 3 pixels across at 0.25 mm and 4 pixels down at 0.5 mm make a 0.75 by 2 mm triangle
assert.ok(Math.abs(v.distanceMm([0, 0], [3, 4], 0.25, 0.5) - Math.hypot(0.75, 2)) < 1e-9);

// 5. limits and bad input
assert.equal(v.tooBig(512, 512, 600), null); assert.match(v.tooBig(512, 512, 601), /601 slices/); assert.match(v.tooBig(1024, 1024, 400), /too large/);
assert.throws(() => v.buildVolume([lower, { ...upper, width: 5 }]), /same size/); assert.throws(() => v.buildVolume([]), /No slices/);
const noInfo = v.buildVolume([{ width: 1, height: 1, values: new Float32Array([5]), min: 5, max: 5 }, { width: 1, height: 1, values: new Float32Array([7]), min: 7, max: 7 }]); assert.deepEqual([noInfo.dx, noInfo.dz, noInfo.spacingKnown], [1, 1, false]);
console.log('volume maths: 5 groups of checks passed (ordering, volume, three cuts, length, limits)');
