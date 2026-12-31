// RTMPose-m hand model on WebGPU: 21 joints per hand. Made to run in a worker; in a classic worker load it
// with `await import('./rtm.js')`.
//   const rtm = await createRtm({ onProgress: part => {} });          // throws when WebGPU is missing
//   const hands = await rtm.run(source, [{ cx, cy, size, angle }]);   // [[x, y, score] x 21] per box
// Boxes are squares in source pixels, about 1.25x the hand. Angle is in radians, clockwise on screen: 0 for
// fingers up, PI / 2 for fingers pointing right. Wait for one run to finish before starting the next.
import * as ort from './ort.jspi.bundle.min.mjs';

const SIDE = 256, BINS = 512, JOINTS = 21, AREA = SIDE * SIDE;
const MEAN = [123.675, 116.28, 103.53], STD = [58.395, 57.12, 57.375];
const WASM = 'ort-wasm-simd-threaded.jspi.wasm', MODEL = 'rtm-hand-fp16.onnx', MAX_HANDS = 2;
export const DOWNLOAD_BYTES = 17920659 + 27563000;

async function download(name, onBytes) {
  const r = await fetch(new URL(name, import.meta.url));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  const parts = [], reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); onBytes(value.length);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

// model and provider are only for testing where there is no fp16 GPU.
export async function createRtm({ onProgress = () => {}, model = MODEL, provider = 'webgpu' } = {}) {
  if (!('Suspending' in WebAssembly)) throw new Error('This browser is too old for the hand model (no JSPI)');
  if (provider === 'webgpu') {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU is not available');
    if (model === MODEL && !adapter.features.has('shader-f16')) throw new Error('This GPU has no 16-bit shader support');
  }
  let bytes = 0;
  const onBytes = n => { bytes += n; onProgress(Math.min(1, bytes / DOWNLOAD_BYTES)); };
  const [wasm, weights] = await Promise.all([download(WASM, onBytes), download(model, onBytes)]);
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.numThreads = 1; // threads need headers that GitHub Pages cannot send
  const session = await ort.InferenceSession.create(weights, { executionProviders: [provider] });

  const crop = new OffscreenCanvas(SIDE, SIDE).getContext('2d', { willReadFrequently: true });
  crop.imageSmoothingQuality = 'medium';
  const input = new Float32Array(MAX_HANDS * 3 * AREA);
  // Every possible normalised value, one row of 256 per colour.
  const norm = MEAN.map((m, c) => Float32Array.from({ length: 256 }, (_, v) => (v - m) / STD[c]));

  function fill(source, { cx, cy, size, angle = 0 }, hand) {
    crop.setTransform(1, 0, 0, 1, 0, 0);
    crop.clearRect(0, 0, SIDE, SIDE);
    crop.translate(SIDE / 2, SIDE / 2);
    crop.scale(SIDE / size, SIDE / size);
    crop.rotate(-angle);
    crop.drawImage(source, -cx, -cy);
    const rgba = crop.getImageData(0, 0, SIDE, SIDE).data;
    for (let c = 0; c < 3; c++) {
      const table = norm[c], at = (hand * 3 + c) * AREA;
      for (let i = 0; i < AREA; i++) input[at + i] = table[rgba[i * 4 + c]];
    }
  }

  let score = 0;
  // Highest bin of one joint's row, refined by a parabola through it and its neighbours, in crop pixels.
  function peak(row, from) {
    let best = from;
    for (let i = from + 1; i < from + BINS; i++) if (row[i] > row[best]) best = i;
    score = row[best];
    let shift = 0;
    if (best > from && best < from + BINS - 1) {
      const l = row[best - 1], r = row[best + 1], bend = l - 2 * score + r;
      if (bend < 0) shift = (l - r) / (2 * bend);
    }
    return (best - from + shift) / 2;
  }

  function decode(xs, ys, { cx, cy, size, angle = 0 }, hand) {
    const s = size / SIDE, cos = Math.cos(angle) * s, sin = Math.sin(angle) * s;
    return Array.from({ length: JOINTS }, (_, j) => {
      const from = (hand * JOINTS + j) * BINS;
      const x = peak(xs, from) - SIDE / 2, sx = score;
      const y = peak(ys, from) - SIDE / 2, sy = score;
      return [cx + x * cos - y * sin, cy + x * sin + y * cos, Math.min(sx, sy)];
    });
  }

  async function infer(count) {
    const tensor = new ort.Tensor('float32', input.subarray(0, count * 3 * AREA), [count, 3, SIDE, SIDE]);
    const { simcc_x, simcc_y } = await session.run({ input: tensor });
    return [simcc_x.data, simcc_y.data];
  }

  // Shaders are compiled on the first run, so do that now for one hand and for two.
  for (let n = 1; n <= MAX_HANDS; n++) await infer(n);

  return {
    async run(source, boxes) {
      if (!boxes.length) return [];
      boxes.forEach((box, i) => fill(source, box, i));
      const [xs, ys] = await infer(boxes.length);
      return boxes.map((box, i) => decode(xs, ys, box, i));
    },
    input, // the last normalised crops, for checks
    close: () => session.release(),
  };
}
