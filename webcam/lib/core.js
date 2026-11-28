'use strict';
// =====================================================================
//  LÕI CHUNG cho mọi trò webcam (webcam.vnkid.dev)
//
//  Mỗi trò chỉ cần:
//    <link rel="stylesheet" href="../lib/core.css">
//    <script src="../lib/core.js"></script>
//    <script> const GAME = { title, desc, reset(N), update(dt), draw(dt), ... }; boot(GAME); </script>
//
//  Lõi lo: camera + MediaPipe (dáng người + cử chỉ tay), chọn 1–2 người,
//  nhạc nền nhẹ, màn chờ / đếm ngược / kết thúc, và điều khiển menu bằng
//  tay (đưa tay tới nút, nắm tay ✊ để bấm — không nắm được thì giữ yên).
//  Trò đặt useMotion: true thì có thêm lớp Motion (so khung hình, không cần
//  mô hình): Motion.at(x,y) / Motion.inCircle(x,y,r) / Motion.energy[].
//
//  Luật chung: chơi 1 hoặc 2 người, có nhạc khi chơi, KHÔNG dùng giọng đọc.
// =====================================================================

const COLORS = ['#ff5a5f', '#3d8bff', '#2fb36b'];
const DARKS  = ['#b83236', '#1f5fbf', '#1d7a47'];
const LIGHTS = ['#ffe3e3', '#dfeaff', '#dcf5e6'];
const PNAME  = ['P1', 'P2', 'P3'];
const MAXP = 3;                       // tối đa của lõi; mỗi trò tự đặt maxP (mặc định 2)
const gameMaxP = () => (CUR && CUR.maxP) || 2;
const $ = id => document.getElementById(id);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

// ---------- DOM dùng chung (tự dựng, trang trò chơi khỏi phải chép) ----------
function ensureDom() {
  if (!$('c')) { const c = document.createElement('canvas'); c.id = 'c'; document.body.prepend(c); }
  if (!$('v')) { const v = document.createElement('video'); v.id = 'v'; v.playsInline = true; v.muted = true; v.setAttribute('playsinline', ''); document.body.appendChild(v); }
  if (!$('hc')) { const h = document.createElement('canvas'); h.id = 'hc'; document.body.appendChild(h); }
}
ensureDom();

const cv = $('c'), ctx = cv.getContext('2d'), video = $('v');
const hcv = $('hc'), hctx = hcv.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight;
  for (const [c, x] of [[cv, ctx], [hcv, hctx]]) { c.width = W * DPR; c.height = H * DPR; x.setTransform(DPR, 0, 0, DPR, 0, 0); }
}
addEventListener('resize', resize); resize();

// ---------- Âm thanh ----------
let AC = null, MASTER = null;
function audioInit() {
  if (!AC) {
    const A = window.AudioContext || window.webkitAudioContext;
    if (!A) return;
    AC = new A();
    MASTER = AC.createGain(); MASTER.gain.value = .9; MASTER.connect(AC.destination);
  }
  if (AC.state === 'suspended') AC.resume().catch(() => {});
}
// Trình duyệt chỉ cho phát tiếng sau một lần chạm/bấm phím — chạm đầu tiên ở đâu cũng mở khoá.
const audioUnlocked = () => !!AC && AC.state === 'running';
['pointerdown', 'keydown', 'touchstart'].forEach(ev => addEventListener(ev, () => {
  audioInit();
  if (BGM.wanted && !BGM.playing) BGM.play(BGM.wanted);
}, { passive: true }));

