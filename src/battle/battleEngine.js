// The brushing battle itself: five tooth warriors against one villain, drawn on a
// canvas. The page (BattleView) owns the clock, the rewards and the buttons and
// drives this engine; the engine owns the picture, the voices and the sounds.
//
// Short names used throughout: `g` is the running battle, `s` the page-visible
// state, `b` the villain, `W`/`H` the size of the drawing in its own units.
import {
  BATTLE_ASSET_FOLDER as FOLDER,
  BATTLE_LEVELS,
  CANDY_PICTURES as CANDY,
  ENTRANCES as EN,
  FACES as FC,
  FRIEND_VILLAINS as BEAT,
  HELPER_NAMES as HN,
  HELPER_PICTURES as HELP,
  HERO_COLORS as DC,
  LINES as LN,
  PLACES as PL,
  SOUNDS as SND,
  VILLAINS,
  WARRIOR_COLORS as TC,
  WARRIOR_NAMES as TN,
  WARRIOR_POWERS as TP
} from './battleData.js';
import { battleLayout } from './battleLayout.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { ignoreExpectedError, reportError } from '../services/telemetryService.js';

const S3 = (u) => {
  u = Math.max(0, Math.min(1, u));
  return u * u * (3 - 2 * u);
};
const picture = (file) => resolvePublicAssetUrl(FOLDER + file);

/** Four pictures as one, laid out as a drawn villain's are. */
function twoByTwo(looks) {
  const v = document.createElement('canvas');
  v.width = v.height = 1200;
  const q = v.getContext('2d');
  looks.forEach((m, at) => {
    const wide = m.naturalWidth || m.width,
      high = m.naturalHeight || m.height,
      size = Math.min(600 / wide, 600 / high);
    q.drawImage(m, (at % 2) * 600 + (600 - wide * size) / 2, Math.floor(at / 2) * 600 + (600 - high * size) / 2, wide * size, high * size);
  });
  v.ok = true;
  return v;
}

/**
 * @param {object} options
 * @param {object} [options.state] starting state (boss index, duo, hero, mate, loud, voice)
 * @param {string} [options.level] 'easy' | 'medium' | 'hard'
 * @param {boolean} [options.golden] the villain is golden today
 * @param {boolean} [options.night] calm, dark look; worked out from the hour when left out
 * @param {number} [options.shieldBonus] extra shield seconds the kid has earned
 * @param {() => boolean} [options.muted] true while the whole app is muted
 * @param {(line: object|null) => void} [options.onSpeak] a line starts, or null when it ends
 * @param {() => void} [options.onStarWin]
 * @param {() => void} [options.onPartyOver]
 * @param {(engine: object) => void} [options.onFrame]
 */
