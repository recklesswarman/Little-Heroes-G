// Plays brushing battles with the web's engine and prints everything it does and draws, one JSON
// array a line. The Android app's BattleParityTest plays the same battles with the engine written
// in Kotlin and compares the two line by line. Usage: play-battle.mjs <scenario as JSON>
import { createBattleEngine } from '../../src/battle/battleEngine.js';
import { battleLayout } from '../../src/battle/battleLayout.js';

const DT = 1 / 30;

/** The same small generator is in BattleParityTest. */
export function seeded(seed) {
  let a = seed >>> 0;
  const next = () => {
    next.count++;
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.count = 0;
  return next;
}

/** Any CSS color the engine uses, as 0xAARRGGBB. */
export function colorNumber(css) {
  const byte = (x) => Math.floor(Math.max(0, Math.min(1, x)) * 255 + 0.5);
  const join = (a, r, g, b) => a * 2 ** 24 + r * 65536 + g * 256 + b;
  if (css.startsWith('#')) {
    const hex = css.length < 7 ? [...css.slice(1)].map((x) => x + x).join('') : css.slice(1);
    const [r, g, b, a = 255] = hex.match(/../g).map((x) => parseInt(x, 16));
    return join(a, r, g, b);
  }
  const parts = css.match(/^rgba?\((.*)\)$/)?.[1].split(',').map(Number);
  if (!parts || parts.some(Number.isNaN)) throw new Error(`Not a color: ${css}`);
  return join(byte(parts[3] ?? 1), parts[0], parts[1], parts[2]);
}

/** Stands in for a canvas and writes down each thing it paints, with the styles that count for it. */
class Recorder {
  constructor(name, out) {
    this.name = name;
    this.out = out;
    this.stack = [];
    this.fresh();
  }
  fresh() {
    this.s = {
      m: [1, 0, 0, 1, 0, 0], fill: 0xff000000, stroke: 0xff000000, width: 1, cap: 'butt', join: 'miter',
      dash: [], dashAt: 0, alpha: 1, size: 10, align: 'start', mode: 'source-over'
    };
    this.path = [];
  }
  save() { this.stack.push({ ...this.s }); }
  restore() { if (this.stack.length) this.s = this.stack.pop(); }
  transform(a, b, c, d, e, f) {
    const m = this.s.m;
    this.s.m = [
      m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d,
      m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]
    ];
  }
  translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
  rotate(a) { this.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0); }
  scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
  setTransform(...m) { this.s.m = m; }
  set fillStyle(x) { this.s.fill = typeof x === 'string' ? colorNumber(x) : x; }
  set strokeStyle(x) { this.s.stroke = typeof x === 'string' ? colorNumber(x) : x; }
  set lineWidth(x) { if (x > 0) this.s.width = x; }
  set lineCap(x) { this.s.cap = x; }
  set lineJoin(x) { this.s.join = x; }
  set lineDashOffset(x) { this.s.dashAt = x; }
  set globalAlpha(x) { if (x >= 0 && x <= 1) this.s.alpha = x; }
  set textAlign(x) { this.s.align = x; }
  set font(x) { this.s.size = Number(x.match(/([\d.]+)px/)[1]); }
  set globalCompositeOperation(x) { this.s.mode = x; }
  setLineDash(x) { this.s.dash = x; }
  beginPath() { this.path = []; }
  closePath() { this.path.push('Z'); }
  moveTo(...p) { this.path.push('M', ...p); }
  lineTo(...p) { this.path.push('L', ...p); }
  quadraticCurveTo(...p) { this.path.push('Q', ...p); }
  bezierCurveTo(...p) { this.path.push('C', ...p); }
  rect(x, y, w, h) { this.path.push('R', x, y, w, h, 0); }
  roundRect(x, y, w, h, r = 0) { this.path.push('R', x, y, w, h, Array.isArray(r) ? r[0] : r); }
  arc(x, y, r, from, to) { this.ellipse(x, y, r, r, 0, from, to); }
  ellipse(x, y, rx, ry, turn, from, to) {
    if (!(rx >= 0 && ry >= 0)) throw new Error(`A browser refuses this radius: ${rx}, ${ry}`);
    this.path.push('E', x, y, rx, ry, turn, from, to);
  }
  write(what, ...rest) { this.out([this.name, what, this.s.mode, this.s.alpha, ...this.s.m, ...rest]); }
  paint(x = this.s.fill) { return typeof x === 'number' ? [x] : x.all(); }
  line() { return [...this.paint(this.s.stroke), this.s.width, this.s.cap, this.s.join, this.s.dashAt, ...this.s.dash]; }
  fill() { this.write('fill', ...this.paint(), ...this.path); }
  stroke() { this.write('stroke', ...this.line(), ...this.path); }
  clip() { this.write('clip', ...this.path); }
  fillRect(...r) { this.write('fillRect', ...this.paint(), ...r); }
  strokeRect(...r) { this.write('strokeRect', ...this.line(), ...r); }
  // Styles left over from the frame before don't count: they only touch closed shapes, where nobody sees them.
  clearRect() { this.fresh(); }
  measureText(text) { return { width: text.length * this.s.size * 0.6 }; }
  fillText(text, ...at) { this.write('fillText', ...this.paint(), this.s.size, this.s.align, String(text), ...at); }
  strokeText(text, ...at) { this.write('strokeText', ...this.line(), this.s.size, this.s.align, String(text), ...at); }
  drawImage(image, ...at) {
    if (at.length === 2) at.push(image.width, image.height);
    this.write('drawImage', image.name, ...at);
  }
  createLinearGradient(...at) { return new Paint(at); }
  createRadialGradient(...at) { return new Paint(at); }
  // An egg shape in the middle of each picture is the villain.
  getImageData() {
    const data = new Uint8ClampedArray(40000);
    for (let i = 0; i < 10000; i++) if (Math.hypot((i % 100) - 50, Math.floor(i / 100) - 50) < 42) data[i * 4 + 3] = 255;
    return { data };
  }
}