function toneAt(f, dur, t, type = 'sine', vol = .18, slide = null, dest = null) {
  if (!AC) return;
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + .01);
  g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  o.connect(g).connect(dest || MASTER); o.start(t); o.stop(t + dur + .03);
}
function tone(f, dur, type, vol, slide, when = 0) { if (AC) toneAt(f, dur, AC.currentTime + when, type, vol, slide); }
function noiseAt(dur, t, vol = .2, freq = 1200, q = 1) {
  if (!AC) return;
  const b = AC.createBuffer(1, Math.ceil(AC.sampleRate * dur), AC.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = AC.createBufferSource(); s.buffer = b;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = AC.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
  s.connect(f).connect(g).connect(MASTER); s.start(t);
}
const SFX = {
  jump:  () => tone(300, .22, 'sine', .13, 600),
  eat:   () => { tone(880, .1, 'triangle', .18); tone(1320, .16, 'triangle', .18, null, .08); },
  pop:   () => { tone(900, .06, 'square', .07, 200); tone(1400, .08, 'triangle', .1, null, .03); },
  bonus: () => [0, 1, 2, 3].forEach(i => tone(660 * Math.pow(1.26, i), .14, 'triangle', .15, null, i * .07)),
  beep:  () => tone(660, .18, 'sine', .22),
  go:    () => tone(990, .4, 'sine', .25),
  bad:   () => tone(240, .4, 'sawtooth', .12, 110),
  step:  () => tone(160, .05, 'sine', .07, 90),
  click: () => { tone(700, .07, 'triangle', .16); tone(1050, .1, 'triangle', .14, null, .05); },
  hover: () => tone(1200, .04, 'sine', .05),
  heat:  (p) => tone(220 + p * 380, .1, 'triangle', .05 + p * .08),
  whoosh:() => { if (AC) { noiseAt(.8, AC.currentTime, .3, 400, .6); } tone(110, .7, 'sawtooth', .08, 60); },
  sizzle:() => { if (AC) noiseAt(.35, AC.currentTime, .25, 3500, .8); tone(700, .3, 'triangle', .1, 200); },
  safe:  () => { tone(660, .12, 'triangle', .16); tone(990, .2, 'triangle', .16, null, .1); },
  win:   () => [523, 659, 784, 1047].forEach((f, i) => tone(f, .3, 'triangle', .18, null, i * .15)),
};

// ---------- Nhạc nền (tự soạn, tiếng nhẹ: triangle + sine, không chói) ----------
function nf(n) {
  if (n === 'R') return 0;
  const m = /^([A-G])([#b]?)(\d)$/.exec(n);
  const base = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return 440 * Math.pow(2, (base + (+m[3] - 4) * 12) / 12);
}
function parseTune(s) {
  return s.replace(/\|/g, ' ').trim().split(/\s+/).map(t => { const [n, d] = t.split(':'); return { f: nf(n), d: d ? +d : 1 }; });
}
// beat: 'pop' = trống nhẹ có nhịp; 'soft' = chỉ bass; 'box' = hộp nhạc (lấp lánh, không trống)
const TUNES = {
  // Nhạc vui của Đập chuột chũi (giữ nguyên giai điệu, giảm tiếng chói)
  whack: { bpm: 126, fast: 148, beat: 'pop', bass: ['C3', 'A2', 'F2', 'G2'],
    notes: 'E5:.5 G5:.5 C6 G5:.5 E5:.5 G5 | A5:.5 G5:.5 E5:.5 C5:.5 E5 A4 | F5:.5 A5:.5 C6:.5 A5:.5 G5:.5 F5:.5 E5:.5 D5:.5 | D5:.5 G5:.5 B5:.5 G5:.5 D6 R | ' +
           'C6:.5 B5:.5 G5:.5 E5:.5 G5 C5 | E5:.5 A5:.5 C6:.5 A5:.5 E5 R | F5:.5 F5:.5 A5:.5 C6:.5 D6:.5 C6:.5 A5:.5 F5:.5 | G5:.5 B5:.5 D6:.5 B5:.5 G5 R:.5 G4:.5' },
  // Trang chủ: hộp nhạc chậm, êm
  home: { bpm: 84, fast: 84, beat: 'box', bass: ['C3', 'A2', 'F2', 'G2'],
    notes: 'E5 G5 C6 G5 | E5 A5 C6 A5 | F5 A5 C6 A5 | G5 B5 D6 B5 | ' +
           'C6:1.5 B5:.5 A5 G5 | A5:1.5 G5:.5 E5 C5 | F5 E5 D5 A5 | G5:2 R:2' },
  // Bóng bay: nhẹ, bồng bềnh
  balloon: { bpm: 108, fast: 128, beat: 'soft', bass: ['F2', 'D3', 'Bb2', 'C3'],
    notes: 'C5:.5 F5:.5 A5 G5:.5 F5:.5 | D5:.5 F5:.5 A5 D6 R | Bb4:.5 D5:.5 F5 Bb5:.5 A5:.5 G5 | C5:.5 E5:.5 G5 C6 R | ' +
           'A5:.5 G5:.5 F5 C5:.5 F5:.5 A5 | D6:.5 C6:.5 A5 F5 R | Bb5:.5 A5:.5 G5 D5:.5 G5:.5 | E5:.5 F5:.5 G5 C5 R' },
  // Dung nham: hơi hồi hộp nhưng vẫn vui; lúc ô cháy thì nhanh lên
  lava: { bpm: 112, fast: 138, beat: 'pop', bass: ['A2', 'F2', 'G2', 'E2'],
    notes: 'A4:.5 C5:.5 E5:.5 C5:.5 A5 E5 | F4:.5 A4:.5 C5:.5 A4:.5 F5 C5 | G4:.5 B4:.5 D5:.5 B4:.5 G5 D5 | E4:.5 G#4:.5 B4:.5 E5:.5 G#5 R | ' +
           'A5:.5 G5:.5 E5:.5 C5:.5 E5 A4 | F5:.5 E5:.5 C5:.5 A4:.5 C5 F4 | G5:.5 F5:.5 D5:.5 B4:.5 D5 G4 | E5:.5 D5:.5 B4:.5 G#4:.5 E5 R' },
  // Đua khủng long: phi nước đại, nhịp nhanh theo tốc độ chạy của bé
  dino: { bpm: 116, fast: 150, beat: 'pop', bass: ['G2', 'E2', 'C3', 'D3'],
    notes: 'G4:.5 B4:.5 D5:.5 G5:.5 D5:.5 B4:.5 D5 | E5:.5 G5:.5 E5:.5 B4:.5 E5 R | C5:.5 E5:.5 G5:.5 C6:.5 G5:.5 E5:.5 G5 | D5:.5 F#5:.5 A5:.5 D6:.5 A5 R | ' +
           'B5:.5 A5:.5 G5:.5 D5:.5 G5 B5 | E5:.5 F#5:.5 G5:.5 E5:.5 B4 R | C6:.5 B5:.5 A5:.5 G5:.5 E5:.5 G5:.5 C6 | D6:.5 C6:.5 A5:.5 F#5:.5 G5 R' },
  // Chém hoa quả: nhảy nhót, rộn ràng
  fruit: { bpm: 124, fast: 146, beat: 'pop', bass: ['D3', 'B2', 'G2', 'A2'],
    notes: 'D5:.5 F#5:.5 A5 F#5:.5 D5:.5 A5 | B4:.5 D5:.5 G5 D5:.5 B4:.5 G5 | G5:.5 A5:.5 B5:.5 G5:.5 E5 D5 | C#5:.5 E5:.5 A5:.5 E5:.5 A4 R | ' +
           'F#5:.5 A5:.5 D6:.5 A5:.5 F#5 D5 | G5:.5 B5:.5 D6:.5 B5:.5 G5 R | E5:.5 F#5:.5 G5:.5 B5:.5 A5:.5 G5:.5 F#5:.5 E5:.5 | D5:.5 E5:.5 F#5:.5 A5:.5 D5 R' },
  // Làm theo tư thế: chậm, êm như nhạc tập thể dục buổi sáng
  pose: { bpm: 96, fast: 112, beat: 'soft', bass: ['C3', 'G2', 'A2', 'F2'],
    notes: 'E5 G5:.5 E5:.5 C5 G4 | D5 G5:.5 D5:.5 B4 G4 | C5 E5:.5 C5:.5 A4 E5 | F5:.5 E5:.5 D5:.5 C5:.5 A4 R | ' +
           'G5 E5:.5 G5:.5 C6 G5 | B4:.5 D5:.5 G5 D5 B4 | A4:.5 C5:.5 E5 A5 E5 | F5:.5 A5:.5 G5:.5 F5:.5 E5 R' },
  // Mèo đuổi chuột: rón rén rồi rượt đuổi, tinh nghịch
  cat: { bpm: 120, fast: 144, beat: 'pop', bass: ['D3', 'Bb2', 'C3', 'A2'],
    notes: 'D5:.5 R:.5 F5:.5 R:.5 A5:.5 G5:.5 F5 | Bb4:.5 R:.5 D5:.5 R:.5 F5:.5 E5:.5 D5 | C5:.5 E5:.5 G5:.5 C6:.5 Bb5:.5 A5:.5 G5 | A4:.5 C#5:.5 E5:.5 A5:.5 G5 R | ' +
           'F5:.5 E5:.5 D5:.5 F5:.5 A5 D6 | D5:.5 F5:.5 Bb5:.5 A5:.5 G5 F5 | E5:.5 G5:.5 C6:.5 G5:.5 E5 C5 | C#5:.5 E5:.5 G5:.5 E5:.5 D5 R' },
  // Lau kính: êm, lấp lánh như hộp nhạc, hơi nhanh khi gần hết giờ
  wipe: { bpm: 100, fast: 124, beat: 'soft', bass: ['F2', 'C3', 'D3', 'Bb2'],
    notes: 'A5:.5 C6:.5 A5:.5 F5:.5 C5 F5 | G5:.5 E5:.5 C5:.5 E5:.5 G5 C6 | F5:.5 A5:.5 D6:.5 A5:.5 F5 D5 | Bb4:.5 D5:.5 F5:.5 Bb5:.5 A5 G5 | ' +
           'F5:.5 G5:.5 A5:.5 C6:.5 A5 F5 | E5:.5 G5:.5 C6:.5 G5:.5 E5 C5 | D5:.5 F5:.5 A5:.5 F5:.5 D6 A5 | G5:.5 F5:.5 E5:.5 G5:.5 F5 R' },
  // Pháo hoa: rộn ràng như ngày hội
  fireworks: { bpm: 118, fast: 132, beat: 'pop', bass: ['C3', 'G2', 'A2', 'F2'],
    notes: 'G5:.5 C6:.5 E6 D6:.5 C6:.5 G5 | E5:.5 G5:.5 B5 D6 R | A5:.5 C6:.5 E6 D6:.5 C6:.5 A5 | F5:.5 A5:.5 C6 G5 R | ' +
           'C6:.5 D6:.5 E6:.5 C6:.5 G5 E5 | D5:.5 G5:.5 B5:.5 G5:.5 D6 R | C6:.5 B5:.5 A5:.5 E5:.5 A5 C6 | F5:.5 G5:.5 A5:.5 B5:.5 C6 R' },
  // Bóng bay bồng bềnh: chậm, nhẹ như gió
  float: { bpm: 88, fast: 88, beat: 'box', bass: ['D3', 'G2', 'A2', 'D3'],
    notes: 'F#5 A5 D6:2 | B5 G5 D5:2 | C#5 E5 A5 G5 | F#5:3 R | ' +
           'A5 B5 A5 F#5 | G5 B5 D6:2 | E6 D6 C#6 A5 | D6:3 R' },
};
for (const k in TUNES) { TUNES[k].seq = parseTune(TUNES[k].notes); TUNES[k].bassF = TUNES[k].bass.map(nf); }

const BGM = {
  mode: store.get('kg_bgm', 'builtin'),   // builtin | file | off
  fileEl: null, playing: false, wanted: null, tune: null, bpm: 120, timer: null, out: null,
  play(name) {
    this.wanted = name || this.wanted;
    audioInit();
    if (this.mode === 'off' || !AC) return;
    if (this.mode === 'file' && this.fileEl) { this.fileEl.currentTime = 0; this.fileEl.play().catch(() => {}); this.playing = true; return; }
    if (AC.state !== 'running') return;            // chưa mở khoá — chạm đầu tiên sẽ gọi lại
    const t = TUNES[this.wanted] || TUNES.whack;
    if (this.playing && this.tune === t) return;
    this.stop(true);
    this.tune = t; this.bpm = t.bpm;
    if (!this.out) { this.out = AC.createGain(); this.out.connect(MASTER); }
    this.out.gain.cancelScheduledValues(AC.currentTime);
    this.out.gain.setValueAtTime(.0001, AC.currentTime);
    this.out.gain.exponentialRampToValueAtTime(.75, AC.currentTime + .6);   // vào nhạc từ từ
    this.idx = 0; this.beat = 0; this.next = this.nextBeat = AC.currentTime + .08; this.playing = true;
    this.timer = setInterval(() => this.tick(), 25);
  },
  stop(keepWanted) {
    if (this.fileEl) this.fileEl.pause();
    if (this.out && AC) { this.out.gain.cancelScheduledValues(AC.currentTime); this.out.gain.setValueAtTime(0, AC.currentTime); }
    clearInterval(this.timer); this.timer = null; this.playing = false;
    if (!keepWanted) this.wanted = null;
  },
  setMode(m) { this.mode = m; if (m !== 'file') store.set('kg_bgm', m); },
  // tốc độ nhạc theo tỉ lệ (1 = bình thường), dùng cho trò muốn nhạc bám theo bé
  setRate(f) { if (this.tune) this.bpm = this.tune.bpm * clamp(f, .8, 1.4); if (this.fileEl) this.fileEl.playbackRate = clamp(f, .8, 1.25); },
  setFast(on) { if (this.tune) this.bpm = on ? this.tune.fast : this.tune.bpm; if (this.fileEl) this.fileEl.playbackRate = on ? 1.12 : 1; },
  tick() {
    const T = this.tune, spb = 60 / this.bpm, hz = AC.currentTime + .15, o = this.out;
    while (this.next < hz) {
      const n = T.seq[this.idx], dur = n.d * spb;
      if (n.f) {
        toneAt(n.f, dur * .9, this.next, 'triangle', .11, null, o);
        toneAt(n.f * (T.beat === 'box' ? 2 : .5), dur * .7, this.next, 'sine', T.beat === 'box' ? .035 : .05, null, o);
      }
      this.next += dur; this.idx = (this.idx + 1) % T.seq.length;
    }
    while (this.nextBeat < hz) {
      const b = this.beat, root = T.bassF[Math.floor(b / 4) % T.bassF.length], t = this.nextBeat;
      if (T.beat === 'box') {
        if (b % 2 === 0) toneAt(root, spb * 1.6, t, 'sine', .12, null, o);
      } else {
        toneAt(b % 2 === 0 ? root : root * 2, spb * .45, t, 'triangle', .16, null, o);
        if (T.beat === 'pop') {
          if (b % 2 === 0) toneAt(140, .1, t, 'sine', .22, 50, o);          // trống nhẹ
          toneAt(2600, .025, t + spb / 2, 'triangle', .012, null, o);      // hi-hat rất khẽ
        }
      }
      this.nextBeat += spb; this.beat++;
    }
  }
};

// ---------- Trạng thái chung ----------
const G = { N: 1, state: 'menu', stateT: 0, t: 0, sens: .20, showCam: true,
            camTried: false, camReady: false, camMsg: '', readyHold: 0, lastCount: null,
            bgCam: store.get('kg_bg', 'cam') === 'cam' };   // nền: hình camera (mặc định) hay nền vẽ của trò
const sensLevel = () => Math.round((.41 - G.sens) / .03);
function setState(s) { G.state = s; G.stateT = 0; }
let CUR = null;   // trò đang chạy (null ở trang chủ)

// ---------- Theo dõi từng người ----------
class Tracker {
  constructor() { this.reset(); }
  reset() {
    this.lm = null; this.seen = false; this.ok = false; this.seenSince = 0; this.cx = null;
    this.baseline = null; this.rise = 0; this.torso = .25; this.armed = true;
    this.bArmed = true; this.prev = null; this.motion = 0;
    this.kneeUp = [false, false]; this.thigh = [null, null]; this.kneesVisible = false;
    this.lastY = null; this.lastT = 0; this.vy = 0; this.offT = 0; this.trunkOff = null; this.lastSeen = -9; this.okSince = null;
  }
  miss() { this.seen = false; this.ok = false; this.prev = null; this.motion *= .5; this.lastY = null; this.vy = 0; }
  update(lm) {
    const ev = { jump: false, steps: 0, bounce: false };
    const now = performance.now() / 1000;
    // mất dấu chốc lát (camera chập chờn) thì không tính lại từ đầu
    if (!this.seen && now - this.lastSeen > .4) this.seenSince = now;
    this.lm = lm; this.seen = true; this.lastSeen = now;
    this.cx = centerX(lm);
    const vis = i => (lm[i].visibility ?? 1) > .5;
    const hipsOk = vis(23) && vis(24), shOk = vis(11) && vis(12);
    this.ok = shOk && hipsOk;
    this.okSince = this.ok ? (this.okSince ?? now) : null;
    if (this.prev) {
      let s = 0, n = 0;
      for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26]) {
        if (vis(i)) { s += Math.hypot(lm[i].x - this.prev[i].x, lm[i].y - this.prev[i].y); n++; }
      }
      if (n) this.motion = this.motion * .55 + (s / n / this.torso) * .45;
    }
    this.prev = lm.map(p => ({ x: p.x, y: p.y }));
    if (!shOk) { this.seenSince = now; this.lastY = null; return ev; }
    const shY = (lm[11].y + lm[12].y) / 2;
    if (hipsOk) {
      const hipY = (lm[23].y + lm[24].y) / 2;
      this.torso = this.torso * .9 + Math.max(.05, hipY - shY) * .1;
    } else this.seenSince = now;
    // Điểm thân: giữa vai và hông (đứng sát camera mất hông thì dùng vai,
    // vẫn giữ đúng mốc nhờ nhớ khoảng lệch vai–thân lần cuối thấy hông).
    let y;
    if (hipsOk) { y = (shY + (lm[23].y + lm[24].y) / 2) / 2; this.trunkOff = y - shY; }
    else y = shY + (this.trunkOff ?? this.torso * .5);
    // vận tốc đi lên (đơn vị: chiều dài thân / giây)
    if (this.lastY !== null) {
      const dt = Math.max(.016, Math.min(.2, now - this.lastT));
      const v = (this.lastY - y) / dt / this.torso;
      this.vy = this.vy * .4 + v * .6;
    }
    this.lastY = y; this.lastT = now;
    if (this.baseline === null) this.baseline = y;
    this.rise = this.baseline - y;
    const th = this.torso * G.sens;
    // mốc đứng yên: chỉ bám nhanh khi thân đang đứng im — đang bật lên thì không
    // được kéo mốc theo, kẻo "ăn" mất độ cao của cú nhảy thấp
    const still = Math.abs(this.vy) < .35;
    if (still && Math.abs(this.rise) < this.torso * .08) this.baseline += (y - this.baseline) * .08;
    else if (this.rise < 0) this.baseline += (y - this.baseline) * (still ? .05 : .02);
    else this.baseline += (y - this.baseline) * .004;
    // Nhảy: nâng thân đủ cao, HOẶC bật lên nhanh dù chưa cao lắm (trẻ nhỏ nhảy thấp)
    const jTh = th * .7;
    if (this.armed && (this.rise > jTh || (this.rise > jTh * .45 && this.vy > .8))) { ev.jump = true; this.armed = false; this.offT = now; }
    if (!this.armed) {
      if (this.rise < jTh * .4 || this.vy < -1.0) this.armed = true;
      // thân "nổi" lâu không hạ (bé lùi ra xa camera) — đó không phải nhảy, lấy lại mốc
      else if (now - this.offT > 1.2) { this.baseline = y; this.armed = true; }
    }
    if (this.bArmed && this.rise > this.torso * .06) { ev.bounce = true; this.bArmed = false; }
    if (!this.bArmed && this.rise < this.torso * .02) this.bArmed = true;
    if (!hipsOk) return ev;
    const kTh = G.sens * 1.75;
    this.kneesVisible = vis(25) && vis(26);
    [[0, 25, 23], [1, 26, 24]].forEach(([k, ki, hi]) => {
      if (!vis(ki)) return;
      const d = lm[ki].y - lm[hi].y;
      if (this.thigh[k] === null) this.thigh[k] = Math.max(d, this.torso * .5);
      const lift = 1 - d / Math.max(.02, this.thigh[k]);
      if (d > this.thigh[k]) this.thigh[k] += (d - this.thigh[k]) * .2;
      else if (lift < .12) this.thigh[k] += (d - this.thigh[k]) * .02;
      if (!this.kneeUp[k] && lift > kTh) { this.kneeUp[k] = true; ev.steps++; }
      else if (this.kneeUp[k] && lift < kTh * .45) this.kneeUp[k] = false;
    });
    return ev;
  }
  seenFor() {
    const now = performance.now() / 1000;
    // vẫn tính là "đang thấy" nếu vừa mất dấu chưa tới 0,4 giây (camera chập chờn)
    const recent = (this.seen && this.ok) || (now - this.lastSeen < .4 && this.okSince !== null);
    return recent ? now - this.seenSince : 0;
  }
}
const TR = [new Tracker(), new Tracker(), new Tracker()];
// tâm thân người theo trục ngang, đã lật gương (0 = mép trái màn hình)
function centerX(lm) { return 1 - (lm[11].x + lm[12].x + lm[23].x + lm[24].x) / 4; }

// ---------- Camera + MediaPipe ----------
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const GESTURE_MODEL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task';
let landmarker = null, gestureRec = null, lastVT = -1, allPoses = [], handsSeen = [], gFrame = 0;
let camPromise = null;
function initCam() {
  if (camPromise) return camPromise;
  G.camTried = true;
  camPromise = (async () => {
    const st = $('status') || { textContent: '' };
    if (new URLSearchParams(location.search).has('nocam') || !navigator.mediaDevices) {
      G.camMsg = 'Không có camera – đang chơi bằng chuột/bàn phím'; st.textContent = G.camMsg; return;
    }
    try {
      st.textContent = 'Đang bật camera…';
      // Xin khung 16:9 cho khớp màn hình, và KHÔNG để trình duyệt tự cắt khung
      // gốc của camera (resizeMode none) — giữ trọn góc nhìn của camera.
      const stream = await navigator.mediaDevices.getUserMedia({ video: {
        width: { ideal: 1280 }, height: { ideal: 720 }, aspectRatio: { ideal: 16 / 9 },
        resizeMode: { ideal: 'none' }, facingMode: 'user' }, audio: false });
      video.srcObject = stream; await video.play();
      st.textContent = 'Đang tải mô hình nhận diện (lần đầu hơi lâu)…';
      const V = await import(MP + '/vision_bundle.mjs');
      const fs = await V.FilesetResolver.forVisionTasks(MP + '/wasm');
      const opt = d => ({ baseOptions: { modelAssetPath: MODEL, delegate: d }, runningMode: 'VIDEO', numPoses: MAXP,
                          minPoseDetectionConfidence: .5, minPosePresenceConfidence: .5, minTrackingConfidence: .5 });
      try { landmarker = await V.PoseLandmarker.createFromOptions(fs, opt('GPU')); }
      catch (e) { landmarker = await V.PoseLandmarker.createFromOptions(fs, opt('CPU')); }
      G.camReady = true; st.textContent = '';
      // Nhận cử chỉ tay (nắm tay = bấm) — tải sau, hỏng thì vẫn chọn được bằng cách giữ tay yên
      const gopt = d => ({ baseOptions: { modelAssetPath: GESTURE_MODEL, delegate: d }, runningMode: 'VIDEO', numHands: 2,
                           minHandDetectionConfidence: .4, minHandPresenceConfidence: .4, minTrackingConfidence: .4 });
      try { gestureRec = await V.GestureRecognizer.createFromOptions(fs, gopt('GPU')); }
      catch (e) { try { gestureRec = await V.GestureRecognizer.createFromOptions(fs, gopt('CPU')); } catch (e2) { console.warn('Không tải được nhận cử chỉ tay', e2); } }
    } catch (e) {
      console.error(e);
      G.camMsg = G.camReady ? '' : 'Không bật được camera hoặc không tải được mô hình – đang chơi bằng chuột/bàn phím';
      st.textContent = G.camMsg;
    }
  })();
  return camPromise;
}

function detect() {
  if (!landmarker || video.readyState < 2 || video.currentTime === lastVT) return;
  lastVT = video.currentTime;
  const ts = performance.now();
  let res; try { res = landmarker.detectForVideo(video, ts); } catch (e) { return; }
  allPoses = (res && res.landmarks) || [];
  // Cử chỉ tay chỉ cần khi đang ở menu — cách 1 khung chạy 1 lần cho nhẹ máy
  if (gestureRec && HandNav.active() && (gFrame++ & 1) === 0) {
    try {
      const g = gestureRec.recognizeForVideo(video, ts + .5);
      handsSeen = (g.landmarks || []).map((lm, k) => {
        const top = (g.gestures[k] || [])[0];
        return { x: 1 - lm[0].x, y: lm[0].y, cx: 1 - lm[9].x, cy: lm[9].y, fist: !!top && top.categoryName === 'Closed_Fist' && top.score > .55 };
      });
    } catch (e) { handsSeen = []; }
  } else if (!HandNav.active()) handsSeen = [];
  if (CUR) assignPlayers();
}

// ---------- Lớp chuyển động: so sánh 2 khung hình liên tiếp ----------
// Không cần mô hình: chỉ hỏi "chỗ nào trên hình vừa thay đổi". Nhanh, không
// trễ, quơ tay / đầu / chân / vạt áo đều tính — bù cho lúc bộ xương mất dấu
// (bé nhỏ quơ nhanh, hình nhoè). Trò bật bằng useMotion: true.
// Ngưỡng tự chỉnh theo độ nhiễu của camera (phòng tối, camera rẻ thì tự nâng),
// và trừ đi phần sáng/tối chung cả khung (camera tự chỉnh phơi sáng).
// Lưới đã lật gương, trải trọn màn hình như hình camera (khớp camToScreen).
const Motion = {
  W: 160, H: 90, FPS: 20,
  cv: null, cx: null, gray: null, prev: null, mask: null, energy: null, raw: null, hist: null,
  thr: 18, level: 0, ready: false, lastT: 0, frames: 0,
  init() {
    this.cv = document.createElement('canvas'); this.cv.width = this.W; this.cv.height = this.H;
    this.cx = this.cv.getContext('2d', { willReadFrequently: true });
    const n = this.W * this.H;
    this.gray = new Float32Array(n); this.prev = new Float32Array(n); this.raw = new Float32Array(n);
    this.mask = new Uint8Array(n); this.energy = new Float32Array(n); this.hist = new Uint32Array(64);
  },
  reset() { if (this.energy) { this.energy.fill(0); this.mask.fill(0); } this.ready = false; this.frames = 0; this.level = 0; },
  update(now) {
    if (!G.camReady || video.readyState < 2 || now - this.lastT < 1000 / this.FPS) return;
    const dt = this.lastT ? Math.min(.2, (now - this.lastT) / 1000) : .05; this.lastT = now;
    if (!this.cv) this.init();
    const w = this.W, h = this.H, n = w * h, cx = this.cx;
    cx.save(); cx.translate(w, 0); cx.scale(-1, 1); cx.drawImage(video, 0, 0, w, h); cx.restore();
    const d = cx.getImageData(0, 0, w, h).data, g = this.gray, p = this.prev, raw = this.raw;
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = d[j] * .3 + d[j + 1] * .59 + d[j + 2] * .11;
    if (this.frames++ === 0) { p.set(g); return; }
    let shift = 0;
    for (let i = 0; i < n; i++) shift += g[i] - p[i];
    shift /= n;
    const hist = this.hist; hist.fill(0);
    for (let i = 0; i < n; i++) { const v = Math.abs(g[i] - p[i] - shift); raw[i] = v; hist[Math.min(63, v >> 1)]++; }
    // độ nhiễu = trung vị độ lệch (đa số điểm ảnh đứng yên) -> ngưỡng
    let acc = 0, med = 0;
    for (let b = 0; b < 64; b++) { acc += hist[b]; if (acc >= n / 2) { med = b * 2 + 1; break; } }
    this.thr += (clamp(med * 3.5 + 10, 14, 50) - this.thr) * .05;
    const thr = this.thr * clamp(G.sens / .20, .5, 1.8), m = this.mask, e = this.energy;
    // điểm lẻ loi (nhiễu) bỏ đi: phải có ít nhất 1 điểm kề cũng động
    let on = 0;
    const decay = Math.pow(.02, dt);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = 0;
      if (raw[i] > thr) {
        const nb = (x > 0 && raw[i - 1] > thr) + (x < w - 1 && raw[i + 1] > thr) + (y > 0 && raw[i - w] > thr) + (y < h - 1 && raw[i + w] > thr);
        v = nb >= 1 ? 1 : 0;
      }
      m[i] = v; on += v;
      e[i] = v ? 1 : e[i] * decay;
    }
    this.level = this.level * .7 + (on / n) * .3;
    this.prev = g; this.gray = p;               // đổi vai 2 bộ đệm
    this.ready = true;
  },
  // toạ độ màn hình -> độ động (0..1, mờ dần trong ~¼ giây)
  at(x, y) {
    if (!this.ready) return 0;
    const mx = clamp(Math.floor(x / W * this.W), 0, this.W - 1), my = clamp(Math.floor(y / H * this.H), 0, this.H - 1);
    return this.energy[my * this.W + mx];
  },
  // trung bình độ động trong hình tròn (toạ độ màn hình)
  inCircle(x, y, r) {
    if (!this.ready) return 0;
    const sx = this.W / W, sy = this.H / H, cx0 = x * sx, cy0 = y * sy, rx = Math.max(1, r * sx), ry = Math.max(1, r * sy);
    let s = 0, c = 0;
    for (let my = Math.max(0, Math.floor(cy0 - ry)); my <= Math.min(this.H - 1, Math.ceil(cy0 + ry)); my++)
      for (let mx = Math.max(0, Math.floor(cx0 - rx)); mx <= Math.min(this.W - 1, Math.ceil(cx0 + rx)); mx++) {
        const dx = (mx + .5 - cx0) / rx, dy = (my + .5 - cy0) / ry;
        if (dx * dx + dy * dy > 1) continue;
        s += this.energy[my * this.W + mx]; c++;
      }
    return c ? s / c : 0;
  },
  // tâm của vùng đang động trong hình tròn (toạ độ màn hình) + lượng động (0..1)
  centroid(x, y, r) {
    if (!this.ready) return null;
    const sx = this.W / W, sy = this.H / H, cx0 = x * sx, cy0 = y * sy, rx = Math.max(1, r * sx), ry = Math.max(1, r * sy);
    let s = 0, c = 0, ax = 0, ay = 0;
    for (let my = Math.max(0, Math.floor(cy0 - ry)); my <= Math.min(this.H - 1, Math.ceil(cy0 + ry)); my++)
      for (let mx = Math.max(0, Math.floor(cx0 - rx)); mx <= Math.min(this.W - 1, Math.ceil(cx0 + rx)); mx++) {
        const dx = (mx + .5 - cx0) / rx, dy = (my + .5 - cy0) / ry;
        if (dx * dx + dy * dy > 1) continue;
        c++;
        const v = this.energy[my * this.W + mx];
        if (v < .3) continue;
        s += v; ax += (mx + .5) * v; ay += (my + .5) * v;
      }
    if (!s) return { x, y, amt: 0 };
    return { x: ax / s / sx, y: ay / s / sy, amt: s / c };
  },
  // chấm sáng ở chỗ đang động — cho bé thấy ngay "camera thấy con"
  drawDots(x, y, w, h, c = ctx) {
    if (!this.ready) return;
    const st = 4, r = w / this.W * st * .4;
    c.save();
    for (let my = st / 2; my < this.H; my += st) for (let mx = st / 2; mx < this.W; mx += st) {
      const v = this.energy[my * this.W + mx];
      if (v < .25) continue;
      c.globalAlpha = v * .85;
      c.fillStyle = `hsl(${(mx * 3 + my * 2 + G.t * 90) % 360},90%,60%)`;
      c.beginPath(); c.arc(x + (mx + .5) / this.W * w, y + (my + .5) / this.H * h, r * (.6 + v * .6), 0, 7); c.fill();
    }
    c.restore();
  }
};

