{
// All positions are in "stage units": the picture is 1 wide and `asp` tall.
const $ = id => document.getElementById(id);
const release = new URL(document.currentScript.src).search;
const cv = $('stage'), ctx = cv.getContext('2d'), cam = $('cam');
// Follows the system's reduced motion setting until the Effects button is used.
let calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
try { if (localStorage.airstringfx) calm = localStorage.airstringfx === 'off'; } catch {}
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALES = { chromatic: [0,1,2,3,4,5,6,7,8,9,10,11], major: [0,2,4,5,7,9,11], minor: [0,2,3,5,7,8,10], penta: [0,2,4,7,9] };
const MOUSE_TIP = 'Mouse: drag to draw, sweep across to pluck, drag an end to retune';
const HANDS_TIP = 'Pinch to draw, sweep to pluck, fist to rest. Hold \u270c\ufe0f to undo, \ud83d\udc4e to clear.';
const MIN_LEN = .035, GRAB = .035;
let W = 1, H = 1, asp = .5625, k = 1, ox = 0, oy = 0;
let strings = [], sparks = [], hands = [], nextId = 1;
const mouse = new Map();

// ---------- pitch: longer string, lower note ----------
const nameOf = m => NAMES[m % 12] + (Math.floor(m / 12) - 1);
const rawPitch = len => Math.max(42, Math.min(90, 91 - 50 * len));
function snap(m) {
  const root = +$('key').value, set = SCALES[$('scale').value];
  let best = Math.round(m), d = 99;
  for (let n = 40; n <= 92; n++) if (set.includes((n - root + 120) % 12) && Math.abs(n - m) < d) { d = Math.abs(n - m); best = n; }
  return best;
}
const len = s => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
const hue = m => 185 + (90 - m) * 4.6;

// ---------- piano ----------
const SAMPLES = ['Fs2','A2','C3','Ds3','Fs3','A3','C4','Ds4','Fs4','A4','C5','Ds5','Fs5','A5','C6','Ds6','Fs6','A6'].map(f => {
  const [, n, s, o] = f.match(/([A-G])(s?)(\d)/);
  return { midi: NAMES.indexOf(n + (s ? '#' : '')) + 12 * (+o + 1), data: fetch(`piano/${f}.mp3`).then(r => r.arrayBuffer()).catch(() => null) };
});
let ac = null, out = null;
function wakeAudio() {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  ac = new AudioContext({ latencyHint: 'interactive' });
  out = ac.createGain(); out.gain.value = .9;
  const comp = ac.createDynamicsCompressor(), room = ac.createConvolver(), wet = ac.createGain();
  const n = ac.sampleRate * 2.4, ir = ac.createBuffer(2, n, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3; }
  room.buffer = ir; wet.gain.value = .22;
  out.connect(comp); out.connect(room).connect(wet).connect(comp); comp.connect(ac.destination);
  for (const s of SAMPLES) s.data.then(d => d && ac.decodeAudioData(d)).then(b => s.buf = b).catch(() => {});
}
function sound(s, midi, vol, pan) {
  if (!ac) return;
  const near = SAMPLES.filter(x => x.buf).sort((p, q) => Math.abs(p.midi - midi) - Math.abs(q.midi - midi))[0];
  if (!near) return;
  const src = ac.createBufferSource(), g = ac.createGain(), p = ac.createStereoPanner(), now = ac.currentTime;
  if (s.voice) { s.voice.g.gain.setTargetAtTime(0, now, .06); s.voice.src.stop(now + .5); }
  src.buffer = near.buf; src.playbackRate.value = 2 ** ((midi - near.midi) / 12);
  g.gain.value = vol; p.pan.value = Math.max(-.7, Math.min(.7, pan));
  src.connect(g).connect(p).connect(out); src.start();
  const v = s.voice = { src, g, from: near.midi };
  src.onended = () => { if (s.voice === v) s.voice = null; };
}
const bend = (s, midi) => s.voice && s.voice.src.playbackRate.setTargetAtTime(2 ** ((midi - s.voice.from) / 12), ac.currentTime, .02);

// ---------- strings ----------
const save = () => { try { localStorage.airstring = JSON.stringify({ asp, key: $('key').value, scale: $('scale').value, strings: strings.filter(s => !s.held).map(s => [s.a.x, s.a.y, s.b.x, s.b.y]) }); } catch {} };
const newString = (ax, ay, bx, by) => {
  const s = { id: nextId++, a: { x: ax, y: ay }, b: { x: bx, y: by }, held: 0, hit: -1e9, at: .5, quiet: 0, y: new Float32Array(N + 1), v: new Float32Array(N + 1) };
  s.midi = snap(rawPitch(len(s))); return s;
};
const say = t => { $('now').textContent = t; };
const status = t => { if ($('hands').textContent !== t) $('hands').textContent = t; };
const hint = t => { if ($('tip').textContent !== t) $('tip').textContent = t; };

// Every change can be undone. Heights are kept as a share of the picture, whatever its shape.
let past = [];
function remember() {
  if (strings.some(s => s.held)) return false;
  past.push(strings.map(s => [s.a.x, s.a.y / asp, s.b.x, s.b.y / asp])); if (past.length > 50) past.shift();
  return true;
}

// A "grip" is one end of one string, held by a pinch or a mouse button.
function grip(x, y) {
  let best = null, d = GRAB;
  for (const s of strings) for (const e of ['a', 'b']) {
    const q = Math.hypot(s[e].x - x, s[e].y - y);
    if (q < d && s.held !== e) { d = q; best = { s, e }; }
  }
  const kept = remember();
  if (!best) { const s = newString(x, y, x, y); strings.push(s); best = { s, e: 'b', tap: kept }; }
  best.s.held = best.e;
  return best;
}
function drag(g, x, y) {
  g.s[g.e].x = x; g.s[g.e].y = y;
  const m = rawPitch(len(g.s));
  g.s.midi = snap(m); bend(g.s, m);
  if (len(g.s) >= MIN_LEN) say(nameOf(g.s.midi) + ' string');
}
function letGo(g, t) {
  const s = g.s; s.held = 0;
  if (len(s) < MIN_LEN) { strings = strings.filter(q => q !== s); say(''); if (g.tap) past.pop(); }
  else { s.quiet = t + 350; if (s.voice) bend(s, s.midi); else pluck(s, .5, .3, t); }
  save();
}
function pluck(s, at, speed, t, touch = null) {
  const vol = Math.max(.12, Math.min(1, speed / 2.5));
  s.hit = t; s.at = at; s.vol = vol;
  const x = s.a.x + (s.b.x - s.a.x) * at, y = s.a.y + (s.b.y - s.a.y) * at;
  sound(s, s.held ? rawPitch(len(s)) : s.midi, vol, (x - .5) * 1.4);
  say(nameOf(s.midi));
  if (calm) return;
  s.pull = { t, tip: touch && touch.tip, side: touch ? touch.side : 1, most: .012 + .034 * vol };
  rings.push({ x, y, born: t, h: hue(s.midi), vol, reach: .1 + .16 * vol, from: s, hit: new Set([s]) });
  names.push({ x, y, born: t, text: nameOf(s.midi), vol });
  if (rings.length > 14) rings.shift();
  if (names.length > 3) names.shift();
}
// Did a point moving p -> q cross a string? Speed is in picture widths per second.
// Fingers of one hand crossing the same way, one after another, count as one pluck, not five.
function strum(p, q, dt, t, tip, hand = null, finger = 0) {
  const rx = q.x - p.x, ry = q.y - p.y, speed = Math.hypot(rx, ry) / dt * 1000;
  if (speed < .12) return;
  for (const s of strings) {
    if (t < s.quiet || t - s.hit < 90) continue;
    const sx = s.b.x - s.a.x, sy = s.b.y - s.a.y, c = rx * sy - ry * sx;
    if (Math.abs(c) < 1e-9 || (hand && s.hand === hand && s.finger !== finger && s.way === Math.sign(c) && t - s.hit < 400)) continue;
    const u = ((s.a.x - p.x) * sy - (s.a.y - p.y) * sx) / c, w = ((s.a.x - p.x) * ry - (s.a.y - p.y) * rx) / c;
    if (u > 0 && u <= 1 && w >= 0 && w <= 1) { s.hand = hand; s.finger = finger; s.way = Math.sign(c); pluck(s, w, speed, t, { tip, side: Math.sign(ry * sx - rx * sy) || 1 }); }
  }
}

// ---------- hands ----------
// Hand signs, held still for a moment.
const HOLD = 700, SIGNS = { Thumb_Down: { name: 'Clear', doing: 'clearing', run: () => clear() }, Victory: { name: 'Undo', doing: 'undoing', run: () => undo() } };
const TIPS = [4, 8, 12, 16, 20];
const D = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const middle = l => ({ x: l.reduce((n, p) => n + p.x, 0) / 21, y: l.reduce((n, p) => n + p.y, 0) / 21 });
const sizeOf = l => Math.max(D(l[0], l[9]), D(l[5], l[17]) * 1.3) || 1;
// Each finger from thumb to little: above 0 is open, below 0 is folded, and about 1 either way is certain.
const limit = v => Math.max(-2, Math.min(2, v));
const openness = d => [limit(Math.min((d.thumb[0] - 1.08) / .1, (d.thumb[1] - .42) / .06)), ...d.straight.map(v => limit((v - .545) / .04))];
const blend = (cutoff, secs) => 1 / (1 + 1 / (6.283 * cutoff * secs));
// Where a moving point will be a moment from now, to make up for the camera's delay. Small movements are left alone.
function ahead(p, v, secs, most) {
  const speed = Math.hypot(v.x, v.y), go = Math.min(most, speed * secs) * Math.max(0, Math.min(1, (speed - .05) / .15)) / (speed || 1);
  return { x: p.x + v.x * go, y: p.y + v.y * go };
}
let lastSeen = 0;
function onHands(list, t) {
  let seen = list.map(d => { const l = d.points.map(([x, y]) => ({ x: 1 - x, y: y * asp })); return { l, side: d.side, sign: d.sign, open: openness(d), c: middle(l) }; });
  // The tracker sometimes reports one hand twice.
  seen = seen.filter((a, i) => !seen.slice(0, i).some(b => a.l.reduce((n, p, j) => n + D(p, b.l[j]), 0) / 21 < .35 * sizeOf(b.l)));
  if (seen.length) lastSeen = t;
  hint(t - lastSeen < 1200 ? HANDS_TIP : 'I can\u2019t see your hand. Hold it up to the camera.');
  // Match each detection to the nearest known hand, closest pairs first.
  const pairs = [];
  seen.forEach(({ c, side }, i) => hands.forEach(h => {
    // Compare with where the hand should be by now; a left hand rarely turns into a right one.
    const ahead = Math.min(.12, (t - h.t) / 1000);
    pairs.push([Math.hypot(c.x - h.c.x - h.vel[9].x * ahead, c.y - h.c.y - h.vel[9].y * ahead) + (side === h.side ? 0 : .08), i, h]);
  }));
  const got = new Map();
  for (const [d, i, h] of pairs.sort((p, q) => p[0] - q[0])) if (d < .3 && !got.has(i) && ![...got.values()].includes(h)) got.set(i, h);
  seen.forEach(({ l, side, sign, open, c }, i) => {
    let h = got.get(i);
    if (!h) hands.push(h = { c, side, pts: l.map(p => ({ ...p })), vel: l.map(() => ({ x: 0, y: 0 })), now: l.map(p => ({ ...p })), show: l.map(p => ({ ...p })), open, up: open.map(v => v > .5), t: 0, grip: null, near: 0, far: 0, sign: '', signAt: 0, signSeen: 0 });
    const dt = t - h.t, fresh = dt > 0 && dt < 260;
    const pace = fresh ? D(c, h.c) / dt * 1000 : 0;
    h.c = c;
    const old = h.now.map(p => ({ ...p })), secs = dt / 1000;
    h.pts.forEach((p, j) => {
      const q = l[j], v = h.vel[j];
      if (!fresh) { p.x = q.x; p.y = q.y; v.x = v.y = 0; }
      else { // One Euro filter: heavy smoothing when still, almost none when fast.
        const a = blend(8, secs); v.x += ((q.x - p.x) / secs - v.x) * a; v.y += ((q.y - p.y) / secs - v.y) * a;
        const b = blend(1.2 + 60 * Math.hypot(v.x, v.y), secs); p.x += (q.x - p.x) * b; p.y += (q.y - p.y) * b;
      }
      h.now[j] = ahead(p, v, .025, .02);
    });

    // Read the whole hand: which fingers are out, and is it a fist?
    const gap = h.gap = D(l[4], l[8]) / sizeOf(l), pinching = gap < .5;
    // Average out flicker, and change a finger's state only on a clear reading.
    h.open = h.open.map((v, j) => fresh ? v + (open[j] - v) * .55 : open[j]);
    h.up = h.up.map((u, j) => u ? h.open[j] > -.4 : h.open[j] > .4);
    const curled = !h.up.slice(1).includes(true);
    h.fist = curled || sign === 'Closed_Fist';
    h.out = h.up.map((u, j) => u && !h.fist && !(j === 0 && pinching));
    // One loosely curled finger is fine, an open hand is not.
    if (sign === 'Thumb_Down' && h.up.slice(1).filter(Boolean).length > 1) sign = '';

    if (SIGNS[sign] && !h.grip) {
      if (sign !== h.sign || (h.signSeen !== h.t && t - h.signSeen > 400)) { h.sign = sign; h.signAt = t; h.done = false; }
      if (pace > .3 && !h.done) h.signAt = t;
      h.signSeen = t;
      if (!h.done && t - h.signAt > HOLD) { h.done = true; SIGNS[sign].run(); say(SIGNS[sign].name); }
    } else if (t - h.signSeen > 400) h.sign = '';

    // Two frames in a row must agree, so one bad reading never starts or drops a string.
    h.near = gap < .4 && !h.sign && h.out[1] ? h.near + 1 : 0;
    h.far = gap > .6 ? h.far + 1 : 0;
    const px = (h.now[4].x + h.now[8].x) / 2, py = (h.now[4].y + h.now[8].y) / 2;
    if (h.grip) {
      if (h.far >= 2) { letGo(h.grip, t); h.grip = null; h.rest = t + 200; }
      else if (!h.far) drag(h.grip, px, py);
    } else if (h.near >= 2) h.grip = grip(px, py);
    else if (fresh && !h.near && !h.sign && t > (h.rest || 0)) TIPS.forEach((n, j) => { if (h.out[j]) strum(old[n], h.now[n], dt, t, () => hands.includes(h) && h.show[n], h, j); });
    h.t = t;
  });
  dropLost(t);
  const what = h => h.sign ? SIGNS[h.sign].doing : h.grip ? 'drawing' : h.fist ? 'resting' : 'ready';
  const [a, b] = [...hands].sort((p, q) => p.c.x - q.c.x);
  status(!a ? '' : b ? `Left hand ${what(a)}, right hand ${what(b)}` : `Hand ${what(a)}`);
}
function dropLost(t) {
  hands = hands.filter(h => { if (t - h.t < 500) return true; if (h.grip) letGo(h.grip, t); return false; });
}

// ---------- mouse and touch ----------
const at = e => ({ x: (e.clientX - ox) / k, y: (e.clientY - oy) / k });
const plucking = e => e.pointerType === 'touch' && $('touch').getAttribute('aria-pressed') === 'true';
cv.onpointerdown = e => {
  wakeAudio(); cv.setPointerCapture(e.pointerId);
  const p = at(e); mouse.set(e.pointerId, { p, t: performance.now(), grip: plucking(e) ? null : grip(p.x, p.y) });
};
cv.onpointermove = e => {
  const now = performance.now(), m = mouse.get(e.pointerId) || { p: at(e), t: now, grip: null }, q = at(e);
  if (m.grip) drag(m.grip, q.x, q.y);
  else if (now - m.t < 120) strum(m.p, q, Math.max(4, now - m.t), now, () => m.p);
  m.p = q; m.t = now; mouse.set(e.pointerId, m);
};
cv.onpointerup = cv.onpointercancel = e => {
  const m = mouse.get(e.pointerId); if (m && m.grip) letGo(m.grip, performance.now());
  mouse.delete(e.pointerId);
};

// ---------- drawing ----------
function fit() {
  const d = Math.min(1.5, devicePixelRatio || 1);
  // A hidden tab reports a size of 0.
  W = innerWidth || 1280; H = innerHeight || 720;
  cv.width = W * d; cv.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0);
  if (cam.hidden) setAsp(H / W);
  k = Math.max(W, H / asp); ox = (W - k) / 2; oy = (H - k * asp) / 2;
}
function setAsp(a) {
  for (const s of strings) for (const e of ['a', 'b']) s[e].y *= a / asp;
  asp = a; for (const s of strings) if (!s.held) s.midi = snap(rawPitch(len(s)));
}
const X = x => ox + x * k, Y = y => oy + y * k;
// Each colour's glow is painted once and then reused, which is far lighter than a new gradient every time.
const glows = new Map();
function dot(x, y, r, color, a) {
  let c = glows.get(color);
  if (!c) {
    glows.set(color, c = document.createElement('canvas')); c.width = c.height = 64;
    const q = c.getContext('2d'), g = q.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, '#fff'); g.addColorStop(.25, color); g.addColorStop(1, 'transparent');
    q.fillStyle = g; q.fillRect(0, 0, 64, 64);
  }
  ctx.globalAlpha = a; ctx.drawImage(c, x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1;
}
// ---------- how a plucked string moves ----------
// Each string is a row of points obeying the wave equation, so a pluck runs to both ends and bounces back.
const N = 32, STEP = 1 / 240;
let rings = [], names = [];
const waveSpeed = s => 1.6 + (s.midi - 42) / 24;
const normal = s => { const L = len(s) || 1; return { x: -(s.b.y - s.a.y) / L, y: (s.b.x - s.a.x) / L }; };
function shape(s, at, high) {
  for (let i = 0; i <= N; i++) { const u = i / N; s.y[i] = high * (u < at ? u / at : (1 - u) / (1 - at)); s.v[i] = 0; }
}
function snapBack(s, high, t) {
  const n = normal(s), side = Math.sign(high) || 1, x = s.a.x + (s.b.x - s.a.x) * s.at + n.x * high, y = s.a.y + (s.b.y - s.a.y) * s.at + n.y * high;
  shape(s, s.at, high); s.pull = null; s.free = t; s.awake = true;
  for (let i = 0; i < 8 + 22 * s.vol; i++) {
    const a = Math.random() * 6.283, v = Math.random() ** 1.3 * .42 * (.4 + s.vol), kick = side * .22 * Math.random() * s.vol;
    sparks.push({ x, y, vx: Math.cos(a) * v + n.x * kick, vy: Math.sin(a) * v + n.y * kick, born: t, life: 300 + Math.random() * 600, h: hue(s.midi) });
  }
  if (sparks.length > 260) sparks.splice(0, sparks.length - 260);
}
function moveString(s, dt, t) {
  if (s.pull) {
    // Caught on the finger: stretch with it until it slips off.
    const p = s.pull, n = normal(s), q = p.tip && p.tip();
    if (!q) return snapBack(s, p.side * p.most * .6, t);
    const off = (q.x - s.a.x) * n.x + (q.y - s.a.y) * n.y, along = ((q.x - s.a.x) * n.y - (q.y - s.a.y) * n.x) / (len(s) || 1);
    const far = off * p.side;
    if (far > 0) { s.at = Math.max(.06, Math.min(.94, along)); p.best = Math.max(p.best || 0, Math.min(far, p.most)); }
    if (far > p.most || t - p.t > 180 || (p.best && far < p.best * .6)) return snapBack(s, p.side * Math.max(p.best || 0, p.most * .5), t);
    if (far > 0) { shape(s, s.at, off); s.awake = true; }
    return;
  }
  if (!s.awake) return;
  const { y, v } = s, pull = (waveSpeed(s) * N) ** 2 * STEP, fade = Math.exp(-1.7 * STEP);
  for (s.left = Math.min(.05, (s.left || 0) + dt); s.left >= STEP; s.left -= STEP) {
    for (let i = 1; i < N; i++) v[i] = (v[i] + pull * (y[i - 1] - 2 * y[i] + y[i + 1])) * fade;
    for (let i = 1; i < N; i++) y[i] += v[i] * STEP;
  }
  let most = 0; for (let i = 1; i < N; i++) most = Math.max(most, Math.abs(y[i]));
  if (most * k < .25 && t - s.free > 600) { y.fill(0); v.fill(0); s.awake = false; }
}
function drawRings(t) {
  rings = rings.filter(r => t - r.born < 650);
  for (const r of rings) {
    const age = (t - r.born) / 650, size = r.reach * (1 - (1 - age) ** 3), fade = (1 - age) ** 2;
    ctx.lineWidth = 1 + 5 * fade * r.vol; ctx.strokeStyle = `hsl(${r.h} 95% 78% / ${.9 * fade})`;
    ctx.beginPath(); ctx.arc(X(r.x), Y(r.y), size * k, 0, 7); ctx.stroke();
    if (age < .25) dot(X(r.x), Y(r.y), (30 + 60 * r.vol) * (1 - age), `hsl(${Math.round(r.h / 10) * 10} 95% 70%)`, 1 - age * 4);
    // As the ring reaches a neighbouring string, that string shivers.
    for (const s of strings) if (!r.hit.has(s) && !s.pull) {
      const L = len(s); if (L < MIN_LEN) continue;
      const u = Math.max(.1, Math.min(.9, ((r.x - s.a.x) * (s.b.x - s.a.x) + (r.y - s.a.y) * (s.b.y - s.a.y)) / (L * L)));
      const x = s.a.x + (s.b.x - s.a.x) * u - r.x, y = s.a.y + (s.b.y - s.a.y) * u - r.y, d = Math.hypot(x, y);
      if (d > size) continue;
      const n = normal(s), push = (Math.sign(x * n.x + y * n.y) || 1) * .4 * r.vol * (1 - d / r.reach);
      for (let i = 1; i < N; i++) s.v[i] += push * Math.exp(-(((i / N - u) / .09) ** 2));
      r.hit.add(s); s.awake = true; s.free = t;
    }
  }
}
function drawNames(t) {
  names = names.filter(m => t - m.born < 800);
  ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
  for (const m of names) {
    const age = (t - m.born) / 800, pop = Math.min(1, age * 8);
    ctx.globalAlpha = (1 - age) ** 1.5; ctx.font = `italic ${Math.round((26 + 26 * m.vol) * (.5 + .5 * pop))}px Newsreader, Georgia, serif`;
    ctx.fillText(m.text, X(m.x), Y(m.y) - 34 - 46 * (1 - (1 - age) ** 2));
  }
  ctx.globalAlpha = 1;
}
function drawString(s, t) {
  const ax = X(s.a.x), ay = Y(s.a.y), bx = X(s.b.x), by = Y(s.b.y), L = Math.hypot(bx - ax, by - ay);
  if (L < 2) return dot(ax, ay, 18, '#fff', .9);
  const n = normal(s), age = (t - s.hit) / 1000, ring = age < 4 ? Math.exp(-age * 1.8) * (s.vol || 0) : 0, h = hue(s.midi);
  const at = u => { const i = Math.min(N - 1, Math.floor(u * N)), f = u * N - i, y = (s.y[i] + (s.y[i + 1] - s.y[i]) * f) * k; return [ax + (bx - ax) * u + n.x * y, ay + (by - ay) * u + n.y * y]; };
  ctx.beginPath(); ctx.moveTo(ax, ay);
  if (s.awake) for (let i = 1; i < N; i++) ctx.lineTo(...at(i / N));
  ctx.lineTo(bx, by);
  for (const [lw, a, l] of [[16, .10, 60], [8, .22, 65], [4, .7, 72], [1.8, 1, 94]]) {
    ctx.lineWidth = lw * (1 + ring); ctx.strokeStyle = `hsl(${h} 95% ${l}% / ${Math.min(1, a * (1 + ring * 1.5))})`; ctx.stroke();
  }
  const c = `hsl(${h} 95% 72%)`, ends = [0, 0], since = (t - s.free) / 1000;
  if (s.awake && !s.pull && since < 1.6 && ring) {
    // Two beads of light ride the wave and flare as they bounce off the ends.
    const glow = (1 - since / 1.6) ** 1.5 * (.4 + .6 * s.vol);
    for (const way of [1, -1]) for (let i = 0; i < 4; i++) {
      const u = Math.abs(((s.at + way * waveSpeed(s) * Math.max(0, since - i * .012)) % 2 + 2) % 2), p = u > 1 ? 2 - u : u;
      dot(...at(p), (16 + 10 * s.vol) * (1 - i * .2), c, glow * (1 - i * .24));
      if (!i) { ends[0] = Math.max(ends[0], glow * (1 - p * 8)); ends[1] = Math.max(ends[1], glow * (1 - (1 - p) * 8)); }
    }
  }
  dot(ax, ay, (s.held === 'a' ? 24 : 9) + 26 * ends[0], c, 1); dot(bx, by, (s.held === 'b' ? 24 : 9) + 26 * ends[1], c, 1);
}
function label(s) {
  if (len(s) < MIN_LEN) return;
  const [l, r] = s.a.x < s.b.x ? [s.a, s.b] : [s.b, s.a], big = s.held;
  ctx.font = `italic ${big ? 30 : 17}px Newsreader, Georgia, serif`; ctx.fillStyle = '#fff';
  if (big) { ctx.textAlign = 'center'; ctx.fillText(nameOf(s.midi), X((l.x + r.x) / 2), Y((l.y + r.y) / 2) - 18); }
  else { ctx.textAlign = 'left'; ctx.fillText(nameOf(s.midi), X(l.x) + 8, Y(l.y) - 10); }
}
// Hands sit behind the strings as soft, flat gloves, so they are never mistaken for something to play.
const FINGERS = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]], AMBER = '#ffb27a';
const glove = document.createElement('canvas').getContext('2d');
function drawHands(dt, t) {
  if (!hands.length) return;
  const w = Math.ceil(W / 2), hgt = Math.ceil(H / 2), g = glove, ease = 1 - Math.exp(-dt / .012);
  if (g.canvas.width !== w || g.canvas.height !== hgt) { g.canvas.width = w; g.canvas.height = hgt; } else g.clearRect(0, 0, w, hgt);
  g.lineCap = g.lineJoin = 'round';
  for (const h of hands) {
    const late = Math.min(.07, (t - h.t) / 1000 + .01);
    h.show.forEach((p, i) => { const q = ahead(h.pts[i], h.vel[i], late, .04); p.x += (q.x - p.x) * ease; p.y += (q.y - p.y) * ease; });
    const size = sizeOf(h.show) * k / 2, path = (list, first) => list.forEach((n, i) => g[i || !first ? 'lineTo' : 'moveTo'](X(h.show[n].x) / 2, Y(h.show[n].y) / 2));
    g.fillStyle = g.strokeStyle = h.grip ? AMBER : h.fist ? '#8a8088' : '#fff';
    g.beginPath(); path([0, 1, 5, 9, 13, 17], true); g.closePath(); g.lineWidth = size * .26; g.fill(); g.stroke();
    FINGERS.forEach((f, j) => { g.beginPath(); path(j ? f : [1, 2, 3, 4], true); g.lineWidth = size * (j ? .21 : .24); g.stroke(); });
  }
  ctx.globalAlpha = .17; ctx.drawImage(g.canvas, 0, 0, W, H); ctx.globalAlpha = 1;
  ctx.strokeStyle = AMBER; ctx.lineWidth = 2.5;
  for (const h of hands) {
    if (h.sign || h.grip) continue;
    // A flat ring marks each finger that can play.
    TIPS.forEach((n, j) => { if (h.out[j]) { ctx.beginPath(); ctx.arc(X(h.show[n].x), Y(h.show[n].y), 9, 0, 7); ctx.stroke(); } });
    // As thumb and index close, a circle fills between them: full means the pinch has caught.
    if (h.out[1] && h.gap < .85) {
      const x = X((h.show[4].x + h.show[8].x) / 2), y = Y((h.show[4].y + h.show[8].y) / 2), full = Math.min(1, (.85 - h.gap) / .45);
      ctx.beginPath(); ctx.arc(x, y, 15, -1.571, -1.571 + 6.283 * full); ctx.stroke();
    }
  }
}
let last = 0;
function draw() {
  requestAnimationFrame(draw);
  const t = performance.now(); // the same clock that plucks use
  // Fast screens would redraw up to 240 times a second and take the graphics chip away from hand tracking.
  if (t - last < 15) return;
  const dt = Math.min(50, t - last) / 1000; last = t;
  ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = ctx.lineJoin = 'round';
  drawHands(dt, t);
  for (const s of strings) { moveString(s, dt, t); drawString(s, t); }
  drawRings(t);
  sparks = sparks.filter(p => t - p.born < p.life);
  for (const p of sparks) {
    p.vy += .22 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
    ctx.strokeStyle = `hsl(${p.h} 100% 82% / ${1 - (t - p.born) / p.life})`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(X(p.x), Y(p.y)); ctx.lineTo(X(p.x - p.vx * .035), Y(p.y - p.vy * .035)); ctx.stroke();
  }
  for (const h of hands) {
    if (!h.sign) continue;
    // The ring fills while a hand sign is held.
    const cx = X(h.c.x), cy = Y(h.c.y), done = h.done ? 1 : Math.min(1, (t - h.signAt) / HOLD);
    ctx.lineWidth = 6; ctx.strokeStyle = '#ffffff40'; ctx.beginPath(); ctx.arc(cx, cy, 54, 0, 7); ctx.stroke();
    ctx.strokeStyle = '#ffb27a'; ctx.beginPath(); ctx.arc(cx, cy, 54, -1.571, -1.571 + 6.283 * done); ctx.stroke();
    ctx.font = 'italic 24px Newsreader, Georgia, serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff'; ctx.fillText(SIGNS[h.sign].name, cx, cy + 8);
  }
  ctx.globalCompositeOperation = 'source-over';
  strings.forEach(label); drawNames(t);
}