export function createBattleEngine(options = {}) {
  let W, H, TX, TY, TS, GY, BX, BY, BS, PX, PY, PT, BPX, BPY, PB;
  const useLayout = (L) => {
    ({ W, H, TX, TY, TS, GY, BX, BY, BS, PX, PY, PT, BPX, BPY, PB } = L);
  };
  useLayout(battleLayout(1280, 800));
  const FX = (k) => W / 2 + ((k - 2.5) * TX) / 2;
  let DF = BATTLE_LEVELS[options.level] || BATTLE_LEVELS.medium;
  const BOSS = VILLAINS.map((v) => ({ ...v }));

  class BattleEngine {
    constructor() {
      this.state = {
        view: 'ready',
        boss: 0,
        phase: 'brush',
        opt: false,
        loud: 2,
        voice: 2,
        beat: true,
        song: false,
        duo: false,
        hero: 'Hero',
        mate: 'Friend',
        run: true,
        sec: 120,
        total: 120,
        vid: 15,
        n: 0,
        ...options.state
      };
      this.canvas = null;
      this.names = options.names || {};
      this.stats = {};
      this.pics = {};
      this.reset(this.state);
    }
    /** Settle what depends on who is brushing, just before the song or the battle starts. */
    prepare({ level, golden, shieldBonus, night } = {}) {
      if (BATTLE_LEVELS[level]) DF = BATTLE_LEVELS[level];
      if (golden !== undefined) options.golden = golden;
      if (night !== undefined) options.night = night;
      if (shieldBonus !== undefined) options.shieldBonus = shieldBonus;
      this.roll();
    }
    /** A villain a parent made keeps its own name on one of the drawn villains. */
    nameVillain(i, name) {
      BOSS.forEach((b, k) => {
        b.name = VILLAINS[k].name;
        b.custom = false;
      });
      if (name && BOSS[i]) Object.assign(BOSS[i], { name, custom: true });
    }
    /** A parent's four pictures for the villain in this place. Until all are read, the drawn one shows. */
    ownLooks(i, urls) {
      const key = urls?.length === 4 ? [i, ...urls].join(' ') : '';
      if ((this.own?.key || '') === key) return;
      this.own = null;
      if (!key || typeof Image === 'undefined') return;
      const own = (this.own = { key, boss: i, sheet: null });
      let left = 4;
      const looks = urls.map((url) => {
        const m = new Image();
        m.onload = () => {
          if (--left === 0 && this.own === own) own.sheet = twoByTwo(looks);
        };
        m.src = url;
        return m;
      });
    }
    ownSheet(B) {
      return this.own?.boss === B ? this.own.sheet : null;
    }
    /** The villain's four pictures, two by two. */
    sheet(B) {
      return this.ownSheet(B) || this.pic(BOSS[B].pic);
    }
    /** The kid's weapon, held by the middle warrior. '' for the toothbrush they hold anyway. */
    arm(url) {
      if ((this.armed || '') === (url || '')) return;
      this.armed = url;
      this.weapon = null;
      if (!url || typeof Image === 'undefined') return;
      const m = new Image();
      m.onload = () => {
        m.ok = true;
      };
      m.src = url;
      this.weapon = m;
    }
    /** Beside the middle warrior, low enough to leave the villain's face free. Gone when the villain runs off. */
    drawWeapon(c, win) {
      const m = this.weapon,
        g = this.g;
      if (!m?.ok || this.state.view === 'away') return;
      const p = this.tooth(2),
        size = 118 * p.s,
        most = Math.max(m.width, m.height),
        wide = (size * m.width) / most,
        high = (size * m.height) / most,
        bob = Math.sin(g.t * 5 + 2.6) * 4 + (win ? Math.abs(Math.sin(g.t * 6 + 2)) * 30 : 0);
      c.drawImage(m, p.x + 66 * p.s - wide / 2, p.y - 58 * p.s - high / 2 - bob, wide, high);
    }
    setState(patch) {
      Object.assign(this.state, patch);
      this.changed = true;
    }
    reset(s) {
      const T = s.total;
      this.g = {
        t: 0,
        sec: s.sec,
        boss: { x: 0, y: 0, hit: 0, tilt: 0, wind: 0, hp: s.phase === 'brush' ? s.sec / T : 1 },
        shots: [],
        fx: [],
        candy: [],
        bugs: [],
        words: [],
        stick: [],
        conf: [],
        teeth: [0, 1, 2, 3, 4].map((i) => ({
          i,
          rec: 0,
          flash: 0,
          goo: 0,
          jump: 0,
          pow: [30, 10, 50, 20, 40][i],
          tag: 0
        })),
        sur: { place: 0, mood: 0, gold: 0, help: -1, at: 0, off: 0, step: 1, night: false },
        tp: null,
        frozen: 0,
        aim: null,
        auto: 0,
        next: 1.2,
        shell: 0,
        shellMax: 10,
        blast: 20,
        shield: 40,
        up: 0,
        combo: 0,
        star: 0,
        starGot: 0,
        shake: 0,
        brushing: true,
        stopT: 0,
        evt: 0,
        wave: 0,
        touched: this.unlocked(),
        end: 0,
        begin: 0,
        leave: 0
      };
      this.clock = s.sec;
      this.roll();
    }
    bug(i) {
      const L = i % 2 === 0;
      return {
        x: L ? -30 - i * 50 : W + 30 + i * 50,
        y: TY - 270 + (i % 3) * 62,
        to: L ? i % 2 : 4 - (i % 2),
        d: L ? 1 : -1,
        k: i % 4,
        hp: DF.bug,
        p: i * 0.7,
        hit: 0
      };
    }
    unlocked() {
      return Boolean(this.ac && this.ac.state === 'running');
    }
    mount(canvas) {
      if (this.canvas === canvas && this.live) return;
      this.canvas = canvas;
      this.off = false;
      this.fit();
      if (this.live) return;
      this.live = true;
      this.calm = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      this.last = 0;
      const loop = (ts) => {
        if (!this.live) return;
        this.raf = requestAnimationFrame(loop);
        if (ts - this.last < 30) return;
        const dt = Math.min(0.5, (ts - (this.last || ts)) / 1000);
        this.last = ts;
        this.tick(dt);
      };
      // Nothing is drawn while the page is hidden.
      this.vis = () => {
        if (this.raf) cancelAnimationFrame(this.raf);
        this.raf = 0;
        if (document.hidden) {
          this.hush();
          return;
        }
        this.last = 0;
        this.raf = requestAnimationFrame(loop);
        this.ac?.resume?.();
      };
      if (!document.hidden) this.raf = requestAnimationFrame(loop);
      document.addEventListener('visibilitychange', this.vis);
    }
    tick(dt) {
      this.fit();
      for (let k = dt; k > 0; k -= 0.05) this.step(Math.min(0.05, k));
      this.draw();
      options.onFrame?.(this);
    }
    fit() {
      const r = this.canvas?.getBoundingClientRect?.();
      if (!r || !(r.width > 0) || !(r.height > 0)) return;
      const L = battleLayout(r.width, r.height),
        key = L.W + 'x' + L.H;
      this.scale = r.width / L.W;
      this.px = Math.max(0.5, Math.min(1.25, this.scale * (window.devicePixelRatio || 1)));
      if (key === this.fitKey) return;
      this.fitKey = key;
      useLayout(L);
    }
    destroy() {
      this.live = false;
      if (this.raf) cancelAnimationFrame(this.raf);
      if (this.vis) document.removeEventListener('visibilitychange', this.vis);
      this.stopVoice();
      this.speaking(null);
      const ac = this.ac;
      this.ac = null;
      this.bufs = {};
      if (ac && ac.state !== 'closed')
        Promise.resolve(ac.close?.()).catch((err) => ignoreExpectedError('battle audio was already closed', err));
      this.canvas = null;
    }
    stopVoice() {
      if (!this.voice) return;
      try {
        this.voice.stop();
      } catch (err) {
        ignoreExpectedError('voice line had already ended', err);
      }
      this.voice = null;
    }
    speaking(line) {
      if (Boolean(line) === Boolean(this.spoke) && !line) return;
      this.spoke = line;
      options.onSpeak?.(line);
    }
    pic(u) {
      if (typeof Image === 'undefined') return {};
      if (!this.pics[u]) {
        const m = new Image();
        m.onload = () => {
          m.ok = true;
        };
        m.src = picture(u);
        this.pics[u] = m;
      }
      return this.pics[u];
    }
    wake() {
      const g = this.g;
      try {
        if (!this.ac) {
          const Ctx = window.AudioContext || window.webkitAudioContext;
          if (!Ctx) return;
          this.ac = new Ctx();
          this.bus = {};
          const L = this.ac.createDynamicsCompressor();
          L.threshold.value = -12;
          L.ratio.value = 12;
          L.release.value = 0.15;
          L.connect(this.ac.destination);
          for (const k of ['fx', 'talk']) {
            const q = this.ac.createGain();
            q.connect(L);
            this.bus[k] = q;
          }
          this.bufs = {};
          this.an = this.ac.createAnalyser();
          this.an.fftSize = 512;
          this.bus.talk.connect(this.an);
          for (const k of ['fx', 'g', 'rex', 'x', 'y', 't', 'v' + this.voiceOf(this.state.boss)]) this.load(k);
        }
        if (this.ac.state === 'suspended')
          Promise.resolve(this.ac.resume())
            .then(() => {
              if (this.g) this.g.touched = this.unlocked();
            })
            .catch((err) => ignoreExpectedError('battle sound waits for the first tap', err));
        if (this.ac.state === 'running') g.touched = true;
      } catch (err) {
        this.ac = null;
        reportError(err, { service: 'battleEngine', op: 'startAudio' });
      }
    }
    hush() {
      this.stopVoice();
      if (this.ac && this.ac.state === 'running') this.ac.suspend();
    }
    load(k) {
      const S = SND[k];
      if (!this.ac || !S || this.bufs[k]) return;
      this.bufs[k] = { ready: false };
      fetch(resolvePublicAssetUrl(FOLDER + S.file))
        .then((r) => {
          if (!r.ok) throw new Error('sound ' + r.status);
          return r.arrayBuffer();
        })
        .then((a) => this.ac.decodeAudioData(a))
        .then((b) => {
          this.bufs[k] = { ready: true, b };
          const T = this.g.talk;
          if (T && !this.voice && this.state.voice && k === T.bank && this.g.t - T.t < 3) {
            this.voice = this.play(k, T.id, 'talk', 1);
            T.end = this.g.t + (SND[k].at[T.id] || [0, 1])[1] + 0.25;
          }
        })
        .catch((err) => {
          this.bufs[k] = { ready: false, failed: true };
          reportError(err, { service: 'battleEngine', op: 'loadSound' });
        });
    }
    play(bank, key, bus, vol, rate) {
      const S = SND[bank],
        q = S && S.at[key],
        B = this.bufs && this.bufs[bank];
      if (!this.ac || !q || !B || !B.ready) return null;
      const n = this.ac.createBufferSource(),
        v = this.ac.createGain();
      n.buffer = B.b;
      n.playbackRate.value = rate || 1;
      v.gain.value =
        (vol ?? 1) *
        (bus === 'talk' ? this.lvl('voice') : this.lvl('loud') * (this.g.talk && key !== 'party' ? 0.6 : 1));
      n.connect(v);
      v.connect(this.bus[bus]);
      n.start(0, q[0], q[1]);
      return n;
    }
    fx(key, vol, gap, rate) {
      const g = this.g;
      if (!g.touched || !this.state.loud) return;
      const L = this.lastFx || (this.lastFx = {});
      if (g.t - (L[key.replace(/\d$/, '')] ?? -9) < (gap || 0)) return;
      L[key.replace(/\d$/, '')] = g.t;
      this.play(SND.g.at[key] ? 'g' : 'fx', key, 'fx', vol ?? 0.5, rate || 0.94 + Math.random() * 0.12);
    }
    bfx(vol, gap) {
      const g = this.g;
      if (g.t - (g.lastB ?? -9) < (gap || 0.16)) return;
      g.lastB = g.t;
      this.fx('v' + this.voiceOf(this.state.boss) + 'abc'[Math.floor(Math.random() * 3)], vol ?? 0.55);
    }
    say(who, key, pri) {
      const s = this.state,
        g = this.g,
        P = this.pool(who, key);
      if (!P.length || (g.hf && who === 'v')) return;
      pri = pri || 1;
      const T = g.talk;
      if (T && g.t < T.end && (pri < T.pri || pri < 3)) {
        if (pri > 1 && (!g.q || pri >= g.q[2])) g.q = [who, key, pri, g.t];
        return;
      }
      const G = this.bag || (this.bag = {}),
        id = who + key + s.boss;
      let L = G[id];
      if (!L || !L.length) {
        L = P.map((q, i) => i);
        for (let i = L.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [L[i], L[j]] = [L[j], L[i]];
        }
        if (L.length > 1 && L[L.length - 1] === (this.lastL || (this.lastL = {}))[id]) L.reverse();
        G[id] = L;
      }
      const i = L.pop(),
        M = P[i] || P[0];
      (this.lastL || (this.lastL = {}))[id] = i;
      const m = SND[M.bank].at[M.id],
        len = m ? m[1] : 1.6;
      this.stopVoice();
      this.voice = g.touched && s.voice ? this.play(M.bank, M.id, 'talk', who === 'v' ? 0.95 : 1) : null;
      g.talk = { bank: M.bank, who, key, id: M.id, text: M.text, end: g.t + len + 0.25, pri, t: g.t };
      if (who === 'rex') {
        g.cap = { text: M.text, end: g.t + Math.max(2.4, len + 0.9) };
        this.setState({ n: s.n + 1 });
      } else if (who === 'v') g.bub = { text: M.text, t: g.t, end: g.t + Math.max(2.2, len + 0.7) };
      else if (who === 'p' && g.hp) g.hp.txt = M.text;
      g.lastTalk = g.t + len;
      this.speaking({
        who,
        text: M.text,
        recorded: Boolean(this.voice),
        failed: Boolean(this.bufs?.[M.bank]?.failed || !this.ac)
      });
    }
    talkStep() {
      const g = this.g;
      if (g.talk && g.t >= g.talk.end) {
        g.talk = null;
        if (g.q) {
          const [w, k, p, at] = g.q;
          g.q = null;
          if (g.t - at < 4) this.say(w, k, p);
        }
      }
      if (!g.talk) this.speaking(null);
      const s = this.state;
      if (this.ac && this.bus) {
        if (!s.song && s.beat && s.view === 'play' && s.run && !s.opt) this.fx('beat', 0.4, 0.5, 1);
        this.load('v' + this.voiceOf(s.boss));
      }
    }
    roll() {
      const g = this.g,
        R = Math.random,
        h = new Date().getHours(),
        night = options.night ?? (h >= 18 || h < 5);
      let place = Math.floor(R() * 6);
      if (place === this.was) place = (place + 1) % 6;
      this.was = place;
      g.sur = {
        place,
        night,
        mood: R() < (night ? 0.5 : 0.15) ? 1 : R() < 0.25 ? 0 : 2 + Math.floor(R() * 3),
        gold: options.golden ? 1 : 0,
        help: R() < 0.5 ? 3 : Math.floor(R() * 3),
        pal: (() => {
          const L = BEAT.filter((i) => i !== this.state.boss);
          return L[Math.floor(R() * L.length)];
        })(),
        at: 40 + R() * 42,
        off: Math.floor(R() * 19),
        step: [1, 2, 4, 5, 7, 8][Math.floor(R() * 6)]
      };
    }
    usePow(i) {
      const g = this.g,
        t = g.teeth[i];
      if (g.tp) {
        g.tq = i;
        t.jump = 1;
        this.word('Next!', this.tooth(i).x, this.tooth(i).y - 120, TC[i], 44);
        return;
      }
      if (g.peek || (g.sp && g.sp.k === 6)) {
        this.word('Find it first!', W / 2, H * 0.3, '#ffffff', 64);
        return;
      }
      t.pow = 0;
      t.tag = 0;
      t.goo = 0;
      t.jump = 1;
      g.tq = -1;
      g.tp = { i, t: 0, n: 0, d: [4.2, 3.6, 3.2, 3.2, 4][i], x: this.tooth(i).x, y: this.tooth(i).y };
      g.used = (g.used || 0) + 1;
      this.word(TN[i] + ': ' + TP[i], W / 2, H * 0.3, TC[i], 76);
      this.say('t', 'g' + i, 3);
      this.fx(i === 1 ? 'whoosh' : 'power', 0.6);
      this.pop(this.tooth(i).x, this.tooth(i).y - 30, [TC[i], '#ffffff'], 30, 420);
      if (g.shell > 0) g.shell = 0.01;
      if (i === 0) {
        g.frozen = 4.2;
        g.boss.m = '';
        for (const c of g.candy) this.burst(c);
        for (const q of g.bugs) {
          q.hp = 0;
          this.squash(q);
        }
      }
      if (i === 4) g.boss.m = '';
    }
    powStep(dt) {
      const g = this.g,
        b = g.boss,
        P = g.tp,
        z = this.zone(),
        busy = g.peek || (g.sp && g.sp.k === 6);
      for (const t of g.teeth) {
        const was = t.pow;
        if (g.brushing && !(P && P.i === t.i))
          t.pow = Math.min(100, t.pow + dt * DF.load * (1.1 + (t.i === z ? 3 : 0)));
        if (t.pow >= 100) {
          t.tag += dt;

          if (was < 100) {
            t.jump = 1;
            this.fx('bounce', 0.4);
            if (!g.told) {
              g.told = 1;
              this.say('rex', 'qw', 2);
            } else this.say('t', 'r' + t.i, 1);
          }
        }
      }
      if (!P && !busy && g.sec > 4) {
        if (g.tq >= 0 && g.teeth[g.tq].pow >= 100) this.usePow(g.tq);
        else {
          const t = g.teeth.find((q) => q.pow >= 100 && q.tag > DF.auto + q.i);
          if (t && !g.dizzy) this.usePow(t.i);
        }
      }
      g.frozen = Math.max(0, g.frozen - dt);
      if (!P) return;
      const o = P.t;
      P.t += dt;
      const p = this.tooth(P.i),
        at = (q) => o < q && P.t >= q,
        wipe = (x, y, d) => {
          for (const c of g.candy) if (!c.dead && Math.hypot(c.x - x, c.y - y) < d) this.burst(c);
          for (const q of g.bugs)
            if (q.hp > 0 && Math.hypot(q.x - x, q.y - y) < d) {
              q.hp = 0;
              this.squash(q);
            }
          if (g.sp)
            for (const q of g.sp.I)
              if (!q.dead && q.a >= 0 && Math.hypot(q.x - x, q.y - y) < d) {
                this.spHit(q, true);
                break;
              }
        };
      g.next = Math.max(g.next, 1.8);
      if (P.i === 0 && at(4)) {
        this.fx('smash', 0.7);
        g.shake = 0.6;
        this.pop(b.x, b.y, ['#ffffff', '#c8f1ff', '#7fd0ff'], 80, 620);
        this.hurt(b.x, b.y, true);
      }
      if (P.i === 1) {
        const u = P.t / P.d;
        P.x = W * (0.5 - 0.42 * Math.cos(u * 9.42));
        P.y = TY - 110 - Math.sin(u * 3.14) * H * 0.16;
        if (Math.floor(o * 8) !== Math.floor(P.t * 8)) {
          wipe(P.x, P.y - 90, 190);
          this.pop(P.x, P.y - Math.random() * 200, ['#b8ffd6', '#54e98a', '#ffffff'], 4, 300);
          for (const t of g.teeth) if (Math.abs(this.tooth(t.i).x - P.x) < 80) t.goo = 0;
          if (Math.abs(P.x - b.x) < BS * 0.3 && !g.sp) {
            this.hurt(P.x, P.y - 180, true);
            if (!P.sp && !b.m) {
              P.sp = 1;
              this.act('spin', 0.9);
              this.fx('whoosh', 0.5);
            }
          }
        }
      }
      if (P.i === 2 && P.t > 0.5 && P.t < 2.9 && Math.floor(o * 3.2) !== Math.floor(P.t * 3.2)) {
        for (const t of g.teeth) {
          t.goo = 0;
          t.jump = Math.max(t.jump, 0.5);
          this.fire(t.i, true);
        }
        this.fx('cannon', 0.5, 0.2);
        g.shake = 0.25;
        wipe(b.x, b.y, 330);
      }
      if (P.i === 3) {
        P.R = P.R || [];
        if (P.n < 5 && P.t > 0.15 + P.n * 0.28) {
          P.R.push({ x: p.x + (P.n - 2) * 20, y: p.y - 60, a: -1.57 + (P.n - 2) * 0.5, k: P.n, t: 0 });
          P.n++;
          this.fx('whoosh', 0.5, 0.05);
        }
        for (const q of P.R) {
          q.t += dt;
          const c = (g.sp && g.sp.I.find((e) => !e.dead && e.a > 0)) || g.candy.find((e) => !e.dead && !e.back) || b,
            A = Math.atan2(c.y - q.y, c.x - q.x),
            D = Math.atan2(Math.sin(A - q.a), Math.cos(A - q.a));
          q.a += D * Math.min(1, dt * (2.2 + q.t * 5));
          q.x += Math.cos(q.a) * 620 * dt;
          q.y += Math.sin(q.a) * 620 * dt;
          if (Math.random() < 0.6)
            this.pop(q.x - Math.cos(q.a) * 60, q.y - Math.sin(q.a) * 60, ['#ffd76a', '#ff8a4a', '#ffffff'], 1, 90);
          if (Math.hypot(c.x - q.x, c.y - q.y) < 80 || q.t > 2.4) {
            q.dead = 1;
            this.fx('blast', 0.45, 0.08);
            g.shake = 0.4;
            this.pop(q.x, q.y, ['#ffffff', '#bfefff', '#ff8a7a', '#ffd76a'], 26, 460);
            wipe(q.x, q.y, 140);
            if (!g.sp) this.hurt(q.x, q.y, true);
          }
        }
        P.R = P.R.filter((q) => !q.dead);
      }
      if (P.i === 4) {
        if (at(0.55)) {
          this.fx('jelly', 0.6);
          this.say('v', 'hurt', 1);
        }
        for (const q of [1.3, 2.1, 2.9])
          if (at(q)) {
            g.teeth[4].jump = 1;
            this.fx('bounce', 0.6);
            this.hurt(b.x, b.y + 40, true);
            P.tug = 1;
            if (g.sp) wipe(b.x, b.y, 900);
          }
        P.tug = Math.max(0, (P.tug || 0) - dt * 3);
        if (at(3.6)) {
          this.act('spin', 0.8);
          this.fx('whoosh', 0.6);
          this.pop(b.x, b.y, ['#c98bff', '#ffffff'], 40, 520);
          this.hurt(b.x, b.y, true);
        }
      }
      if (P.t >= P.d) g.tp = null;
    }
    helper(k) {
      const g = this.g;
      g.hp = { k, t: 0, b: g.sur.pal ?? 8 };
      this.word(k === 3 ? 'A friend is back!' : HN[k], W / 2, H * 0.3, '#ffd76a', 80);
      this.say('rex', k === 3 ? 'pal' : 'qh' + k, 3);
      this.fx('power', 0.5);
    }
    helpStep(dt) {
      const g = this.g,
        b = g.boss,
        S = g.sur;
      if (S.help >= 0 && !g.hp && !S.done && g.sec < S.at && g.sec > 14 && !g.peek && !g.sp && !g.tp && !g.dizzy) {
        S.done = 1;
        this.helper(S.help);
      }
      const P = g.hp;
      if (!P) return;
      if (P.k === 3) return this.palStep(dt);
      const o = P.t;
      P.t += dt;
      const u = P.t / 5,
        at = (q) => o < q && P.t >= q;
      g.next = Math.max(g.next, 1.6);
      if (P.k === 0) {
        P.x = -120 + (W + 240) * u;
        P.y = TY - 262 + Math.sin(P.t * 3) * 26;
        for (const t of g.teeth)
          if (!(P.B || (P.B = {}))[t.i] && P.x > this.tooth(t.i).x) {
            P.B[t.i] = 1;
            t.pow = 100;
            t.goo = 0;
            t.jump = 1;
            this.fx('pop', 0.5);
            this.pop(this.tooth(t.i).x, this.tooth(t.i).y - 60, ['#ffd76a', '#ffffff', '#ff9ccf'], 20, 300);
          }
        if (Math.random() < 0.7) this.pop(P.x - 40, P.y + 50, ['#ffd76a', '#ffffff', '#ff9ccf'], 1, 70);
      }
      if (P.k === 1) {
        P.x = W * (W > H ? 0.24 : 0.2);
        P.y = TY + 60 - Math.sin(Math.min(1, u) * 3.14) * (W > H ? 300 : 360);
        if (at(1.2)) this.fx('blast', 0.7);
        if (P.t > 1.2 && P.t < 3.6 && Math.floor(o * 5) !== Math.floor(P.t * 5)) {
          this.hurt(b.x + (Math.random() - 0.5) * 160, b.y + (Math.random() - 0.5) * 160, true);
          for (const t of g.teeth) t.goo = 0;
          for (const c of g.candy) this.burst(c);
          for (const q of g.bugs) {
            q.hp = 0;
            this.squash(q);
          }
        }
      }
      if (P.k === 2) {
        P.x = -160 + (W + 320) * Math.min(1, u * 1.25);
        P.y = b.y + 60 - Math.abs(Math.sin(P.t * 5)) * 60;
        if (Math.abs(P.x - b.x) < BS * 0.3 && Math.floor(o * 7) !== Math.floor(P.t * 7)) {
          this.hurt(P.x, P.y - 20, true);
          if (!P.hit) {
            P.hit = 1;
            g.shake = 0.7;
            this.fx('slam', 0.6);
            this.act('spin', 0.9);
          }
        }
      }
      if (P.t >= 5) g.hp = null;
    }
    act(m, d) {
      const b = this.g.boss;
      if (m === 'roar' || m === 'lunge') b.arm = 1;
      b.m = m;
      b.mt = 0;
      b.md = d;
    }
    moves(dt) {
      const g = this.g,
        b = g.boss,
        s = this.state;
      let ox = 0,
        oy = 0,
        sq = 0,
        rot = 0,
        big = 0;
      if (b.m) {
        b.mt += dt;
        const k = Math.min(1, b.mt / b.md),
          S = Math.sin(k * 3.1416);
        if (b.m === 'enter') {
          if (k < 0.4) {
            oy = -(1 - (k / 0.4) ** 2) * (BY + BS * 0.6);
            b.land = 0;
          } else {
            if (!b.land) {
              b.land = 1;
              g.shake = 1;
              this.fx('slam', 0.9);
              this.pop(b.x, GY - 60, ['#c4476b', '#ffa9bd', '#ffffff'], 40, 520);
              for (const t of g.teeth) t.jump = 1;
            }
            const u = (k - 0.4) / 0.6;
            sq = -0.3 * Math.exp(-u * 5) * Math.cos(u * 16);
          }
        }
        if (b.m === 'dodge') {
          ox = Math.sin(k * 6.283) * W * 0.17 * b.dir;
          oy = -Math.abs(Math.sin(k * 12.566)) * 54;
          rot = Math.sin(k * 6.283) * 0.16 * b.dir;
        }
        if (b.m === 'lunge') {
          big = S * 0.34;
          oy = S * 46;
        }
        if (b.m === 'roar') {
          big = S * 0.14;
          rot = Math.sin(b.mt * 60) * 0.035 * S;
        }
        if (b.m === 'spin') {
          rot = k * 6.283;
          oy = -S * 80;
        }
        if (b.m === 'hop') {
          oy = -Math.abs(Math.sin(k * 6.283)) * 70;
          sq = Math.sin(k * 12.566) * 0.08;
        }
        if (b.mt >= b.md) b.m = '';
      }
      if (g.dizzy > 0) {
        rot += Math.sin(g.t * 3.4) * 0.2;
        ox += Math.sin(g.t * 1.7) * 26;
        oy += 16;
      }
      const P = g.peek;
      if (P) {
        P.t += dt;
        const c = P.t % 1.7,
          up = c < 0.3 ? c / 0.3 : c < 1.25 ? 1 : Math.max(0, 1 - (c - 1.25) / 0.25),
          i = Math.floor(P.t / 1.7);
        if (i !== P.i) {
          P.i = i;
          P.hit = 0;
          P.x = [-0.27, 0.02, 0.17, -0.12, 0.1][(i + (P.o || 0)) % 5] * W;
          this.fx('whoosh', 0.3);
        }
        ox += P.x;
        oy += BS * 0.56 * (1 - up * 0.72);
        P.up = up;
        if (P.got >= 3) {
          g.peek = null;
          this.say('rex', 'peekwin', 3);
          this.stun();
        } else if (P.t > 13) {
          g.peek = null;
          this.say('v', 'taunt', 2);
        }
      }
      if (g.en && g.en.o) {
        ox += g.en.o.x;
        oy += g.en.o.y;
        rot += g.en.o.r;
        sq += g.en.o.s;
      }
      if (g.end > 5 || s.view === 'win') {
        rot += Math.sin(g.t * 6) * 0.09;
        ox += Math.sin(g.t * 3) * 16;
      }
      const f = Math.min(1, dt * 14);
      b.ox = (b.ox || 0) + (ox - (b.ox || 0)) * (g.en ? 1 : f);
      b.oy = (b.oy || 0) + (oy - (b.oy || 0)) * (g.en ? 1 : f);
      b.rot = rot;
      b.sq = sq;
      b.big = big;
    }
    stun() {
      const g = this.g;
      g.dizzy = 4.6;
      g.taps = 0;
      this.fx('stun', 0.5);
      this.word('Dizzy!', W / 2, H * 0.3, '#ffd76a', 84);
      this.say('rex', 'dizzy', 3);
      g.dz = 0;
    }
    special() {
      const s = this.state,
        g = this.g,
        k = s.boss,
        I = [],
        r = Math.random;
      this.say('v', 'special', 3);
      g.q = ['rex', 's' + k, 2, g.t];
      this.fx('v' + k + 'r', 0.5);
      this.act('roar', 0.9);
      if (k === 0)
        for (let i = 0; i < 5; i++)
          I.push({
            x: W * (0.2 + 0.6 * ((i * 0.37 + 0.1) % 1)),
            y: H * (W > H ? 0.42 : 0.36) + (i % 3) * H * 0.11,
            r: 84 + (i % 2) * 24,
            hp: 3,
            top: 3,
            a: -i * 0.12
          });
      if (k === 1)
        for (let i = 0; i < 4; i++)
          I.push({ x: W * (0.17 + i * 0.22), y: GY - 150, r: 66, hp: 3, top: 3, a: -i * 0.3 });
      if (k === 2)
        for (let i = 0; i < 5; i++) I.push({ i, x: 0, y: 0, r: 58, hp: 1, top: 1, a: -i * 0.8, to: (i * 2 + 1) % 5 });
      if (k === 3)
        for (let i = 0; i < 7; i++)
          I.push({
            i,
            x: W * (0.12 + 0.76 * ((i * 0.41) % 1)),
            y: -90,
            r: 56 + (i % 3) * 10,
            hp: 1,
            top: 1,
            a: -i * 0.65,
            v: 150 + i * 6
          });
      if (k === 4)
        for (let i = 0; i < 9; i++)
          I.push({
            i,
            x: W * (0.12 + 0.76 * ((i * 0.39) % 1)),
            y: H + 60,
            r: 44 + (i % 3) * 13,
            hp: 1,
            top: 1,
            a: -i * 0.4
          });
      if (k === 5) I.push({ x: -150, y: BY + 80, r: 132, hp: 9, top: 9, a: 0 });
      if (k === 6) {
        const o = Math.floor(r() * 3);
        for (let i = 0; i < 3; i++)
          I.push({ i, x: W * (0.22 + i * 0.28), y: BY + 20, r: 118, hp: 1, top: 1, a: 0, real: i === o });
      }
      if (k === 7) for (let i = 0; i < 6; i++) I.push({ i, x: g.boss.x, y: g.boss.y, r: 46, hp: 2, top: 2, a: 0 });
      if (k === 8)
        for (let i = 0; i < 16; i++)
          I.push({
            i,
            x: W * (0.08 + 0.84 * ((i * 0.381) % 1)),
            y: -60,
            r: 32,
            hp: 1,
            top: 1,
            a: -i * 0.28,
            v: 135 + (i % 4) * 14
          });
      if (k === 9)
        for (let i = 0; i < 9; i++)
          I.push({
            i,
            x: 0,
            y: H + 80,
            x0: W * (0.14 + 0.72 * ((i * 0.43) % 1)),
            dx: (i % 2 ? -1 : 1) * W * 0.08,
            r: 52 + (i % 3) * 9,
            hp: 1,
            top: 1,
            a: -i * 0.75
          });
      if (k === 10)
        for (let i = 0; i < 5; i++) {
          const p = this.tooth(i);
          I.push({ i, x: p.x, y: p.y - 26, r: 74, hp: 3, top: 3, a: -i * 0.22 });
        }
      if (k === 11)
        for (let i = 0; i < 6; i++)
          I.push({ i, x: 0, y: 0, r: 62, hp: 1, top: 1, a: -i * 0.95, to: [1, 3, 0, 4, 2, 1][i] });
      if (k === 12)
        for (let i = 0; i < 6; i++)
          I.push({ i, x: -120, y: 0, d: i % 2 ? -1 : 1, r: 64 + (i % 3) * 10, hp: 1, top: 1, a: -i * 0.95 });
      if (k === 13) I.push({ x: W + 160, y: BY + 90, r: 138, hp: 12, top: 12, a: 0 });
      // Brain freeze: a block of ice drops onto every tooth, one after another.
      if (k === 14)
        for (let i = 0; i < 5; i++) {
          const p = this.tooth(i);
          I.push({ i, x: p.x, y: p.y - 20, r: 76, hp: 3, top: 3, a: -i * 0.3 });
        }
      g.sp = { k, I, t: 0, n: I.length, help: 3 * DF.help, lim: 17 };
    }
    spStep(dt) {
      const g = this.g,
        P = g.sp,
        b = g.boss;
      if (!P) return;
      if (g.frozen > 0) {
        P.I = P.I.filter((o) => !o.dead);
        return;
      }
      P.t += dt;
      for (const o of P.I) {
        o.a += dt;
        o.hit = Math.max(0, (o.hit || 0) - dt * 5);
        if (o.a < 0 || o.dead) continue;
        if (P.k === 2) {
          const p = this.tooth(o.to),
            u = Math.min(1, o.a / 2.9);
          o.x = b.x + (p.x - b.x) * u;
          o.y = b.y - 60 + (p.y - 40 - b.y + 60) * u - Math.sin(u * 3.14) * 170;
          o.ang = Math.atan2(p.y - o.y, p.x - o.x);
          if (u >= 1) this.oops(o, o.to);
        }
        if (P.k === 3) {
          o.y += o.v * DF.fall * dt;
          if (o.y > TY - 70) this.oops(o, Math.max(0, Math.min(4, Math.round(((o.x - W / 2) / TX) * 2 + 2))));
        }
        if (P.k === 4) {
          o.y -= (90 + o.i * 7) * dt;
          o.x += Math.sin(o.a * 2 + o.i) * 1.3;
          if (o.y < H * 0.2) o.y = H * 0.8;
        }
        if (P.k === 5) {
          o.x += (W * 0.5 + Math.sin(o.a * 0.9) * W * 0.3 - o.x) * Math.min(1, dt * 1.6);
          o.ang = o.x / 110;
        }
        if (P.k === 6) {
          const u = Math.min(1, o.a / 2),
            q = (1 - u) * 4;
          o.x = W * (0.22 + o.i * 0.28) + Math.sin(o.a * 6 + o.i * 2.1) * q * 40;
          o.y = BY + 20 + Math.sin(o.a * 2.4 + o.i) * 16;
        }
        if (P.k === 7) {
          const A = o.a * 0.9 + o.i * 1.0472,
            q = Math.min(1, o.a * 2);
          o.x = b.x + Math.cos(A) * BS * 0.46 * q;
          o.y = b.y + Math.sin(A) * BS * 0.36 * q;
        }
        if (P.k === 8) {
          o.y += o.v * DF.fall * dt;
          o.x += Math.sin(o.a * 3 + o.i) * 1.1;
          if (o.y > TY - 60) {
            o.dead = 1;
            P.lost = (P.lost || 0) + 1;
            this.pop(o.x, o.y, ['#ff8ac0', '#ffd76a', '#7fe3ff'], 5, 160);
          }
        }
        if (P.k === 9) {
          const u = o.a / 2.5;
          o.x = o.x0 + o.dx * u;
          o.y = H + 80 - Math.sin(Math.min(1, u) * 3.1416) * H * 0.66;
          o.ang = o.a * 2.4;
          if (u >= 1) {
            o.dead = 1;
            P.lost = (P.lost || 0) + 1;
          }
        }
        if (P.k === 11) {
          const p = this.tooth(o.to);
          o.x = p.x;
          o.y = p.y - 40;
          o.k = Math.min(1, o.a / 2.6);
          if (o.a > 2.6) this.oops(o, o.to);
        }
        if (P.k === 12) {
          const u = o.a / 4.6;
          o.x = o.d > 0 ? -110 + (W + 220) * u : W + 110 - (W + 220) * u;
          o.b = Math.abs(Math.sin(o.a * 2.7));
          o.y = TY - 40 - o.b * H * 0.24;
          if (u >= 1) {
            o.dead = 1;
            P.lost = (P.lost || 0) + 1;
          }
        }
        if (P.k === 13) {
          o.x += (W * 0.5 + Math.sin(o.a * 0.8 + 2) * W * 0.27 - o.x) * Math.min(1, dt * 1.5);
          o.ang = o.x / 120;
        }
      }
      P.I = P.I.filter((o) => !o.dead);
      P.help -= dt;
      if (P.help <= 0 && P.I.length) {
        const o = P.I.find(
          (q) =>
            q.a > 0.3 &&
            (P.k !== 9 || q.y < H * 0.8) &&
            (P.k !== 12 || (q.x > 60 && q.x < W - 60)) &&
            (P.k !== 6 || (q.real && P.t > 7))
        );
        P.help = (P.k === 8 ? 0.3 : 0.7) * DF.help;
        if (o) {
          const i = [0, 1, 2, 3, 4].sort(
              (m, n) => Math.abs(this.tooth(m).x - o.x) - Math.abs(this.tooth(n).x - o.x)
            )[0],
            t = g.teeth[i],
            p = this.tooth(i);
          t.rec = t.flash = 1;
          t.a = Math.atan2(o.y - p.y, o.x - p.x);
          this.spHit(o, true);
        }
      }
      if (!P.I.length || P.t > P.lim) {
        const won = P.lost ? P.lost < P.n / 2 : P.t <= P.lim;
        g.sp = null;
        g.next = 5.4;
        if (won) {
          this.say('rex', 'spwin', 2);
          this.stun();
        } else this.say('rex', 'missed', 2);
      }
    }
    oops(o, i) {
      const g = this.g,
        p = this.tooth(i);
      o.dead = 1;
      g.sp.lost = (g.sp.lost || 0) + 1;
      g.teeth[i].goo = 1.6;
      g.shake = 0.4;
      this.fx('splat', 0.6);
      this.pop(p.x, p.y - 50, ['#ff9a3d', '#ffd76a', '#ffffff'], 16);
      this.word('Bonk!', p.x, p.y - 110, '#ff9ccf', 50);
    }
    spHit(o, auto) {
      const g = this.g,
        P = g.sp;
      if (!P || o.dead || o.a < 0) return;
      const C = [
        ['#ffb03b', '#ffe0a0'],
        ['#54e98a', '#1c8f4d'],
        ['#ff8a3d', '#ffd76a'],
        ['#b58adf', '#6f4a9e'],
        ['#a5e6ff', '#ffffff'],
        ['#c98b4a', '#5a3413'],
        ['#8ff0ff', '#ffffff'],
        ['#5fe0c0', '#ffd98a'],
        ['#ff8ac0', '#7fe3ff'],
        ['#fff0b0', '#ffd34d'],
        ['#e8942a', '#ffd27a'],
        ['#d9ff5c', '#fff27a'],
        ['#ffffff', '#ffd3e4'],
        ['#ff5ac8', '#5ff0ff'],
        ['#bdefff', '#a3e635']
      ][P.k];
      if (P.k === 6 && !o.real) {
        o.dead = 1;
        this.word('Boo!', o.x, o.y, '#ffffff', 76);
        this.pop(o.x, o.y, C, 18);
        this.fx('v6r', 0.5);
        return;
      }
      o.hp--;
      o.hit = 1;
      g.combo++;
      if (!auto) g.blast = Math.min(100, g.blast + 3);
      this.pop(o.x + (Math.random() - 0.5) * o.r, o.y + (Math.random() - 0.5) * o.r, C, 9, 300);
      this.fx(P.k === 0 || P.k === 10 ? 'wipe' : P.k === 4 ? 'pop' : 'v' + P.k + 'abc'[g.combo % 3], 0.6, 0.05);
      if (o.hp <= 0) {
        o.dead = 1;
        this.fx([0, 4, 9, 10, 12, 14].includes(P.k) ? 'pop' : P.k === 2 ? 'bounce' : 'zap', 0.5);
        this.pop(o.x, o.y, C, 24, 420);
        this.word(
          [
            'Clean!',
            'Wiggle off!',
            'Bounce!',
            'Smash!',
            'Pop!',
            'Crumbs!',
            'Found you!',
            'Crack!',
            'Swish!',
            'Popped!',
            'Clean!',
            'Zing!',
            'Squish!',
            'Candy crash!',
            'Shatter!'
          ][P.k],
          o.x,
          o.y - 40,
          '#ffd76a',
          50
        );
        if (P.k === 2) this.hurt(g.boss.x, g.boss.y, true);
        if (P.k === 6)
          P.I.forEach((q) => {
            q.dead = 1;
          });
      }
    }
    power() {
      const g = this.g;
      g.pu = { k: Math.floor((g.pn = (g.pn ?? -1) + 1) % 3), a: 0, x: -70, y: H * 0.5 };
      this.say('rex', 'power', 2);
      this.fx('star', 0.35);
    }
    getPower() {
      const g = this.g,
        P = g.pu;
      g.pu = null;
      g.pw = { k: P.k, t: 9 };
      this.fx('power', 0.6);
      this.pop(P.x, P.y, ['#ffd76a', '#ffffff', '#c98bff', '#7fe3ff'], 40, 460);
      this.word(['Triple shot!', 'Toothpaste cannon!', 'Rainbow beam!'][P.k], W / 2, H * 0.3, '#ffd76a', 84);
      this.say('rex', 'p' + P.k, 3);
    }
    extra(dt) {
      const g = this.g,
        b = g.boss,
        s = this.state;
      this.spStep(dt);
      this.powStep(dt);
      this.helpStep(dt);
      if (g.dizzy > 0) {
        g.dizzy = Math.max(0, g.dizzy - dt);
        g.dz -= dt;
        if (g.dz <= 0) {
          g.dz = 0.5;
          if (!g.aim) this.bonk(b.x + (Math.random() - 0.5) * 120, b.y, true);
        }
        if (g.dizzy <= 0) {
          g.next = Math.max(g.next, 2.4);
          if (g.taps > 5) this.word(g.taps + ' taps! Wow!', W / 2, H * 0.3, '#54e98a', 80);
        }
      }
      if (g.pu) {
        const P = g.pu;
        P.a += dt;
        P.x += W * 0.11 * dt;
        P.y = H * (W > H ? 0.47 : 0.42) + Math.sin(P.a * 2.2) * 60;
        if (P.x > W * 0.72) this.getPower();
      }
      if (g.pw) {
        g.pw.t -= dt;
        if (g.pw.k === 2 && g.brushing) {
          g.pw.d = (g.pw.d || 0) - dt;
          const to = g.aim || { x: b.x, y: b.y };
          g.pw.x = to.x;
          g.pw.y = to.y;
          if (g.pw.d <= 0) {
            g.pw.d = 0.13;
            this.fx('beam', 0.16, 0.2);
            for (const c of g.candy) if (Math.hypot(c.x - to.x, c.y - to.y) < 80) this.burst(c);
            if (!g.shell && !g.peek && !(g.sp && g.sp.k === 6))
              this.hurt(to.x + (Math.random() - 0.5) * 70, to.y + (Math.random() - 0.5) * 70);
            else if (g.shell) g.shell = Math.max(0.01, g.shell - 0.4);
          }
        }
        if (g.pw.t <= 0) g.pw = null;
      }
      const st = b.hp <= 0.33 ? 2 : b.hp <= 0.66 ? 1 : 0;
      if (st > (g.rage ?? st) && !g.sp && !g.peek) {
        this.act('roar', 1.3);
        g.mad = 1.3;
        g.shake = 0.8;
        this.fx('v' + this.voiceOf(s.boss) + 'r', 0.8);
        this.say('v', 'rage', 3);
        g.q = ['rex', 'rage', 2, g.t];
        g.next = Math.max(g.next, 3);
      }
      if (st > (g.rage ?? st)) g.rageAt = g.t;
      g.rage = Math.max(st, g.rage ?? st);
      g.mad = Math.max(0, (g.mad || 0) - dt);
      const z = this.zone();
      if (this.zq && g.sec < s.total - 9) {
        this.zq = 0;
        this.say('rex', 'z4', 3);
      }
      if (g.z !== undefined && g.z !== z) this.say('rex', 'z' + z, 3);
      g.z = z;
      if (g.blast >= 100 && !g.bl) {
        g.bl = 1;
        this.say('rex', 'blast', 2);
      }
      if (g.blast < 100) g.bl = 0;
      if (!g.talk && g.t - (g.lastTalk ?? 0) > 5.2) {
        g.chat = (g.chat || 0) + 1;
        if (g.chat % 3 === 2) {
          this.say('v', 'taunt', 1);
          if (!b.m && !g.sp && !g.peek && !g.dizzy && !g.frozen && !g.tp && g.sur.mood !== 1) this.act('hop', 0.9);
        } else this.say('rex', g.combo > 40 && g.chat % 3 === 0 ? 'streak' : g.chat % 2 ? 'idle' : 'hit', 1);
      }
    }
    director() {
      const g = this.g,
        b = g.boss,
        s = this.state;
      if (g.tp || g.hp || g.frozen || g.sp || g.peek || g.dizzy > 0 || g.shell > 0 || g.star > 0) {
        g.next = Math.max(g.next, 2.2);
        b.wind = 0;
        return;
      }
      if (g.sec < 13 || g.en) return;
      if (s.duo && !g.hf && g.sec > 18 && g.t - (g.lastHF ?? 0) > 26) {
        this.five0();
        g.next = 4;
        return;
      }
      if (!g.brushing) {
        g.next = 1;
        return;
      }
      const L = [
          'candy',
          'dodge',
          'special',
          'power',
          'bugs',
          'lunge',
          'peek',
          'candy',
          'wall',
          'power',
          'dodge',
          'special',
          'star',
          'bugs',
          'candy',
          'peek',
          'power',
          'lunge',
          'special'
        ],
        S = g.sur,
        pick = () => L[(S.off + g.evt++ * S.step) % 19];
      let k = pick();
      if (k === g.lk) k = pick();
      g.lk = k;
      // The special attack belongs to the drawn villain (tentacles, fire swords), so a parent's villain throws candy.
      if (k === 'special' && BOSS[s.boss].custom) k = 'candy';
      if (S.mood === 4 && Math.random() < 0.3) k = Math.random() < 0.5 ? 'dodge' : 'peek';
      if (S.mood === 2 && Math.random() < 0.3) k = 'lunge';
      g.next = S.mood === 1 ? 5.2 : 4;
      if (k === 'candy') {
        this.toss(DF.toss);
        this.say('rex', 'candy', 2);
      }
      if (k === 'bugs') {
        g.bugs = g.bugs.concat([0, 1, 2, 3, 4].map((i) => this.bug(i)));
        this.say('rex', 'bugs', 2);
      }
      if (k === 'wall') {
        g.shell = 10;
        this.fx('shield', 0.4, 0, 0.7);
        this.word('Slime wall!', W / 2, H * 0.3, '#8ff0b0', 70);
        this.say('rex', 'wall', 2);
      }
      if (k === 'star') {
        g.star = 10;
        g.starGot = 0;
        this.fx('star', 0.5);
        this.say('rex', 'star', 2);
      }
      if (k === 'dodge') {
        b.dir = Math.random() < 0.5 ? -1 : 1;
        this.act('dodge', 1.9);
        this.fx('whoosh', 0.5);
        this.say('v', 'taunt', 2);
        g.next = 2.6;
      }
      if (k === 'lunge') {
        this.act('lunge', 1);
        this.fx('v' + this.voiceOf(s.boss) + 'r', 0.75);
        g.shake = 0.6;
        for (const t of g.teeth) t.jump = 1;
        g.next = 2.4;
        setTimeout(() => {
          if (this.live && this.g === g) this.toss(1);
        }, 700);
      }
      if (k === 'special') this.special();
      if (k === 'peek') {
        g.peek = { t: 0, i: -1, got: 0, o: g.evt };
        this.say('rex', 'peek', 3);
      }
      if (k === 'power') {
        this.power();
        g.next = 5;
      }
      g.next *= DF.gap;
    }
    bonk(x, y, auto) {
      const g = this.g;
      if (!auto) {
        g.taps = (g.taps || 0) + 1;
        g.blast = Math.min(100, g.blast + 2);
      }
      this.fx('bonk', auto ? 0.3 : 0.6, 0.04);
      this.word(
        auto ? 'Bop!' : ['Pow!', 'Bop!', 'Bonk!', 'Wham!'][g.taps % 4],
        x + (Math.random() - 0.5) * 160,
        y - 40 - Math.random() * 90,
        ['#ffd76a', '#8ff5ff', '#ff9ccf'][g.taps % 3],
        56
      );
      this.hurt(x, y, true);
    }
    poke(p) {
      const g = this.g,
        b = g.boss,
        s = this.state,
        near = Math.hypot(p.x - b.x, p.y - b.y) < BS * 0.32 * (1 - PB * (g.p || 0));
      if (near && s.view === 'win') {
        this.act('spin', 0.8);
        this.fx('power', 0.4);
        this.pop(p.x, p.y, ['#ff8ac0', '#ffd76a', '#ffffff'], 26, 380);
        this.say('v', 'thanks', 1);
        return;
      }
      if (near && s.view === 'ready' && p.y < TY + PY - 90) {
        this.act('hop', 0.8);
        this.fx('v' + this.voiceOf(s.boss) + 'r', 0.5, 0.8);
        this.say('v', 'taunt', 1);
        return;
      }
      for (let i = 0; i < 5; i++) {
        const q = this.tooth(i);
        const go = s.view === 'play' && s.phase === 'brush' && g.teeth[i].pow >= 100;
        if (Math.hypot(p.x - q.x, p.y - q.y) < (go ? 86 : 60) * q.s) {
          if (go) {
            this.usePow(i);
            return true;
          }
          if (s.view === 'ready') {
            g.teeth[i].jump = 1;
            g.met = [i, g.t];
            this.say('t', 'i' + i, 3);
            return true;
          }
          if (s.view === 'play') this.word(TN[i], q.x, q.y - 110, TC[i], 44);
          g.teeth[i].jump = 1;
          this.fx('bounce', 0.4, 0.1);
          if (s.view !== 'play') this.say('rex', 'yay', 1);
          return true;
        }
      }
      return false;
    }
    tapAt(p) {
      const g = this.g,
        b = g.boss;
      let hit = false;
      if (this.fiveTap(p)) return true;
      if (g.pu && Math.hypot(p.x - g.pu.x, p.y - g.pu.y) < 100) {
        this.getPower();
        return true;
      }
      if (g.sp)
        for (const o of g.sp.I)
          if (!o.dead && o.a >= 0 && Math.hypot(p.x - o.x, p.y - o.y) < o.r + 26) {
            this.spHit(o);
            hit = true;
            if (g.sp.k === 6) break;
          }
      if (hit) return true;
      const P = g.peek;
      if (P && P.up > 0.4 && !P.hit && Math.hypot(p.x - b.x, p.y - (b.y - BS * 0.2)) < BS * 0.3) {
        P.hit = 1;
        P.got++;
        P.t = (Math.floor(P.t / 1.7) + 0.74) * 1.7;
        this.bonk(p.x, p.y);
        this.word(P.got + ' of 3', b.x, b.y - BS * 0.42, '#ffd76a', 60);
        this.say('v', 'hurt', 2);
        return true;
      }
      if (g.dizzy > 0 && Math.hypot(p.x - b.x, p.y - b.y) < BS * 0.4) {
        this.bonk(p.x, p.y);
        return true;
      }
      return false;
    }
    endStep(dt) {
      const g = this.g,
        b = g.boss,
        s = this.state,
        o = g.end;
      g.end += dt;
      const at = (t) => o < t && g.end >= t;
      if (at(0.03)) {
        this.say('rex', 'brush', 3);
        this.word('Giant toothbrush!', W / 2, H * 0.3, '#ffffff', 84);
        this.fx('whoosh', 0.7);
      }
      if (g.end > 0.7 && g.end < 3.2) {
        this.fx('scrub', 0.5, 0.8, 1);
        if (Math.random() < 0.6)
          g.stick.push({
            x: (Math.random() - 0.5) * 0.6,
            y: (Math.random() - 0.5) * 0.75,
            r: 22 + Math.random() * 26,
            a: 0
          });
        if (g.stick.length > 46) g.stick.shift();
        b.hit = 0.4;
        b.kx = Math.sin(g.t * 16) * 12;
        if (Math.random() < 0.3)
          this.pop(b.x + (Math.random() - 0.5) * 260, b.y + (Math.random() - 0.5) * 260, ['#ffffff', '#bfefff'], 5);
        if (at(1.6)) this.say('v', 'hurt', 3);
      }
      if (at(3.3)) {
        g.stick = [];
        g.shake = 1;
        this.fx('blast', 0.7);
        b.arm = 1;
        this.act('spin', 0.9);
        this.word(BOSS[s.boss].name + ' is clean!', W / 2, H * 0.3, '#ffffff', 80);
        this.pop(b.x, b.y, ['#ffffff', '#7fd8ff', '#ffd76a', '#54e98a'], 150, 780);
        for (const t of g.teeth) t.jump = 1;
      }
      if (at(3.9)) this.say('v', 'thanks', 3);
      if (g.end > 5.2) this.party(dt);
      if (at(5.2)) {
        this.fx('party', 0.75, 0, 1);
        this.fx('claps', 0.5, 0, 1);
      }
      if (at(9.1)) this.fx('claps', 0.5, 0, 1);
      if (at(6.6)) {
        this.say('rex', 'party', 2);
        g.shake = 0.3;
      }
      if (g.end > 5.2) for (const t of g.teeth) if (t.jump <= 0) t.jump = 0.9;
      if (g.end > 11) {
        g.end = 0;
        this.setState({ view: 'win' });
        options.onPartyOver?.();
        this.fx('win', 0.7, 0, 1);
        g.lastTalk = g.t;
        g.wonAt = g.t;
      }
    }
    bubble(c) {
      const g = this.g,
        q = g.bub,
        b = g.boss;
      if (!q || g.t > q.end) return;
      const V = this.state.view,
        wide = W > H,
        k = Math.min(1, (g.t - q.t) * 7),
        fs = 24,
        mw = wide ? 270 : 300;
      c.font = `800 ${fs}px 'Plus Jakarta Sans', sans-serif`;
      const L = [];
      let l = '';
      for (const w of q.text.split(' ')) {
        if (l && c.measureText(l + ' ' + w).width > mw) {
          L.push(l);
          l = w;
        } else l = l ? l + ' ' + w : w;
      }
      L.push(l);
      const bw = Math.max(...L.map((x) => c.measureText(x).width)) + 44,
        bh = L.length * 30 + 30,
        pan = V !== 'play' || this.state.opt;
      let x, y;
      if (wide) {
        x = pan ? 100 : W - 24 - bw;
        y = pan ? 24 : 312;
      } else {
        x = pan ? W - 24 - bw : 24;
        y = pan ? 24 : 250;
      }
      c.save();
      c.translate(x + bw / 2, y + bh / 2);
      c.scale(0.6 + k * 0.4 + Math.sin(k * 3.14) * 0.12, 0.6 + k * 0.4 + Math.sin(k * 3.14) * 0.12);
      c.translate(-bw / 2, -bh / 2);
      c.fillStyle = '#ffffff';
      c.strokeStyle = '#0c1a26';
      c.lineWidth = 7;
      c.lineJoin = 'round';
      const tx = Math.max(-150, Math.min(bw + 150, b.x - x)),
        ty = Math.max(bh + 34, Math.min(bh + 90, b.y - y));
      const bx = Math.max(34, Math.min(bw - 34, tx));
      const tail = () => {
        c.beginPath();
        c.moveTo(bx - 17, bh - 8);
        c.lineTo(bx + (tx - bx) * 0.35, Math.min(ty, bh + 38));
        c.lineTo(bx + 17, bh - 8);
        c.closePath();
      };
      c.beginPath();
      c.roundRect(0, 0, bw, bh, 24);
      c.stroke();
      tail();
      c.stroke();
      c.beginPath();
      c.roundRect(0, 0, bw, bh, 24);
      c.fill();
      tail();
      c.fill();
      c.fillStyle = '#12202c';
      c.textAlign = 'center';
      L.forEach((t, i) => c.fillText(t, bw / 2, 38 + i * 30));
      c.restore();
    }
    drawBack(c) {
      const g = this.g;
      this.beams(c);
      if (g.mad > 0) {
        c.fillStyle = `rgba(255, 40, 60, ${0.34 * Math.abs(Math.sin(g.mad * 7))})`;
        c.fillRect(-20, -20, W + 40, H + 40);
      }
    }
    drawOver(c) {
      const g = this.g,
        b = g.boss,
        s = this.state,
        P = g.sp,
        INK = '#0c1a26',
        R = (x, y, r) => {
          c.beginPath();
          c.arc(x, y, r, 0, 6.2832);
        },
        both = (f, w) => {
          c.lineJoin = c.lineCap = 'round';
          c.strokeStyle = INK;
          c.lineWidth = w || 9;
          c.stroke();
          c.fillStyle = f;
          c.fill();
        };
      if (g.rage && s.view === 'play' && !g.end && !g.peek && !g.dizzy)
        for (let i = 0; i < 4 * g.rage; i++) {
          const a = (g.t * 0.9 + i / (4 * g.rage)) % 1,
            d = i % 2 ? 1 : -1;
          c.globalAlpha = (1 - a) * 0.7;
          c.fillStyle = '#ffffff';
          R(b.x + d * (BS * 0.2 + a * 60), b.y - BS * 0.34 - a * 90, 12 + a * 22);
          c.fill();
        }
      c.globalAlpha = 1;
      if (g.dizzy > 0) {
        for (let i = 0; i < 5; i++) {
          const a = g.t * 3 + i * 1.2566,
            x = b.x + Math.cos(a) * BS * 0.28,
            y = b.y - BS * 0.4 + Math.sin(a) * 34,
            r = 20 + Math.sin(a) * 5;
          c.beginPath();
          for (let k = 0; k < 10; k++) {
            const q = k % 2 ? r * 0.48 : r;
            c.lineTo(x + Math.sin(k * 0.6283 + a) * q, y - Math.cos(k * 0.6283 + a) * q);
          }
          c.closePath();
          both('#ffd76a', 7);
        }
      }
      if (P) {
        for (const o of P.I) {
          if (o.a < 0) continue;
          const j = o.hit ? (Math.random() - 0.5) * 12 * o.hit : 0;
          c.save();
          c.translate(o.x + j, o.y);
          const S = 1 + (o.hit || 0) * 0.12;
          if (P.k === 0) {
            const q = ((0.45 + (0.55 * o.hp) / o.top) * Math.min(1, o.a * 6) * o.r) / 84;
            c.scale(q, q);
            c.beginPath();
            for (let i = 0; i <= 40; i++) {
              const A = i * 0.15708,
                w = 78 + Math.sin(A * 5 + o.x) * 15 + (Math.sin(A) > 0.5 ? 22 * Math.abs(Math.sin(A * 4)) : 0);
              c.lineTo(Math.cos(A) * w, Math.sin(A) * w);
            }
            c.closePath();
            both('#e8942a', 12);
            c.fillStyle = 'rgba(255, 226, 160, .9)';
            c.beginPath();
            c.ellipse(-26, -32, 25, 13, -0.5, 0, 6.28);
            c.fill();
            R(14, -46, 7);
            c.fill();
          }
          if (P.k === 1) {
            const u = Math.min(1, o.a * 2),
              h = 430 * u;
            c.translate(0, GY + 40 - o.y);
            const wv = (y) => Math.sin(g.t * 3 + o.x + y * 0.013) * 30 * (y / 430);
            const side = (d) => {
              const L = [];
              for (let i = 0; i <= 12; i++) {
                const y = (h * i) / 12;
                L.push([wv(y) + d * (38 - (27 * i) / 12), -y]);
              }
              return L;
            };
            c.fillStyle = '#5b1730';
            c.beginPath();
            c.ellipse(0, 0, 70, 20, 0, 0, 6.28);
            c.fill();
            c.beginPath();
            c.ellipse(0, 0, 38, 11, 0, 0, 3.15);
            both('#35b56a', 12);
            c.beginPath();
            for (const [x, y] of side(-1)) c.lineTo(x, y);
            for (const [x, y] of side(1).reverse()) c.lineTo(x, y);
            c.closePath();
            both(o.hit > 0.5 ? '#ffffff' : '#35b56a', 12);
            c.fillStyle = o.hit > 0.5 ? '#ffffff' : '#35b56a';
            c.beginPath();
            c.ellipse(0, 0, 36, 10, 0, 0, 6.28);
            c.fill();
            c.fillStyle = '#c5f7d2';
            for (let i = 1; i < 7; i++) {
              const y = (h * i) / 8;
              c.beginPath();
              c.ellipse(wv(y) + 9 - i, -y, 11 - i, 8 - i * 0.6, 0, 0, 6.28);
              c.fill();
            }
          }
          if (P.k === 2) {
            c.rotate(o.ang || 0);
            c.beginPath();
            c.moveTo(-86, 0);
            for (let i = 0; i < 5; i++) c.quadraticCurveTo(-60 + i * 12, -34 - Math.random() * 9, -44 + i * 20, -17);
            c.lineTo(62, 0);
            for (let i = 4; i >= 0; i--) c.quadraticCurveTo(-50 + i * 20, 34 + Math.random() * 9, -56 + i * 14, 17);
            c.closePath();
            both('#ff7a2d', 9);
            c.beginPath();
            c.moveTo(-34, -10);
            c.lineTo(40, -9);
            c.lineTo(58, 0);
            c.lineTo(40, 9);
            c.lineTo(-34, 10);
            c.closePath();
            both('#ffe08a', 5);
            c.beginPath();
            c.roundRect(-44, -20, 11, 40, 4);
            both('#8d2a20', 5);
          }
          if (P.k === 3) {
            c.rotate(o.a * 1.6);
            c.scale(o.r / 56, o.r / 56);
            c.beginPath();
            for (let i = 0; i < 8; i++) {
              const q = 50 + ((i * 7) % 3) * 8;
              c.lineTo(Math.cos(i * 0.785) * q, Math.sin(i * 0.785) * q);
            }
            c.closePath();
            both('#9a6ad0', 11);
            c.fillStyle = '#d9bcf7';
            c.beginPath();
            c.moveTo(-30, -26);
            c.lineTo(6, -40);
            c.lineTo(2, -8);
            c.closePath();
            c.fill();
            c.fillStyle = '#6f4a9e';
            c.beginPath();
            c.moveTo(8, 8);
            c.lineTo(40, 2);
            c.lineTo(20, 36);
            c.closePath();
            c.fill();
          }
          if (P.k === 4) {
            R(0, 0, o.r);
            c.strokeStyle = INK;
            c.lineWidth = 9;
            c.stroke();
            c.fillStyle = 'rgba(140, 220, 255, .78)';
            c.fill();
            c.strokeStyle = '#ffffff';
            c.lineWidth = 5;
            R(0, 0, o.r - 6);
            c.stroke();
            c.fillStyle = '#ffffff';
            c.beginPath();
            c.ellipse(-o.r * 0.36, -o.r * 0.4, o.r * 0.24, o.r * 0.14, -0.7, 0, 6.28);
            c.fill();
            for (let i = 0; i < 3; i++) {
              R(Math.cos(i * 2 + o.a) * o.r * 0.4, o.r * 0.25 + Math.sin(i * 3 + o.a * 2) * o.r * 0.2, 5);
              c.fill();
            }
          }
          if (P.k === 5) {
            c.rotate(o.ang || 0);
            c.scale(S, S);
            const n = o.hp / o.top;
            c.beginPath();
            for (let i = 0; i <= 36; i++) {
              const A = i * 0.17453,
                bite = i / 36 > n ? 0.62 + 0.12 * Math.sin(i * 2.6) : 1;
              c.lineTo(Math.cos(A) * o.r * bite, Math.sin(A) * o.r * bite);
            }
            c.closePath();
            both('#d79a55', 13);
            c.fillStyle = '#5a3413';
            for (let i = 0; i < 9; i++) {
              const A = i * 2.4,
                q = 18 + i * 9;
              if ((A % 6.28) / 6.28 < n) {
                c.beginPath();
                c.ellipse(Math.cos(A) * q, Math.sin(A) * q, 13, 10, A, 0, 6.28);
                c.fill();
              }
            }
            c.rotate(-(o.ang || 0));
            c.fillStyle = INK;
            for (const x of [-32, 32]) {
              c.beginPath();
              c.ellipse(x, -18, 11, 15, 0, 0, 6.28);
              c.fill();
            }
            c.lineWidth = 9;
            c.strokeStyle = INK;
            c.beginPath();
            c.moveTo(-54, -48);
            c.lineTo(-20, -36);
            c.moveTo(54, -48);
            c.lineTo(20, -36);
            c.stroke();
            c.beginPath();
            c.arc(0, 18, 28, 0.2, 2.94);
            c.closePath();
            c.fillStyle = '#ffffff';
            c.fill();
            c.lineWidth = 7;
            c.stroke();
          }
          if (P.k === 6) {
            const m = this.pic(BOSS[6].pic),
              F = m.width / 2,
              st = b.hp <= 0.2 ? 2 : b.hp <= 0.5 ? 1 : 0,
              gg = o.real && o.a > 2 && Math.sin(o.a * 2.6) > 0.25,
              q = 300 * (1 + (gg ? Math.sin(o.a * 34) * 0.05 : 0));
            c.rotate(gg ? Math.sin(o.a * 34) * 0.06 : Math.sin(o.a * 1.7 + o.i) * 0.05);
            if (m.ok) c.drawImage(m, (st % 2) * F, Math.floor(st / 2) * F, F, F, -q / 2, -q / 2, q, q);
            if (gg) {
              c.font = "800 34px 'Plus Jakarta Sans', sans-serif";
              c.textAlign = 'center';
              c.lineWidth = 8;
              c.strokeStyle = INK;
              c.strokeText('Hee hee!', 0, -132);
              c.fillStyle = '#ffffff';
              c.fillText('Hee hee!', 0, -132);
            }
          }
          if (P.k === 7) {
            c.rotate(Math.sin(o.a * 2 + o.i) * 0.2);
            c.scale(S, S);
            c.beginPath();
            c.moveTo(0, -54);
            c.lineTo(28, -18);
            c.lineTo(20, 40);
            c.lineTo(-20, 40);
            c.lineTo(-28, -18);
            c.closePath();
            both(o.hit > 0.5 ? '#ffffff' : o.i % 2 ? '#4fd1b8' : '#ffc062', 11);
            c.fillStyle = 'rgba(255,255,255,.55)';
            c.beginPath();
            c.moveTo(0, -48);
            c.lineTo(-22, -16);
            c.lineTo(-14, 34);
            c.lineTo(-4, -10);
            c.closePath();
            c.fill();
            if (o.hp < o.top) {
              c.strokeStyle = INK;
              c.lineWidth = 5;
              c.beginPath();
              c.moveTo(16, -28);
              c.lineTo(2, -4);
              c.lineTo(12, 12);
              c.lineTo(0, 32);
              c.stroke();
            }
          }
          if (P.k === 8) {
            c.rotate(o.i + o.a * 2);
            c.beginPath();
            c.roundRect(-34, -12, 68, 24, 12);
            both(['#ff5a8a', '#ffd23f', '#46c8ff', '#6fe07a', '#b37bff'][o.i % 5], 9);
            c.fillStyle = 'rgba(255, 255, 255, .65)';
            c.beginPath();
            c.roundRect(-24, -8, 36, 6, 3);
            c.fill();
          }
          if (P.k === 9) {
            c.rotate(o.ang || 0);
            c.scale(o.r / 56, o.r / 56);
            const L = [
              [-26, 6, 27],
              [24, 10, 28],
              [-4, -26, 28],
              [2, 22, 25],
              [30, -18, 18],
              [-32, -20, 18]
            ];
            c.fillStyle = INK;
            for (const [x, y, q] of L) {
              R(x, y, q + 6);
              c.fill();
            }
            c.fillStyle = '#ffe37a';
            for (const [x, y, q] of L) {
              R(x, y, q);
              c.fill();
            }
            c.fillStyle = '#fffbe6';
            for (const [x, y, q] of L) {
              R(x - 4, y - 5, q * 0.72);
              c.fill();
            }
            c.fillStyle = '#d98a2b';
            R(4, 4, 9);
            c.fill();
          }
          if (P.k === 10) {
            const n = o.hp / o.top,
              u = Math.min(1, o.a * 1.6);
            c.globalAlpha = 0.95;
            c.scale(0.62 + 0.38 * n, 1);
            c.beginPath();
            c.moveTo(-72, -46);
            c.quadraticCurveTo(0, -84, 72, -46);
            let x = 72;
            for (let i = 0; i < 4; i++) {
              const h = (34 + ((i * 37 + o.i * 23) % 50) + Math.sin(g.t * 2 + i) * 5) * u * (0.5 + 0.5 * n);
              c.lineTo(x, -20 + h);
              c.quadraticCurveTo(x - 18, h + 18, x - 30, -20 + h);
              c.lineTo(x - 30, -8);
              x -= 36;
              c.quadraticCurveTo(x + 3, -20, x, -8);
            }
            c.closePath();
            both('#c9781c', 10);
            c.fillStyle = 'rgba(255, 220, 140, .85)';
            c.beginPath();
            c.ellipse(-26, -52, 30, 8, -0.12, 0, 6.28);
            c.fill();
            c.globalAlpha = 1;
          }
          if (P.k === 11) {
            const q = 1 - (o.k || 0);
            c.strokeStyle = 'rgba(12, 26, 38, .55)';
            c.lineWidth = 16;
            R(0, 0, 50 + q * 74);
            c.stroke();
            c.strokeStyle = q < 0.35 ? '#ff5a5a' : '#eaff5c';
            c.lineWidth = 9;
            R(0, 0, 50 + q * 74);
            c.stroke();
            c.rotate(-0.5);
            c.beginPath();
            c.moveTo(-54, 0);
            c.quadraticCurveTo(-34, -40, 0, -38);
            c.quadraticCurveTo(34, -40, 54, 0);
            c.quadraticCurveTo(34, 40, 0, 38);
            c.quadraticCurveTo(-34, 40, -54, 0);
            c.closePath();
            both('#f4e93a', 9);
            c.fillStyle = '#ffffff';
            for (const [x, y] of [
              [-18, -12],
              [8, -20],
              [22, 2],
              [-6, 14],
              [-28, 6],
              [10, 20]
            ]) {
              R(x, y, 4.5);
              c.fill();
            }
            c.rotate(0.5);
            c.fillStyle = INK;
            for (const x of [-13, 13]) {
              c.beginPath();
              c.ellipse(x, -4, 5, 7, 0, 0, 6.28);
              c.fill();
            }
            c.strokeStyle = INK;
            c.lineWidth = 5;
            c.beginPath();
            c.moveTo(-24, -20);
            c.lineTo(-8, -14);
            c.moveTo(24, -20);
            c.lineTo(8, -14);
            c.stroke();
            c.beginPath();
            c.arc(0, 18, 9, 3.4, 6.02);
            c.stroke();
          }
          if (P.k === 12) {
            const q = 1 - Math.max(0, 0.24 - (o.b || 0)) * 1.3,
              z = o.r / 60;
            c.scale(z * (2 - q), z * q);
            c.beginPath();
            c.roundRect(-52, -44, 104, 88, 30);
            both(o.i % 2 ? '#ffe0ec' : '#ffffff', 11);
            c.fillStyle = 'rgba(150, 190, 225, .35)';
            c.beginPath();
            c.roundRect(-44, 14, 88, 22, 14);
            c.fill();
            c.fillStyle = INK;
            for (const x of [-17, 17]) {
              c.beginPath();
              c.ellipse(x, -6, 6, 9, 0, 0, 6.28);
              c.fill();
            }
            c.strokeStyle = INK;
            c.lineWidth = 6;
            c.beginPath();
            c.moveTo(-30, -26);
            c.lineTo(-10, -18);
            c.moveTo(30, -26);
            c.lineTo(10, -18);
            c.stroke();
            c.beginPath();
            c.arc(0, 10, 11, 0.15, 2.99);
            c.closePath();
            c.fillStyle = '#ff7aa8';
            c.fill();
            c.stroke();
          }
          if (P.k === 13) {
            const Q = ['#ff4fb0', '#ffd23f', '#54e98a', '#46c8ff', '#b37bff', '#ffffff'],
              left = Math.ceil(o.hp / 2),
              R0 = 54 + left * 14;
            o.r = R0;
            c.rotate(o.ang || 0);
            c.scale(S, S);
            R(0, 0, R0);
            both(Q[left % 6], 13);
            for (let i = left - 1; i >= 1; i--) {
              c.fillStyle = Q[i % 6];
              R(0, 0, 40 + i * 14);
              c.fill();
            }
            c.fillStyle = '#2a49c8';
            R(0, 0, 47);
            c.fill();
            if (o.hp % 2) {
              c.strokeStyle = INK;
              c.lineWidth = 6;
              c.beginPath();
              c.moveTo(R0 * 0.9, -20);
              c.lineTo(R0 * 0.62, 6);
              c.lineTo(R0 * 0.78, 26);
              c.moveTo(-R0 * 0.9, 16);
              c.lineTo(-R0 * 0.66, -8);
              c.stroke();
            }
            c.rotate(-(o.ang || 0));
            c.fillStyle = INK;
            c.fillStyle = '#ffe14d';
            for (const x of [-18, 18]) {
              c.beginPath();
              c.ellipse(x, -8, 9, 11, 0, 0, 6.28);
              c.fill();
            }
            c.fillStyle = INK;
            for (const x of [-16, 16]) {
              R(x, -6, 4.5);
              c.fill();
            }
            c.lineWidth = 6;
            c.strokeStyle = INK;
            c.beginPath();
            c.moveTo(-32, -26);
            c.lineTo(-10, -17);
            c.moveTo(32, -26);
            c.lineTo(10, -17);
            c.stroke();
            c.beginPath();
            c.arc(0, 12, 17, 0.2, 2.94);
            c.closePath();
            c.fillStyle = '#ffffff';
            c.fill();
            c.lineWidth = 5;
            c.stroke();
            c.fillStyle = 'rgba(255, 255, 255, .6)';
            c.beginPath();
            c.ellipse(-R0 * 0.5, -R0 * 0.62, 20, 9, -0.7, 0, 6.28);
            c.fill();
          }
          if (P.k === 14) {
            const u = Math.min(1, o.a * 3);
            c.translate(0, -(1 - u) * 320);
            c.scale(S, S);
            const block = () => {
              c.beginPath();
              c.moveTo(-50, -68);
              c.quadraticCurveTo(0, -78, 50, -68);
              c.quadraticCurveTo(70, -66, 70, -46);
              c.quadraticCurveTo(78, 0, 68, 48);
              c.quadraticCurveTo(66, 68, 46, 68);
              c.quadraticCurveTo(0, 76, -46, 68);
              c.quadraticCurveTo(-68, 66, -68, 46);
              c.quadraticCurveTo(-76, 0, -70, -46);
              c.quadraticCurveTo(-70, -66, -50, -68);
              c.closePath();
            };
            c.globalAlpha = 0.72;
            block();
            both('#bdefff', 10);
            c.globalAlpha = 1;
            c.fillStyle = '#a3e635';
            c.beginPath();
            c.moveTo(-62, -62);
            c.quadraticCurveTo(0, -86, 62, -62);
            c.quadraticCurveTo(58, -30, 44, -48);
            c.quadraticCurveTo(26, -12, 10, -52);
            c.quadraticCurveTo(-8, -28, -24, -52);
            c.quadraticCurveTo(-44, -20, -62, -62);
            c.closePath();
            c.fill();
            c.fillStyle = 'rgba(255, 255, 255, .85)';
            c.beginPath();
            c.ellipse(-38, -8, 10, 26, 0.2, 0, 6.28);
            c.fill();
            // One crack for every tap.
            c.strokeStyle = INK;
            c.lineWidth = 6;
            if (o.hp < 3) {
              c.beginPath();
              c.moveTo(56, -40);
              c.lineTo(16, -14);
              c.lineTo(32, 8);
              c.lineTo(-4, 30);
              c.stroke();
            }
            if (o.hp < 2) {
              c.beginPath();
              c.moveTo(-58, 30);
              c.lineTo(-20, 14);
              c.lineTo(-30, -6);
              c.lineTo(-2, -28);
              c.moveTo(-20, 14);
              c.lineTo(6, 54);
              c.stroke();
            }
          }
          c.restore();
          if (![0, 1, 6, 8, 10, 11, 14].includes(P.k)) {
            c.strokeStyle = 'rgba(255, 255, 255, .9)';
            c.lineWidth = 5;
            c.setLineDash([16, 13]);
            c.lineDashOffset = -g.t * 40;
            R(o.x, o.y, o.r + 17 + Math.sin(g.t * 9) * 4);
            c.stroke();
            c.setLineDash([]);
          }
        }
      }
      if (g.peek && g.peek.up > 0.5 && !g.peek.hit) {
        c.strokeStyle = '#ffd76a';
        c.lineWidth = 9;
        c.setLineDash([20, 15]);
        c.lineDashOffset = -g.t * 50;
        R(b.x, b.y - BS * 0.2, BS * 0.23 + Math.sin(g.t * 10) * 7);
        c.stroke();
        c.setLineDash([]);
      }
      if (g.pw && g.pw.k === 2 && g.pw.x) {
        const z = this.zone();
        for (const i of [z, z === 2 ? 0 : 2]) {
          const p = this.tooth(i),
            x0 = p.x + (i < 3 ? 44 : -44) * p.s,
            y0 = p.y + 10;
          const A = Math.atan2(g.pw.y - y0, g.pw.x - x0),
            nx = -Math.sin(A),
            ny = Math.cos(A);
          g.teeth[i].a = A;
          g.teeth[i].flash = 0.8;
          ['#ff5a6e', '#ffa23d', '#ffe14d', '#54e98a', '#5fbaff', '#b46bff'].forEach((q, k) => {
            const d = (k - 2.5) * 8,
              w = Math.sin(g.t * 20 + k) * 3;
            c.strokeStyle = q;
            c.lineWidth = 9;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(x0 + Math.cos(A) * 90 + nx * d * 0.6, y0 + Math.sin(A) * 90 + ny * d * 0.6);
            c.lineTo(g.pw.x + nx * (d + w), g.pw.y + ny * (d + w));
            c.stroke();
          });
          c.fillStyle = '#ffffff';
          R(g.pw.x, g.pw.y, 34 + Math.random() * 12);
          c.fill();
        }
      }
      if (g.pu) {
        const q = g.pu,
          r = 62 + Math.sin(g.t * 6) * 4;
        c.save();
        c.translate(q.x, q.y);
        R(0, 0, r);
        both('#7a3df0', 10);
        c.strokeStyle = '#ffe14d';
        c.lineWidth = 7;
        R(0, 0, r - 7);
        c.stroke();
        c.lineWidth = 6;
        c.strokeStyle = INK;
        if (q.k === 0)
          for (const [x, y] of [
            [-22, 12],
            [22, 12],
            [0, -20]
          ]) {
            R(x, y, 15);
            both('#bff0ff', 7);
          }
        if (q.k === 1) {
          c.rotate(-0.5);
          c.beginPath();
          c.roundRect(-32, -17, 50, 34, 8);
          both('#ffffff', 7);
          c.fillStyle = '#ff5a6e';
          c.fillRect(-32, -5, 50, 10);
          c.beginPath();
          c.roundRect(18, -9, 15, 18, 3);
          both('#54e98a', 6);
        }
        if (q.k === 2)
          ['#ff5a6e', '#ffe14d', '#54e98a', '#5fbaff'].forEach((h, i) => {
            c.strokeStyle = h;
            c.lineWidth = 8;
            c.beginPath();
            c.arc(0, 18, 38 - i * 8, 3.1416, 6.2832);
            c.stroke();
          });
        c.restore();
        c.fillStyle = 'rgba(255,255,255,.85)';
        c.beginPath();
        c.ellipse(q.x - 24, q.y - 34, 15, 8, -0.6, 0, 6.28);
        c.fill();
      }
      if (g.end > 0.1 && g.end < 3.6) {
        const e = g.end,
          inn = Math.min(1, e / 0.7),
          out = Math.max(0, (e - 3.1) / 0.5),
          sx = b.x + Math.sin(e * 7.5) * BS * 0.27,
          sy = b.y - 20 + Math.sin(e * 3.1) * BS * 0.2;
        c.save();
        c.translate(sx + (1 - inn) * W + out * W, sy);
        c.rotate(-0.5 + Math.sin(e * 7.5) * 0.1);
        c.scale(1.25, 1.25);
        c.beginPath();
        c.roundRect(60, -24, 620, 48, 24);
        both('#ff6f91', 12);
        c.fillStyle = '#ffa9bd';
        c.beginPath();
        c.roundRect(90, -13, 500, 10, 5);
        c.fill();
        c.beginPath();
        c.roundRect(-92, -36, 176, 60, 24);
        both('#ffffff', 12);
        for (let i = 0; i < 9; i++) {
          c.beginPath();
          c.roundRect(-82 + i * 18, 22, 15, 46, 5);
          both(i % 2 ? '#7fe3ff' : '#4aa8ff', 5);
        }
        c.fillStyle = '#ffffff';
        for (let i = 0; i < 7; i++) {
          R(-80 + i * 26, 74 + Math.sin(g.t * 20 + i) * 6, 20);
          c.fill();
        }
        c.fillStyle = INK;
        R(-30, -8, 6);
        c.fill();
        R(12, -8, 6);
        c.fill();
        c.lineWidth = 5;
        c.strokeStyle = INK;
        c.beginPath();
        c.arc(-9, -4, 11, 0.2, 2.94);
        c.stroke();
        c.restore();
      }
      this.bubble(c);
    }
    word(t, x, y, c, s) {
      const w = this.g.words,
        m = String(t).length * (s || 46) * 0.3 + 14;
      x = Math.max(m, Math.min(W - m, x));
      if (s > 60) {
        for (let i = w.length - 1; i >= 0; i--) if (w[i].s > 60) w.splice(i, 1);
        s = Math.min(s, (W > H ? 530 : 740) / (String(t).length * 0.6));
        s = Math.max(60.1, s);
        if (W < H) y += 84;
        else y += 20;
      }
      w.push({ t, x, y, c: c || '#ffffff', s: s || 46, a: 0 });
      if (w.length > 7) w.shift();
    }
    pop(x, y, c, n, sp) {
      const f = this.g.fx;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.28,
          v = (sp || 260) * (0.3 + Math.random());
        f.push({
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - 60,
          r: 5 + Math.random() * 13,
          c: Array.isArray(c) ? c[i % c.length] : c,
          a: 0,
          l: 0.4 + Math.random() * 0.5
        });
      }
      if (f.length > 220) f.splice(0, f.length - 220);
    }
    tooth(i) {
      const a = (i - 2) / 2,
        p = this.g.p || 0;
      return {
        x: W * 0.5 + PX * p + a * TX * (1 - PT * p),
        y: TY + PY * p + a * a * -26 + (i === 2 ? 10 : 0),
        s: (i === 2 ? 1.22 : 1) * TS * (1 - PT * p)
      };
    }
    zone() {
      const r = this.g.sec / this.state.total;
      return r > 0.75 ? 4 : r > 0.5 ? 0 : r > 0.25 ? 3 : r > 0.083 ? 1 : 2;
    }
    fire(i, big) {
      const g = this.g,
        t = g.teeth[i];
      if (t.goo > 0 || g.shots.length > 40) return;
      const p = this.tooth(i),
        b = g.boss,
        bug = g.bugs.find((q) => q.x > 60 && q.x < W - 60),
        sp = g.star > 0 && g.vol % 4 === 1 ? this.starAt() : null,
        to =
          this.aimFor(i) ||
          sp ||
          (g.candy[0] && !g.up
            ? { x: g.candy[0].x, y: g.candy[0].y }
            : bug && i !== 2 && g.vol % 3 === 0
              ? { x: bug.x, y: bug.y }
              : { x: b.x + (Math.random() - 0.5) * BS * 0.3, y: b.y + (Math.random() - 0.55) * BS * 0.35 }),
        a = Math.atan2(to.y - (p.y + 22), to.x - p.x - (i < 3 ? 44 : -44) * p.s);
      t.rec = 1;
      t.flash = 1;
      t.a = a;
      const v = 840;
      if (Math.random() < 0.5)
        this.pop(
          p.x + ((i < 3 ? 44 : -44) + Math.cos(a) * 96) * p.s,
          p.y + (22 + Math.sin(a) * 96) * p.s,
          ['#ffffff', TC[i]],
          2,
          120
        );
      g.shots.push({
        x: p.x + ((i < 3 ? 44 : -44) + Math.cos(a) * 88) * p.s,
        y: p.y + (22 + Math.sin(a) * 88) * p.s,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        r: big ? 31 : 21,
        big,
        a: 0,
        i
      });
      const PW = g.pw;
      if (PW && PW.k === 0)
        for (const d of [-0.17, 0.17])
          g.shots.push({ ...g.shots[g.shots.length - 1], vx: Math.cos(a + d) * v, vy: Math.sin(a + d) * v });
      if (PW && PW.k === 1 && i === 2) {
        Object.assign(g.shots[g.shots.length - 1], { r: 46, big: true, can: 1 });
        this.fx('cannon', 0.6);
      }
      this.fx('w' + i, 0.2, 0.07);
    }
    volley() {
      const g = this.g;
      g.vol = (g.vol || 0) + 1;
      if (g.peek || (g.sp && g.sp.k === 6)) {
        if (g.vol % 3) return;
      }
      if (g.pw && g.pw.k === 1 && g.vol % 2) this.fire(2, true);
      this.fire(this.zone());
      this.fire((g.vol * 3) % 5);
      if (g.vol % 2) this.fire((g.vol * 2 + 1) % 5);
      if (g.vol % 4 === 0) this.fire(2, true);
    }
    hurt(x, y, big) {
      const g = this.g,
        b = g.boss;
      this.bfx(big ? 0.6 : 0.34, big ? 0.12 : 0.24);
      this.fx('sp' + (g.combo % 4), 0.24, 0.16);
      this.splat(x, y, big ? 74 : 44, big ? '#ffd76a' : '#7fe3ff');
      b.jv = (b.jv || 0) + (big ? 2.4 : 0.55);
      if (big && !g.end) {
        b.flinch = 1;
        if (g.t - (g.ouch ?? 0) > 7 && !g.sp) {
          g.ouch = g.t;
          this.say('v', 'hurt', 1);
        }
      }
      b.hit = Math.max(b.hit, big ? 1 : b.hit > 0.1 ? b.hit : 0.6);
      g.combo++;
      const d = big ? 30 + Math.floor(Math.random() * 15) : 8 + Math.floor(Math.random() * 9);
      this.pop(x, y, ['#ffffff', '#bfefff', '#7fd8ff'], big ? 16 : 7);
      b.kx = (x < b.x ? 9 : -9) * (big ? 2 : 1);
      if (g.combo % 2 || big)
        this.word(d, x + (Math.random() - 0.5) * 60, y - 30, big ? '#ffd76a' : '#ffffff', big ? 62 : 38);
      if (Math.random() < 0.5) {
        g.stick.push({ x: (x - b.x) / BS, y: (y - b.y) / BS, r: 12 + Math.random() * 16, a: 0 });
        if (g.stick.length > 26) g.stick.shift();
      }
      if (g.combo % 50 === 0 && !g.tp && !g.hp)
        this.word(
          ['Super brushing!', 'Wow!', 'Unstoppable!', 'Bubble power!'][(g.combo / 50) % 4],
          W / 2,
          H * 0.3,
          '#54e98a',
          74
        );
    }
    step(dt) {
      const s = this.state,
        g = this.g,
        b = g.boss;
      g.t += dt;
      g.shake = this.calm ? 0 : Math.max(0, g.shake - dt * 2.4);
      const V = s.view,
        on = V === 'play' && s.run && !s.opt;
      const pt = ['ready', 'off', 'win', 'away'].includes(V) || s.opt ? 1 : 0;
      g.p = g.p === undefined ? pt : g.p + (pt - g.p) * Math.min(1, dt * 6);
      if (g.go) {
        const f = g.go;
        g.go = null;
        f();
      }
      this.talkStep();
      this.jig(dt);
      b.arm = Math.max(0, (b.arm || 0) - dt * 1.3, b.wind || 0);
      if (g.sp2) {
        for (const o of g.sp2) o.a += dt;
        g.sp2 = g.sp2.filter((o) => o.a < 0.42);
      }
      if (s.run || V !== 'play') this.moves(dt);
      b.flinch = Math.max(0, (b.flinch || 0) - dt * 4);
      const bx = BX + BPX * g.p + Math.sin(g.t * (g.sur.mood === 1 ? 0.4 : g.sur.mood === 2 ? 1.2 : 0.8)) * W * 0.06,
        by = BY + BPY * g.p + Math.sin(g.t * 1.7) * 12;
      b.kx = (b.kx || 0) * 0.82;
      const LS = g.tp && g.tp.i === 4 && g.tp.t > 0.5;
      if (g.frozen > 0) {
        b.fz = b.fz || [b.x, b.y];
        b.x = b.fz[0];
        b.y = b.fz[1];
        b.rot = 0;
      } else {
        b.fz = null;
        b.x = bx + b.kx + (b.ox || 0) + (LS ? Math.sin(g.t * 26) * 5 : 0);
        b.y = by + (b.oy || 0) + (LS ? (g.tp.tug || 0) * 46 : 0);
      }
      b.hit = Math.max(0, b.hit - dt * 5);
      for (const t of g.teeth) {
        t.rec = Math.max(0, t.rec - dt * 6);
        t.jump = Math.max(0, (t.jump || 0) - dt * 1.9);
        t.flash = Math.max(0, t.flash - dt * 8);
        t.goo = Math.max(0, t.goo - (on ? dt : 0));
      }
      for (const l of [g.fx, g.words, g.conf])
        for (const o of l) {
          o.a += dt;
          if (o.vx !== undefined) {
            o.x += o.vx * dt;
            o.y += o.vy * dt;
            o.vy += (o.g ?? 520) * dt;
          }
        }
      g.fx = g.fx.filter((o) => o.a < o.l);
      g.words = g.words.filter((o) => o.a < 1);
      g.conf = g.conf.filter((o) => o.y < H + 40);
      if (V === 'song') {
        if (!g.sang) {
          g.sang = 1;
          this.say('rex', 'song', 3);
        }
        const n = s.vid,
          S = g.sur;
        if (n <= 10 && S.place && !g.s1) {
          g.s1 = 1;
          this.say('rex', 'qp' + S.place, 3);
          this.word(PL[S.place].n, W / 2, H * 0.3, '#ffffff', 80);
        }
        if (n <= 6 && S.mood && !g.s2) {
          g.s2 = 1;
          this.say('rex', 'qm' + S.mood, 3);
        }
        if (n <= 3 && n !== g.tk) {
          g.tk = n;
          this.fx(n ? 'tick' : 'go', 0.5, 0, 1);
        }
        return;
      }
      if (V === 'win') {
        this.party(dt);
        if (!g.wonSay && g.t - (g.wonAt ?? 0) > 0.6) {
          g.wonSay = 1;
          this.say('rex', s.duo ? 'duowin' : 'win', 3);
          g.q = g.sur.gold ? ['rex', 'qc', 2, g.t + 3] : ['rex', 'rinse', 2, g.t + 3];
        }
        if (g.t - (g.wh ?? 0) > 5 && !b.m) {
          g.wh = g.t;
          this.act('hop', 1);
        }
        if (g.conf.length < 70 && Math.random() < 0.5)
          g.conf.push({
            x: Math.random() * W,
            y: -20,
            vx: (Math.random() - 0.5) * 80,
            vy: 120,
            g: 60,
            c: ['#ffb961', '#54e98a', '#5fbaff', '#ff8ac0', '#ffffff'][Math.floor(Math.random() * 5)],
            q: Math.random() * 6,
            a: 0
          });
        return;
      }
      if (V === 'away') {
        if (!g.gone1) {
          g.gone1 = 1;
          this.say('v', 'away', 3);
          g.q = ['rex', 'away', 2, g.t + 2];
        }
        g.leave = Math.min(0.42, g.leave + dt * 0.16);
        return;
      }
      if (g.end > 0) return this.endStep(dt);
      if (V === 'ready' && !g.hi && g.t > 0.3) {
        g.hi = 1;
        this.act('hop', 1);
      }
      if (V === 'song' || !on) g.hp = null;
      if (!on) return;
      g.sec = this.clock > 0 ? Math.max(this.clock - 0.98, Math.min(this.clock, g.sec - dt)) : 0;
      const n = Math.ceil(g.sec);
      if (s.phase === 'floss') {
        if (!g.f1) {
          g.f1 = 1;
          this.say('rex', 'floss', 3);
        }
        if (n <= s.total / 2 && !g.f2) {
          g.f2 = 1;
          this.say('rex', 'floss2', 3);
        }
        g.auto -= dt;
        if (g.auto <= 0) {
          g.auto = 1.5;
          const k = (g.fl = (g.fl || 0) + 1) % 6;
          this.flossPop(k);
        }
        return;
      }
      const hp = Math.max(0.01, g.sec / s.total);
      b.hp += (hp - b.hp) * Math.min(1, dt * 3);
      if (!g.brushing) {
        g.stopT -= dt;
        if (g.stopT <= 0) {
          g.brushing = true;
          this.word('Blasters on!', W / 2, H * 0.3, '#54e98a', 74);
          this.say('rex', 'back', 3);
          this.fx('power', 0.5);
        }
      }
      g.up = Math.max(0, g.up - dt);
      g.shield = g.up ? 0 : Math.min(100, g.shield + dt * 4);
      if (g.brushing) g.blast = Math.min(100, g.blast + dt * 5);
      this.enStep(dt);
      this.aimStep(dt);
      this.muckStep();
      this.fiveStep(dt);
      if (g.touched && !g.told2 && g.sec < s.total - 22 && g.sec > 20 && !g.megas) {
        g.told2 = 1;
        this.say('rex', 'hold', 2);
      }
      g.auto -= dt;
      if (g.auto <= 0) {
        g.auto = g.aim ? 0.19 : g.sec < 10 ? 0.22 : 0.36;
        if ((g.brushing || g.aim) && !(g.en && g.en.t < 5.4)) this.volley();
      }
      if (g.star > 0) {
        g.star -= dt;
        if (g.starGot >= 8) {
          g.star = 0;
          this.fx('starwin', 0.7);
          this.say('rex', 'starwin', 3);
          this.stats.stars = (this.stats.stars || 0) + 1;
          options.onStarWin?.();
          this.word('+10 coins!', W / 2, H * 0.34, '#ffd76a', 84);
          this.pop(W / 2, H * 0.34, ['#ffd76a', '#ffffff'], 40, 500);
        } else if (g.star <= 0) {
          this.word('Good try!', W / 2, H * 0.34, '#ffffff', 64);
          this.say('rex', 'startry', 2);
        }
      }
      this.extra(dt);
      if (g.wave > 0) {
        if (g.wave < 0.02) {
          this.fx('blast', 0.9);
          this.say('rex', 'blastgo', 3);
        }
        g.wave += dt;
        if (g.wave > 0.55 && !g.waved) {
          g.waved = true;
          g.shake = 1;
          this.pop(b.x, b.y, ['#ffffff', '#7fd8ff', '#bfefff', '#54e98a'], 90, 640);
          this.word('Bubble blast!', W / 2, H * 0.3, '#ffffff', 92);
          g.shell = 0;
          b.hit = 1;
          b.kx = 40;
          g.candy = [];
          g.bugs = [];
          for (let i = 0; i < 12; i++)
            g.stick.push({
              x: (Math.random() - 0.5) * 0.5,
              y: (Math.random() - 0.55) * 0.6,
              r: 20 + Math.random() * 18,
              a: 0
            });
          b.flinch = 1;
          this.bfx(0.8, 0);
        }
        if (g.wave > 1.4) {
          g.wave = 0;
          g.waved = false;
        }
      }
      g.next -= dt;
      b.wind = g.next < 0.7 && !g.shell && g.sec > 9 ? 1 - Math.max(0, g.next) / 0.7 : 0;
      if (g.next <= 0 && g.sec > 9) {
        if (g.rush > 0) {
          g.rush--;
          g.next = 1.1 * DF.gap;
          g.evt++;
          this.toss(Math.max(1, (g.rush % 2) + DF.toss - 1));
          if (g.rush === 4) this.say('rex', 'candy', 3);
        } else this.director();
      }
      for (const c of g.candy) {
        c.a += dt;
        if (c.back) {
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          if (Math.hypot(c.x - b.x, c.y - b.y) < BS * 0.25) {
            c.dead = 1;
            this.hurt(c.x, c.y, true);
          }
          continue;
        }
        const k = Math.min(1, c.a / c.d),
          p = this.tooth(c.to);
        c.x = c.sx + (p.x - c.sx) * k;
        c.y = c.sy + (p.y - 30 - c.sy) * k - Math.sin(k * 3.14) * 130;
        c.k = k;
        if (g.up && k > 0.74) {
          const a = Math.atan2(b.y - c.y, b.x - c.x);
          c.back = 1;
          c.vx = Math.cos(a) * 900;
          c.vy = Math.sin(a) * 900;
          this.word('Bounce!', c.x, c.y - 40, '#a3e6ff', 50);
        } else if (k >= 1) {
          c.dead = 1;
          g.teeth[c.to].goo = 2.2;
          g.combo = 0;
          g.shake = 0.5;
          this.pop(c.x, c.y, ['#ff8ac0', '#ffb961', '#c56bff'], 18);
          this.word('Splat!', p.x, p.y - 110, '#ff9ccf', 54);
          this.fx('splat', 0.6);
        }
      }
      for (const q of g.bugs) {
        q.hit = Math.max(0, q.hit - dt * 5);
        q.p += dt;
        const p = this.tooth(q.to),
          dx = p.x - q.x,
          dy = p.y - 90 - q.y,
          L = Math.hypot(dx, dy) || 1;
        q.d = dx > 0 ? 1 : -1;
        if (L > 26) {
          q.x += (dx / L) * 78 * dt + Math.sin(q.p * 5) * 0.9;
          q.y += (dy / L) * 78 * dt + Math.cos(q.p * 6) * 1.6;
        } else {
          q.bite = (q.bite || 0) + dt;
          if (q.bite > 2) {
            q.hp = 0;
            g.teeth[q.to].goo = 1.4;
            g.combo = 0;
          }
        }
      }
      const SP = g.star > 0 ? this.starAt() : null;
      for (const o of g.shots) {
        o.a += dt;
        o.x += o.vx * dt;
        o.y += o.vy * dt;
        if (o.mega) {
          this.megaHit(o);
          continue;
        }
        if (SP && Math.hypot(SP.x - o.x, SP.y - o.y) < 62) {
          o.dead = 1;
          g.starGot++;
          g.starHit = 1;
          this.fx('star', 0.5);
          this.pop(o.x, o.y, ['#ffd76a', '#ffffff'], 12);
          this.word(Math.min(8, g.starGot) + ' of 8', SP.x, SP.y - 66, '#ffd76a', 44);
          continue;
        }
        for (const c of g.candy)
          if (!c.dead && !c.back && Math.hypot(c.x - o.x, c.y - o.y) < 58) {
            o.dead = 1;
            this.burst(c);
            break;
          }
        if (!o.dead)
          for (const q of g.bugs)
            if (q.hp > 0 && Math.hypot(q.x - o.x, q.y - o.y) < 44) {
              o.dead = 1;
              q.hp--;
              q.hit = 1;
              this.pop(o.x, o.y, '#ffffff', 5);
              if (q.hp <= 0) this.squash(q);
              break;
            }
        if (!o.dead && g.shell > 0 && Math.hypot(o.x - b.x, o.y - b.y) < BS * 0.47) {
          o.dead = 1;
          g.shell = Math.max(0, g.shell - (g.aim ? 0.45 : o.big ? 0.3 : 0.1));
          g.shellHit = 1;
          this.fx('jelly', 0.4, 0.1);
          this.pop(o.x, o.y, ['#8ff0b0', '#ffffff'], 6);
          if (!g.shell) {
            this.word('Wall smashed!', W / 2, H * 0.3, '#8ff0b0', 78);
            this.pop(b.x, b.y, ['#8ff0b0', '#c9ffdc', '#3fc774'], 60, 560);
            g.shake = 0.7;
            this.fx('smash', 0.8);
            this.say('rex', 'wallwin', 3);
            this.stun();
          }
        }
        if (
          !o.dead &&
          !g.shell &&
          !(g.sp && g.sp.k === 6) &&
          !(g.peek && g.peek.up < 0.5) &&
          Math.hypot((o.x - b.x) / 1, o.y - b.y - BS * 0.04) < BS * 0.24
        ) {
          o.dead = 1;
          this.hurt(o.x, o.y, o.big);
        }
        if (o.x < -40 || o.x > W + 40 || o.y < -40 || o.y > H + 40) o.dead = 1;
      }
      g.shellHit = Math.max(0, (g.shellHit || 0) - dt * 5);
      g.shots = g.shots.filter((o) => !o.dead);
      g.candy = g.candy.filter((o) => !o.dead);
      g.bugs = g.bugs.filter((o) => o.hp > 0);
      if (g.sec <= 0) {
        g.end = 0.01;
        b.hp = 0;
        g.shake = 1;
        g.shots = [];
        g.candy = [];
        g.bugs = [];
        g.shell = 0;
        g.sp = g.peek = g.pu = g.pw = g.tp = g.hp = null;
        g.frozen = 0;
        g.dizzy = 0;
        b.m = '';
      }
    }
    starAt() {
      const t = this.g.t;
      return { x: W * 0.5 + Math.sin(t * 1.1) * W * 0.33, y: BY + 40 + Math.sin(t * 2.3) * 80 };
    }
    toss(n) {
      const g = this.g,
        b = g.boss;
      b.arm = 1;
      for (let i = 0; i < n; i++)
        g.candy.push({
          sx: b.x + (i ? 90 : -60),
          sy: b.y - 20,
          x: b.x,
          y: b.y,
          to: Math.floor(Math.random() * 5),
          k: 0,
          a: -i * 0.35,
          d: 1.9 / DF.fall,
          e: (g.evt + i) % CANDY.length,
          r: Math.random() * 6
        });
    }
    burst(c) {
      c.dead = 1;
      const g = this.g;
      g.combo++;
      this.pop(c.x, c.y, ['#ffb961', '#ff8ac0', '#ffffff', '#5fbaff'], 20, 340);
      this.word('Blocked!', c.x, c.y - 30, '#ffd76a', 50);
      this.fx('zap', 0.5);
    }
    squash(q) {
      this.pop(q.x, q.y, ['#c98bff', '#ff8ac0', '#ffffff'], 14);
      this.word('Pop!', q.x, q.y - 44, '#ffffff', 44);
      this.fx('pop', 0.6);
      this.g.combo++;
    }
    flossPop(k) {
      const g = this.g;
      g.fk = k;
      g.ft = g.t;
      const x = FX(k),
        y = TY - 20;
      setTimeout(() => {
        if (this.live) {
          this.pop(x, y, ['#8ff0b0', '#ffffff', '#54e98a'], 18);
          this.word('Pop!', x, y - 110, '#8ff5ff', 50);
          this.fx('pop', 0.6);
          (g.gone = g.gone || {})[k] = g.t;
        }
      }, 380);
    }
    begin(total) {
      const g = this.g;
      this.clock = g.sec = total;
      g.boss.hp = 1;
      g.auto = 0.4;
      g.next = 8.5;
      g.A = [];
      g.gone2 = null;
      g.lastHF = g.t + 6;
      g.shots = [];
      g.stick = [];
      g.rage = 0;
      g.z = undefined;
      g.brushing = true;
      this.stats = { started: g.t };
      this.setState({ view: 'play', phase: 'brush', sec: total, total, run: true });
      this.enter();
      this.zq = 1;
    }
    startFloss(total) {
      this.clock = this.g.sec = total;
      this.setState({ view: 'play', phase: 'floss', sec: total, total, run: true });
    }
    setClock(sec) {
      this.clock = Math.max(0, sec);
      if (sec !== this.state.sec) this.setState({ sec });
    }
    setBoss(i, silent) {
      if (!BOSS[i] || i === this.state.boss) return;
      this.g.stick = [];
      this.setState({ boss: i });
      if (silent) return;
      this.load('v' + this.voiceOf(i));
      this.act('hop', 0.8);
      this.say('rex', 'n' + i, 3);
    }
    setBrushing(on) {
      const g = this.g;
      if (on) {
        if (!g.brushing) g.stopT = 0;
        return;
      }
      if (!g.brushing || g.en || g.end || this.state.view !== 'play') return;
      g.brushing = false;
      g.stopT = 9;
      this.say('rex', 'stop', 3);
    }
    useBlast() {
      const g = this.g;
      if (this.state.view !== 'play' || this.state.phase !== 'brush') return false;
      if (g.blast < 100) {
        this.word('Keep brushing to fill it!', W / 2, H * 0.34, '#ffffff', 48);
        return false;
      }
      if (this.state.boss === 7 && g.shell > 0) this.stats.armor = true;
      if (g.rageAt && g.t - g.rageAt < 6) this.stats.burst = true;
      g.blast = 0;
      g.wave = 0.01;
      return true;
    }
    useShield() {
      const g = this.g;
      if (this.state.view !== 'play' || this.state.phase !== 'brush' || g.up) return false;
      if (g.shield < 40) {
        this.word('Keep brushing to fill it!', W / 2, H * 0.34, '#ffffff', 48);
        return false;
      }
      g.up = 5 + (options.shieldBonus || 0);
      g.shield = 0;
      this.fx('shield', 0.6, 0, 1);
      this.say('rex', 'shield', 3);
      this.word('Shield up!', W / 2, H * 0.34, '#a3e6ff', 70);
      return true;
    }
    /** One hit for a kid on a keyboard or a voice command: the nearest thing worth hitting. */
    hit() {
      const g = this.g;
      if (this.state.view !== 'play' || this.state.phase !== 'brush') return false;
      const c =
        g.sp?.I.find((q) => !q.dead && q.a >= 0) ||
        g.candy.find((q) => !q.back && !q.dead && q.a >= 0) ||
        g.bugs.find((q) => q.hp > 0);
      const p = c ? { x: c.x, y: c.y } : g.star > 0 ? this.starAt() : { x: g.boss.x, y: g.boss.y };
      if (this.tapAt(p) || this.poke(p)) return true;
      this.sweep(p);
      this.volley();
      return true;
    }
    caption() {
      return this.g.cap && this.g.t < this.g.cap.end ? this.g.cap.text : '';
    }
    at(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) * W) / r.width, y: ((e.clientY - r.top) * H) / r.height };
    }
    down(e) {
      const g = this.g,
        p = this.at(e);
      this.wake();
      if (this.state.view !== 'play') {
        this.poke(p);
        return;
      }
      if (this.state.phase === 'floss') {
        let m = 0;
        for (let k = 0; k < 6; k++) if (Math.abs(FX(k) - p.x) < Math.abs(FX(m) - p.x)) m = k;
        return this.flossPop(m);
      }
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch (err) {
        ignoreExpectedError('touch had already ended', err);
      }
      this.addAim(e, p);
      if (g.end > 0) {
        this.fx('wipe', 0.5);
        this.pop(p.x, p.y, ['#ffffff', '#bfefff'], 14);
        return;
      }
      if (this.tapAt(p)) return;
      if (this.poke(p)) return;
      this.sweep(p);
      this.volley();
    }
    move(e) {
      if (this.g.aim) {
        const g = this.g,
          p = this.at(e),
          a = (g.A || []).find((q) => q.id === e.pointerId);
        if (!a) return;
        a.x = p.x;
        a.y = p.y;
        this.sweep(p);
        if (g.sp && g.sp.k !== 6 && g.t - (g.drag ?? 0) > 0.09) {
          g.drag = g.t;
          for (const o of g.sp.I)
            if (!o.dead && o.a >= 0 && Math.hypot(p.x - o.x, p.y - o.y) < o.r) {
              this.spHit(o);
              break;
            }
        }
        if (g.end > 0 && Math.random() < 0.4) this.pop(p.x, p.y, ['#ffffff', '#bfefff'], 4);
      }
    }
    sweep(p) {
      const g = this.g;
      for (const c of g.candy) if (!c.back && Math.hypot(c.x - p.x, c.y - p.y) < 86) this.burst(c);
      for (const q of g.bugs)
        if (q.hp > 0 && Math.hypot(q.x - p.x, q.y - p.y) < 64) {
          q.hp = 0;
          this.squash(q);
        }
    }
    draw() {
      const cv = this.canvas;
      if (!cv) return;
      const K = this.px || 1,
        cw = Math.round(W * K),
        ch = Math.round(H * K);
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw;
        cv.height = ch;
      }
      const c = cv.getContext('2d');
      if (!c || typeof c.createRadialGradient !== 'function') return;
      const s = this.state,
        g = this.g,
        b = g.boss,
        V = s.view,
        B = BOSS[s.boss],
        win = V === 'win' || g.end > 3.3,
        R = (x, y, r) => {
          c.beginPath();
          c.arc(x, y, r, 0, 6.2832);
        };
      c.setTransform(K, 0, 0, K, 0, 0);
      if (g.shake > 0) c.translate((Math.random() - 0.5) * 22 * g.shake, (Math.random() - 0.5) * 22 * g.shake);
      const PC = PL[g.sur.place],
        col = PC ? PC.sky : win ? ['#0f6f63', '#15897a', '#8ff5d8'] : B.sky;
      // Every place but the plain sky is painted over all of this, and the turning rays cost a slow tablet a lot.
      if (!PC) {
        c.fillStyle = col[0];
        c.fillRect(-20, -20, W + 40, H + 40);
        c.save();
        c.translate(b.x, b.y);
        c.rotate(g.t * 0.07);
        c.fillStyle = col[1];
        c.beginPath();
        for (let i = 0; i < 14; i++) {
          c.moveTo(0, 0);
          c.arc(0, 0, 1500, i * 0.4488, i * 0.4488 + 0.2244);
        }
        c.fill();
        c.restore();
      }
      this.scenery(c, col);
      this.drawBack(c);
      const gl = c.createRadialGradient(b.x, b.y, 20, b.x, b.y, BS * 0.75);
      gl.addColorStop(0, col[2] + 'aa');
      gl.addColorStop(1, col[2] + '00');
      c.fillStyle = gl;
      c.fillRect(b.x - BS * 0.75, b.y - BS * 0.75, BS * 1.5, BS * 1.5);
      c.lineWidth = 3;
      for (let i = 0; i < 12; i++) {
        const x = (i * 137 + Math.sin(g.t + i) * 24) % W,
          y = H - ((g.t * (24 + i * 5) + i * 97) % (H + 60)),
          r = 9 + (i % 5) * 7;
        c.strokeStyle = 'rgba(255,255,255,.4)';
        R(x, y, r);
        c.stroke();
        c.fillStyle = 'rgba(255,255,255,.55)';
        R(x - r * 0.35, y - r * 0.35, r * 0.22);
        c.fill();
      }
      const gy = GY + PY * (g.p || 0);
      this.gum(c, gy - 74, PC ? PC.back : '#8e2747', 0, PC);
      if (!(s.phase === 'floss' && V === 'play')) this.villain(c, win);
      else {
        c.globalAlpha = 0.55;
        this.villain(c, win);
        c.globalAlpha = 1;
      }
      this.iceDraw(c);
      this.gum(c, gy - 14, PC ? PC.front : '#c4476b', 1, PC);
      for (const q of g.bugs) this.drawBug(c, q);
      for (const i of [0, 4, 1, 3, 2]) this.drawTooth(c, i, win);
      this.drawWeapon(c, win);
      if (g.up > 0 && !s.opt) {
        const a = Math.min(1, g.up * 2);
        c.globalAlpha = a;
        c.lineWidth = 10;
        c.strokeStyle = '#d5f6ff';
        c.fillStyle = 'rgba(120, 215, 255, .26)';
        c.beginPath();
        c.ellipse(W / 2, TY + 80, TX + 120, 250, 0, Math.PI, 0);
        c.fill();
        c.stroke();
        c.lineWidth = 5;
        c.strokeStyle = 'rgba(255,255,255,.8)';
        c.beginPath();
        c.ellipse(W / 2, TY + 84, TX + 90, 220, 0, 3.5, 4.3);
        c.stroke();
        c.globalAlpha = 1;
      }
      this.gleam(c);
      this.drawShots(c);
      if (g.star > 0 && V === 'play') {
        g.starHit = Math.max(0, (g.starHit || 0) - 0.1);
        const p = this.starAt(),
          R0 = 58 + Math.sin(g.t * 6) * 4 + g.starHit * 16;
        c.save();
        c.translate(p.x, p.y);
        c.rotate(Math.sin(g.t * 2) * 0.25);
        c.beginPath();
        for (let k = 0; k < 10; k++) {
          const q = k % 2 ? R0 * 0.52 : R0;
          c.lineTo(Math.sin(k * 0.6283) * q, -Math.cos(k * 0.6283) * q);
        }
        c.closePath();
        c.lineJoin = 'round';
        c.lineWidth = 20;
        c.strokeStyle = '#0c1a26';
        c.stroke();
        c.lineWidth = 9;
        c.strokeStyle = '#fff3c4';
        c.stroke();
        c.fillStyle = g.starHit > 0.5 ? '#ffffff' : '#ffc83d';
        c.fill();
        c.fillStyle = '#0c1a26';
        for (const x of [-13, 13]) {
          c.beginPath();
          c.ellipse(x, -4, 5, 8, 0, 0, 6.28);
          c.fill();
        }
        c.lineWidth = 5;
        c.strokeStyle = '#0c1a26';
        c.lineCap = 'round';
        c.beginPath();
        c.arc(0, 8, 11, 0.2, 2.94);
        c.stroke();
        c.restore();
      }
      for (const o of g.candy) {
        if (o.a < 0 || s.opt) continue;
        const r = o.back ? 44 : 34 + 26 * o.k;
        if (!o.back) {
          c.lineWidth = 7;
          c.strokeStyle = 'rgba(255, 96, 110, .95)';
          R(o.x, o.y, r + 16 + Math.sin(g.t * 14) * 5);
          c.stroke();
        }
        const m = this.pic(CANDY[o.e]);
        c.save();
        c.translate(o.x, o.y);
        c.rotate(o.r + o.a * 4);
        // The Slushie throws sour ice cubes instead of candy.
        if (this.state.boss === 14 && !BOSS[14].custom) {
          const q = r * 0.85;
          c.beginPath();
          c.moveTo(-q, -q * 0.6);
          c.quadraticCurveTo(-q, -q, -q * 0.6, -q);
          c.lineTo(q * 0.6, -q);
          c.quadraticCurveTo(q, -q, q, -q * 0.6);
          c.lineTo(q, q * 0.6);
          c.quadraticCurveTo(q, q, q * 0.6, q);
          c.lineTo(-q * 0.6, q);
          c.quadraticCurveTo(-q, q, -q, q * 0.6);
          c.closePath();
          c.fillStyle = '#bdefff';
          c.fill();
          c.lineWidth = 7;
          c.strokeStyle = '#0c1a26';
          c.stroke();
          c.fillStyle = '#a3e635';
          c.beginPath();
          c.moveTo(-q, -q * 0.7);
          c.quadraticCurveTo(0, -q * 1.35, q, -q * 0.7);
          c.quadraticCurveTo(q * 0.6, q * 0.1, q * 0.25, -q * 0.45);
          c.quadraticCurveTo(-q * 0.2, q * 0.35, -q * 0.45, -q * 0.4);
          c.quadraticCurveTo(-q * 0.8, -q * 0.1, -q, -q * 0.7);
          c.closePath();
          c.fill();
        } else if (m.ok) c.drawImage(m, -r * 1.25, -r * 1.25, r * 2.5, r * 2.5);
        c.restore();
      }
      if (s.phase === 'floss' && V === 'play') this.floss(c);
      if (!s.opt) {
        this.extraDraw(c);
        this.palDraw(c);
        this.drawOver(c);
        this.tags(c);
        this.duoDraw(c);
        this.drawSplats(c);
        this.partyDraw(c);
        this.fiveDraw(c);
        this.enDraw(c);
      } else this.bubble(c);
      if (g.wave > 0) {
        const k = g.wave / 1.4,
          r = 60 + k * Math.max(W, H) * 1.1;
        for (let i = 0; i < 26; i++) {
          const a = i * 0.2417 + g.t,
            x = W / 2 + Math.cos(a) * r * 0.8,
            y = TY - 60 + Math.sin(a) * r * 0.8,
            q = 26 + (i % 4) * 14;
          c.fillStyle = `rgba(190, 240, 255, ${0.55 * (1 - k)})`;
          R(x, y, q);
          c.fill();
          c.lineWidth = 4;
          c.strokeStyle = `rgba(255,255,255,${0.95 * (1 - k)})`;
          c.stroke();
        }
        if (g.wave < 0.55) {
          c.fillStyle = '#ffffff';
          R(W / 2 + ((b.x - W / 2) * g.wave) / 0.55, TY - 60 + ((b.y - TY + 60) * g.wave) / 0.55, 60 + g.wave * 90);
          c.globalAlpha = 0.9;
          c.fill();
          c.globalAlpha = 1;
        }
      }
      for (const o of g.fx) {
        c.globalAlpha = Math.max(0, 1 - o.a / o.l);
        c.fillStyle = o.c;
        R(o.x, o.y, o.r * (1 - (o.a / o.l) * 0.5));
        c.fill();
      }
      c.globalAlpha = 1;
      for (const o of g.conf) {
        c.save();
        c.translate(o.x, o.y);
        c.rotate(o.q + o.a * 4);
        c.fillStyle = o.c;
        c.fillRect(-9, -6, 18, 12);
        c.restore();
      }
      this.drawAim(c);
      c.textAlign = 'center';
      c.lineJoin = 'round';
      for (const o of g.words) {
        const k = Math.min(1, o.a * 7),
          z = o.s * (0.5 + k * 0.5 + Math.sin(k * 3.14) * 0.25);
        c.globalAlpha = o.a > 0.7 ? (1 - o.a) / 0.3 : 1;
        c.font = `800 ${z}px 'Plus Jakarta Sans', sans-serif`;
        c.lineWidth = o.s * 0.2;
        c.strokeStyle = '#0c1a26';
        const x = o.s > 60 ? Math.min(Math.max(o.x, W * 0.5), W * 0.5) : o.x,
          y = o.y - o.a * 60;
        c.strokeText(o.t, x, y);
        c.fillStyle = o.c;
        c.fillText(o.t, x, y);
      }
      c.globalAlpha = 1;
    }
    scenery(c, col) {
      const g = this.g,
        S = g.sur,
        k = S.place,
        T = g.t;
      if (!k && !S.night) return;
      const key = k + (S.night ? 'n' : 'd') + (g.p > 0.5 ? 'p' : '');
      if (this.sk !== key) {
        this.sk = key;
        const v = this.sv || (this.sv = document.createElement('canvas'));
        v.width = W + 40;
        v.height = H + 40;
        const q = v.getContext('2d');
        q.translate(20, 20);
        this.paint(q, k, S.night, col, GY + PY * (g.p > 0.5 ? 1 : 0));
      }
      c.drawImage(this.sv, -20, -20);
      const R = (x, y, r) => {
        c.beginPath();
        c.arc(x, y, r, 0, 6.2832);
        c.fill();
      };
      if (k === 1)
        for (let i = 0; i < 7; i++) {
          const d = i % 2 ? 1 : -1,
            x = ((((d * T * (26 + i * 6) + i * 233) % (W + 200)) + W + 200) % (W + 200)) - 100,
            y = H * (0.2 + ((i * 0.137) % 0.42)) + Math.sin(T + i) * 14,
            z = 0.7 + (i % 3) * 0.3;
          c.save();
          c.translate(x, y);
          c.scale(d * z, z);
          c.fillStyle = ['#ffb14a', '#ff7d9c', '#ffe066'][i % 3];
          c.globalAlpha = 0.85;
          c.beginPath();
          c.ellipse(0, 0, 26, 15, 0, 0, 6.28);
          c.fill();
          c.beginPath();
          c.moveTo(-20, 0);
          c.lineTo(-42, -14 + Math.sin(T * 9 + i) * 4);
          c.lineTo(-42, 14 + Math.sin(T * 9 + i) * 4);
          c.fill();
          c.fillStyle = '#12202c';
          R(13, -4, 3);
          c.restore();
        }
      if (k === 2 || (S.night && k !== 1)) {
        c.fillStyle = '#ffffff';
        for (let i = 0; i < 26; i++) {
          c.globalAlpha = 0.35 + 0.5 * Math.abs(Math.sin(T * 1.3 + i * 1.7));
          R((i * 197) % W, (i * 89) % (H * 0.55), 1.8 + (i % 3));
        }
        c.globalAlpha = 1;
      }
      if (k === 2) {
        const a = (T % 5) / 1.1;
        if (a < 1) {
          const x = W * (0.15 + 0.5 * a),
            y = H * (0.14 + 0.2 * a),
            q = c.createLinearGradient(x - 130, y - 52, x, y);
          q.addColorStop(0, 'rgba(255, 255, 255, 0)');
          q.addColorStop(1, '#ffffff');
          c.strokeStyle = q;
          c.lineWidth = 6;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(x - 130, y - 52);
          c.lineTo(x, y);
          c.stroke();
        }
      }
      if (k === 3) {
        c.fillStyle = 'rgba(255, 255, 255, .9)';
        for (let i = 0; i < 34; i++)
          R((i * 151 + Math.sin(T * 0.9 + i) * 34 + W) % W, (T * (34 + (i % 5) * 12) + i * 83) % H, 3 + (i % 4) * 1.6);
      }
      if (k === 4)
        for (let i = 0; i < 13; i++) {
          const a = 0.3 + 0.7 * Math.abs(Math.sin(T * 1.6 + i * 2));
          c.fillStyle = 'rgba(236, 255, 130, ' + a + ')';
          R(
            ((i * 173) % W) + Math.sin(T * 0.7 + i) * 44,
            H * (0.24 + ((i * 0.083) % 0.5)) + Math.cos(T * 0.9 + i) * 28,
            5
          );
        }
      if (k === 5)
        for (let i = 0; i < 9; i++) {
          c.save();
          c.translate((i * 167 + Math.sin(T * 0.6 + i) * 30) % W, (T * (22 + i * 3) + i * 131) % H);
          c.rotate(T + i);
          c.fillStyle = ['#ff8ac0', '#7fe3ff', '#ffd76a', '#b8ffb0'][i % 4];
          c.globalAlpha = 0.8;
          c.beginPath();
          c.roundRect(-13, -5, 26, 10, 5);
          c.fill();
          c.restore();
        }
      c.globalAlpha = 1;
    }
    paint(q, k, night, col, gy) {
      const rnd = (i) => (((Math.sin(i * 91.7) * 4375.85) % 1) + 1) % 1,
        R = (x, y, r) => {
          q.beginPath();
          q.arc(x, y, r, 0, 6.2832);
          q.fill();
        },
        lg = (a, b) => {
          const m = q.createLinearGradient(0, 0, 0, gy);
          m.addColorStop(0, a);
          m.addColorStop(1, b);
          q.fillStyle = m;
          q.fillRect(-20, -20, W + 40, H + 40);
        },
        wide = W > H,
        mx = W * (wide ? 0.1 : 0.16),
        my = H * (wide ? 0.42 : 0.37),
        base = gy - 60;
      const hill = (f, y, h, n, o) => {
        q.fillStyle = f;
        q.beginPath();
        q.moveTo(-20, H + 20);
        q.lineTo(-20, y);
        const w = (W + 40) / n;
        for (let i = 0; i < n; i++)
          q.quadraticCurveTo(-20 + (i + 0.5) * w, y - h * (1 + rnd(i + o)), -20 + (i + 1) * w, y);
        q.lineTo(W + 20, H + 20);
        q.fill();
      };
      const moon = () => {
          q.fillStyle = 'rgba(255, 244, 200, .18)';
          R(mx, my, 92);
          q.fillStyle = '#fff3c4';
          R(mx, my, 54);
          q.fillStyle = 'rgba(214, 190, 120, .5)';
          R(mx - 16, my - 12, 11);
          R(mx + 18, my + 14, 8);
          R(mx + 10, my - 24, 6);
        },
        sun = () => {
          q.fillStyle = 'rgba(255, 233, 150, .28)';
          R(mx, my, 96);
          q.fillStyle = '#ffe27a';
          R(mx, my, 54);
        };
      if (k === 0) {
        q.fillStyle = 'rgba(8, 12, 48, .46)';
        q.fillRect(-20, -20, W + 40, H + 40);
        moon();
        return;
      }
      if (k === 1) {
        lg(night ? '#0a3c74' : '#1587bd', '#083a68');
        q.fillStyle = 'rgba(190, 240, 255, .1)';
        for (let i = 0; i < 6; i++) {
          const x = W * (i * 0.2);
          q.beginPath();
          q.moveTo(x, -20);
          q.lineTo(x + 70, -20);
          q.lineTo(x - 90, gy);
          q.lineTo(x - 240, gy);
          q.fill();
        }
        hill('#0b4a7c', base - 60, 90, 4, 1);
        hill('#0c5a86', base, 70, 6, 7);
        q.lineCap = 'round';
        for (let i = 0; i < 12; i++) {
          const L = i % 2,
            x = (L ? W : 0) + (L ? -1 : 1) * (10 + rnd(i) * W * 0.24),
            h = 90 + rnd(i + 5) * 190;
          q.strokeStyle = ['#1fa37a', '#2fbf8a', '#178a68'][i % 3];
          q.lineWidth = 17;
          q.beginPath();
          q.moveTo(x, gy);
          q.bezierCurveTo(x + 36, gy - h * 0.4, x - 36, gy - h * 0.7, x + 14, gy - h);
          q.stroke();
        }
        for (const [x, f, z] of [
          [W * 0.06, '#ff6f91', 1],
          [W * 0.93, '#ff9a4a', 1.15],
          [W * 0.19, '#c98bff', 0.7],
          [W * 0.83, '#ff6f91', 0.7]
        ]) {
          q.strokeStyle = f;
          for (const [a, h] of [
            [-0.6, 90],
            [-0.2, 130],
            [0.2, 118],
            [0.6, 84]
          ]) {
            q.lineWidth = 26 * z;
            q.beginPath();
            q.moveTo(x, gy - 10);
            q.quadraticCurveTo(x + a * 40 * z, gy - 70 * z, x + a * 110 * z, gy - 40 - h * z);
            q.stroke();
          }
        }
      }
      if (k === 2) {
        lg('#120d3d', '#4a2a86');
        for (let i = 0; i < 90; i++) {
          q.globalAlpha = 0.3 + rnd(i) * 0.6;
          q.fillStyle = '#ffffff';
          R(rnd(i + 3) * W, rnd(i + 9) * gy, 0.8 + rnd(i + 2) * 2);
        }
        q.globalAlpha = 1;
        const px = mx + 20,
          py = my + 10;
        q.fillStyle = '#ffa95e';
        R(px, py, 62);
        q.save();
        q.beginPath();
        q.arc(px, py, 62, 0, 6.28);
        q.clip();
        q.fillStyle = '#ff8a4a';
        q.fillRect(px - 70, py - 24, 140, 16);
        q.fillRect(px - 70, py + 14, 140, 22);
        q.fillStyle = 'rgba(40, 12, 60, .3)';
        R(px + 34, py + 20, 66);
        q.restore();
        q.strokeStyle = '#ffe0a8';
        q.lineWidth = 11;
        q.beginPath();
        q.ellipse(px, py, 108, 26, -0.3, -0.25, 3.4);
        q.stroke();
        q.fillStyle = '#6fe0d0';
        R(W * 0.9, H * 0.5, 34);
        q.fillStyle = '#4bbfb0';
        R(W * 0.91, H * 0.51, 12);
        hill('#5a5288', base, 60, 5, 3);
        q.fillStyle = '#46407a';
        for (let i = 0; i < 8; i++) {
          q.beginPath();
          q.ellipse(rnd(i + 20) * W, base + 6 + rnd(i) * 30, 34, 10, 0, 0, 6.28);
          q.fill();
        }
      }
      if (k === 3) {
        lg(night ? '#152a63' : '#3b86cc', night ? '#3c5fa0' : '#8cc4ea');
        if (night) moon();
        else sun();
        for (const [f, y, h, n, o] of [
          [night ? '#33508c' : '#6ba0d0', base - 20, wide ? 250 : 330, 4, 2],
          [night ? '#26407a' : '#4d86bb', base, wide ? 170 : 220, 5, 11]
        ]) {
          const w = (W + 40) / n;
          for (let i = 0; i < n; i++) {
            const x = -20 + (i + 0.5) * w,
              z = h * (0.8 + rnd(i + o) * 0.5);
            q.fillStyle = f;
            q.beginPath();
            q.moveTo(x - w * 0.85, y + 60);
            q.lineTo(x, y - z);
            q.lineTo(x + w * 0.85, y + 60);
            q.fill();
            q.fillStyle = night ? '#c9d9f5' : '#f4fbff';
            const a = 0.32;
            q.beginPath();
            q.moveTo(x, y - z);
            q.lineTo(x + w * 0.85 * a, y - z + (z + 60) * a);
            q.lineTo(x + w * 0.12, y - z + z * 0.24);
            q.lineTo(x, y - z + z * 0.38);
            q.lineTo(x - w * 0.13, y - z + z * 0.25);
            q.lineTo(x - w * 0.85 * a, y - z + (z + 60) * a);
            q.fill();
          }
        }
        for (const [x, z] of [
          [0.04, 1.2],
          [0.13, 0.85],
          [0.2, 0.65],
          [0.82, 0.7],
          [0.89, 0.95],
          [0.97, 1.25]
        ]) {
          for (let j = 0; j < 3; j++) {
            const y = gy - 20 - j * 48 * z,
              w = (72 - j * 16) * z;
            q.fillStyle = '#1d5a4c';
            q.beginPath();
            q.moveTo(W * x - w, y);
            q.lineTo(W * x, y - 84 * z);
            q.lineTo(W * x + w, y);
            q.fill();
            q.fillStyle = '#eaf6ff';
            q.beginPath();
            q.moveTo(W * x - w * 0.4, y - 50 * z);
            q.lineTo(W * x, y - 84 * z);
            q.lineTo(W * x + w * 0.4, y - 50 * z);
            q.quadraticCurveTo(W * x, y - 38 * z, W * x - w * 0.4, y - 50 * z);
            q.fill();
          }
        }
      }
      if (k === 4) {
        lg(night ? '#07302f' : '#1d8a63', night ? '#0d4a3a' : '#0f5d43');
        if (night) moon();
        else sun();
        hill(night ? '#0a3b34' : '#14724f', base - 70, 130, 5, 4);
        hill(night ? '#0b4436' : '#0f6243', base, 90, 7, 9);
        q.lineCap = 'round';
        for (const [x, d] of [
          [-10, 1],
          [W + 10, -1]
        ]) {
          q.strokeStyle = '#5a3a1e';
          q.lineWidth = 78;
          q.beginPath();
          q.moveTo(x, gy);
          q.quadraticCurveTo(x + d * 34, H * 0.5, x - d * 6, -20);
          q.stroke();
          q.strokeStyle = '#74502c';
          q.lineWidth = 10;
          q.beginPath();
          q.moveTo(x + d * 18, gy);
          q.quadraticCurveTo(x + d * 48, H * 0.5, x + d * 10, -20);
          q.stroke();
        }
        const leaf = (x, y, a, z, f) => {
          q.save();
          q.translate(x, y);
          q.rotate(a);
          q.scale(z, z);
          q.fillStyle = f;
          q.beginPath();
          q.moveTo(0, 0);
          q.quadraticCurveTo(70, -46, 170, 0);
          q.quadraticCurveTo(70, 46, 0, 0);
          q.fill();
          q.strokeStyle = 'rgba(10, 60, 30, .5)';
          q.lineWidth = 5;
          q.beginPath();
          q.moveTo(8, 0);
          q.lineTo(146, 0);
          q.stroke();
          q.restore();
        };
        for (let i = 0; i < 9; i++) {
          leaf(
            -10,
            H * (0.3 + i * 0.055),
            -0.7 + rnd(i) * 1.5,
            0.75 + rnd(i + 2) * 0.5,
            ['#2f9e4a', '#48b85a', '#1f8440'][i % 3]
          );
          leaf(
            W + 10,
            H * (0.38 + i * 0.05),
            3.14 - 0.7 + rnd(i + 4) * 1.5,
            0.75 + rnd(i + 7) * 0.5,
            ['#2f9e4a', '#48b85a', '#1f8440'][i % 3]
          );
        }
        q.strokeStyle = '#2b7d3c';
        q.lineWidth = 9;
        for (let i = 0; i < 6; i++) {
          const x = W * (0.12 + i * 0.15);
          q.beginPath();
          q.moveTo(x, -20);
          q.quadraticCurveTo(x + 20, 60, x + 6, 100 + rnd(i) * 110);
          q.stroke();
        }
      }
      if (k === 5) {
        lg(night ? '#2c1558' : '#a24fc0', night ? '#5a2a7e' : '#ff9fd0');
        if (night) moon();
        else sun();
        hill(night ? '#4a2470' : '#c968b8', base - 40, 90, 5, 6);
        const tw = (x, w, h, f, rf) => {
          const y = gy - h;
          q.fillStyle = f;
          q.fillRect(x - w / 2, y, w, h);
          q.fillStyle = 'rgba(255, 255, 255, .3)';
          for (let j = 0; j < h / 46; j++) {
            q.save();
            q.beginPath();
            q.rect(x - w / 2, y, w, h);
            q.clip();
            q.beginPath();
            q.moveTo(x - w / 2, y + j * 52 + 26);
            q.lineTo(x + w / 2, y + j * 52 - 8);
            q.lineTo(x + w / 2, y + j * 52 + 12);
            q.lineTo(x - w / 2, y + j * 52 + 46);
            q.fill();
            q.restore();
          }
          q.fillStyle = rf;
          q.beginPath();
          q.moveTo(x - w * 0.72, y + 6);
          q.lineTo(x, y - w * 1.25);
          q.lineTo(x + w * 0.72, y + 6);
          q.fill();
          q.fillStyle = '#fff2c0';
          R(x, y - w * 1.25, w * 0.13);
          q.fillStyle = night ? '#ffe27a' : '#6b2c5e';
          q.beginPath();
          q.arc(x, y + 50, w * 0.17, 3.14, 0);
          q.lineTo(x + w * 0.17, y + 80);
          q.lineTo(x - w * 0.17, y + 80);
          q.fill();
        };
        const z = wide ? 1 : 0.8;
        tw(W * 0.05, 90 * z, 300, '#ff8fb8', '#7f4bd0');
        tw(W * 0.17, 72 * z, 220, '#ffd08a', '#e0508e');
        tw(W * 0.95, 96 * z, 320, '#8fd8ff', '#e0508e');
        tw(W * 0.84, 72 * z, 230, '#ff8fb8', '#3f8fd8');
      }
    }
    gum(c, y, f, front, PC) {
      c.fillStyle = f;
      c.strokeStyle = PC ? PC.edge : '#3b0f20';
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(-30, H + 30);
      c.lineTo(-30, y);
      const n = W > H ? 9 : 6,
        w = (W + 60) / n;
      for (let i = 0; i < n; i++) c.quadraticCurveTo(-30 + (i + 0.5) * w, y - (front ? 34 : 60), -30 + (i + 1) * w, y);
      c.lineTo(W + 30, H + 30);
      c.closePath();
      c.fill();
      c.stroke();
      if (front) {
        c.fillStyle = PC ? PC.hi : 'rgba(255, 190, 205, .4)';
        for (let i = 0; i < n; i++) {
          c.beginPath();
          c.ellipse(-30 + (i + 0.38) * w, y + 6, w * 0.17, 7, -0.12, 0, 6.28);
          c.fill();
        }
      }
    }
    goldPic(m, k) {
      if (this.gk === k && this.gm === m) return this.gp;
      this.gm = m;
      const v = document.createElement('canvas');
      v.width = m.width;
      v.height = m.height;
      const q = v.getContext('2d'),
        L = q.createLinearGradient(0, 0, 0, m.height);
      for (let i = 0; i < 4; i++) {
        L.addColorStop(i * 0.25, '#fff0a0');
        L.addColorStop(i * 0.25 + 0.13, '#ffc020');
        L.addColorStop(i * 0.25 + 0.24, '#ff9d00');
      }
      q.drawImage(m, 0, 0);
      q.globalCompositeOperation = 'color';
      q.fillStyle = L;
      q.fillRect(0, 0, v.width, v.height);
      q.globalCompositeOperation = 'overlay';
      q.fillStyle = 'rgba(255, 214, 70, .55)';
      q.fillRect(0, 0, v.width, v.height);
      q.globalCompositeOperation = 'screen';
      q.fillStyle = 'rgba(150, 84, 0, .5)';
      q.fillRect(0, 0, v.width, v.height);
      q.globalCompositeOperation = 'destination-in';
      q.drawImage(m, 0, 0);
      this.gk = k;
      this.gp = v;
      return v;
    }
    iceDraw(c) {
      const g = this.g,
        b = g.boss;
      if (g.frozen > 0) {
        const k = Math.min(1, (4.2 - g.frozen) * 5),
          w = BS * 0.47 * k,
          h = BS * 0.47 * k;
        c.save();
        c.translate(b.x, b.y);
        c.beginPath();
        for (const [x, y] of [
          [-0.86, -0.72],
          [-0.5, -1],
          [0.42, -1.02],
          [0.9, -0.66],
          [1, 0.5],
          [0.8, 1],
          [-0.82, 1],
          [-1.02, 0.46]
        ])
          c.lineTo(x * w, y * h);
        c.closePath();
        c.fillStyle = 'rgba(150, 222, 255, .42)';
        c.fill();
        c.lineJoin = 'round';
        c.lineWidth = 15;
        c.strokeStyle = '#0c1a26';
        c.stroke();
        c.lineWidth = 7;
        c.strokeStyle = '#e8faff';
        c.stroke();
        c.fillStyle = 'rgba(255, 255, 255, .5)';
        c.beginPath();
        c.moveTo(-w * 0.7, -h * 0.5);
        c.lineTo(-w * 0.34, -h * 0.86);
        c.lineTo(-w * 0.16, -h * 0.86);
        c.lineTo(-w * 0.7, -h * 0.16);
        c.fill();
        c.beginPath();
        c.moveTo(w * 0.74, h * 0.3);
        c.lineTo(w * 0.74, h * 0.52);
        c.lineTo(w * 0.4, h * 0.84);
        c.lineTo(w * 0.24, h * 0.84);
        c.fill();
        c.strokeStyle = '#ffffff';
        c.lineWidth = 6;
        const n = Math.floor((4.2 - g.frozen) * 2.2);
        for (let i = 0; i < n; i++) {
          const a = i * 2.2 + 0.5;
          let X = Math.cos(a) * w * 0.95,
            Y = Math.sin(a) * h * 0.95;
          c.beginPath();
          c.moveTo(X, Y);
          for (let j = 1; j < 4; j++) {
            X -= Math.cos(a + (j % 2 ? 0.7 : -0.7)) * w * 0.2;
            Y -= Math.sin(a + (j % 2 ? 0.7 : -0.7)) * h * 0.2;
            c.lineTo(X, Y);
          }
          c.stroke();
        }
        c.restore();
      }
    }
    extraDraw(c) {
      const g = this.g,
        b = g.boss,
        s = this.state,
        S = g.sur,
        P = g.tp,
        D = BS,
        T = g.t,
        INK = '#0c1a26',
        V = s.view,
        R = (x, y, r) => {
          c.beginPath();
          c.arc(x, y, r, 0, 6.2832);
        },
        both = (f, w) => {
          c.lineJoin = c.lineCap = 'round';
          c.strokeStyle = INK;
          c.lineWidth = w || 9;
          c.stroke();
          c.fillStyle = f;
          c.fill();
        },
        txt = (t, x, y, z, f) => {
          c.font = `800 ${z}px 'Plus Jakarta Sans', sans-serif`;
          c.textAlign = 'center';
          c.lineJoin = 'round';
          c.lineWidth = z * 0.22;
          c.strokeStyle = INK;
          c.strokeText(t, x, y);
          c.fillStyle = f;
          c.fillText(t, x, y);
        };
      if (V === 'play' && !g.end && !(g.sp && g.sp.k === 6) && !g.peek && !g.frozen) {
        if (S.mood === 1)
          for (let i = 0; i < 3; i++) {
            const a = (T * 0.33 + i / 3) % 1;
            c.globalAlpha = Math.sin(a * 3.14);
            txt('Z', b.x + D * 0.2 + a * 90 + Math.sin(a * 7) * 14, b.y - D * 0.26 - a * 120, 26 + a * 34, '#d9ecff');
          }
        if (S.mood === 3)
          for (let i = 0; i < 2; i++) {
            const a = (T * 0.4 + i / 2) % 1;
            c.globalAlpha = Math.sin(a * 3.14);
            txt('Hee hee!', b.x + (i ? 1 : -1) * D * 0.32, b.y - D * 0.2 - a * 80, 27, '#fff0a8');
          }
        if (S.mood === 2 && !g.rage)
          for (let i = 0; i < 4; i++) {
            const a = (T * 0.9 + i / 4) % 1,
              d = i % 2 ? 1 : -1;
            c.globalAlpha = (1 - a) * 0.75;
            c.fillStyle = '#ffffff';
            R(b.x + d * (D * 0.22 + a * 60), b.y - D * 0.32 - a * 70, 12 + a * 20);
            c.fill();
          }
        if (S.mood === 4) {
          const a = Math.sin(T * 1.6) * D * 0.16;
          c.globalAlpha = 0.28;
          c.fillStyle = '#0c1a26';
          for (let i = 1; i < 4; i++) {
            c.beginPath();
            c.ellipse(b.x - a * i * 0.55, GY - 66, D * 0.2, 16, 0, 0, 6.28);
            c.fill();
          }
        }
        c.globalAlpha = 1;
      }
      if (S.gold && (V === 'play' || V === 'win') && !g.peek)
        for (let i = 0; i < 9; i++) {
          const a = (T * 0.55 + i * 0.37) % 1,
            x = b.x + Math.cos(i * 2.4) * D * (0.2 + (i % 3) * 0.1) * (1 - PB * (g.p || 0)),
            y = b.y + Math.sin(i * 2.4) * D * (0.18 + (i % 4) * 0.08) * (1 - PB * (g.p || 0)),
            q = Math.sin(a * 3.14) * 24;
          c.fillStyle = '#fffbe0';
          c.beginPath();
          for (let k = 0; k < 8; k++) {
            const e = k % 2 ? q * 0.26 : q;
            c.lineTo(x + Math.sin(k * 0.785) * e, y - Math.cos(k * 0.785) * e);
          }
          c.fill();
        }
      if (P && P.i === 4) {
        const p = this.tooth(4),
          k = Math.min(1, P.t / 0.5),
          ex = p.x + (b.x + D * 0.2 - p.x) * k,
          ey = p.y - 20 + (b.y + 20 - p.y + 20) * k - Math.sin(k * 3.14) * 120,
          tug = P.tug || 0;
        if (P.t < 3.7) {
          const ln = (f) => {
            c.lineCap = 'round';
            for (const [q, w] of [
              [INK, 19],
              ['#e6c8ff', 10]
            ]) {
              c.strokeStyle = q;
              c.lineWidth = w;
              f();
              c.stroke();
            }
          };
          ln(() => {
            c.beginPath();
            c.moveTo(p.x - 40, p.y + 20);
            c.quadraticCurveTo((p.x + ex) / 2 + 40, (p.y + ey) / 2 + (1 - tug) * 90, ex, ey);
          });
          if (k >= 1)
            for (let i = 0; i < 4; i++)
              ln(() => {
                c.beginPath();
                c.ellipse(
                  b.x,
                  b.y - 60 + i * 52,
                  D * (0.29 - Math.abs(i - 1.5) * 0.02) * (1 - tug * 0.08),
                  26,
                  -0.08,
                  0.1,
                  3.04
                );
              });
        }
      }
      if (P && P.i === 1) {
        const a = Math.min(1, P.t * 3, (P.d - P.t) * 3),
          x = P.x,
          y = P.y + 150;
        c.globalAlpha = a;
        for (let i = 0; i < 9; i++) {
          const u = i / 8,
            w = 26 + u * 112,
            X = x + Math.sin(T * 9 + i * 0.8) * (10 + u * 16),
            Y = y - i * 42;
          c.beginPath();
          c.ellipse(X, Y, w, 15 + u * 11, 0, 0, 6.28);
          c.fillStyle = i % 2 ? 'rgba(84, 233, 138, .78)' : 'rgba(214, 255, 230, .85)';
          c.strokeStyle = INK;
          c.lineWidth = 7;
          c.stroke();
          c.fill();
          c.strokeStyle = 'rgba(255, 255, 255, .9)';
          c.lineWidth = 5;
          c.beginPath();
          c.ellipse(X, Y, w * 0.8, 9 + u * 7, 0, T * 14 + i, T * 14 + i + 2);
          c.stroke();
        }
        for (let i = 0; i < 7; i++) {
          const A = T * 7 + i * 0.9,
            u = (i * 0.17 + T * 0.5) % 1;
          c.save();
          c.translate(x + Math.cos(A) * (60 + u * 110), y - u * 340);
          c.rotate(A * 2);
          c.beginPath();
          c.moveTo(-20, 0);
          c.quadraticCurveTo(0, -17, 20, 0);
          c.quadraticCurveTo(0, 17, -20, 0);
          both('#1fae62', 6);
          c.restore();
        }
        c.globalAlpha = 1;
      }
      if (P && P.i === 3 && P.R)
        for (const q of P.R) {
          c.save();
          c.translate(q.x, q.y);
          c.rotate(q.a);
          const f = 34 + Math.random() * 22;
          c.beginPath();
          c.moveTo(-58, -13);
          c.lineTo(-58 - f, 0);
          c.lineTo(-58, 13);
          both('#ffb02e', 6);
          c.beginPath();
          c.roundRect(-58, -13, 94, 26, 12);
          both(['#ff8a7a', '#5fbaff', '#ffd76a', '#54e98a', '#c98bff'][q.k], 7);
          c.beginPath();
          c.roundRect(24, -17, 40, 34, 11);
          both('#ffffff', 7);
          for (let i = 0; i < 3; i++) {
            c.beginPath();
            c.roundRect(28 + i * 11, -33, 8, 17, 3);
            both('#7fe3ff', 4);
          }
          for (const d of [-1, 1]) {
            c.beginPath();
            c.moveTo(-46, d * 13);
            c.lineTo(-64, d * 31);
            c.lineTo(-26, d * 13);
            both('#ffffff', 5);
          }
          c.restore();
        }
      const Q = g.hp;
      if (Q && Q.k < 3) {
        const m = this.pic(HELP[Q.k]);
        if (Q.k === 2)
          ['#ff5a6e', '#ffa23d', '#ffe14d', '#54e98a', '#5fbaff', '#b46bff'].forEach((f, i) => {
            c.strokeStyle = f;
            c.lineWidth = 15;
            c.lineCap = 'butt';
            c.beginPath();
            for (let x = -40; x < Q.x - 40; x += 24) c.lineTo(x, Q.y - 20 + i * 14 + Math.sin(x * 0.02 - T * 5) * 10);
            c.stroke();
          });
        if (Q.k === 1 && Q.t > 1.1 && Q.t < 3.8) {
          for (const [f, w] of [
            [INK, 62],
            ['#7fd8ff', 48],
            ['#e8faff', 20]
          ]) {
            c.strokeStyle = f;
            c.lineWidth = w + Math.sin(T * 20) * 4;
            c.lineCap = 'round';
            c.beginPath();
            c.moveTo(Q.x + 20, Q.y - 90);
            c.quadraticCurveTo((Q.x + b.x) / 2, Math.min(Q.y, b.y) - 260, b.x, b.y - 40);
            c.stroke();
          }
          c.fillStyle = '#ffffff';
          for (let i = 0; i < 10; i++) {
            R(b.x + Math.cos(i * 2.1 + T * 6) * 80, b.y - 40 + Math.sin(i * 1.7 + T * 7) * 60, 14 + (i % 3) * 6);
            c.fill();
          }
        }
        const z = [230, 280, 240][Q.k];
        if (Q.k === 0) {
          const q = c.createRadialGradient(Q.x, Q.y, 10, Q.x, Q.y, 170);
          q.addColorStop(0, 'rgba(255, 250, 210, .95)');
          q.addColorStop(1, 'rgba(255, 220, 120, 0)');
          c.fillStyle = q;
          R(Q.x, Q.y, 170);
          c.fill();
        }
        if (m.ok) {
          c.save();
          c.translate(Q.x, Q.y);
          c.rotate(Math.sin(T * 5) * 0.08);
          c.scale(Q.k === 0 ? 1 : -1, 1);
          c.drawImage(m, -z / 2, -z / 2, z, z);
          c.restore();
        }
      }
    }
    badge(c, i, x, y, r, k, on) {
      c.lineWidth = 6;
      c.strokeStyle = '#0c1a26';
      c.fillStyle = on ? TC[i] : '#22384a';
      c.beginPath();
      c.arc(x, y, r + 3, 0, 6.2832);
      c.stroke();
      c.fill();
      if (!on) {
        c.strokeStyle = TC[i];
        c.lineWidth = 6;
        c.lineCap = 'round';
        c.beginPath();
        c.arc(x, y, r, -1.571, -1.571 + 6.2832 * Math.max(0.01, k));
        c.stroke();
      }
      c.save();
      c.translate(x, y);
      c.scale(r / 24, r / 24);
      c.strokeStyle = c.fillStyle = on ? '#0c1a26' : '#ffffff';
      c.lineWidth = 4;
      c.lineCap = c.lineJoin = 'round';
      c.beginPath();
      if (i === 0)
        for (let j = 0; j < 3; j++) {
          const a = j * 1.047,
            X = Math.sin(a) * 13,
            Y = Math.cos(a) * 13;
          c.moveTo(-X, -Y);
          c.lineTo(X, Y);
        }
      if (i === 1) {
        c.moveTo(-12, -9);
        c.lineTo(12, -9);
        c.moveTo(-8, -1);
        c.lineTo(8, -1);
        c.moveTo(-4, 7);
        c.lineTo(5, 7);
        c.moveTo(0, 14);
        c.lineTo(1, 14);
      }
      if (i === 2) {
        c.moveTo(-13, 9);
        c.lineTo(-13, -8);
        c.lineTo(-5, 0);
        c.lineTo(0, -11);
        c.lineTo(5, 0);
        c.lineTo(13, -8);
        c.lineTo(13, 9);
        c.closePath();
        c.fill();
      }
      if (i === 3) {
        c.moveTo(0, -14);
        c.quadraticCurveTo(9, -4, 6, 7);
        c.lineTo(-6, 7);
        c.quadraticCurveTo(-9, -4, 0, -14);
        c.fill();
        c.moveTo(-10, 12);
        c.lineTo(-6, 5);
        c.moveTo(10, 12);
        c.lineTo(6, 5);
      }
      if (i === 4) {
        c.ellipse(0, -4, 10, 8, 0, 0, 6.28);
        c.moveTo(4, 4);
        c.quadraticCurveTo(0, 12, 9, 13);
      }
      c.stroke();
      c.restore();
    }
    tags(c) {
      const g = this.g,
        s = this.state,
        V = s.view,
        play = V === 'play' && s.phase === 'brush' && !g.end && !s.opt;
      if (!play && V !== 'ready') return;
      for (let i = 0; i < 5; i++) {
        const t = g.teeth[i],
          p = this.tooth(i),
          on = play && t.pow >= 100;
        if (play) this.badge(c, i, p.x, p.y + (i === 2 ? 96 : 104) * p.s, 19, t.pow / 100, on);
        if (on || V === 'ready') {
          const n = TN[i],
            fs = on ? 24 : 20;
          c.font = `800 ${fs}px 'Plus Jakarta Sans', sans-serif`;
          const w = c.measureText(n).width + 26,
            y = on ? p.y - 124 * p.s + Math.sin(g.t * 7 + i) * 6 : p.y + (W < H && i === 2 ? 70 : 104) * p.s,
            x = p.x;
          c.fillStyle = TC[i];
          c.strokeStyle = '#0c1a26';
          c.lineWidth = 7;
          c.lineJoin = 'round';
          if (on) {
            c.beginPath();
            c.moveTo(x - 12, y + 12);
            c.lineTo(x, y + 32);
            c.lineTo(x + 12, y + 12);
            c.closePath();
            c.stroke();
            c.fill();
          }
          c.beginPath();
          c.roundRect(x - w / 2, y - 18, w, 36, 18);
          c.stroke();
          c.fill();
          if (on) c.fillRect(x - 9, y + 8, 18, 9);
          c.fillStyle = '#0c1a26';
          c.textAlign = 'center';
          c.fillText(n, x, y + fs * 0.35);
        }
      }
      if (V === 'ready' && g.met && g.t - g.met[1] < 3) {
        const i = g.met[0],
          p = this.tooth(i);
        c.font = "800 34px 'Plus Jakarta Sans', sans-serif";
        c.textAlign = 'center';
        c.lineWidth = 9;
        c.strokeStyle = '#0c1a26';
        const m = c.measureText(TP[i]).width / 2 + 10,
          x = Math.max(m, Math.min((W > H ? 780 : W) - m, p.x));
        c.strokeText(TP[i], x, p.y - 118 * p.s);
        c.fillStyle = TC[i];
        c.fillText(TP[i], x, p.y - 118 * p.s);
      }
    }
    villain(c, win) {
      const s = this.state,
        g = this.g,
        b = g.boss,
        m = this.sheet(s.boss);
      if (!m.ok) return;
      const hp = b.hp,
        st = win ? 3 : s.view !== 'play' && s.view !== 'away' ? 0 : hp <= 0.2 ? 2 : hp <= 0.5 ? 1 : 0,
        D = BS * (1 - PB * (g.p || 0)),
        sc = 1 + Math.sin(g.t * 3) * 0.018 + (b.wind || 0) * 0.13 + (b.big || 0) - (b.flinch || 0) * 0.07;
      c.save();
      let x = b.x,
        y = b.y;
      if (s.view === 'away') {
        x += g.leave * g.leave * W * 0.9;
        y -= Math.abs(Math.sin(g.t * 7)) * 34;
      }
      if (win) y -= Math.abs(Math.sin(g.t * 5)) * 30;
      c.translate(x, y);
      c.rotate(
        Math.sin(g.t * 1.3) * 0.035 +
          (b.wind || 0) * Math.sin(g.t * 50) * 0.03 +
          (s.view === 'away' ? 0.16 : 0) +
          (b.rot || 0) +
          (b.flinch || 0) * (b.kx > 0 ? 0.09 : -0.09)
      );
      if (g.sp && g.sp.k === 6) c.globalAlpha = 0;
      c.scale(sc, 2 - sc + (b.wind || 0) * 0.13);
      if (b.sq) c.scale(1 - b.sq * 0.7, 1 + b.sq);
      const Z = 600,
        GD = g.sur.gold && (s.view === 'play' || s.view === 'win') && this.goldPic(m, s.boss),
        bc = this.rig(GD || m, st, win);
      c.scale(1 + (b.j || 0), 1 - (b.j || 0));
      c.drawImage(bc, -D / 2 - (40 * D) / Z, D / 2 - ((Z + 110) * D) / Z, (D * (Z + 80)) / Z, (D * (Z + 160)) / Z);
      if (!win && s.view === 'play')
        for (const o of g.stick) {
          o.a += 0.033;
          const r = o.r * Math.min(1, o.a * 6),
            X = o.x * D,
            Y = o.y * D + Math.min(60, o.a * 7);
          c.fillStyle = '#0c1a26';
          for (const [p, q, z] of [
            [0, 0, 1],
            [0.8, 0.2, 0.7],
            [-0.75, 0.25, 0.65],
            [0.1, 0.9, 0.5]
          ]) {
            c.beginPath();
            c.arc(X + p * r, Y + q * r, r * z + 4, 0, 6.28);
            c.fill();
          }
          c.fillStyle = '#ffffff';
          for (const [p, q, z] of [
            [0, 0, 1],
            [0.8, 0.2, 0.7],
            [-0.75, 0.25, 0.65],
            [0.1, 0.9, 0.5]
          ]) {
            c.beginPath();
            c.arc(X + p * r, Y + q * r, r * z, 0, 6.28);
            c.fill();
          }
        }
      c.restore();
      if (g.shell > 0) {
        const r = D * 0.47 * (1 + Math.sin(g.t * 5) * 0.015 + (g.shellHit || 0) * 0.03),
          k = g.shell / g.shellMax;
        c.fillStyle = `rgba(84, 233, 138, ${0.2 + k * 0.24})`;
        c.strokeStyle = '#c9ffdc';
        c.lineWidth = 12;
        c.beginPath();
        c.arc(b.x, b.y, r, 0, 6.28);
        c.fill();
        c.stroke();
        c.strokeStyle = 'rgba(255,255,255,.85)';
        c.lineWidth = 11;
        c.lineCap = 'round';
        c.beginPath();
        c.arc(b.x, b.y, r * 0.86, 3.5, 4.2);
        c.stroke();
        c.strokeStyle = '#0f5a33';
        c.lineWidth = 7;
        const n = Math.round((1 - k) * 9);
        for (let i = 0; i < n; i++) {
          const a = i * 2.4;
          let X = b.x + Math.cos(a) * r,
            Y = b.y + Math.sin(a) * r;
          c.beginPath();
          c.moveTo(X, Y);
          for (let j = 1; j < 5; j++) {
            X -= Math.cos(a + (j % 2 ? 0.6 : -0.6)) * r * 0.14;
            Y -= Math.sin(a + (j % 2 ? 0.6 : -0.6)) * r * 0.14;
            c.lineTo(X, Y);
          }
          c.stroke();
        }
      }
    }
    drawBug(c, q) {
      const y = q.y,
        col = ['#b46bff', '#ff7db8', '#ff9a3d', '#5fd36a'][q.k];
      c.save();
      c.translate(q.x, y);
      c.scale(q.d, 1);
      c.strokeStyle = '#1a0f26';
      c.lineWidth = 4;
      c.fillStyle = 'rgba(230, 246, 255, .9)';
      for (const k of [-1, 1]) {
        c.save();
        c.translate(k * 14, -22);
        c.rotate(k * (0.7 + Math.sin(q.p * 34) * 0.4));
        c.beginPath();
        c.ellipse(0, -20, 11, 24, 0, 0, 6.28);
        c.fill();
        c.stroke();
        c.restore();
      }
      c.lineWidth = 5;
      c.fillStyle = q.hit > 0.3 ? '#ffffff' : col;
      c.beginPath();
      c.moveTo(-14, -26);
      c.lineTo(-24, -44);
      c.lineTo(-4, -31);
      c.moveTo(14, -26);
      c.lineTo(24, -44);
      c.lineTo(4, -31);
      c.fill();
      c.stroke();
      c.beginPath();
      c.ellipse(0, 0, 33, 30, 0, 0, 6.28);
      c.fill();
      c.stroke();
      c.fillStyle = '#ffffff';
      for (const x of [-9, 14]) {
        c.beginPath();
        c.arc(x, -6, 9, 0, 6.28);
        c.fill();
      }
      c.fillStyle = '#1a0f26';
      for (const x of [-6, 17]) {
        c.beginPath();
        c.arc(x, -5, 4.5, 0, 6.28);
        c.fill();
      }
      c.beginPath();
      c.moveTo(-19, -20);
      c.lineTo(0, -12);
      c.moveTo(25, -20);
      c.lineTo(8, -12);
      c.stroke();
      c.fillStyle = '#1a0f26';
      c.beginPath();
      c.arc(4, 9, 11, 0, 3.14);
      c.fill();
      c.fillStyle = '#ffffff';
      c.fillRect(-3, 9, 5, 5);
      c.fillRect(7, 9, 5, 5);
      c.restore();
    }
    /**
     * A picture that is the same every time. It is painted once, twice as sharp as the stage, and kept.
     * Painting each warrior stroke by stroke 30 times a second was too much for a slow tablet.
     */
    still(c, key, x, y, w, h, paint, by = 1) {
      const all = this.stills || (this.stills = {});
      if (!all[key]) {
        const v = (all[key] = document.createElement('canvas'));
        v.width = w * 2;
        v.height = h * 2;
        const q = v.getContext('2d');
        q.scale(2, 2);
        q.translate(-x, -y);
        q.lineJoin = q.lineCap = 'round';
        paint(q);
      }
      c.drawImage(all[key], x * by, y * by, w * by, h * by);
    }
    toothPaint(q, i, mood, goo) {
      const cap = i === 2,
        win = mood === 'win',
        sad = mood === 'sad';
      const path = () => {
        q.beginPath();
        q.moveTo(-42, -52);
        q.bezierCurveTo(-24, -66, -10, -54, 0, -52);
        q.bezierCurveTo(10, -54, 24, -66, 42, -52);
        q.bezierCurveTo(62, -34, 52, 4, 44, 26);
        q.bezierCurveTo(40, 50, 40, 78, 26, 78);
        q.bezierCurveTo(12, 78, 16, 44, 0, 42);
        q.bezierCurveTo(-16, 44, -12, 78, -26, 78);
        q.bezierCurveTo(-40, 78, -40, 50, -44, 26);
        q.bezierCurveTo(-52, 4, -62, -34, -42, -52);
        q.closePath();
      };
      path();
      q.lineWidth = 11;
      q.strokeStyle = '#0c1a26';
      q.stroke();
      q.fillStyle = '#ffffff';
      q.fill();
      q.save();
      path();
      q.clip();
      q.fillStyle = '#c9e3f2';
      q.beginPath();
      q.ellipse(46, 20, 28, 90, 0.16, 0, 6.28);
      q.fill();
      if (goo) {
        q.fillStyle = '#ff7db8';
        q.fillRect(-70, -70, 140, 42);
        for (let k = 0; k < 5; k++) {
          q.beginPath();
          q.ellipse(-44 + k * 22, -30, 13, 22 + (k % 3) * 13, 0, 0, 6.28);
          q.fill();
        }
      }
      q.restore();
      q.lineWidth = 7;
      q.strokeStyle = '#0c1a26';
      if (cap) {
        q.fillStyle = '#ffc83d';
        q.beginPath();
        q.moveTo(-42, -52);
        q.lineTo(-48, -96);
        q.lineTo(-22, -74);
        q.lineTo(0, -108);
        q.lineTo(22, -74);
        q.lineTo(48, -96);
        q.lineTo(42, -52);
        q.quadraticCurveTo(0, -38, -42, -52);
        q.fill();
        q.stroke();
        q.fillStyle = '#ff5a6e';
        q.beginPath();
        q.arc(0, -66, 8, 0, 6.28);
        q.fill();
        q.stroke();
      } else {
        q.fillStyle = TC[i];
        q.beginPath();
        q.moveTo(-52, -38);
        q.bezierCurveTo(-54, -92, 54, -92, 52, -38);
        q.quadraticCurveTo(0, -56, -52, -38);
        q.fill();
        q.stroke();
        q.fillStyle = '#ffffff';
        q.beginPath();
        q.moveTo(0, -78);
        q.lineTo(7, -64);
        q.lineTo(0, -52);
        q.lineTo(-7, -64);
        q.fill();
      }
      const EY = -14;
      q.fillStyle = q.strokeStyle = '#0c1a26';
      q.lineWidth = 6;
      if (win) {
        for (const x of [-19, 19]) {
          q.beginPath();
          q.arc(x, EY + 3, 9, 3.4, 6.02);
          q.stroke();
        }
      } else if (goo) {
        for (const x of [-19, 19]) {
          q.beginPath();
          q.moveTo(x - 7, EY - 7);
          q.lineTo(x + 7, EY + 7);
          q.moveTo(x + 7, EY - 7);
          q.lineTo(x - 7, EY + 7);
          q.stroke();
        }
      } else {
        for (const x of [-19, 19]) {
          q.beginPath();
          q.ellipse(x, EY, 9, sad ? 7 : 11, 0, 0, 6.28);
          q.fill();
        }
        q.fillStyle = '#ffffff';
        for (const x of [-22, 16]) {
          q.beginPath();
          q.arc(x, EY - 4, 3.6, 0, 6.28);
          q.fill();
        }
        q.beginPath();
        if (sad) {
          q.moveTo(-32, EY - 12);
          q.lineTo(-12, EY - 19);
          q.moveTo(32, EY - 12);
          q.lineTo(12, EY - 19);
        } else {
          q.moveTo(-32, EY - 20);
          q.lineTo(-11, EY - 11);
          q.moveTo(32, EY - 20);
          q.lineTo(11, EY - 11);
        }
        q.stroke();
      }
      q.fillStyle = '#ffa9bd';
      for (const x of [-33, 33]) {
        q.beginPath();
        q.ellipse(x, EY + 17, 7, 5, 0, 0, 6.28);
        q.fill();
      }
      q.beginPath();
      if (sad || goo) q.arc(0, EY + 34, 11, 3.6, 5.8);
      else {
        q.arc(0, EY + 14, 13, 0.1, 3.04);
        q.closePath();
        q.fillStyle = '#e4456c';
        q.fill();
      }
      q.stroke();
    }
    brushPaint(q, i) {
      q.lineWidth = 7;
      q.strokeStyle = '#0c1a26';
      q.fillStyle = TC[i];
      q.beginPath();
      q.roundRect(-34, -13, 84, 26, 11);
      q.fill();
      q.stroke();
      q.fillStyle = '#ffffff';
      q.beginPath();
      q.roundRect(-20, -13, 14, 26, 2);
      q.fill();
      q.fillStyle = '#e8f3fa';
      q.beginPath();
      q.roundRect(46, -17, 38, 34, 9);
      q.fill();
      q.stroke();
      q.fillStyle = '#5fd0ff';
      for (let k = 0; k < 4; k++) {
        q.beginPath();
        q.roundRect(50 + k * 8, -30, 6, 14, 2);
        q.fill();
      }
      q.strokeStyle = '#0c1a26';
      q.lineWidth = 5;
      q.strokeRect(48, -30, 34, 13);
    }
    drawTooth(c, i, win) {
      const g = this.g,
        s = this.state,
        t = g.teeth[i],
        p = this.tooth(i),
        z = this.zone() === i && s.view === 'play' && s.phase === 'brush',
        cap = i === 2,
        sad = s.view === 'away' || (!g.brushing && s.view === 'play' && !g.aim),
        hop =
          Math.sin(Math.min(1, t.jump || 0) * 3.14) * 62 +
          (win ? Math.abs(Math.sin(g.t * 6 + i)) * 38 : sad ? 0 : Math.abs(Math.sin(g.t * 5 + i * 1.3)) * (z ? 13 : 6)),
        a = t.a === undefined ? -1.57 + (2 - i) * 0.16 : t.a;
      c.save();
      c.translate(p.x, p.y - hop);
      c.scale(p.s, p.s * (sad ? 0.95 : 1 - t.rec * 0.07));
      c.lineJoin = 'round';
      c.lineCap = 'round';
      if (t.pow >= 100 && s.view === 'play' && s.phase === 'brush' && !g.end) {
        c.save();
        c.translate(0, -6);
        c.rotate(g.t * 0.9);
        c.fillStyle = TC[i];
        c.globalAlpha = 0.62;
        c.beginPath();
        for (let k = 0; k < 10; k++) {
          const r = 108 + Math.sin(g.t * 6 + k) * 8;
          c.moveTo(0, 0);
          c.arc(0, 0, r, k * 0.628, k * 0.628 + 0.3);
        }
        c.fill();
        c.globalAlpha = 0.5;
        c.beginPath();
        c.arc(0, 0, 82, 0, 6.28);
        c.fill();
        c.restore();
      }
      c.fillStyle = 'rgba(40, 6, 20, .38)';
      c.beginPath();
      c.ellipse(0, 78 + hop, 54, 11, 0, 0, 6.28);
      c.fill();
      if (z) {
        c.strokeStyle = '#ffd76a';
        c.lineWidth = 7;
        c.beginPath();
        c.ellipse(0, 78 + hop, 74 + Math.sin(g.t * 8) * 5, 18, 0, 0, 6.28);
        c.stroke();
      }
      const mood = win ? 'win' : sad ? 'sad' : '',
        goo = t.goo > 0;
      this.still(c, 'tooth' + i + mood + (goo ? 'goo' : ''), -66, -114, 132, 200, (q) => this.toothPaint(q, i, mood, goo));
      if (!win) {
        c.save();
        const gx = i < 3 ? 44 : -44;
        c.translate(gx, 22);
        const ang = sad ? (i < 2 ? 0.5 : 2.6) : a;
        c.rotate(ang);
        const f = Math.cos(ang) < 0 ? -1 : 1;
        c.scale(1, f);
        c.translate(-t.rec * 16, 0);
        this.still(c, 'brush' + i, -40, -36, 130, 60, (q) => this.brushPaint(q, i));
        if (t.flash > 0.05) {
          c.fillStyle = cap ? '#ffe48a' : '#d5f6ff';
          c.globalAlpha = t.flash;
          c.beginPath();
          for (let k = 0; k < 16; k++) {
            const r = k % 2 ? 16 : 40;
            c.lineTo(98 + Math.cos(k * 0.3927) * r, Math.sin(k * 0.3927) * r);
          }
          c.fill();
          c.globalAlpha = 1;
        }
        c.restore();
        c.fillStyle = '#ffffff';
        c.lineWidth = 7;
        c.strokeStyle = '#0c1a26';
        for (const x of [i < 3 ? 40 : -40, i < 3 ? 22 : -22]) {
          c.beginPath();
          c.arc(x, 30, 11, 0, 6.28);
          c.fill();
          c.stroke();
        }
      } else {
        c.lineWidth = 9;
        c.strokeStyle = '#0c1a26';
        for (const d of [-1, 1]) {
          c.beginPath();
          c.moveTo(d * 48, 6);
          c.lineTo(d * 74, -34 + Math.sin(g.t * 9 + i) * 12);
          c.stroke();
        }
      }
      c.restore();
    }
    floss(c) {
      const g = this.g;
      for (let k = 0; k < 6; k++) {
        const x = FX(k),
          y = TY - 14;
        const gone = g.gone && g.gone[k] !== undefined && g.t - g.gone[k] < 5;
        if (!gone) {
          c.fillStyle = '#58c26a';
          c.strokeStyle = '#0c2a16';
          c.lineWidth = 5;
          c.beginPath();
          c.ellipse(x, y + Math.sin(g.t * 6 + k) * 4, 19, 25, 0, 0, 6.28);
          c.fill();
          c.stroke();
          c.fillStyle = '#ffffff';
          for (const d of [-7, 7]) {
            c.beginPath();
            c.arc(x + d, y - 5, 6, 0, 6.28);
            c.fill();
          }
          c.fillStyle = '#0c2a16';
          for (const d of [-6, 8]) {
            c.beginPath();
            c.arc(x + d, y - 4, 3, 0, 6.28);
            c.fill();
          }
        }
      }
      const k = g.fk ?? 0,
        u = Math.min(1, (g.t - (g.ft ?? -9)) / 0.8),
        x = FX(k),
        y = TY - 170 + (u < 1 ? Math.sin(u * 3.14) * 210 : Math.sin(g.t * 3) * 10);
      c.strokeStyle = '#0c1a26';
      c.lineWidth = 13;
      c.lineCap = 'round';
      const go = () => {
        c.beginPath();
        c.moveTo(x - 96, y - 74);
        c.quadraticCurveTo(x - 40, y, x, y);
        c.quadraticCurveTo(x + 40, y, x + 96, y - 74);
        c.stroke();
      };
      go();
      c.strokeStyle = '#8ff5ff';
      c.lineWidth = 6;
      go();
      c.fillStyle = '#ffffff';
      c.strokeStyle = '#0c1a26';
      c.lineWidth = 6;
      for (const d of [-1, 1]) {
        c.beginPath();
        c.arc(x + d * 98, y - 78, 17, 0, 6.28);
        c.fill();
        c.stroke();
      }
    }
    pool(who, key) {
      const B = this.state.boss,
        O = [],
        A = (bank, L, id) => {
          (L || []).forEach((text, i) => text && O.push({ bank, id: id + i, text }));
        };
      if (who === 't' || LN.t[key]) A('t', LN.t[key], key);
      else if (who === 'v') {
        const b = this.voiceOf(B);
        A('v' + b, LN.v[b][key], key);
        // The extra lines are about the drawn villain's looks.
        if (!BOSS[B].custom) A('y', LN.y[B + key], B + key);
      } else {
        A('rex', LN.rex[key], key);
        A('x', LN.x[key], key);
      }
      // The recordings say the drawn villain's own name and looks, so a parent's villain skips those.
      if (!BOSS[B].custom) return O;
      if (key === 'n' + B) return [];
      return who !== 'v' ? O : O.filter((q) => !q.text.includes(VILLAINS[0].name) && !q.text.includes('crown'));
    }
    /** A parent's villain has no tentacles or shell to talk about, so it sounds like the first one, plain lines only. */
    voiceOf(B) {
      return BOSS[B].custom ? 0 : B;
    }
    bossPic(b) {
      return BOSS[b].pic;
    }
    lvl(k) {
      if (options.muted?.()) return 0;
      const v = this.state[k];
      return v === true || v === 2 ? 1 : v ? 0.45 : 0;
    }
    aimFor(i) {
      const g = this.g,
        A = g.A || [];
      if (!A.length) return null;
      const a = this.state.duo && i !== 2 ? A.find((q) => q.side === (i > 2 ? 1 : 0)) : A[0];
      return a ? { x: a.tx, y: a.ty } : null;
    }
    addAim(e, p) {
      const g = this.g;
      g.A = (g.A || []).filter((a) => a.id !== e.pointerId);
      g.A.push({ id: e.pointerId, x: p.x, y: p.y, tx: p.x, ty: p.y, ld: 0, lk: null, side: p.x > W / 2 ? 1 : 0 });
      g.aim = p;
    }
    lift(e) {
      const g = this.g;
      g.A = (g.A || []).filter((a) => e && e.pointerId !== undefined && a.id !== e.pointerId);
      if (!g.A.length) g.aim = null;
    }
    aimStep(dt) {
      const g = this.g;
      if (!g.A || !g.A.length) return;
      for (const a of g.A) {
        let m = 120,
          L = null;
        const see = (o, r) => {
          const d = Math.hypot(o.x - a.x, o.y - a.y);
          if (d < m + (r || 0) * 0.5) {
            m = d;
            L = o;
          }
        };
        for (const c of g.candy) if (!c.dead && !c.back && c.a > 0) see(c);
        for (const q of g.bugs) if (q.hp > 0 && q.x > 20 && q.x < W - 20) see(q);
        if (g.sp && g.sp.k !== 6) for (const o of g.sp.I) if (!o.dead && o.a > 0) see(o, o.r);
        if (L && L !== a.lk) this.fx('lock', 0.5, 0.12);
        a.lk = L;
        const T = L || a,
          f = Math.min(1, dt * 18);
        a.tx += (T.x - a.tx) * f;
        a.ty += (T.y - a.ty) * f;
        const was = a.ld;
        a.ld += dt / 1.7;
        if (was < 0.35 && a.ld >= 0.35) this.fx('load', 0.45, 0.4);
        if (a.ld >= 1 && !g.end && g.brushing) {
          a.ld = 0;
          this.mega(a);
        }
      }
      g.aim = { x: g.A[0].tx, y: g.A[0].ty };
    }
    mega(a) {
      const g = this.g,
        i = this.state.duo ? (a.side ? 3 : 1) : 2,
        p = this.tooth(i),
        A = Math.atan2(a.ty - p.y + 60, a.tx - p.x);
      g.teeth[i].a = A;
      g.teeth[i].jump = 1;
      g.teeth[i].rec = g.teeth[i].flash = 1;
      g.shots.push({
        x: p.x + Math.cos(A) * 90,
        y: p.y - 30 + Math.sin(A) * 90,
        vx: Math.cos(A) * 720,
        vy: Math.sin(A) * 720,
        r: 74,
        big: true,
        mega: 1,
        a: 0,
        i
      });
      g.megas = (g.megas || 0) + 1;
      this.fx('cannon', 0.7);
      g.shake = Math.max(g.shake, 0.3);
      if (g.megas % 4 === 1) this.say('rex', 'mega', 2);
    }
    megaHit(o) {
      const g = this.g,
        b = g.boss;
      for (const c of g.candy) if (!c.dead && Math.hypot(c.x - o.x, c.y - o.y) < 130) this.burst(c);
      for (const q of g.bugs)
        if (q.hp > 0 && Math.hypot(q.x - o.x, q.y - o.y) < 120) {
          q.hp = 0;
          this.squash(q);
        }
      if (g.sp)
        for (const q of g.sp.I)
          if (!q.dead && q.a >= 0 && q.mg !== o && Math.hypot(q.x - o.x, q.y - o.y) < 110 + q.r) {
            q.mg = o;
            this.spHit(q, true);
            if (g.sp && !q.dead) this.spHit(q, true);
          }
      const hid = (g.sp && g.sp.k === 6) || (g.peek && g.peek.up < 0.5);
      if (!hid && Math.hypot(o.x - b.x, o.y - b.y) < BS * 0.27) {
        o.dead = 1;
        this.fx('mega', 0.8);
        g.shake = Math.max(g.shake, 0.7);
        this.pop(o.x, o.y, ['#ffffff', '#bfefff', '#7fd8ff', TC[o.i]], 46, 620);
        this.splat(o.x, o.y, 130, TC[o.i]);
        this.word('Mega bubble!', o.x, o.y - 90, '#ffffff', 58);
        if (g.shell > 0) {
          g.shell = Math.max(0.05, g.shell - 4);
          g.shellHit = 1;
        } else {
          this.hurt(o.x, o.y, true);
          b.jv = (b.jv || 0) + 5;
        }
      }
      if (o.x < -90 || o.x > W + 90 || o.y < -90 || o.y > H + 90) o.dead = 1;
    }
    splat(x, y, r, col) {
      const g = this.g,
        L = g.sp2 || (g.sp2 = []);
      L.push({ x, y, r, c: col || '#7fe3ff', a: 0, q: Math.random() * 6 });
      if (L.length > 14) L.shift();
    }
    jig(dt) {
      const b = this.g.boss;
      b.jv = (b.jv || 0) + (-(b.j || 0) * 260 - (b.jv || 0) * 9) * dt;
      b.j = Math.max(-0.16, Math.min(0.16, (b.j || 0) + b.jv * dt));
    }
    tailPaint(q, col) {
      const f = q.createLinearGradient(-136, 0, 0, 0);
      f.addColorStop(0, col + '00');
      f.addColorStop(1, col);
      q.fillStyle = f;
      q.beginPath();
      q.moveTo(-136, 0);
      q.quadraticCurveTo(-40, -42, 0, -38);
      q.lineTo(0, 38);
      q.quadraticCurveTo(-40, 42, -136, 0);
      q.fill();
    }
    markPaint(q, kind) {
      q.scale(2, 2);
      q.strokeStyle = q.fillStyle = '#ffffff';
      q.lineWidth = 3.6;
      if (kind === 0) {
        q.beginPath();
        for (let k = 0; k < 3; k++) {
          const e = k * 1.047;
          q.moveTo(-Math.cos(e) * 12, -Math.sin(e) * 12);
          q.lineTo(Math.cos(e) * 12, Math.sin(e) * 12);
        }
        q.stroke();
      } else if (kind === 1) {
        q.beginPath();
        q.moveTo(-13, 0);
        q.quadraticCurveTo(0, -13, 13, 0);
        q.quadraticCurveTo(0, 13, -13, 0);
        q.fill();
      } else if (kind === 2) {
        q.beginPath();
        for (let k = 0; k < 10; k++) {
          const e = k % 2 ? 6 : 14;
          q.lineTo(Math.sin(k * 0.6283) * e, -Math.cos(k * 0.6283) * e);
        }
        q.fill();
      } else if (kind === 3) {
        q.beginPath();
        q.moveTo(3, -14);
        q.lineTo(-8, 2);
        q.lineTo(-1, 2);
        q.lineTo(-4, 14);
        q.lineTo(8, -3);
        q.lineTo(1, -3);
        q.closePath();
        q.fill();
      } else {
        q.beginPath();
        q.arc(0, 0, 9, 0, 6.2832);
        q.stroke();
      }
    }
    drawShots(c) {
      const g = this.g,
        INK = '#0c1a26',
        R = (x, y, r) => {
          c.beginPath();
          c.arc(x, y, r, 0, 6.2832);
        };
      for (const o of g.shots) {
        const a = Math.atan2(o.vy, o.vx),
          r = o.r * Math.min(1, 0.5 + o.a * 6),
          col = TC[o.i] || '#7fe3ff',
          kind = TC[o.i] ? o.i : '';
        c.save();
        c.translate(o.x, o.y);
        c.rotate(a);
        this.still(c, 'tail' + kind, -138, -44, 140, 88, (q) => this.tailPaint(q, col), r / 40);
        c.fillStyle = 'rgba(255, 255, 255, .8)';
        for (let k = 1; k < 4; k++) {
          R(-r * (1.1 + k * 0.6), Math.sin(o.a * 26 + k * 2) * r * 0.5, r * (0.3 - k * 0.055));
          c.fill();
        }
        c.rotate(-a);
        R(0, 0, r);
        c.lineWidth = o.mega ? 12 : 7;
        c.strokeStyle = INK;
        c.stroke();
        c.fillStyle = o.mega ? 'rgba(190, 240, 255, .82)' : col;
        c.fill();
        if (o.mega) {
          c.lineWidth = 9;
          c.strokeStyle = col;
          R(0, 0, r - 7);
          c.stroke();
          for (let k = 0; k < 5; k++) {
            R(Math.cos(k * 1.3 + o.a * 5) * r * 0.45, Math.sin(k * 1.3 + o.a * 5) * r * 0.45, r * 0.12);
            c.fillStyle = '#ffffff';
            c.fill();
          }
        }
        if (!o.mega) {
          c.save();
          c.rotate(o.a * 7);
          this.still(c, 'mark' + kind, -34, -34, 68, 68, (q) => this.markPaint(q, kind), r / 40);
          c.restore();
        }
        c.fillStyle = 'rgba(255, 255, 255, .9)';
        c.beginPath();
        c.ellipse(-r * 0.42, -r * 0.5, r * 0.26, r * 0.15, -0.7, 0, 6.28);
        c.fill();
        c.restore();
      }
    }
    drawSplats(c) {
      const g = this.g,
        L = g.sp2;
      if (!L) return;
      for (const o of L) {
        const k = o.a / 0.42;
        if (k >= 1) continue;
        c.save();
        c.translate(o.x, o.y);
        c.rotate(o.q);
        if (k < 0.5) {
          const n = 9,
            r = o.r * (0.55 + k * 1.2);
          c.beginPath();
          for (let i = 0; i < n * 2; i++) {
            const e = i % 2 ? r * 0.5 : r * (0.8 + ((i * 7) % 5) * 0.09);
            c.lineTo(Math.cos((i * 3.1416) / n) * e, Math.sin((i * 3.1416) / n) * e);
          }
          c.closePath();
          c.lineJoin = 'round';
          c.lineWidth = o.r * 0.16;
          c.strokeStyle = o.c;
          c.globalAlpha = 1 - k;
          c.stroke();
          c.fillStyle = '#ffffff';
          c.fill();
        }
        c.globalAlpha = 1 - k;
        c.lineWidth = o.r * 0.22 * (1 - k);
        c.strokeStyle = '#ffffff';
        c.beginPath();
        c.arc(0, 0, o.r * (0.5 + k * 1.1), 0, 6.2832);
        c.stroke();
        c.restore();
      }
    }
    drawAim(c) {
      const g = this.g,
        A = g.A || [],
        duo = this.state.duo;
      if (this.state.view !== 'play') return;
      for (const a of A) {
        const col = duo ? DC[a.side] : '#ffffff',
          hot = a.lk ? '#ffd76a' : col;
        for (const i of duo ? (a.side ? [3, 4] : [0, 1]) : [1, 2, 3]) {
          const p = this.tooth(i),
            n = 11;
          c.fillStyle = hot;
          for (let k = 1; k < n; k++) {
            const u = (k + ((g.t * 3) % 1)) / n,
              x = p.x + (a.tx - p.x) * u,
              y = p.y - 40 + (a.ty - p.y + 40) * u;
            c.globalAlpha = 0.25 + u * 0.6;
            c.beginPath();
            c.arc(x, y, 3 + u * 5, 0, 6.2832);
            c.fill();
          }
        }
        c.globalAlpha = 1;
        const R0 = (a.lk ? 60 : 50) + Math.sin(g.t * 16) * 3;
        c.save();
        c.translate(a.tx, a.ty);
        c.lineCap = 'round';
        for (const [q, w] of [
          ['#0c1a26', 15],
          [hot, 8]
        ]) {
          c.strokeStyle = q;
          c.lineWidth = w;
          c.beginPath();
          c.arc(0, 0, R0, 0, 6.2832);
          c.stroke();
          c.save();
          c.rotate(g.t * 1.6);
          c.beginPath();
          for (let k = 0; k < 4; k++) {
            const e = k * 1.5708;
            c.moveTo(Math.cos(e) * (R0 - 14), Math.sin(e) * (R0 - 14));
            c.lineTo(Math.cos(e) * (R0 + 16), Math.sin(e) * (R0 + 16));
          }
          c.stroke();
          c.restore();
        }
        if (a.ld > 0.3) {
          c.strokeStyle = '#0c1a26';
          c.lineWidth = 20;
          c.beginPath();
          c.arc(0, 0, R0 + 32, -1.571, 4.712);
          c.stroke();
          c.strokeStyle = '#5fd0ff';
          c.lineWidth = 12;
          c.beginPath();
          c.arc(0, 0, R0 + 32, -1.571, -1.571 + 6.2832 * a.ld);
          c.stroke();
        }
        c.restore();
      }
    }
    blobs() {
      const B = this.state.boss;
      const pm = this.sheet(B);
      if (this.bk === B && this.bm === pm) return this.bs;
      if (!pm.ok) return [];
      this.bk = B;
      this.bm = pm;
      const av = document.createElement('canvas');
      av.width = av.height = 100;
      const aq = av.getContext('2d');
      aq.drawImage(pm, 0, 0, pm.width / 2, pm.height / 2, 0, 0, 100, 100);
      let AD = null;
      try {
        AD = aq.getImageData(0, 0, 100, 100).data;
      } catch (err) {
        ignoreExpectedError('picture could not be measured', err);
        AD = null;
      }
      const solid = (X, Y) =>
        !AD ||
        (X > 0 && Y > 0 && X < 600 && Y < 600 && AD[(Math.floor(Y / 6) * 100 + Math.floor(X / 6)) * 4 + 3] > 200);
      const f = FC[B],
        e = f.s[0],
        rnd = (i) => {
          const v = Math.sin((i + 1) * 78.233 + B * 37.7) * 43758.5453;
          return v - Math.floor(v);
        },
        O = [],
        box = {
          4: [300, 60, 210, 230],
          0: [90, 60, 210, 230],
          3: [300, 300, 200, 220],
          1: [100, 300, 200, 220],
          2: [190, e[8] * 1.5 - 40, 220, 110]
        };
      let n = 0;
      for (const z of [4, 0, 3, 1, 2]) {
        const [x, y, w, h] = box[z],
          want = z === 2 ? 3 : 5;
        let got = 0;
        for (let t = 0; t < 160 && got < want; t++) {
          n += 3;
          const X = x + rnd(n) * w,
            Y = y + rnd(n + 1) * h,
            r = (z === 2 ? 15 : 21) + rnd(n + 2) * (z === 2 ? 7 : 14);
          if (Math.min(Math.hypot(X - e[0] * 1.5, Y - e[1] * 1.5), Math.hypot(X - e[4] * 1.5, Y - e[5] * 1.5)) < 46 + r)
            continue;
          if (z !== 2 && Math.abs(Y - e[8] * 1.5) < 34 + r && Math.abs(X - 300) < 110) continue;
          if (
            !solid(X, Y) ||
            !solid(X - r * 0.7, Y) ||
            !solid(X + r * 0.7, Y) ||
            !solid(X, Y - r * 0.5) ||
            !solid(X, Y + r)
          )
            continue;
          if (O.some((o) => o.z === z && Math.hypot(o.x - X, o.y - Y) < (o.r + r) * 1.45)) continue;
          O.push({ z, x: X, y: Y, r, k: got++, n: want });
        }
      }
      for (const o of O) o.n = O.filter((q) => q.z === o.z).length;
      this.bs = O;
      return O;
    }
    zp(z) {
      const s = this.state,
        g = this.g;
      if (s.view === 'win' || g.end > 0) return 1;
      if (s.view !== 'play' || s.phase === 'floss') return 0;
      const [a, b] = { 4: [116, 90], 0: [90, 60], 3: [60, 30], 1: [30, 10], 2: [10, 1.5] }[z];
      return Math.max(0, Math.min(1, (a - g.sec) / (a - b)));
    }
    muck(q) {
      const g = this.g;
      const R = (x, y, r) => {
        q.beginPath();
        q.arc(x, y, r, 0, 6.2832);
        q.fill();
      };
      q.save();
      for (const o of this.blobs()) {
        const f = Math.max(0, Math.min(1, ((o.k + 1) / o.n - this.zp(o.z)) * o.n * 1.6));
        if (f <= 0) continue;
        const r = o.r * (0.35 + 0.65 * f),
          wb = Math.sin(g.t * 2 + o.x) * 1.5;
        // Four shapes of one color: together in one path they take far longer to draw.
        const P = (e) => {
          R(o.x, o.y + wb, r + e);
          R(o.x + r * 0.85, o.y + r * 0.3, r * 0.62 + e);
          R(o.x - r * 0.8, o.y + r * 0.22, r * 0.56 + e);
          q.beginPath();
          q.roundRect(o.x - r * 0.3 - e, o.y, r * 0.5 + e * 2, r * 1.75 + e + wb * 2, r * 0.26 + e);
          q.fill();
        };
        q.fillStyle = '#3f3c0e';
        P(5);
        q.fillStyle = '#b9b23c';
        P(0);
        q.fillStyle = '#8d8826';
        for (const [x, y, z] of [
          [0.35, 0.3, 0.2],
          [-0.5, 0.3, 0.15],
          [0.95, 0.4, 0.16]
        ]) {
          q.beginPath();
          q.arc(o.x + x * r, o.y + y * r, z * r, 0, 6.2832);
          q.fill();
        }
        q.fillStyle = 'rgba(255, 255, 220, .75)';
        q.beginPath();
        q.ellipse(o.x - r * 0.35, o.y - r * 0.45 + wb, r * 0.3, r * 0.16, -0.5, 0, 6.2832);
        q.fill();
      }
      q.restore();
    }
    muckStep() {
      const g = this.g,
        b = g.boss;
      if (this.state.phase === 'floss' || !this.blobs().length) return;
      const G = g.gone2 || (g.gone2 = null),
        now = {};
      for (const o of this.blobs())
        if (this.zp(o.z) >= (o.k + 1) / o.n) {
          now[o.z + '-' + o.k] = o;
        }
      if (G)
        for (const k in now)
          if (!G[k]) {
            const o = now[k],
              x = b.x + (o.x / 600 - 0.5) * BS,
              y = b.y + (o.y / 600 - 0.5) * BS;
            if (!g.peek) this.pop(x, y, ['#ffffff', '#ffe98a', '#b9b23c'], 14, 300);
            this.fx('squeak', 0.4, 0.8);
            if (o.k === o.n - 1 && LN.x['clean' + o.z] && g.sec > 5) {
              this.word('Shiny!', x, y, '#ffffff', 58);
              this.splat(x, y, 110, '#fff3a0');
              g.cl = { z: o.z, t: 0.5 };
            }
          }
      g.gone2 = now;
      if (g.cl) {
        g.cl.t -= 0.05;
        if (g.cl.t <= 0) {
          this.say('rex', 'clean' + g.cl.z, 2);
          g.cl = null;
        }
      }
    }
    gleam(c) {
      const g = this.g,
        b = g.boss,
        s = this.state;
      if (s.view !== 'play' || g.peek || (g.sp && g.sp.k === 6) || g.end) return;
      const L = this.blobs().filter((o) => this.zp(o.z) >= (o.k + 1) / o.n);
      if (!L.length) return;
      for (let i = 0; i < 3; i++) {
        const u = g.t * 0.8 + i / 3,
          a = u % 1,
          o = L[(Math.floor(u) * 7 + i * 5) % L.length],
          q = Math.sin(a * 3.1416) * 25,
          x = b.x + (o.x / 600 - 0.5) * BS,
          y = b.y + (o.y / 600 - 0.5) * BS;
        c.fillStyle = '#ffffff';
        c.beginPath();
        for (let k = 0; k < 8; k++) {
          const e = k % 2 ? q * 0.24 : q;
          c.lineTo(x + Math.sin(k * 0.7854) * e, y - Math.cos(k * 0.7854) * e);
        }
        c.fill();
      }
    }
    mouth() {
      const g = this.g,
        T = g.talk;
      let v = 0;
      if (T && T.who === 'v' && !g.frozen) {
        if (this.an && this.voice && this.lvl('voice')) {
          const a = this.ad || (this.ad = new Float32Array(512));
          this.an.getFloatTimeDomainData(a);
          let m = 0;
          for (let i = 0; i < 512; i += 2) m += a[i] * a[i];
          v = Math.min(1, (Math.sqrt(m / 256) * 7) / this.lvl('voice'));
        } else v = Math.abs(Math.sin(g.t * 12) * Math.sin(g.t * 5.3 + 1)) * 1.1;
      }
      this.mo = (this.mo || 0) + (v - (this.mo || 0)) * 0.5;
      return Math.min(1, this.mo);
    }
    face(q, st) {
      const g = this.g,
        f = FC[this.state.boss],
        e = f.s[st],
        sl = g.sur.mood === 1 && st < 3 ? 0.5 : 0,
        gold = g.sur.gold && st < 3;
      if (g.frozen > 0) return;
      g.bk = g.bk ?? g.t + 2;
      if (g.t > g.bk + 0.2) g.bk = g.t + 1.6 + Math.random() * 3;
      const u = (g.t - g.bk) / 0.2,
        k = Math.max(sl, u > 0 && u < 1 ? Math.sin(u * 3.1416) * 1.15 : 0);
      for (const i of [0, 4]) {
        const x = e[i] * 1.5,
          y = e[i + 1] * 1.5,
          a = e[i + 2] * 1.62,
          b = e[i + 3] * 1.62;
        if (g.dizzy > 0) {
          q.fillStyle = '#ffffff';
          q.strokeStyle = '#0c1a26';
          q.lineWidth = 6;
          q.beginPath();
          q.ellipse(x, y, Math.max(a, 26), Math.max(b, 26), 0, 0, 6.2832);
          q.fill();
          q.stroke();
          q.lineWidth = 5;
          q.beginPath();
          for (let j = 0; j < 40; j++) {
            const r = j * 0.55,
              w = j * 0.42 + g.t * 9 * (i ? 1 : -1);
            q.lineTo(x + Math.cos(w) * r, y + Math.sin(w) * r);
          }
          q.stroke();
          continue;
        }
        if (k < 0.06) continue;
        q.save();
        q.beginPath();
        q.ellipse(x, y, a, b, 0, 0, 6.2832);
        q.clip();
        const Y = y - b + b * 2 * Math.min(1, k);
        q.fillStyle = gold ? '#e0a01c' : f.l;
        q.fillRect(x - a, y - b, a * 2, Y - y + b);
        q.fillStyle = '#0c1a26';
        q.fillRect(x - a, Y - 5, a * 2, 6);
        q.restore();
        if (k > 0.8) {
          q.strokeStyle = '#0c1a26';
          q.lineWidth = 7;
          q.lineCap = 'round';
          q.beginPath();
          q.ellipse(x, y, a * 0.95, b * 0.7, 0, 0.25, 2.9);
          q.stroke();
        }
      }
    }
    rig(m, st, win) {
      const s = this.state,
        g = this.g,
        b = g.boss,
        B = s.boss,
        f = FC[B],
        F = m.width / 2,
        Z = 600,
        // Where a drawn villain's eyes, mouth and arms are says nothing about a parent's one.
        isOwn = !!this.ownSheet(B),
        cv = (k, w, h) => {
          const v = this[k] || (this[k] = document.createElement('canvas'));
          if (v.width !== w || v.height !== h) {
            v.width = w;
            v.height = h;
          }
          const q = v.getContext('2d');
          q.setTransform(1, 0, 0, 1, 0, 0);
          q.globalCompositeOperation = 'source-over';
          q.clearRect(0, 0, w, h);
          return q;
        };
      const q = cv('c1', Z, Z),
        T = g.t,
        ice = g.frozen > 0;
      q.drawImage(m, (st % 2) * F, Math.floor(st / 2) * F, F, F, 0, 0, Z, Z);
      if (st < 3) this.muck(q);
      if (!isOwn) this.face(q, st);
      if (b.hit > 0.05 && !win) {
        q.globalCompositeOperation = 'source-atop';
        q.fillStyle = 'rgba(255, 255, 255, ' + b.hit * 0.3 + ')';
        q.fillRect(0, 0, Z, Z);
      }
      const N = 38,
        e = f.s[st],
        my = e[8] / 400,
        ey = (e[1] + e[5]) / 800,
        mo = isOwn ? 0 : this.mouth() * 1.5,
        wide = ice ? 0 : (b.flinch || 0) * 0.7 + (g.dizzy > 0 ? 0.25 : 0),
        hs = [];
      let tot = 0;
      for (let i = 0; i < N; i++) {
        const v = (i + 0.5) / N,
          h = 1 + mo * Math.exp(-(((v - my) / 0.04) ** 2)) * 0.62 + wide * Math.exp(-(((v - ey) / 0.05) ** 2));
        hs.push(h);
        tot += h;
      }
      const U = Z / N;
      let y = Math.max(0, 60 + Z - tot * U);
      const r = cv('c2', Z + 80, Z + 60),
        amp = ice ? 0 : BOSS[B].wob,
        A0 = this.aimFor(2),
        to = ice ? 0 : A0 ? ((A0.x - b.x) / W) * 46 : Math.sin(T * 0.6) * 9;
      b.ln = (b.ln || 0) + (to - (b.ln || 0)) * 0.12;
      for (let i = 0; i < N; i++) {
        const k = i / N,
          dx =
            Math.sin(T * 3.2 + k * 5) * amp * k +
            b.ln * (1 - k) +
            Math.sin(T * 4.4 + k * 9) * (ice ? 0 : f.t || 0) * Math.max(0, 1 - k * 3.2);
        r.drawImage(this.c1, 0, k * Z, Z, U, 40 + dx, y, Z, hs[i] * U + 1);
        y += hs[i] * U;
      }
      const o = cv('c3', Z + 80, Z + 160),
        th = f.a[1],
        am = ice || isOwn ? 0 : f.a[0],
        x0 = 40,
        up = ice ? 0 : (b.arm || 0) * 70 * Math.min(1, am / 9) + (win || g.end > 3.3 ? 26 : 0) * Math.min(1, am / 9),
        S = (u) => {
          u = Math.max(0, Math.min(1, u));
          return u * u * (3 - 2 * u);
        },
        dy = (x) => {
          const u = (x - x0) / Z - 0.5,
            w = S((Math.abs(u) - th) / (0.5 - th));
          return -w * (up + Math.sin(T * (win ? 7 : 2.7) + (u > 0 ? 1.9 : 0)) * am * (win ? 1.6 : 1));
        },
        L = x0 + (0.5 - th) * Z,
        Rr = x0 + (0.5 + th) * Z,
        xs = [];
      for (let i = 0; i <= 8; i++) xs.push((L * i) / 8);
      for (let i = 0; i <= 8; i++) xs.push(Rr + ((Z + 80 - Rr) * i) / 8);
      for (let i = 0; i < xs.length - 1; i++) {
        const a = xs[i],
          z = xs[i + 1],
          d0 = dy(a),
          d1 = dy(z);
        o.setTransform(1, (d1 - d0) / (z - a), 0, 1, a, 50 + d0);
        o.drawImage(this.c2, a, 0, z - a, Z + 60, 0, 0, z - a + (i < xs.length - 2 ? 0.9 : 0), Z + 60);
      }
      o.setTransform(1, 0, 0, 1, 0, 0);
      return this.c3;
    }
    enter() {
      const g = this.g;
      g.en = { t: 0, k: EN[this.state.boss] };
      g.boss.m = '';
      this.say('rex', 'warn', 3);
      this.enOff();
    }
    enOff() {
      const g = this.g,
        E = g.en,
        t = E.t,
        u = Math.max(0, Math.min(1, (t - 1.7) / 1)),
        bk = 1 - (1 - u) ** 3,
        L = t - 2.7,
        wb = L > 0 ? -0.3 * Math.exp(-L * 4) * Math.cos(L * 15) : 0;
      let x = 0,
        y = 0,
        r = 0;
      if (E.k === 0) y = -(1 - u * u) * (BY + BS * 0.7);
      if (E.k === 1) y = (1 - bk) * (H * 0.75) - Math.sin(u * 3.1416) * 70;
      if (E.k === 2) {
        x = (1 - bk) * W * 0.95;
        r = (1 - bk) * 9;
      }
      if (E.k === 3) {
        x = -(1 - bk) * W * 0.9;
        y = -Math.sin(u * 3.1416) * H * 0.3;
        r = (1 - bk) * -0.6;
      }
      if (E.k === 4) {
        const st = Math.min(3, Math.floor(u * 3)),
          f = u >= 1 ? 1 : (st + S3(u * 3 - st)) / 3;
        x = -(1 - f) * W * 0.85;
        y = u < 1 ? -Math.sin(((u * 3) % 1) * 3.1416) * 110 : 0;
      }
      if (E.k === 5) x = u < 0.8 ? W * (0.75 - u * 0.25) : W * 0.55 * (1 - S3((u - 0.8) * 5));
      E.o = { x, y, r, s: wb };
    }
    enStep(dt) {
      const g = this.g,
        E = g.en,
        s = this.state,
        b = g.boss,
        B = s.boss;
      if (!E) return;
      const o = E.t;
      E.t += dt;
      const at = (q) => o < q && E.t >= q;
      this.enOff();
      for (const q of [0.1, 0.65, 1.2])
        if (at(q)) {
          this.fx('step', 0.8);
          g.shake = 0.45;
          for (const t of g.teeth) t.jump = Math.max(t.jump, 0.4);
        }
      if (at(1.65)) this.fx(['whoosh', 'splashup', 'roll', 'flap', 'step', 'v10a'][E.k], 0.7);
      if (E.k === 4)
        for (const q of [2.03, 2.36])
          if (at(q)) {
            this.fx('step', 0.8);
            g.shake = 0.6;
          }
      if (at(2.68)) {
        g.shake = 1;
        b.arm = 1;
        this.fx('slam', 0.9);
        this.fx('v' + this.voiceOf(B) + 'r', 0.7);
        this.pop(
          b.x,
          GY - 60,
          E.k === 1 ? ['#7fd8ff', '#ffffff', '#bfefff'] : ['#c4476b', '#ffa9bd', '#ffffff'],
          60,
          620
        );
        for (const t of g.teeth) t.jump = 1;
        this.say('v', 'intro', 3);
        g.q = ['rex', g.sur.gold ? 'qg' : s.duo ? 'duo' : 'fight', 2, g.t + 2.5];
      }
      if (E.t > 5.6) g.en = null;
    }
    enDraw(c) {
      const g = this.g,
        E = g.en;
      if (!E) return;
      const t = E.t;
      if (t < 2.75) {
        c.fillStyle = `rgba(8, 10, 34, ${0.66 * Math.min(1, t * 3)})`;
        c.fillRect(-20, -20, W + 40, H + 40);
        const r = c.createRadialGradient(BX, GY - 60, 20, BX, GY - 60, 380);
        r.addColorStop(0, `rgba(255, 90, 90, ${0.32 + 0.2 * Math.sin(t * 11)})`);
        r.addColorStop(1, 'rgba(255, 90, 90, 0)');
        c.fillStyle = r;
        c.fillRect(-20, -20, W + 40, H + 40);
      } else if (t < 3) {
        c.fillStyle = `rgba(255, 255, 255, ${(3 - t) * 3})`;
        c.fillRect(-20, -20, W + 40, H + 40);
      }
      if (t > 2.8 && t < 5.4) {
        const i = S3((t - 2.8) * 4),
          o = S3((t - 5.05) * 4),
          x = W / 2 - (1 - i) * W * 1.2 + o * W * 1.2,
          y = W > H ? 575 : 905,
          nm = (g.sur.gold ? 'Golden ' : '') + BOSS[this.state.boss].name + '!',
          col = BOSS[this.state.boss].sky;
        c.save();
        c.translate(x, y);
        c.rotate(-0.045);
        c.fillStyle = '#0c1a26';
        c.fillRect(-W, -62, W * 2, 124);
        c.fillStyle = g.sur.gold ? '#ffb61e' : col[1];
        c.fillRect(-W, -52, W * 2, 104);
        c.fillStyle = 'rgba(255, 255, 255, .16)';
        for (let k = -9; k < 10; k++) {
          c.beginPath();
          const q = k * 120 + ((t * 90) % 120);
          c.moveTo(q, -52);
          c.lineTo(q + 50, -52);
          c.lineTo(q + 10, 52);
          c.lineTo(q - 40, 52);
          c.fill();
        }
        let z = 84;
        c.textAlign = 'center';
        do {
          z -= 4;
          c.font = `800 ${z}px 'Plus Jakarta Sans', sans-serif`;
        } while (c.measureText(nm).width > W - 90);
        c.lineJoin = 'round';
        c.lineWidth = z * 0.2;
        c.strokeStyle = '#0c1a26';
        c.strokeText(nm, 0, z * 0.35);
        c.fillStyle = '#ffffff';
        c.fillText(nm, 0, z * 0.35);
        c.restore();
      }
    }
    palStep(dt) {
      const g = this.g,
        P = g.hp,
        b = g.boss,
        o = P.t;
      P.t += dt;
      const t = P.t,
        at = (q) => o < q && t >= q,
        sx = W * (W > H ? 0.17 : 0.2),
        sy = W > H ? TY - 220 : TY - 300;
      g.next = Math.max(g.next, 1.6);
      if (at(0.05)) this.fx('bounce', 0.5);
      if (t < 1) {
        P.x = -180 + (sx + 180) * S3(t);
        P.y = sy - Math.abs(Math.sin(t * 6.283)) * 90;
      } else if (t < 5) {
        P.x = sx;
        P.y = sy - Math.abs(Math.sin(t * 6)) * 24;
      } else if (t < 5.7) {
        const u = (t - 5) / 0.7;
        P.x = sx + (b.x - sx) * u;
        P.y = sy + (b.y - BS * 0.34 - sy) * u - Math.sin(u * 3.1416) * 190;
      } else {
        const u = (t - 5.7) / 1;
        P.x = b.x + (W + 220 - b.x) * u;
        P.y = b.y - BS * 0.34 - Math.sin(u * 3.1416) * 160 + u * 120;
      }
      if (at(1.5)) {
        P.said = 1;
        this.say('p', 'pal' + P.b + '_', 3);
      }
      P.B = P.B || [];
      for (let i = 0; i < 6; i++)
        if (at(2.9 + i * 0.33)) {
          P.B.push({ x: P.x + 60, y: P.y, t: 0, x0: P.x + 60, y0: P.y });
          P.hop = 1;
          this.fx('w' + (i % 5), 0.5);
        }
      for (const q of P.B) {
        q.t += dt / 0.55;
        const u = Math.min(1, q.t);
        q.x = q.x0 + (b.x - q.x0) * u;
        q.y = q.y0 + (b.y - 20 - q.y0) * u - Math.sin(u * 3.1416) * 120;
        if (u >= 1) {
          q.dead = 1;
          this.hurt(q.x, q.y, true);
          this.splat(q.x, q.y, 80, BOSS[P.b].sky[2]);
          for (const c of g.candy) this.burst(c);
        }
      }
      P.B = P.B.filter((q) => !q.dead);
      if (at(5.68)) {
        g.shake = 0.8;
        this.fx('slam', 0.7);
        b.jv = (b.jv || 0) + 5;
        this.hurt(b.x, b.y - BS * 0.3, true);
        this.word('Bonk!', b.x, b.y - BS * 0.34, '#ffd76a', 60);
      }
      if (t > 6.7) g.hp = null;
    }
    friend(c, i, x, y, z, rot, sq) {
      const m = this.pic(BOSS[i].pic);
      if (!m.ok) return;
      const F = m.width / 2;
      c.save();
      c.translate(x, y);
      c.rotate(rot || 0);
      c.scale(1 + (sq || 0), 1 - (sq || 0));
      c.drawImage(m, F, F, F, F, -z / 2, -z / 2, z, z);
      c.restore();
    }
    palDraw(c) {
      const g = this.g,
        P = g.hp;
      if (!P || P.k !== 3 || P.x === undefined) return;
      const T = g.t,
        col = BOSS[P.b].sky[2],
        z = W > H ? 270 : 290;
      const q = c.createRadialGradient(P.x, P.y, 10, P.x, P.y, z * 0.62);
      q.addColorStop(0, 'rgba(255, 255, 255, .85)');
      q.addColorStop(1, 'rgba(255, 255, 255, 0)');
      c.fillStyle = q;
      c.beginPath();
      c.arc(P.x, P.y, z * 0.62, 0, 6.2832);
      c.fill();
      this.friend(c, P.b, P.x, P.y, z, Math.sin(T * 5) * 0.07, Math.sin(T * 12) * 0.03);
      for (const o of P.B || []) {
        c.beginPath();
        c.arc(o.x, o.y, 27, 0, 6.2832);
        c.lineWidth = 9;
        c.strokeStyle = '#0c1a26';
        c.stroke();
        c.fillStyle = col;
        c.fill();
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.ellipse(o.x - 9, o.y - 11, 9, 6, -0.6, 0, 6.2832);
        c.fill();
      }
      if (P.t > 0.9 && P.t < 5) {
        const n = BOSS[P.b].friend;
        c.font = "800 22px 'Plus Jakarta Sans', sans-serif";
        c.textAlign = 'center';
        const w = c.measureText(n).width + 30,
          x = Math.max(w / 2 + 10, P.x),
          y = P.y + z * 0.5;
        c.lineWidth = 7;
        c.strokeStyle = '#0c1a26';
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.roundRect(x - w / 2, y - 19, w, 38, 19);
        c.stroke();
        c.fill();
        c.fillStyle = '#0c1a26';
        c.fillText(n, x, y + 8);
      }
    }
    five0() {
      const g = this.g;
      g.hf = { t: 0, l: 0, r: 0 };
      g.lastHF = g.t;
      this.say('rex', 'five', 3);
      this.fx('power', 0.4);
    }
    handAt(d) {
      return { x: W * (d ? 0.8 : 0.2), y: W > H ? H * 0.52 : H * 0.63 };
    }
    fiveTap(p) {
      const F = this.g.hf;
      if (!F || F.on) return false;
      for (const d of [0, 1]) {
        const h = this.handAt(d);
        if (Math.hypot(p.x - h.x, p.y - h.y) < 110) {
          F[d ? 'r' : 'l'] = 1;
          this.fx('bounce', 0.5);
          this.pop(h.x, h.y, [DC[d], '#ffffff'], 16, 300);
          return true;
        }
      }
      return false;
    }
    fiveStep(dt) {
      const g = this.g,
        F = g.hf,
        b = g.boss;
      if (!F) return;
      F.t += dt;
      g.next = Math.max(g.next, 1.5);
      if (F.t > 6 && !F.on) F.l = F.r = 1;
      if (F.l && F.r && !F.on) {
        F.on = 0.001;
      }
      if (F.on) {
        const p = F.on;
        F.on += dt;
        if (p < 0.3 && F.on >= 0.3) {
          this.fx('five', 0.9);
          g.shake = 1;
          this.word('High five!', W / 2, H * 0.3, '#ffffff', 96);
          this.say('rex', 'fivewin', 3);
          const h = this.handAt(0);
          this.pop(W / 2, h.y, [...DC, '#ffffff', '#ffd76a'], 80, 700);
          this.splat(W / 2, h.y, 190, '#ffd76a');
          for (const t of g.teeth) {
            t.pow = Math.min(100, t.pow + 45);
            t.goo = 0;
            t.jump = 1;
          }
          g.blast = Math.min(100, g.blast + 30);
          this.hurt(b.x, b.y, true);
          b.jv = (b.jv || 0) + 5;
          for (const c of g.candy) this.burst(c);
          for (const q of g.bugs) {
            q.hp = 0;
            this.squash(q);
          }
        }
        if (F.on > 1) g.hf = null;
      }
    }
    fiveDraw(c) {
      const g = this.g,
        F = g.hf;
      if (!F) return;
      for (const d of [0, 1]) {
        const h = this.handAt(d),
          on = F[d ? 'r' : 'l'],
          u = F.on ? S3(F.on / 0.3) : 0,
          x = h.x + (W / 2 + (d ? 52 : -52) - h.x) * u,
          z =
            Math.min(1, F.t * 4) *
            (1 + (on ? 0 : Math.sin(g.t * 7) * 0.06)) *
            (F.on > 0.7 ? Math.max(0, 1 - (F.on - 0.7) * 3.4) : 1);
        c.save();
        c.translate(x, h.y);
        c.scale(z * (d ? -1 : 1), z);
        c.beginPath();
        c.arc(0, 0, 92, 0, 6.2832);
        c.lineWidth = 13;
        c.strokeStyle = '#0c1a26';
        c.stroke();
        c.fillStyle = on ? DC[d] : 'rgba(255, 255, 255, .94)';
        c.fill();
        c.lineWidth = 8;
        c.strokeStyle = DC[d];
        c.beginPath();
        c.arc(0, 0, 80, 0, 6.2832);
        c.stroke();
        c.rotate(0.12);
        const path = (e) => {
          c.beginPath();
          for (const [X, Y, w, l, a] of [
            [-24, -8, 15, 46, -0.16],
            [-8, -12, 15, 56, -0.04],
            [9, -12, 15, 53, 0.06],
            [25, -6, 14, 42, 0.2]
          ]) {
            c.save();
            c.translate(X, Y);
            c.rotate(a);
            c.roundRect(-w / 2 - e, -l - e, w + e * 2, l + 20 + e * 2, w / 2 + e);
            c.restore();
          }
          c.save();
          c.translate(-28, 18);
          c.rotate(-1.05);
          c.roundRect(-8 - e, -36 - e, 16 + e * 2, 46 + e * 2, 8 + e);
          c.restore();
          c.roundRect(-33 - e, -12 - e, 66 + e * 2, 60 + e * 2, 24 + e);
          c.fill();
        };
        c.fillStyle = '#0c1a26';
        path(6);
        c.fillStyle = '#ffc38a';
        path(0);
        c.restore();
      }
    }
    party(dt) {
      const g = this.g,
        s = this.state,
        win = s.view === 'win',
        soft = g.sur.night;
      g.fw = (g.fw || 0) - dt;
      if (g.fw <= 0) {
        g.fw = win ? 1.1 : 0.42;
        const x = W * (0.1 + Math.random() * 0.8),
          y = H * (0.12 + Math.random() * (W > H ? 0.3 : 0.25)),
          C = [
            ['#ffd76a', '#ffffff'],
            ['#ff8ac0', '#ffd0e6'],
            ['#7fe3ff', '#ffffff'],
            ['#8ff0b0', '#ffffff'],
            ['#c98bff', '#ffd76a']
          ][Math.floor(Math.random() * 5)];
        for (let i = 0; i < 26; i++) {
          const a = i * 0.2417,
            v = i % 2 ? 330 : 210;
          g.fx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 130, r: 10, c: C[i % 2], a: 0, l: 1 });
        }
        if (g.fx.length > 260) g.fx.splice(0, g.fx.length - 260);
        if (!soft) this.fx('boomer', win ? 0.18 : 0.35, 1.2);
      }
      if (!win && Math.random() < 0.9)
        for (const d of [0, 1])
          g.conf.push({
            x: d ? W + 10 : -10,
            y: H * 0.6,
            vx: (d ? -1 : 1) * (260 + Math.random() * 420),
            vy: -520 - Math.random() * 380,
            g: 620,
            c: ['#ffb961', '#54e98a', '#5fbaff', '#ff8ac0', '#ffffff'][Math.floor(Math.random() * 5)],
            q: Math.random() * 6,
            a: 0
          });
      if (g.conf.length > 130) g.conf.splice(0, g.conf.length - 130);
    }
    beams(c) {
      const g = this.g;
      if (!(g.end > 5 || this.state.view === 'win')) return;
      c.save();
      for (let i = 0; i < 5; i++) {
        const x = W * (0.1 + i * 0.2),
          a = Math.sin(g.t * 1.3 + i * 1.4) * 0.42;
        c.save();
        c.translate(x, GY);
        c.rotate(a);
        c.fillStyle = ['#ffd76a', '#ff8ac0', '#7fe3ff', '#8ff0b0', '#c98bff'][i] + '55';
        c.beginPath();
        c.moveTo(-14, 0);
        c.lineTo(-120, -H * 1.1);
        c.lineTo(120, -H * 1.1);
        c.lineTo(14, 0);
        c.fill();
        c.restore();
      }
      c.restore();
    }
    partyDraw(c) {
      const g = this.g,
        e = g.end,
        INK = '#0c1a26';
      if (!(e > 5)) return;
      const T = g.t,
        L = BEAT.filter((i) => i !== this.state.boss).slice(0, W > H ? 4 : 2);
      L.forEach((i, k) => {
        const d = k % 2,
          n = k >> 1,
          u = S3((e - 5.4 - k * 0.18) * 2),
          z = W > H ? 190 : 200,
          x = d ? W - 95 - n * 150 : 95 + n * 150,
          y = (W > H ? 330 : 520) + n * 150;
        this.friend(
          c,
          i,
          x + (1 - u) * (d ? 300 : -300),
          y - Math.abs(Math.sin(T * 6 + k)) * 34,
          z,
          Math.sin(T * 6 + k) * 0.1,
          Math.sin(T * 12 + k) * 0.04
        );
      });
      const p = this.tooth(2),
        u = Math.min(1, Math.max(0, (e - 6) / 0.5)),
        y = p.y - 165 - (1 - u * u) * H * 0.8 - Math.abs(Math.sin(T * 6 + 2)) * 38;
      if (e > 6) {
        c.save();
        c.translate(p.x, y);
        c.scale(1.25, 1.25);
        const both = (f, w) => {
          c.lineJoin = 'round';
          c.lineWidth = w || 9;
          c.strokeStyle = INK;
          c.stroke();
          c.fillStyle = f;
          c.fill();
        };
        for (const d of [-1, 1])
          for (const [q, w] of [
            [INK, 19],
            ['#ffc83d', 9]
          ]) {
            c.strokeStyle = q;
            c.lineWidth = w;
            c.beginPath();
            c.arc(d * 40, -22, 18, d > 0 ? -1.4 : 1.75, d > 0 ? 1.4 : 4.54);
            c.stroke();
          }
        c.beginPath();
        c.roundRect(-8, 16, 16, 24, 3);
        both('#e8a51f');
        c.beginPath();
        c.roundRect(-32, 36, 64, 18, 6);
        both('#8a4b22');
        c.beginPath();
        c.moveTo(-42, -52);
        c.lineTo(42, -52);
        c.quadraticCurveTo(40, 22, 0, 24);
        c.quadraticCurveTo(-40, 22, -42, -52);
        c.closePath();
        both('#ffc83d');
        c.fillStyle = 'rgba(255, 255, 255, .6)';
        c.beginPath();
        c.ellipse(-24, -26, 7, 18, 0.1, 0, 6.2832);
        c.fill();
        c.beginPath();
        for (let k = 0; k < 10; k++) {
          const r = k % 2 ? 8 : 18;
          c.lineTo(4 + Math.sin(k * 0.6283) * r, -20 - Math.cos(k * 0.6283) * r);
        }
        c.closePath();
        both('#ffffff', 5);
        c.restore();
      }
    }
    duoDraw(c) {
      const g = this.g,
        s = this.state;
      if (!s.duo || s.opt || s.view !== 'play' || g.end) return;
      for (const d of [0, 1]) {
        const p = this.tooth(d ? 3 : 0),
          q = this.tooth(d ? 4 : 1),
          x = (p.x + q.x) / 2,
          y = W > H ? H - 19 : TY + 158,
          n = d ? s.mate : s.hero;
        c.font = "800 21px 'Plus Jakarta Sans', sans-serif";
        c.textAlign = 'center';
        const w = c.measureText(n).width + 34;
        c.lineWidth = 7;
        c.strokeStyle = '#0c1a26';
        c.fillStyle = DC[d];
        c.beginPath();
        c.roundRect(x - w / 2, y - 16, w, 32, 16);
        c.stroke();
        c.fill();
        c.fillStyle = '#0c1a26';
        c.fillText(n, x, y + 7);
      }
    }
  }
  return new BattleEngine();
}