function assignPlayers() {
  const N = G.N, best = new Array(N).fill(null);
  if (CUR.freeRoam) {
    // Trò chạy khắp màn hình (dung nham): bám theo người gần vị trí cũ nhất
    const ps = allPoses.map(lm => ({ lm, cx: centerX(lm) })), used = new Set();
    for (let i = 0; i < N; i++) {
      if (!TR[i].seen || TR[i].cx === null) continue;
      let bj = -1, bd = .35;
      ps.forEach((p, j) => { const d = Math.abs(p.cx - TR[i].cx); if (!used.has(j) && d < bd) { bd = d; bj = j; } });
      if (bj >= 0) { best[i] = ps[bj]; used.add(bj); }
    }
    const rest = ps.filter((p, j) => !used.has(j)).sort((a, b) => a.cx - b.cx);
    for (let i = 0; i < N; i++) if (!best[i] && rest.length) best[i] = rest.shift();
  } else {
    // Mỗi bé một ô: trái/phải
    for (const lm of allPoses) {
      const cx = centerX(lm);
      const z = clamp(Math.floor(cx * N), 0, N - 1);
      const d = Math.abs(cx - (z + .5) / N);
      if (!best[z] || d < best[z].d) best[z] = { lm, d };
    }
  }
  for (let i = 0; i < N; i++) {
    if (!best[i]) { TR[i].miss(); continue; }
    const ev = TR[i].update(best[i].lm);
    if (G.state === 'play') {
      if (ev.jump && CUR.onJump) CUR.onJump(i);
      if (CUR.onStep) {
        if (ev.steps) CUR.onStep(i, ev.steps);
        else if (ev.bounce && !TR[i].kneesVisible) CUR.onStep(i, 1);
      }
    }
  }
}

