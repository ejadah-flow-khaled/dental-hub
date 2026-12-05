// Copies the ONNX runtime (the engine that runs trained models inside the browser) from node_modules into the web app, so it is served locally and never from the internet.
import { cpSync, mkdirSync, existsSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
// the package's main file sits in its dist folder, next to the wasm files
const dist = dirname(createRequire(import.meta.url).resolve('onnxruntime-web')), out = new URL('./public/ort/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
for (const f of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) { if (!existsSync(join(dist, f))) throw new Error(`Missing ${f} in onnxruntime-web`); cpSync(join(dist, f), join(out, f)); }