// ---------- camera ----------
let worker = null, ready = false, busy = false, stream = null;
const msg = t => { $('msg').textContent = t; };
function startWorker() {
  if (worker) return;
  worker = new Worker('tracker.js' + release);
  const fail = m => { worker.terminate(); worker = null; ready = busy = false; stopCam(); msg('Hand tracking could not start (' + m + '). You can still play with the mouse.'); };
  worker.onerror = e => fail(e.message || 'worker error');
  worker.onmessage = ({ data: d }) => {
    if (d.type === 'progress' && !ready && !$('msg').textContent.startsWith('The camera')) msg(d.part < 1 ? `Loading hand tracking, ${Math.round(d.part * 100)}%` : 'Starting hand tracking');
    if (d.type === 'ready') { ready = true; if (wantPrecise) askPrecise(true); if (stream) playing(); else if (/^(Load|Start)/.test($('msg').textContent)) msg('Hand tracking is ready.'); }
    if (d.type === 'precise') showPrecise(d);
    if (d.type === 'error') fail(d.message);
    if (d.type === 'hands') { busy = false; if (stream) onHands(d.hands, d.t); look(); }
  };
}
function playing() { msg(''); $('intro').hidden = true; lastSeen = performance.now(); hint(HANDS_TIP); $('tip').className = 'on'; }
// ---------- precision mode ----------
let wantPrecise = false, noteTimer = 0;
try { wantPrecise = localStorage.airstringprecise === 'on'; } catch {}
const note = t => { $('note').textContent = t; clearTimeout(noteTimer); noteTimer = setTimeout(() => { $('note').textContent = ''; }, 15000); };
function askPrecise(on) {
  $('precise').disabled = true;
  worker.postMessage({ precise: on, force: location.search.includes('precision=force') });
}
function showPrecise(d) {
  if (d.part !== undefined) { $('precise').textContent = `Precision ${Math.round(d.part * 100)}%`; return; }
  $('precise').disabled = false; $('precise').textContent = d.on ? 'Precision on' : 'Precision off'; $('precise').setAttribute('aria-pressed', d.on);
  try { localStorage.airstringprecise = d.on ? 'on' : 'off'; } catch {}
  if (d.slow) note(`Precision needs a faster graphics chip: this one takes ${d.slow} ms a picture, and playing needs 35 or less. If your laptop has a second graphics card, set your browser to High performance in Windows graphics settings, restart it and try again.`);
  else if (d.error) note(`Precision could not start here (${d.error}). Normal tracking is still on.`);
  else if (d.on) note('Precision is on.');
}
$('precise').onclick = () => { if (ready) askPrecise($('precise').getAttribute('aria-pressed') !== 'true'); };
let sent = -1, sentAt = 0;
function look() {
  if (stream && ready && !busy && cam.readyState >= 2 && cam.currentTime !== sent && (performance.now() - lastSeen < 2000 || performance.now() - sentAt > 100)) {
    // A smaller copy tracks about twice as fast. With no hand in view, look only ten times a second.
    busy = true; sent = cam.currentTime;
    const t = sentAt = performance.now(), s = Math.min(1, 640 / Math.max(cam.videoWidth, cam.videoHeight));
    createImageBitmap(cam, { resizeWidth: Math.round(cam.videoWidth * s), resizeHeight: Math.round(cam.videoHeight * s), resizeQuality: 'medium' }).then(frame => worker.postMessage({ frame, t }, [frame])).catch(() => { busy = false; });
  }
}
function feed() {
  if (!stream) return;
  look(); requestAnimationFrame(feed);
}
async function startCam() {
  wakeAudio(); $('go').disabled = true; msg('Waiting for your camera');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, min: 24 }, facingMode: 'user' } });
    cam.srcObject = stream; await cam.play();
    cam.hidden = false; $('stop').hidden = false;
    setAsp(cam.videoHeight / cam.videoWidth); fit();
    stream.getVideoTracks()[0].onended = stopCam;
    startWorker(); if (ready) playing();
    feed();
  } catch (e) {
    stopCam();
    msg(e && e.name === 'NotFoundError' ? 'No camera found. You can still play with the mouse.'
      : e && e.name === 'NotReadableError' ? 'Another app is using your camera. Close it and try again.'
      : 'The camera is blocked here. If you just allowed it, press the button again. Otherwise, allow it from the icon in the address bar. The mouse works either way.');
  }
  $('go').disabled = false;
}
function stopCam() {
  if (stream) stream.getTracks().forEach(x => x.stop());
  stream = null; cam.srcObject = null; cam.hidden = true; $('stop').hidden = true; $('intro').hidden = false;
  hint(MOUSE_TIP); $('tip').className = '';
  dropLost(Infinity); status(''); fit();
}