// ---------- Điều khiển menu bằng tay ----------
// Con trỏ = cổ tay đang giơ cao nhất (từ dáng người, bắt được cả khi đứng xa).
// Bấm = nắm tay ✊ (nhận cử chỉ). Camera xa quá không thấy rõ bàn tay thì
// giữ yên tay trên nút DWELL giây cũng bấm được.
const HandNav = {
  enabled: true, x: 0, y: 0, has: false, fist: false, fistFrames: 0, latched: false,
  hoverEl: null, hoverT: 0, lockEl: null, flash: 0, lostT: 0, DWELL: 2.0,
  active() { return this.enabled && G.camReady && (!CUR || G.state === 'menu' || G.state === 'end'); },
  // Bé đang điều khiển: giữ cố định (theo vị trí thân + tay nào) cho tới khi
  // bé đó hạ tay xuống một lúc — tay người khác giơ lên không cướp được con trỏ.
  ctrl: null, ctrlLm: null,
  raisedHands(lm) {
    const vis = k => (lm[k].visibility ?? 1) > .35;
    if (!vis(11) || !vis(12)) return null;
    const sx = 1 - (lm[11].x + lm[12].x) / 2, sy = (lm[11].y + lm[12].y) / 2;
    const T = Math.max(.08, Math.abs(((lm[23].y + lm[24].y) / 2) - sy));
    const hipY = sy + T, hands = [];
    for (const [wr, ix] of [[15, 19], [16, 20]]) {
      if (!vis(wr)) continue;
      const f = vis(ix) ? { x: (lm[wr].x + lm[ix].x) / 2, y: (lm[wr].y + lm[ix].y) / 2 } : lm[wr];
      if (f.y > hipY - T * .15) continue;                       // tay đang buông thõng — bỏ qua
      hands.push({ wr, x: f.x, y: f.y, raw: lm[wr], h: (sy - f.y) / T });
    }
    return { sx, sy, T, size: T, hands };
  },
  toPick(b, w) {
    // quy đổi theo tầm với của tay: cả màn hình nằm gọn trong vòng tay bé
    const nx = clamp(((1 - w.x) - (b.sx - 1.5 * b.T)) / (3.0 * b.T), 0, 1);
    const ny = clamp((w.y - (b.sy - 1.3 * b.T)) / (2.2 * b.T), 0, 1);
    return { nx, ny, ix: 1 - w.raw.x, iy: w.raw.y };
  },
  pickHand() {
    const bodies = [];
    for (const lm of allPoses) { const b = this.raisedHands(lm); if (b) { b.lm = lm; bodies.push(b); } }
    const c = this.ctrl;
    if (c && c.kind === 'pose') {
      // tìm lại đúng bé cũ (thân gần chỗ cũ nhất)
      let me = null, bd = .18;
      for (const b of bodies) { const d = Math.abs(b.sx - c.sx); if (d < bd) { bd = d; me = b; } }
      if (me) {
        c.sx = me.sx; this.ctrlLm = me.lm;
        const w = me.hands.find(h => h.wr === c.wr) || me.hands[0];   // cùng bé đổi tay thì vẫn được
        if (w) { c.wr = w.wr; c.lost = 0; return this.toPick(me, w); }
      } else this.ctrlLm = null;
      return null;                         // chờ bé đó giơ tay lại (update() sẽ nhả khoá sau một lúc)
    }
    if (c && c.kind === 'hand') {
      let h = null, bd = .2;
      for (const x of handsSeen) { const d = Math.hypot(x.cx - c.x, x.cy - c.y); if (d < bd) { bd = d; h = x; } }
      if (h) { c.x = h.cx; c.y = h.cy; c.lost = 0; return { nx: clamp((h.cx - .15) / .7, 0, 1), ny: clamp((h.cy - .1) / .7, 0, 1), ix: h.x, iy: h.y, fist: h.fist }; }
      return null;
    }
    // Chưa ai điều khiển: chọn bàn tay giơ cao nhất (so với vai của chính bé đó)
    let best = null;
    for (const b of bodies) for (const w of b.hands) if (!best || w.h > best.w.h) best = { b, w };
    if (best) {
      this.ctrl = { kind: 'pose', sx: best.b.sx, wr: best.w.wr, lost: 0 };
      this.ctrlLm = best.b.lm;
      return this.toPick(best.b, best.w);
    }
    // Không thấy dáng người (ngồi sát camera) — dùng thẳng bàn tay nhận được
    if (!bodies.length && handsSeen.length) {
      const h = handsSeen.reduce((a, b) => (b.cy < a.cy ? b : a));
      this.ctrl = { kind: 'hand', x: h.cx, y: h.cy, lost: 0 }; this.ctrlLm = null;
      return { nx: clamp((h.cx - .15) / .7, 0, 1), ny: clamp((h.cy - .1) / .7, 0, 1), ix: h.x, iy: h.y, fist: h.fist };
    }
    return null;
  },
  update(dt) {
    this.flash = Math.max(0, this.flash - dt);
    if (!this.active()) { this.has = false; this.ctrl = null; this.ctrlLm = null; this.setHover(null); return; }
    const p = this.pickHand();
    if (!p) {
      this.lostT += dt;
      if (this.lostT > .4) { this.has = false; this.setHover(null); }
      // bé điều khiển hạ tay / ra khỏi khung đủ lâu thì nhường cho bé khác
      if (this.lostT > 1.0) { this.ctrl = null; this.ctrlLm = null; }
      return;
    }
    this.lostT = 0;
    const tx = p.nx * W, ty = p.ny * H;
    if (!this.has) { this.x = tx; this.y = ty; }
    this.x += (tx - this.x) * .45; this.y += (ty - this.y) * .45;
    this.has = true;
    // nắm tay: lấy bàn tay nhận được gần cổ tay đang làm con trỏ nhất
    let fist = !!p.fist;
    if (p.fist === undefined && handsSeen.length) {
      let bd = .14;
      for (const h of handsSeen) { const d = Math.hypot(h.x - p.ix, h.y - p.iy); if (d < bd) { bd = d; fist = h.fist; } }
    }
    this.fistFrames = fist ? this.fistFrames + 1 : 0;
    this.fist = this.fistFrames >= 2;
    // phần tử dưới con trỏ
    const el = this.elementAt(this.x, this.y);
    this.setHover(el);
    if (!this.fist) this.latched = false;
    if (el && this.fist && !this.latched) { this.latched = true; this.press(el); return; }
    if (el && el !== this.lockEl) {
      this.hoverT += dt;
      if (this.hoverT >= this.DWELL) this.press(el);
    }
  },
  elementAt(x, y) {
    const e = document.elementFromPoint(x, y);
    const el = e && e.closest('button, a[href], [data-hand]');
    if (!el || el.disabled || el.offsetParent === null) return null;
    return el;
  },
  setHover(el) {
    if (el === this.hoverEl) return;
    if (this.hoverEl) this.hoverEl.classList.remove('hand-hover');
    this.hoverEl = el; this.hoverT = 0;
    if (el !== this.lockEl) this.lockEl = null;
    if (el) { el.classList.add('hand-hover'); SFX.hover(); }
  },
  press(el) {
    this.lockEl = el; this.hoverT = 0; this.flash = .35;
    SFX.click();
    el.click();
  },
  draw() {
    hctx.clearRect(0, 0, W, H);
    if (!this.active()) return;
    if (this.ctrlLm) this.drawCtrl(this.ctrlLm);
    if (!this.has) return;
    const r = Math.min(W, H) * .045, x = this.x, y = this.y;
    // vòng đếm giữ yên
    if (this.hoverEl && this.hoverEl !== this.lockEl && this.hoverT > .15) {
      hctx.strokeStyle = '#ff8a3d'; hctx.lineWidth = r * .22; hctx.lineCap = 'round';
      hctx.beginPath(); hctx.arc(x, y, r * 1.35, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, this.hoverT / this.DWELL)); hctx.stroke();
    }
    hctx.fillStyle = this.flash > 0 ? 'rgba(255,235,59,.95)' : 'rgba(255,255,255,.85)';
    hctx.strokeStyle = '#ff8a3d'; hctx.lineWidth = r * .14;
    hctx.beginPath(); hctx.arc(x, y, r, 0, 7); hctx.fill(); hctx.stroke();
    hctx.font = emojiFont(r * 1.2); hctx.textAlign = 'center'; hctx.textBaseline = 'middle';
    hctx.fillText(this.fist ? '✊' : '✋', x, y + r * .05);
  },
  // Viền mờ quanh bé đang điều khiển (vẽ đúng chỗ bé đứng trong khung camera)
  drawCtrl(lm) {
    const c = hctx, lw = H * .035;
    c.save();
    c.globalAlpha = this.has ? .3 : .15;
    drawSkel(lm, camToScreen, '#ffffff', lw, c);
    c.globalAlpha = this.has ? .55 : .25;
    drawSkel(lm, camToScreen, '#ffeb3b', lw * .3, c);
    c.restore();
    if (!this.has) return;
    const [hx, hy] = camToScreen(lm[0]);
    c.save(); c.globalAlpha = .85;
    c.font = `800 ${H * .028}px system-ui,sans-serif`; c.textAlign = 'center'; c.textBaseline = 'bottom';
    c.lineWidth = H * .006; c.strokeStyle = '#fff'; c.fillStyle = '#e65100';
    const ty = Math.max(H * .04, hy - H * .07);
    c.strokeText('✋ Bạn này đang chọn', hx, ty); c.fillText('✋ Bạn này đang chọn', hx, ty);
    c.restore();
  }
};

