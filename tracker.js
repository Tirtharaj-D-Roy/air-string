// Runs MediaPipe hand tracking off the main thread, so drawing stays smooth.
self.exports = {}; self.module = { exports: self.exports };
importScripts('lib/vision.js');
const { GestureRecognizer } = Object.assign({}, self.exports, self.module.exports);
const base = new URL('lib/', self.location.href).href;
let hands = null;

async function load(name, total, seen) {
  const r = await fetch(base + name);
  if (!r.ok) throw new Error(name + ' ' + r.status);
  const reader = r.body.getReader(), parts = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); seen.bytes += value.length;
    postMessage({ type: 'progress', part: Math.min(1, seen.bytes / total) });
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

// One empty frame up front, so the slow first run happens before play starts.
function blank() { const c = new OffscreenCanvas(64, 64); c.getContext('2d').fillRect(0, 0, 64, 64); return c.transferToImageBitmap(); }

async function start() {
  const seen = { bytes: 0 }, total = 13.8e6 + 8.4e6;
  const [wasm, model] = await Promise.all([load('vision_wasm_internal.wasm', total, seen), load('gesture.task', total, seen)]);
  const blob = URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' }));
  const make = (delegate, wasmBinaryPath) => GestureRecognizer.createFromOptions(
    { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath },
    { baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: .25, minHandPresenceConfidence: .3, minTrackingConfidence: .3 });
  let err;
  for (const [d, p] of [['GPU', blob], ['GPU', base + 'vision_wasm_internal.wasm'], ['CPU', blob], ['CPU', base + 'vision_wasm_internal.wasm']]) {
    try { hands = await make(d, p); hands.recognizeForVideo(blank(), 1); postMessage({ type: 'ready', delegate: d }); return; } catch (e) { err = e; }
  }
  throw err;
}

// How straight each finger is, index to little, from its joints in 3D: about 0.3 curled, 0.9 straight.
const D3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const straight = w => [5, 9, 13, 17].map(k => D3(w[k], w[k + 3]) / (D3(w[k], w[k + 1]) + D3(w[k + 1], w[k + 2]) + D3(w[k + 2], w[k + 3])));
// The thumb folds sideways, so straightness says little. Instead: how far its tip is from the little-finger side
// of the palm (about 0.7 tucked in, 1.2 or more held out), and from the base of the index finger.
const thumb = w => [D3(w[4], w[17]) / D3(w[2], w[17]), D3(w[4], w[5]) / D3(w[0], w[9])];

// Camera grain hides hands from the tracker far more than darkness does, so soften every picture slightly and
// brighten dim ones. The viewer never sees this copy.
const tiny = new OffscreenCanvas(32, 18).getContext('2d', { willReadFrequently: true }), big = new OffscreenCanvas(1, 1).getContext('2d');
let gain = 1, count = 0;
function clean(frame) {
  if (count++ % 10 === 0) {
    tiny.drawImage(frame, 0, 0, 32, 18);
    const d = tiny.getImageData(0, 0, 32, 18).data; let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] * .3 + d[i + 1] * .6 + d[i + 2] * .1;
    const want = Math.max(1, Math.min(3, 110 / (sum / (d.length / 4) + 1)));
    gain = count === 1 ? want : gain + (want - gain) * .4;
  }
  if (big.canvas.width !== frame.width || big.canvas.height !== frame.height) { big.canvas.width = frame.width; big.canvas.height = frame.height; }
  big.filter = `brightness(${gain.toFixed(2)}) blur(1px)`; big.drawImage(frame, 0, 0);
  return big.canvas;
}

onmessage = e => {
  const { frame, t } = e.data;
  let out = [];
  try { if (hands) {
    const r = hands.recognizeForVideo(clean(frame), t);
    out = r.landmarks.map((h, i) => ({ points: h.map(p => [p.x, p.y]), straight: straight(r.worldLandmarks[i]), thumb: thumb(r.worldLandmarks[i]), side: r.handedness[i][0].categoryName, sign: r.gestures[i][0].score > .55 ? r.gestures[i][0].categoryName : '' }));
  } }
  finally { frame.close(); postMessage({ type: 'hands', hands: out, t }); }
};
start().catch(e => postMessage({ type: 'error', message: String(e && e.message || e) }));
