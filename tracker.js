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

// Precision mode: a larger model (RTMPose) corrects the joints that MediaPipe finds, and holds on to a hand that
// MediaPipe loses. It only stays on if the graphics chip is quick enough to play with.
const FAST = 35;
let rtm = null, kept = [], timing = false, last = null;
async function precise(on, force) {
  if (rtm) { rtm.close(); rtm = null; kept = []; }
  if (!on) return postMessage({ type: 'precise', on: false });
  try {
    const { createRtm } = await import(base + 'precise/rtm.js');
    const made = await createRtm({ onProgress: part => postMessage({ type: 'precise', part }) });
    const c = new OffscreenCanvas(256, 256), box = { cx: 128, cy: 128, size: 256 }, ms = [];
    c.getContext('2d').fillRect(0, 0, 256, 256);
    timing = true; // live tracking waits, or it would make a good graphics chip look slow
    for (let i = 0; i < 30; i++) { const t = performance.now(); await made.run(c, [box, box]); ms.push(performance.now() - t); }
    const time = Math.round(ms.slice(15).sort((a, b) => a - b)[7]);
    if (time > FAST && !force) { made.close(); return postMessage({ type: 'precise', on: false, slow: time }); }
    rtm = made; postMessage({ type: 'precise', on: true });
  } catch (e) { postMessage({ type: 'precise', on: false, error: String(e && e.message || e) }); }
  finally { timing = false; if (last) { postMessage(last); last = null; } }
}
const D2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const centre = p => [p.reduce((n, q) => n + q[0], 0) / 21, p.reduce((n, q) => n + q[1], 0) / 21];
const flat = p => [5, 9, 13, 17].map(k => D2(p[k], p[k + 3]) / (D2(p[k], p[k + 1]) + D2(p[k + 1], p[k + 2]) + D2(p[k + 2], p[k + 3]) || 1));
// A square around the hand with room to spare, turned so that the fingers point up.
function around(p) {
  const kx = (p[5][0] + p[9][0] + p[13][0] + p[17][0]) / 4 - p[0][0], ky = (p[5][1] + p[9][1] + p[13][1] + p[17][1]) / 4 - p[0][1];
  const angle = Math.atan2(kx, -ky), c = Math.cos(angle), s = Math.sin(angle), u = p.map(q => q[0] * c + q[1] * s), v = p.map(q => q[1] * c - q[0] * s);
  const u0 = Math.min(...u), u1 = Math.max(...u), v0 = Math.min(...v), v1 = Math.max(...v), mu = (u0 + u1) / 2, mv = (v0 + v1) / 2;
  return { cx: mu * c - mv * s, cy: mu * s + mv * c, size: Math.max(u1 - u0, v1 - v0) * 1.75, angle };
}
async function refine(found, src) {
  const w = src.width, h = src.height, left = [...kept];
  const jobs = found.map(hand => {
    const p = hand.points.map(q => [q[0] * w, q[1] * h]), i = left.findIndex(k => D2(centre(k.p), centre(p)) < .5 * D2(p[0], p[9]));
    return { hand, p, from: i < 0 ? p : left.splice(i, 1)[0].p, missed: 0 };
  });
  for (const k of left) if (jobs.length < 2 && k.missed < 6) jobs.push({ hand: { ...k.hand, sign: '' }, from: k.p, missed: k.missed + 1 });
  const seen = await rtm.run(src, jobs.map(j => around(j.from)));
  kept = [];
  return jobs.flatMap((j, i) => {
    // The model answers even where there is no hand, and its own score cannot tell. So believe it only when it agrees
    // with MediaPipe or, for a hand that MediaPipe just lost, with where and how big that hand was.
    const p = seen[i], was = j.p || j.from, big = D2(was[0], was[9]), grown = D2(p[0], p[9]) / (big || 1);
    if (D2(centre(p), centre(was)) > (j.p ? .5 : .8) * big || (!j.p && (grown < .7 || grown > 1.4))) return j.p ? [j.hand] : [];
    const hand = { ...j.hand, points: p.map(q => [q[0] / w, q[1] / h]) };
    if (!j.p) hand.straight = flat(p);
    kept.push({ hand, p, missed: j.missed });
    return [hand];
  });
}

onmessage = async e => {
  if (e.data.precise !== undefined) return precise(e.data.precise, e.data.force);
  const { frame, t } = e.data;
  if (timing) { frame.close(); last = { type: 'hands', hands: [], t }; return; } // answered after the timing, so no more come
  let out = [];
  try { if (hands) {
    const src = clean(frame), r = hands.recognizeForVideo(src, t);
    out = r.landmarks.map((h, i) => ({ points: h.map(p => [p.x, p.y]), straight: straight(r.worldLandmarks[i]), thumb: thumb(r.worldLandmarks[i]), side: r.handedness[i][0].categoryName, sign: r.gestures[i][0].score > .55 ? r.gestures[i][0].categoryName : '' }));
    if (rtm) out = await refine(out, src);
  } }
  finally { frame.close(); postMessage({ type: 'hands', hands: out, t }); }
};
start().catch(e => postMessage({ type: 'error', message: String(e && e.message || e) }));