// ---------- Vẽ chung ----------
const BONES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[0,11],[0,12]];
function drawSkel(lm, map, color, lw, c = ctx) {
  c.strokeStyle = color; c.lineWidth = lw; c.lineCap = 'round';
  c.beginPath();
  for (const [a, b] of BONES) {
    if ((lm[a].visibility ?? 1) < .4 || (lm[b].visibility ?? 1) < .4) continue;
    const [x1, y1] = map(lm[a]), [x2, y2] = map(lm[b]);
    c.moveTo(x1, y1); c.lineTo(x2, y2);
  }
  c.stroke();
  const [hx, hy] = map(lm[0]);
  c.fillStyle = color; c.beginPath(); c.arc(hx, hy, lw * 2.2, 0, 7); c.fill();
}
function trackerIndexOf(lm) { for (let i = 0; i < G.N; i++) if (TR[i].seen && TR[i].lm === lm) return i; return -1; }

// camera thu nhỏ, đã lật gương, có chia ô (zones=false: không chia ô)
function drawCam(x, y, w, big = false, zones = true, c = ctx) {
  const h = w / camAspect();
  c.save();
  c.fillStyle = 'rgba(0,0,0,.45)'; c.fillRect(x - 4, y - 4, w + 8, h + 8);
  c.beginPath(); c.rect(x, y, w, h); c.clip();
  if (G.camReady && video.readyState >= 2) {
    c.save(); c.translate(x + w, y); c.scale(-1, 1); c.drawImage(video, 0, 0, w, h); c.restore();
  } else { c.fillStyle = '#333'; c.fillRect(x, y, w, h); }
  if (zones && CUR) {
    const N = G.N, zw = w / N;
    for (let i = 0; i < N; i++) {
      c.fillStyle = COLORS[i] + '22'; c.fillRect(x + i * zw, y, zw, h);
      c.strokeStyle = COLORS[i]; c.lineWidth = big ? 6 : 3;
      c.strokeRect(x + i * zw + 2, y + 2, zw - 4, h - 4);
      c.fillStyle = COLORS[i]; c.font = `bold ${big ? h * .07 : h * .13}px system-ui,sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'top';
      c.fillText(PNAME[i], x + (i + .5) * zw, y + 6);
    }
  }
  const map = p => [x + (1 - p.x) * w, y + p.y * h];
  for (const lm of allPoses) {
    const i = CUR ? trackerIndexOf(lm) : -1;
    if (lm === HandNav.ctrlLm && HandNav.active()) {
      c.save(); c.globalAlpha = .45; drawSkel(lm, map, '#ffeb3b', big ? 14 : 8, c); c.restore();
    }
    drawSkel(lm, map, i >= 0 && !CUR.teamPlay ? COLORS[i] : '#ffb74d', big ? 5 : 2.5, c);
  }
  c.restore();
}
function defaultCamRect() { const w = H * .16; return { x: W - w - H * .02, y: H * .012, w }; }

// ---------- Nền bằng hình camera ----------
// Đang dùng nền camera? (chọn ở menu, và camera phải đang chạy)
const useCamBG = () => G.bgCam && G.camReady && video.readyState >= 2;
// Video trải trọn màn hình, KHÔNG cắt phần nào của khung camera (lật gương).
// Camera 16:9 trên màn 16:9 thì đúng tỉ lệ; camera khác tỉ lệ thì giãn nhẹ
// thay vì cắt — để tay giơ cao hay chân vẫn nằm trong khung chơi.
function camCover() { return { dw: W, dh: H, ox: 0, oy: 0 }; }
// tỉ lệ khung camera (rộng/cao) — để vẽ ô xem trước đúng hình
const camAspect = () => (video.videoWidth && video.videoHeight) ? video.videoWidth / video.videoHeight : 16 / 9;
// Điểm mốc MediaPipe -> toạ độ màn hình, khớp đúng với hình camera đang vẽ
function camToScreen(p) { const c = camCover(); return [c.ox + (1 - p.x) * c.dw, c.oy + p.y * c.dh]; }
function drawCamBG(dim = .12) {
  const c = camCover();
  ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(video, c.ox, c.oy, c.dw, c.dh); ctx.restore();
  if (dim) { ctx.fillStyle = `rgba(0,0,0,${dim})`; ctx.fillRect(0, 0, W, H); }
}

// ---------- Hiệu ứng ----------
let PARTS = [], TEXTS = [];
function burst(x, y, n = 14, colors = ['#ff5252', '#ffd740', '#69f0ae', '#40c4ff', '#ff80ab'], power = 1) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.28, v = H * rand(.2, .6) * power;
    PARTS.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - H * .3, r: H * rand(.005, .012), life: rand(.6, 1.1), c: colors[i % colors.length] });
  }
}
function floatText(x, y, txt, color = '#ff6f00', size = .06) { TEXTS.push({ x, y, txt, color, size, life: 1 }); }
function drawFX(dt) {
  for (const p of PARTS) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += H * 1.2 * dt; p.life -= dt;
    ctx.globalAlpha = clamp(p.life, 0, 1); ctx.fillStyle = p.c;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
  }
  PARTS = PARTS.filter(p => p.life > 0);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const t of TEXTS) {
    t.y -= H * .12 * dt; t.life -= dt;
    ctx.globalAlpha = clamp(t.life * 1.5, 0, 1);
    ctx.font = `900 ${H * t.size}px system-ui,sans-serif`;
    ctx.lineWidth = H * .008; ctx.strokeStyle = '#fff'; ctx.fillStyle = t.color;
    ctx.strokeText(t.txt, t.x, t.y); ctx.fillText(t.txt, t.x, t.y);
  }
  TEXTS = TEXTS.filter(t => t.life > 0);
  ctx.globalAlpha = 1;
}
function outlined(txt, x, y, size, fill, stroke = '#fff', align = 'center', base = 'middle', weight = 900) {
  ctx.font = `${weight} ${size}px system-ui,sans-serif`; ctx.textAlign = align; ctx.textBaseline = base;
  ctx.lineWidth = size * .14; ctx.strokeStyle = stroke; ctx.lineJoin = 'round';
  ctx.strokeText(txt, x, y); ctx.fillStyle = fill; ctx.fillText(txt, x, y);
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
// Emoji vẽ sẵn thành ảnh (vẽ lại nhanh hơn fillText nhiều) và có viền trắng +
// bóng đổ nhẹ để nổi rõ trên nền camera. Mỗi emoji một ảnh, phóng to/nhỏ khi vẽ.
const EMO = new Map(), EMO_BASE = 160;
function emojiSprite(e) {
  let c = EMO.get(e);
  if (c) return c;
  const S = EMO_BASE, pad = Math.ceil(S * .16), d = S + pad * 2, k = 2;
  c = document.createElement('canvas'); c.width = c.height = d * k; c.size = d;
  const x = c.getContext('2d'); x.scale(k, k);
  x.font = emojiFont(S * .82); x.textAlign = 'center'; x.textBaseline = 'middle';
  const cx = d / 2, cy = d / 2 + S * .04;
  x.shadowColor = 'rgba(0,0,0,.45)'; x.shadowBlur = S * .07; x.shadowOffsetY = S * .04;
  x.fillText(e, cx, cy);
  x.shadowBlur = 0; x.shadowColor = '#fff';
  const o = S * .045;
  for (let a = 0; a < 12; a++) { x.shadowOffsetX = Math.cos(a / 12 * 6.283) * o * k; x.shadowOffsetY = Math.sin(a / 12 * 6.283) * o * k; x.fillText(e, cx, cy); }
  x.shadowColor = 'transparent'; x.shadowOffsetX = x.shadowOffsetY = 0;
  x.fillText(e, cx, cy);
  EMO.set(e, c);
  return c;
}
// size ≈ cỡ chữ đang dùng với emojiFont(size); vẽ giữa tâm (x, y)
function drawEmoji(e, x, y, size, rot = 0, c = ctx) {
  const sp = emojiSprite(e), w = sp.size * size / (EMO_BASE * .82);
  if (rot) { c.save(); c.translate(x, y); c.rotate(rot); c.drawImage(sp, -w / 2, -w / 2, w, w); c.restore(); }
  else c.drawImage(sp, x - w / 2, y - w / 2, w, w);
}
function emojiFont(px) { return `${px}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; }

// ---------- Màn chờ & đếm ngược ----------
function updateReady(dt) {
  const all = TR.slice(0, G.N).every(t => t.seenFor() > .5) && (!CUR.readyOk || CUR.readyOk());
  G.readyHold = all ? G.readyHold + dt : 0;
  if (G.readyHold > (CUR.readyHold || 1.2)) { setState('countdown'); G.lastCount = null; }
}
function drawReady() {
  ctx.fillStyle = 'rgba(10,20,40,.75)'; ctx.fillRect(0, 0, W, H);
  const w = Math.min(W * .72, H * .72 * camAspect()), h = w / camAspect(), x = (W - w) / 2, y = H * .14;
  const msg = CUR.readyMsg ? CUR.readyMsg() : G.N === 1 ? 'Đứng vào giữa khung hình nhé!' : CUR.freeRoam ? (G.N === 3 ? 'Ba' : 'Hai') + ' bé cùng đứng vào khung hình nhé!' : 'Mỗi bé đứng vào 1 ô màu của mình!';
  outlined(msg, W / 2, H * .07, H * .055, '#ffeb3b', '#000');
  drawCam(x, y, w, true, !CUR.freeRoam);
  if (CUR.useMotion) Motion.drawDots(x, y, w, h);
  if (CUR.freeRoam) {
    // chơi chung một khung (không chia ô): chỉ báo đã thấy mấy bé
    const n = TR.slice(0, G.N).filter(t => t.seenFor() > .5).length;
    outlined(`${n === G.N ? '✅' : '⏳'} Đã thấy ${n}/${G.N} bé`, x + w / 2, y + h * .9, h * .07, '#fff', '#000');
  } else {
    const zw = w / G.N;
    for (let i = 0; i < G.N; i++) {
      const okp = TR[i].seenFor() > .5;
      ctx.font = emojiFont(h * .12); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(okp ? '✅' : '⏳', x + (i + .5) * zw, y + h * .85);
    }
  }
  if (CUR.drawReadyExtra) CUR.drawReadyExtra(x, y, w, h);
  outlined(CUR.readyHint ? CUR.readyHint() : 'Thấy đủ người sẽ tự bắt đầu · Enter để bắt đầu luôn', W / 2, y + h + H * .045, H * .03, '#fff', '#000', 'center', 'middle', 700);
}
function updateCountdown() {
  const n = 3 - Math.floor(G.stateT);
  if (n !== G.lastCount) {
    G.lastCount = n;
    if (n > 0) SFX.beep();
    else { SFX.go(); setState('play'); BGM.play(CUR.tune || 'whack'); CUR.start && CUR.start(); }
  }
}
function drawCountdown() {
  const n = 3 - Math.floor(G.stateT), f = G.stateT % 1;
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(0, 0, W, H);
  outlined(n > 0 ? String(n) : 'BẮT ĐẦU!', W / 2, H / 2, H * (.3 - f * .08), '#ff8a3d', '#fff');
}

// ---------- Menu / kết thúc ----------
function buildOverlays(game) {
  const menu = document.createElement('div');
  menu.id = 'menu'; menu.className = 'ov';
  menu.innerHTML = `
    <a class="btn home" href="../">🏠 Trang chủ</a>
    <h1 id="mTitle"></h1>
    <p id="mDesc"></p>
    <div class="lbl">Số người chơi</div>
    <div class="row" id="pcRow">
      <button class="btn" data-n="1">🧒 1 người</button>
      <button class="btn" data-n="2">🧒🧒 2 người</button>
      <button class="btn" data-n="3">🧒🧒🧒 3 người</button>
    </div>
    <div class="lbl">Nhạc nền</div>
    <div class="row" id="bgmRow">
      <button class="btn" data-b="builtin">🎵 Nhạc vui</button>
      <button class="btn" data-b="file" id="bgmFileBtn">📁 Nhạc của mình…</button>
      <button class="btn" data-b="off">🔇 Tắt nhạc</button>
    </div>
    <input type="file" id="bgmFile" accept="audio/*" style="display:none">
    <div class="lbl">Hình nền</div>
    <div class="row" id="bgRow">
      <button class="btn" data-bg="cam">📷 Hình camera</button>
      <button class="btn" data-bg="game">🎨 Nền trò chơi</button>
    </div>
    <div id="mExtra"></div>
    <button class="btn go" id="go">Bắt đầu ▶</button>
    <div id="status"></div>
    <p class="handhint" id="handHint"></p>
    <p class="keys" id="mKeys"></p>`;
  const end = document.createElement('div');
  end.id = 'end'; end.className = 'ov hidden';
  end.innerHTML = `
    <h1 id="eTitle"></h1>
    <div id="eBody" class="rank"></div>
    <div class="row">
      <button class="btn go" id="again">Chơi lại ↻</button>
      <button class="btn" id="back">Đổi số người</button>
      <a class="btn" href="../">🏠 Trang chủ</a>
    </div>
    <p class="handhint">✊ Nắm tay để chọn · Enter = chơi lại · Esc = về menu</p>`;
  document.body.append(menu, end);
}
function selectN(n) {
  G.N = clamp(n, 1, gameMaxP());
  document.querySelectorAll('#pcRow .btn').forEach(b => b.classList.toggle('sel', +b.dataset.n === G.N));
  if (n <= gameMaxP()) store.set('kg_players', G.N);
  if (G.state === 'menu') CUR.reset(G.N);
}
function fullscreen() { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {}); }
async function startGame() {
  audioInit(); fullscreen();
  $('end').classList.add('hidden');
  $('go').disabled = true;
  await initCam();
  $('go').disabled = false;
  $('menu').classList.add('hidden');
  TR.forEach(t => t.reset());
  PARTS = []; TEXTS = []; G.readyHold = 0; G.lastCount = null; Motion.reset();
  CUR.reset(G.N);
  BGM.stop();
  setState(G.camReady ? 'ready' : 'countdown');
}
function toMenu() {
  CUR.stop && CUR.stop();
  BGM.stop();
  setState('menu');
  $('end').classList.add('hidden'); $('menu').classList.remove('hidden');
  CUR.reset(G.N);
}
const MEDALS = ['🥇', '🥈', '🥉'];
// rows: [{i, text}] đã sắp xếp
function endGame(title, rows, sub = '') {
  CUR.stop && CUR.stop();
  BGM.stop();
  setState('end'); SFX.win();
  for (let k = 0; k < 6; k++) burst(rand(W * .1, W * .9), rand(H * .1, H * .4), 20, undefined, 1.3);
  $('eTitle').textContent = title;
  $('eBody').innerHTML = rows.map((r, k) =>
    r.team ? `<div>${r.text}</div>` :             // điểm chung cả đội: không tên P1/P2
    `<div>${rows.length > 1 && !r.noMedal ? (MEDALS[k] || '') : ''}<span class="chip" style="background:${COLORS[r.i]}"></span>` +
    `<span style="color:${DARKS[r.i]}">${G.N > 1 ? PNAME[r.i] + ':' : ''}</span> ${r.text}</div>`).join('') +
    (sub ? `<div class="sub">${sub}</div>` : '');
  setTimeout(() => { if (G.state === 'end') $('end').classList.remove('hidden'); }, 900);
}
function bestRows(scores, label) {
  return scores.map((s, i) => ({ i, s })).sort((a, b) => b.s - a.s).map(r => ({ i: r.i, text: label(r.s) }));
}
function endVersus(scores, label) {
  const rows = bestRows(scores, label);
  const mx = Math.max(...scores), ties = scores.filter(v => v === mx).length;
  endGame(ties > 1 ? '🤝 Hòa nhau rồi!' : `🏆 ${PNAME[rows[0].i]} thắng!`, rows);
}

// ---------- Vòng lặp ----------
let tPrev = performance.now();
function loop(now) {
  // rdt = thời gian thật (máy chậm vẫn đúng giờ); dt = bước nhỏ cho chuyển động mượt
  const rdt = Math.min(.25, Math.max(0, (now - tPrev) / 1000)), dt = Math.min(.05, rdt); tPrev = now;
  G.t += rdt; G.stateT += rdt;
  detect();
  if (CUR && CUR.useMotion) Motion.update(now);
  HandNav.update(dt);
  if (CUR) {
    if (CUR.preUpdate) CUR.preUpdate(dt);       // chạy mọi trạng thái (vd: chọn vai ở màn chờ)
    if (G.state === 'ready') updateReady(dt);
    if (G.state === 'countdown') updateCountdown();
    // máy chậm (dưới 20 hình/giây): chia nhỏ bước để đồng hồ và vật bay vẫn theo đúng thời gian thật
    for (let rem = rdt; rem > 1e-4 && G.state === 'play'; rem -= .05) CUR.update(Math.min(.05, rem));
    ctx.clearRect(0, 0, W, H);
    CUR.draw(dt);
    if (G.state === 'play' && G.showCam && G.camReady && CUR.camRect !== null) {
      const r = (CUR.camRect || defaultCamRect)();
      drawCam(r.x, r.y, r.w, false, !CUR.freeRoam);
      if (CUR.usesSens) outlined(`Độ nhạy ${sensLevel()} (↑/↓)`, r.x + r.w, r.y + r.w / camAspect() + H * .018, H * .018, '#333', '#fff', 'right', 'middle', 700);
    }
    if (G.state === 'play' && G.camMsg) outlined(G.camMsg, W / 2, CUR.msgY ? CUR.msgY() : H - H * .03, H * .022, '#b23c00', '#fff', 'center', 'middle', 700);
    if (G.state === 'ready') drawReady();
    if (G.state === 'countdown') drawCountdown();
    drawFX(dt);
  } else if (window.HOME_FRAME) {
    window.HOME_FRAME(dt);
  }
  HandNav.draw();
  const hint = $('handHint');
  if (hint) hint.textContent = G.camReady ? '✋ Giơ tay lên để di chuyển · ✊ nắm tay (hoặc giữ yên 2 giây) để chọn' : '';
  requestAnimationFrame(loop);
}

// ---------- Phím ----------
addEventListener('keydown', e => {
  if (!CUR) return;
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.target && e.target.tagName === 'INPUT') return;
  if (G.state === 'menu') {
    if (/^Digit[1-3]$/.test(e.code)) selectN(+e.code.slice(5));
    if (e.code === 'Enter' && !$('go').disabled) startGame();
    if (e.code === 'Escape') location.href = '../';
    return;
  }
  if (G.state === 'end') {
    if (e.code === 'Enter') startGame();
    if (e.code === 'Escape') toMenu();
    return;
  }
  if (e.code === 'Escape') { toMenu(); return; }
  if (G.state === 'ready' && (e.code === 'Enter' || e.code === 'Space')) { setState('countdown'); G.lastCount = null; return; }
  if (e.code === 'ArrowUp') G.sens = Math.max(.08, +(G.sens - .03).toFixed(2));
  if (e.code === 'ArrowDown') G.sens = Math.min(.38, +(G.sens + .03).toFixed(2));
  if (e.code === 'KeyC') G.showCam = !G.showCam;
  if (e.code === 'KeyF') fullscreen();
  if (e.code === 'KeyM') { if (BGM.playing) BGM.stop(true); else BGM.play(); }
  if (G.state === 'play' && CUR.onKey) CUR.onKey(e.code);
});

