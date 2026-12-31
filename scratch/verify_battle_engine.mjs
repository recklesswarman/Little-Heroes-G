// The brushing battle's engine (src/battle/battleEngine.js), run without a screen:
// every villain, alone and in pairs, from the ready picture to the end of the party.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createBattleEngine } from '../src/battle/battleEngine.js';
import { VILLAINS, SOUNDS, LINES, CANDY_PICTURES, HELPER_PICTURES, BATTLE_ASSET_FOLDER, BATTLE_LEVELS } from '../src/battle/battleData.js';
import { ROTATING_VILLAINS } from '../src/views/BattleView.js';
import { HYGIENE_BOSSES } from '../src/data/hygieneBossesData.js';

let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n${err.stack}`);
  }
};
const step = (e, seconds) => {
  for (let i = 0; i < seconds * 20; i++) e.step(0.05);
};
const start = (options = {}, seconds = 120) => {
  const e = createBattleEngine(options);
  e.begin(seconds);
  step(e, 8);
  return e;
};

test('all 15 villains are drawn, named and in the random order', () => {
  assert.equal(VILLAINS.length, 15);
  assert.deepEqual(VILLAINS.map((v) => v.id).sort(), HYGIENE_BOSSES.map((b) => b.id).sort());
  assert.deepEqual([...ROTATING_VILLAINS].sort(), VILLAINS.map((v) => v.id).sort());
  for (const v of VILLAINS) assert.ok(v.name && v.trophy && v.pic, v.id);
});

test('every picture and sound the battle uses is in public/', () => {
  const folder = new URL(`../public/${BATTLE_ASSET_FOLDER}`, import.meta.url);
  const files = [...VILLAINS.map((v) => v.pic), ...CANDY_PICTURES, ...HELPER_PICTURES, 'rex-tip.webp'];
  const source = readFileSync(new URL('../src/battle/battleEngine.js', import.meta.url), 'utf8');
  for (const [name] of source.matchAll(/[\w-]+\.(?:webp|svg|webm)\b/g)) files.push(name);
  const missing = [...new Set(files)].filter((f) => !existsSync(new URL(f, folder)));
  assert.deepEqual(missing, []);
  assert.ok(Object.keys(SOUNDS).length > 0);
});

test('every villain can be beaten, alone or together, at every level and length', () => {
  const levels = Object.keys(BATTLE_LEVELS);
  assert.deepEqual([...levels].sort(), ['easy', 'hard', 'medium']);
  VILLAINS.forEach((v, boss) => {
    for (const duo of [false, true]) {
      const total = [60, 120, 180][boss % 3];
      let said = 0;
      let over = 0;
      const e = createBattleEngine({
        state: { boss, duo },
        level: levels[boss % 3],
        golden: boss % 2 === 1,
        onSpeak: (line) => {
          if (line) said++;
        },
        onPartyOver: () => over++
      });
      const words = [];
      const word = e.word.bind(e);
      e.word = (text, ...rest) => {
        words.push(text);
        word(text, ...rest);
      };
      step(e, 1);
      e.begin(total);
      for (let left = total; left > 0; left--) {
        e.setClock(left);
        if (left % 20 === 0) {
          e.useBlast();
          e.useShield();
        }
        if (left % 3 === 0) e.tapAt({ x: 640 + (left % 7) * 20, y: 300 });
        step(e, 1);
      }
      e.setClock(0);
      step(e, 13);
      const who = `${v.id}${duo ? ' together' : ''}`;
      assert.equal(e.state.view, 'win', who);
      assert.equal(over, 1, `${who}: the party ends once`);
      assert.ok(said >= 5, `${who}: voices all through the battle (${said})`);
      assert.ok(e.g.combo > 0, `${who}: the teeth shoot by themselves`);
      assert.ok(!words.some((t) => /undefined|NaN|null/.test(String(t))), `${who}: ${words.find((t) => /undefined|NaN|null/.test(String(t)))}`);
      e.destroy();
    }
  });
});

test('the villain weakens with the clock and is never finished early', () => {
  const e = start();
  const seen = [];
  for (const left of [110, 80, 50, 20, 3]) {
    e.setClock(left);
    step(e, 3);
    seen.push(e.g.boss.hp);
  }
  assert.deepEqual([...seen].sort((a, b) => b - a), seen, seen.join());
  assert.ok(seen.at(-1) > 0, 'still there with three seconds to go');
});

test('no brushing seen: the shooting stops, and goes on again after', () => {
  const e = start();
  // Count the shots, not the hits: a slime wall soaks hits up, and a splat resets that count.
  let fired = 0;
  const volley = e.volley.bind(e);
  e.volley = () => {
    fired++;
    volley();
  };
  const shots = () => {
    const before = fired;
    step(e, 3);
    return fired - before;
  };
  assert.ok(shots() > 0);
  e.setBrushing(false);
  step(e, 2);
  assert.equal(shots(), 0);
  e.setBrushing(true);
  assert.ok(shots() > 0);
});

test('blast and shield only work when they are charged', () => {
  const e = start();
  e.g.blast = 20;
  assert.ok(!e.useBlast());
  e.g.blast = 100;
  assert.ok(e.useBlast());
  assert.ok(e.g.blast < 100);
  e.g.shield = 10;
  e.g.up = 0;
  assert.ok(!e.useShield());
  e.g.shield = 100;
  assert.ok(e.useShield());
  assert.ok(e.g.up > 0);
});

test('flossing comes with its own sugar bugs to pop', () => {
  const e = createBattleEngine();
  e.startFloss(120);
  step(e, 6);
  assert.equal(e.state.phase, 'floss');
  for (let k = 0; k < 6; k++) e.flossPop(k);
  step(e, 2);
  e.begin(60);
  assert.equal(e.state.phase, 'brush');
});

test('a villain a parent made keeps its own name and never says another villain\'s name', () => {
  const spoken = [];
  const e = createBattleEngine({ onSpeak: (line) => line && spoken.push(line.text) });
  e.nameVillain(0, 'Captain Bedtime Goblin');
  e.setBoss(0, true);
  e.begin(60);
  for (let left = 60; left >= 0; left--) {
    e.setClock(left);
    step(e, 1);
  }
  step(e, 13);
  assert.ok(spoken.length > 3);
  assert.ok(!spoken.some((t) => t.includes(VILLAINS[0].name)), spoken.find((t) => t.includes(VILLAINS[0].name)));
});

test("a parent's villain never borrows the drawn villain's special attack or looks", () => {
  VILLAINS.forEach((v, boss) => {
    const said = [];
    const e = createBattleEngine({ state: { boss }, onSpeak: (line) => line && said.push(line) });
    let specials = 0;
    const special = e.special.bind(e);
    e.special = () => {
      specials++;
      special();
    };
    e.nameVillain(boss, 'Grumpy Cocoa Cube');
    e.begin(180);
    for (let left = 180; left >= 0; left--) {
      e.setClock(left);
      step(e, 1);
    }
    step(e, 13);
    assert.equal(specials, 0, v.id);
    for (const key of ['intro', 'taunt', 'hurt', 'rage', 'dizzy', 'away', 'thanks']) {
      for (const q of e.pool('v', key)) {
        assert.equal(q.bank, 'v0', `${v.id} ${key}`);
        assert.doesNotMatch(q.text, /crown|Sugar Bandit|tentacle|arms/i);
      }
    }
    e.destroy();
  });
});

test('the Slushie freezes the teeth and each block of ice takes three taps', () => {
  const e = start({ state: { boss: 14 } });
  e.special();
  assert.equal(e.g.sp.k, 14);
  assert.equal(e.g.sp.I.length, 5);
  step(e, 2);
  const block = e.g.sp.I[0];
  e.spHit(block);
  e.spHit(block);
  assert.ok(!block.dead);
  e.spHit(block);
  assert.ok(block.dead);
  e.destroy();
});

test("a parent's four pictures stand in for the drawn villain once all are read", () => {
  const images = [];
  globalThis.Image = class {
    constructor() {
      this.width = this.height = 512;
      images.push(this);
    }
  };
  const drawn = [];
  globalThis.document = { createElement: () => ({ getContext: () => ({ drawImage: (...args) => drawn.push(args) }) }) };
  try {
    const e = createBattleEngine({});
    e.ownLooks(0, ['a', 'b', 'c', 'd']);
    images.slice(0, 3).forEach((m) => m.onload());
    assert.equal(e.ownSheet(0), null, 'not with three');
    images[3].onload();
    assert.equal(e.ownSheet(0).width, 1200);
    assert.equal(e.sheet(0), e.ownSheet(0));
    assert.deepEqual(drawn.map((a) => a.slice(1, 3)), [[0, 0], [600, 0], [0, 600], [600, 600]]);
    assert.equal(e.ownSheet(1), null, 'only for its own place');
    e.ownLooks(0, null);
    assert.equal(e.ownSheet(0), null);
  } finally {
    delete globalThis.Image;
    delete globalThis.document;
  }
});

test('nothing the voices say uses a word families asked to avoid', () => {
  const lines = JSON.stringify(LINES);
  assert.ok(lines.length > 1000);
  assert.doesNotMatch(lines, /\b(kill|die|dead|stupid|ugly|hate)\b/i);
});

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ The battle engine passes.');
process.exit(failed ? 1 : 0);