// ---------- controls ----------
$('key').innerHTML = NAMES.map((n, i) => `<option value="${i}">${n}</option>`).join('');
const retune = () => { for (const s of strings) if (!s.held) s.midi = snap(rawPitch(len(s))); $('key').disabled = $('scale').value === 'chromatic'; save(); };
const clear = () => { if (strings.some(s => !s.held)) remember(); strings = strings.filter(s => s.held); say(''); save(); };
const undo = () => {
  if (!past.length || strings.some(s => s.held)) return;
  strings = past.pop().map(q => newString(q[0], q[1] * asp, q[2], q[3] * asp)); say(''); save();
};
function harp() {
  clear();
  const root = +$('key').value, notes = [];
  const set = SCALES[$('scale').value === 'chromatic' ? 'penta' : $('scale').value];
  for (let n = 86; notes.length < 9; n--) if (set.includes((n - root + 120) % 12)) notes.push(n);
  notes.forEach((n, i) => { const L = (91 - n) / 50, y = asp * (.1 + i * .045), mid = asp > 1 ? .5 : .62; strings.push(newString(mid - L / 2, y, mid + L / 2, y - .012)); });
  save();
}
$('go').onclick = startCam; $('stop').onclick = stopCam;
$('harp').onclick = () => { wakeAudio(); harp(); }; $('undo').onclick = undo; $('clear').onclick = clear;
$('key').onchange = $('scale').onchange = retune;
$('touch').onclick = e => { const on = e.target.getAttribute('aria-pressed') !== 'true'; e.target.setAttribute('aria-pressed', on); e.target.textContent = on ? 'Pluck' : 'Draw'; };
const showFx = () => { $('fx').textContent = calm ? 'Effects off' : 'Effects on'; $('fx').setAttribute('aria-pressed', !calm); };
$('fx').onclick = () => {
  calm = !calm; showFx(); try { localStorage.airstringfx = calm ? 'off' : 'on'; } catch {}
  // A quick strum shows what changed.
  wakeAudio();
  if (!calm) strings.filter(s => !s.held).slice(0, 9).forEach((s, i) => setTimeout(() => pluck(s, .4, 1.1, performance.now()), 60 * i));
};
showFx();
addEventListener('keydown', e => { if (e.key.toLowerCase() === 'z' && e.target.tagName !== 'SELECT') undo(); });
addEventListener('resize', fit);

fit();
let old = null; try { old = JSON.parse(localStorage.airstring); } catch {}
if (old) { $('key').value = old.key; $('scale').value = old.scale; }
if (old && old.strings.length && old.asp > 0 && old.strings.flat().every(Number.isFinite)) { strings = old.strings.map(q => newString(q[0], q[1] * asp / old.asp, q[2], q[3] * asp / old.asp)); } else harp();
retune(); say(''); past = [];
requestAnimationFrame(draw);
startWorker();
}