// ---------- Khởi động một trò ----------
function boot(game) {
  CUR = game;
  buildOverlays(game);
  document.title = game.title;
  $('mTitle').textContent = game.title;
  $('mDesc').innerHTML = game.desc;
  $('mExtra').innerHTML = game.menuExtra || '';
  $('mKeys').innerHTML = (game.keys ? game.keys + '<br>' : '') + `1–${gameMaxP()} = số người · Enter = bắt đầu · ↑/↓ = độ nhạy · C = ẩn/hiện camera · M = nhạc · F = toàn màn hình · Esc = menu`;
  document.querySelectorAll('#pcRow .btn').forEach(b => {
    b.onclick = () => selectN(+b.dataset.n);
    if (+b.dataset.n > gameMaxP()) b.remove();      // trò chỉ cho 2 người thì ẩn nút 3 người
  });
  // nhạc nền: chọn kiểu nào thì nghe thử luôn 3 giây
  const selB = () => document.querySelectorAll('#bgmRow .btn').forEach(b => b.classList.toggle('sel', b.dataset.b === BGM.mode));
  document.querySelectorAll('#bgmRow .btn').forEach(b => b.onclick = () => {
    if (b.dataset.b === 'file') { $('bgmFile').click(); return; }
    BGM.stop(); BGM.setMode(b.dataset.b); selB();
    if (BGM.mode === 'builtin') { BGM.play(game.tune || 'whack'); setTimeout(() => { if (G.state === 'menu') BGM.stop(); }, 3000); }
  });
  $('bgmFile').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    BGM.stop(); BGM.fileEl = new Audio(URL.createObjectURL(f)); BGM.fileEl.loop = true; BGM.setMode('file');
    $('bgmFileBtn').textContent = '📁 ' + (f.name.length > 22 ? f.name.slice(0, 20) + '…' : f.name); selB();
  };
  const selBg = () => document.querySelectorAll('#bgRow .btn').forEach(b => b.classList.toggle('sel', (b.dataset.bg === 'cam') === G.bgCam));
  document.querySelectorAll('#bgRow .btn').forEach(b => b.onclick = () => { G.bgCam = b.dataset.bg === 'cam'; store.set('kg_bg', b.dataset.bg); selBg(); });
  selBg();
  if (BGM.mode === 'file') BGM.setMode('builtin');   // file nhạc không giữ được qua lần tải trang
  selB();
  $('go').onclick = startGame;
  $('again').onclick = startGame;
  $('back').onclick = toMenu;
  if (game.camOff) G.showCam = false;
  game.menuInit && game.menuInit();
  selectN(store.get('kg_players', 1));
  game.reset(G.N);
  initCam();              // bật camera ngay để chọn menu bằng tay được
  requestAnimationFrame(loop);
}

// ---------- Khởi động trang chủ ----------
function bootHome(frame) {
  window.HOME_FRAME = frame;
  initCam();
  BGM.play('home');
  requestAnimationFrame(loop);
}