class Paint {
  constructor(at) {
    this.at = at;
    this.stops = [];
  }
  addColorStop(at, color) { this.stops.push(at, colorNumber(color)); }
  all() { return ['gradient', ...this.at, ...this.stops]; }
}

/** @param {(line: Array) => void} print */
export function playBattle(scenario, print) {
  const { seed, boss = 0, duo = false, level = 'medium', golden = false, night = false, size = [1280, 800], calm = false } = scenario;
  const { total = 60, floss = 0, ending = 'win', every = 45, touches = true, name = null } = scenario;
  let recording = false;
  const out = (line) => recording && print(line);
  let e = null;
  const sheet = () => {
    const canvas = {};
    // The engine keeps its sheets under these names. Others only measure a picture.
    const getName = () => {
      const still = Object.values(e?.stills ?? {}).indexOf(canvas);
      return still < 0 ? ['sv', 'c1', 'c2', 'c3'].find((key) => e?.[key] === canvas) : `still ${still}`;
    };
    Object.defineProperty(canvas, 'name', { get: getName });
    // A still is painted once, so it is always told.
    const pen = new Recorder('', (line) => {
      const name = getName();
      if (name) (name.startsWith('still') ? print : out)([name, ...line.slice(1)]);
    });
    for (const side of ['width', 'height']) {
      let is = 0;
      Object.defineProperty(canvas, side, { get: () => is, set: (x) => { is = x; pen.fresh(); } });
    }
    canvas.getContext = () => pen;
    return canvas;
  };

  const timers = [];
  let now = 0;
  const before = {};
  const stand = (key, value) => {
    before[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  const random = seeded(seed);
  const touch = seeded(seed + 1);
  const realRandom = Math.random;
  Math.random = random;
  stand('window', {});
  stand('document', { createElement: sheet });
  stand('setTimeout', (act, ms) => timers.push({ at: now + ms / 1000, act }));
  stand('Image', class {
    constructor() {
      this.ok = true;
      this.width = 800;
      this.height = 800;
    }
    set src(url) { this.name = url.split('/').pop(); }
  });

  try {
    const pen = new Recorder('stage', out);
    const canvas = { getContext: () => pen };
    let isOver = false;
    e = createBattleEngine({
      state: { boss, duo, hero: 'Ace', mate: 'Bo' }, level, golden, night, shieldBonus: 2,
      onPartyOver: () => { isOver = true; }
    });
    e.live = true;
    e.calm = calm;
    e.unlocked = () => true;
    e.g.touched = true;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: size[0], height: size[1] });
    canvas.setPointerCapture = () => {};
    e.canvas = canvas;
    e.fit();
    e.px = 1; // Draws in the stage's own units.
    e.wake = () => {};
    // Its pixels are made differently on Android.
    e.goldPic = (m) => ({ name: `golden ${m.name}`, width: m.width, height: m.height });
    e.at = (p) => p;
    if (name) e.nameVillain(boss, name);

    const { W, H } = battleLayout(...size);
    let frame = 0;
    const act = (...what) => {
      print(['do', ...what]);
      const [verb, ...args] = what;
      if (verb === 'down' || verb === 'move') e[verb]({ pointerId: args[0], x: args[1], y: args[2] });
      else if (verb === 'lift') e.lift({ pointerId: args[0] });
      else if (verb === 'set') e.setState({ [args[0]]: args[1] });
      else e[verb](...args);
    };
    const run = (seconds, each = () => {}) => {
      for (let i = 0; i < Math.round(seconds * 30) && !(isOver && e.state.view === 'play'); i++) {
        each(i);
        now += DT;
        const due = timers.filter((t) => t.at <= now);
        for (const t of due) timers.splice(timers.indexOf(t), 1);
        for (const t of due) t.act();
        e.step(DT);
        const g = e.g;
        const b = g.boss;
        recording = frame % every === 0;
        frame++;
        print([
          'frame', frame, random.count, g.t, b.x, b.y, b.hp, b.m || '', g.shots.length, g.fx.length, g.candy.length, g.bugs.length,
          g.words.length, g.stick.length, g.conf.length, g.combo, g.blast, g.shield, g.up, g.shell, g.end, g.talk?.id ?? '',
          g.cap?.text ?? '', g.sp?.k ?? -1, g.peek ? 1 : 0, g.tp?.i ?? -1, g.hp?.k ?? -1, e.stats.stars ?? 0, recording ? 1 : 0
        ]);
        e.draw();
        recording = false;
      }
    };

    // A finger that taps, drags and holds here and there.
    let finger = null;
    const play = (i) => {
      if (!touches) return;
      const spot = () => [W * (0.1 + touch() * 0.8), H * (0.1 + touch() * 0.8)];
      if (finger) {
        if (touch() < 0.3) act('move', 1, ...spot());
        if (--finger.left <= 0) {
          act('lift', 1);
          finger = null;
        }
      } else if (touch() < 0.05) {
        const isAtVillain = touch() < 0.4;
        act('down', 1, ...(isAtVillain ? [e.g.boss.x, e.g.boss.y] : spot()));
        finger = { left: 2 + Math.floor(touch() * 80) };
      }
      if (duo && i % 211 === 100) act('down', 2, W * 0.8, H * 0.4);
      if (duo && i % 211 === 160) act('lift', 2);
      if (i % 97 === 50) act('useBlast');
      if (i % 131 === 60) act('useShield');
      if (i % 53 === 20) act('hit');
      if (i % 700 === 500) act('setBrushing', false);
      if (i % 700 === 560) act('setBrushing', true);
    };
    const clock = (seconds) => (i) => {
      play(i);
      if (i > 0 && i % 30 === 0) act('setClock', Math.max(0, seconds - i / 30));
    };

    run(3, (i) => i === 40 && act('down', 9, e.g.boss.x, e.g.boss.y));
    if (floss) {
      act('startFloss', floss);
      run(floss, clock(floss));
      if (finger) act('lift', 1);
      finger = null;
    }
    act('begin', total);
    if (ending === 'away') {
      run(12, clock(total));
      act('set', 'view', 'away');
      run(3);
      return;
    }
    run(total + 40, clock(total));
    if (!isOver) throw new Error('The battle did not end');
    act('set', 'view', 'win');
    run(5);
  } finally {
    Math.random = realRandom;
    for (const [key, was] of Object.entries(before)) {
      if (was) Object.defineProperty(globalThis, key, was);
      else delete globalThis[key];
    }
  }
}

if (process.argv[2] && process.argv[1]?.endsWith('play-battle.mjs')) {
  const lines = [];
  // A number that is not one would be null in JSON.
  const plain = (x) => {
    if (typeof x === 'number' && !Number.isFinite(x)) throw new Error('Not a finite number');
    return typeof x === 'boolean' ? Number(x) : x;
  };
  playBattle(JSON.parse(process.argv[2]), (line) => lines.push(JSON.stringify(line.map(plain))));
  process.stdout.write(lines.join('\n') + '\n');
}
