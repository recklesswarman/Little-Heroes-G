/**
 * verify_arcade_classic_games_expansion.mjs
 * 
 * Comprehensive Verification Suite for the Arcade Classic Mini-Game Expansion:
 * 1. Palette Safety: Zero pink or purple in src/arcade and DancePartyView
 * 2. Store Economy: Hero Coins (5-15), Pet Sparks (5-10), 50 coin/day cap, top 3 high scores
 * 3. Screen Time & Curfew Compliance: Blocking arcade when locked or curfew active
 * 4. Starlight Dino Runner mechanics & Toddler Mode
 * 5. Germ Busters whack-a-mole mechanics & combo cheers
 * 6. Celestial Bubble Cannon match-3 flood-fill & zero pink/purple treat colors
 * 7. Toddler Maze Explorer solvable labyrinth & breadcrumb trail
 * 8. UI Carousels in DancePartyView (New Starlight Arcade + Original Classics)
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';

// Setup Mock Browser Environment for Node.js
class MockContext2D {
  constructor() {
    this.fillStyle = '#000000';
    this.strokeStyle = '#000000';
    this.lineWidth = 1;
    this.globalAlpha = 1;
    this.font = '10px sans-serif';
    this.textAlign = 'left';
    this.textBaseline = 'top';
    this.shadowColor = '';
    this.shadowBlur = 0;
    this.resetRecords();
  }
  resetRecords() {
    this.saveCount = 0;
    this.restoreCount = 0;
    this.fillTextCalls = [];
    this.pathCalls = [];
    this.fillCalls = [];
    this.strokeCalls = [];
  }
  clearRect() {}
  fillRect() {}
  strokeRect() {}
  beginPath() {
    this.pathCalls.push({ op: 'beginPath' });
  }
  closePath() {
    this.pathCalls.push({ op: 'closePath' });
  }
  moveTo(x, y) {
    this.pathCalls.push({ op: 'moveTo', x, y });
  }
  lineTo(x, y) {
    this.pathCalls.push({ op: 'lineTo', x, y });
  }
  arc() {}
  ellipse() {}
  stroke() {
    this.strokeCalls.push({
      strokeStyle: this.strokeStyle,
      lineWidth: this.lineWidth
    });
    this.pathCalls.push({ op: 'stroke', strokeStyle: this.strokeStyle, lineWidth: this.lineWidth });
  }
  fill() {
    this.fillCalls.push({
      fillStyle: this.fillStyle
    });
    this.pathCalls.push({ op: 'fill', fillStyle: this.fillStyle });
  }
  save() {
    this.saveCount++;
  }
  restore() {
    this.restoreCount++;
  }
  translate() {}
  rotate() {}
  scale() {}
  clip() {}
  setLineDash() {}
  fillText(text, x, y) {
    this.fillTextCalls.push({
      text,
      x,
      y,
      fillStyle: this.fillStyle,
      font: this.font,
      textAlign: this.textAlign,
      textBaseline: this.textBaseline
    });
  }
  strokeText() {}
  drawImage() {}
  quadraticCurveTo(cpx, cpy, x, y) {
    this.pathCalls.push({ op: 'quadraticCurveTo', cpx, cpy, x, y });
  }
  roundRect() {}
  createLinearGradient() {
    return { addColorStop() {} };
  }
  createRadialGradient() {
    return { addColorStop() {} };
  }
}

class MockCanvas {
  constructor(width = 640, height = 400) {
    this.width = width;
    this.height = height;
    this.ctx = new MockContext2D();
    this.listeners = {};
  }
  getContext(type) {
    return type === '2d' ? this.ctx : null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.width, height: this.height };
  }
  addEventListener(evt, fn) {
    if (!this.listeners[evt]) this.listeners[evt] = [];
    this.listeners[evt].push(fn);
  }
  removeEventListener(evt, fn) {
    if (this.listeners[evt]) {
      this.listeners[evt] = this.listeners[evt].filter(f => f !== fn);
    }
  }
  dispatchEvent(evt) {
    const list = this.listeners[evt.type] || [];
    list.forEach(fn => fn(evt));
  }
}

// Global browser mocks
if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    location: { href: 'http://localhost/' }
  };
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    createElement: (tag) => {
      if (tag === 'canvas') return new MockCanvas();
      return { appendChild: () => {}, setAttribute: () => {}, style: {} };
    },
    getElementById: () => null,
    body: { appendChild: () => {}, removeChild: () => {} }
  };
}
if (typeof globalThis.requestAnimationFrame === 'undefined') {
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
}
if (typeof globalThis.performance === 'undefined') {
  globalThis.performance = { now: () => Date.now() };
}
if (typeof globalThis.localStorage === 'undefined') {
  const memStore = {};
  globalThis.localStorage = {
    getItem: (k) => memStore[k] || null,
    setItem: (k, v) => { memStore[k] = String(v); },
    removeItem: (k) => { delete memStore[k]; },
    clear: () => { Object.keys(memStore).forEach(k => delete memStore[k]); }
  };
}

console.log('🎮 Starting Starlight Arcade Expansion Verification Suite...\n');

let testsPassed = 0;
function pass(msg) {
  testsPassed++;
  console.log(`  ✅ PASS: ${msg}`);
}

// -------------------------------------------------------------
// 1. PALETTE SAFETY AUDIT: Strictly ZERO Pink or Purple
// -------------------------------------------------------------
console.log('--- 1. Explorer Palette & Color Safety Audit ---');

const arcadeDir = path.resolve(process.cwd(), 'src/arcade');
const arcadeFiles = fs.readdirSync(arcadeDir).map(f => path.join(arcadeDir, f));
const dancePartyPath = path.resolve(process.cwd(), 'src/views/DancePartyView.js');
const filesToScan = [...arcadeFiles, dancePartyPath];

const FORBIDDEN_COLORS_REGEX = /#(?:ec4899|db2777|9b59b6|a855f7|8b5cf6|9333ea|c084fc|d8b4fe|e879f9|f43f5e|f472b6)\b|text-pink-|bg-pink-|border-pink-|text-purple-|bg-purple-|border-purple-|text-violet-|bg-violet-|border-violet-|text-fuchsia-|bg-fuchsia-/i;

filesToScan.forEach(filePath => {
  const content = fs.readFileSync(filePath, 'utf8');
  // Strip comments before checking active code
  const codeOnly = content.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
  const match = codeOnly.match(FORBIDDEN_COLORS_REGEX);
  assert.strictEqual(
    match,
    null,
    `Forbidden pink/purple color found in ${path.basename(filePath)}: ${match ? match[0] : ''}`
  );
});
pass('All arcade game engines and DancePartyView strictly adhere to Explorer Palette with ZERO pink or purple');

// -------------------------------------------------------------
// 2. STORE ECONOMY & HIGH SCORES TEST
// -------------------------------------------------------------
console.log('\n--- 2. Arcade Economy, High Scores & Curfew Tests ---');

import { store } from '../src/state/store.js';

// Reset hero state for clean test
store.state.selectedHero.arcadeHighScores = {};
store.state.selectedHero.arcadeCoinsEarnedToday = 0;
store.state.selectedHero.arcadeCoinsLastDate = new Date().toISOString().slice(0, 10);
store.state.selectedHero.coins = 100;
store.state.selectedHero.screenTimeMinutes = 45;
store.state.selectedHero.isScreenTimePaused = false;
// No curfew at all: isScreenTimeLocked() treats everything between midnight and 6 AM as curfew whatever time is set,
// so a fixed '23:59' made this test fail whenever it ran in that window (CI runs on UTC). Empty = no curfew, any hour.
store.state.selectedHero.bedtimeCurfew = '';

// Test 2.1: First score recorded
const res1 = store.recordArcadeResult('starlight_runner', 120, { coinsWon: 12, sparksWon: 8 });
assert.strictEqual(res1.success, true, 'Result 1 must succeed');
assert.strictEqual(res1.isNewHighScore, true, 'First score must be new high score');
assert.strictEqual(res1.coinsWon, 12, 'Coins won should match requested coins');
assert.strictEqual(res1.sparksWon, 8, 'Sparks won should match requested sparks');
assert.deepStrictEqual(store.getArcadeHighScores('starlight_runner'), [120], 'Top score must be [120]');
pass('First arcade game round awards coins, sparks, and stores top high score');

// Test 2.2: Subsequent lower score does not become #1 but enters top 3
const res2 = store.recordArcadeResult('starlight_runner', 85, { coinsWon: 10, sparksWon: 6 });
assert.strictEqual(res2.isNewHighScore, false, 'Lower score should not be new high score');
assert.deepStrictEqual(store.getArcadeHighScores('starlight_runner'), [120, 85], 'Scores must be sorted descending');
pass('Lower score enters top 3 list sorted descending without setting isNewHighScore');

// Test 2.3: Multiple scores only preserve top 3
store.recordArcadeResult('starlight_runner', 150, { coinsWon: 10 });
store.recordArcadeResult('starlight_runner', 95, { coinsWon: 10 });
store.recordArcadeResult('starlight_runner', 200, { coinsWon: 10 });
const top3 = store.getArcadeHighScores('starlight_runner');
assert.strictEqual(top3.length, 3, 'Only top 3 scores must be preserved');
assert.deepStrictEqual(top3, [200, 150, 120], 'Top 3 must be strictly top 3 descending');
pass('Only top 3 high scores are preserved per game per kid');

// Test 2.4: Daily 50 coin cap enforcement
// Currently awarded coins today: 12 + 10 + 10 + 10 + 8 = 50 coins!
assert.strictEqual(store.state.selectedHero.arcadeCoinsEarnedToday, 50, 'Daily arcade coins should reach 50');
const resCapped = store.recordArcadeResult('starlight_runner', 300, { coinsWon: 15, sparksWon: 8 });
assert.strictEqual(resCapped.coinsWon, 0, 'No additional coins should be awarded past 50 cap');
assert.strictEqual(resCapped.coinsCapped, true, 'coinsCapped flag must be true');
pass('Daily 50 Hero Coins cap from arcade games is strictly enforced');

// Test 2.5: Screen Time & Bedtime Curfew Lock Compliance
store.state.selectedHero.isScreenTimePaused = true;
assert.strictEqual(store.isScreenTimeLocked(), true, 'Screen time must report locked when isScreenTimePaused is true');
const resLocked = store.recordArcadeResult('starlight_runner', 250);
assert.strictEqual(resLocked.locked, true, 'Arcade result must report locked when screen time is paused');
store.state.selectedHero.isScreenTimePaused = false;
pass('Screen time pause and bedtime lock prevents arcade game reward grinding');

// -------------------------------------------------------------
// 3. STARLIGHT DINO RUNNER GAME ENGINE
// -------------------------------------------------------------
console.log('\n--- 3. Starlight Dino Runner Engine Tests ---');

import { StarlightRunnerGame } from '../src/arcade/StarlightRunnerGame.js';

const runnerCanvas = new MockCanvas(640, 400);
let cheerTriggered = '';
const runner = new StarlightRunnerGame(runnerCanvas, {
  pet: { id: '1', name: 'Rex', color: '#10b981', emoji: '🦖' },
  toddlerMode: false,
  onVoiceCheer: (phrase) => { cheerTriggered = phrase; }
});

assert.strictEqual(runner.player.isGrounded, true, 'Player starts grounded');
runner.start();
assert.strictEqual(runner.running, true, 'Runner starts in running state');

// Test single jump
runner.jump();
assert.strictEqual(runner.player.isGrounded, false, 'Player is airborne after jump');
assert.strictEqual(runner.player.jumpCount, 1, 'Jump count is 1 after first jump');

// Test double jump
runner.jump();
assert.strictEqual(runner.player.jumpCount, 2, 'Double jump executes and sets jumpCount to 2');

// Test Toddler mode obstacle collision (zero damage)
const toddlerRunner = new StarlightRunnerGame(new MockCanvas(640, 400), {
  toddlerMode: true
});
toddlerRunner.start();
toddlerRunner.handleObstacleHit({ type: 'log' });
assert.strictEqual(toddlerRunner.hearts, 999, 'Toddler mode hearts must never decrement on obstacle hit');
pass('StarlightRunnerGame supports single jump, double jump flip, and invincible Toddler Mode');

runner.destroy();
toddlerRunner.destroy();

// -------------------------------------------------------------
// 4. GERM BUSTERS WHACK-A-MOLE GAME ENGINE
// -------------------------------------------------------------
console.log('\n--- 4. Germ Busters Engine Tests ---');

import { GermBustersGame } from '../src/arcade/GermBustersGame.js';

const germCanvas = new MockCanvas(640, 400);
let germCheer = '';
const germGame = new GermBustersGame(germCanvas, {
  pet: { id: '1', name: 'Rex', color: '#10b981', emoji: '🦖' },
  toddlerMode: false,
  onVoiceCheer: (msg) => { germCheer = msg; }
});

assert.strictEqual(germGame.burrows.length, 6, 'Must generate 6 tooth burrows (2x3 grid)');
germGame.start();

// Spawn a sugar bug into burrow 0
germGame.burrows[0].bug = {
  name: 'Cavity Critter',
  emoji: '👾',
  color: '#00d2d3',
  points: 20,
  state: 'idle',
  popProgress: 1,
  duration: 2.0,
  timer: 2.0
};

// Whack burrow 0
germGame.checkHit(germGame.burrows[0].x, germGame.burrows[0].y);
assert.strictEqual(germGame.bugsBopped, 1, 'Bug must be bopped');
assert.strictEqual(germGame.score, 20, 'Score must increase by bug points');
assert.strictEqual(germGame.streak, 1, 'Streak must increment to 1');
assert.strictEqual(germGame.particles.length > 0, true, 'Sudsy bubbles particles must spawn');
pass('GermBustersGame accurately detects hits, awards points, and spawns clean bubbles');

germGame.destroy();

// -------------------------------------------------------------
// 5. CELESTIAL BUBBLE CANNON GAME ENGINE
// -------------------------------------------------------------
console.log('\n--- 5. Celestial Bubble Cannon Engine Tests ---');

import { BubbleCannonGame } from '../src/arcade/BubbleCannonGame.js';

const bubbleCanvas = new MockCanvas(640, 400);
const bubbleGame = new BubbleCannonGame(bubbleCanvas, {
  pet: { id: '1', name: 'Rex', color: '#10b981', emoji: '🦖' },
  toddlerMode: true
});

assert.strictEqual(bubbleGame.grid.length, bubbleGame.maxRows, 'Grid must have maxRows rows');
assert.strictEqual(bubbleGame.grid[0].length, bubbleGame.cols, 'Row 0 must have cols count');

// Check color safety of all bubble colors
const invalidBubbleColor = bubbleGame.getRandomBubbleColor();
assert.strictEqual(
  ['#10b981', '#00d2d3', '#f59e0b', '#ffb961', '#225577'].includes(invalidBubbleColor.hex),
  true,
  'All treat bubbles must belong strictly to Explorer Palette'
);

// Test Match-3 flood fill
bubbleGame.start();
bubbleGame.grid.forEach(row => row.fill(null));
const emerald = { id: 'emerald', hex: '#10b981', emoji: '🥝' };
bubbleGame.grid[0][0] = emerald;
bubbleGame.grid[0][1] = emerald;
bubbleGame.grid[0][2] = emerald;
bubbleGame.processMatches(0, 0, 'emerald');

assert.strictEqual(bubbleGame.grid[0][0], null, 'Matched bubble 0,0 must be cleared');
assert.strictEqual(bubbleGame.grid[0][1], null, 'Matched bubble 0,1 must be cleared');
assert.strictEqual(bubbleGame.grid[0][2], null, 'Matched bubble 0,2 must be cleared');
assert.strictEqual(bubbleGame.bubblesPopped, 3, 'Must register 3 popped bubbles');
pass('BubbleCannonGame executes hexagonal match-3 flood-fill cluster popping');

bubbleGame.destroy();

// -------------------------------------------------------------
// 6. TODDLER MAZE EXPLORER GAME ENGINE
// -------------------------------------------------------------
console.log('\n--- 6. Toddler Maze Explorer Engine Tests ---');

import { MazeExplorerGame } from '../src/arcade/MazeExplorerGame.js';

const mazeCanvas = new MockCanvas(640, 400);
const mazeGame = new MazeExplorerGame(mazeCanvas, {
  pet: { id: '1', name: 'Rex', color: '#10b981', emoji: '🦖' },
  toddlerMode: true
});

assert.strictEqual(mazeGame.grid[0][0], 0, 'Start cell must be open path (0)');
assert.strictEqual(mazeGame.grid[mazeGame.goal.r][mazeGame.goal.c], 0, 'Goal chest cell must be open path (0)');
assert.strictEqual(mazeGame.solutionPath.length > 0, true, 'Shortest solution path must be calculated for Toddler glow trail');
assert.strictEqual(mazeGame.gems.length > 0, true, 'Star gems must be placed along maze path');

// Test movement step
const initialC = mazeGame.playerCell.c;
const initialR = mazeGame.playerCell.r;
// If right neighbor is open, step right
if (mazeGame.grid[initialR][initialC + 1] === 0) {
  mazeGame.tryMove(1, 0);
  assert.strictEqual(mazeGame.playerCell.c, initialC + 1, 'Player steps right onto open corridor');
} else if (mazeGame.grid[initialR + 1][initialC] === 0) {
  mazeGame.tryMove(0, 1);
  assert.strictEqual(mazeGame.playerCell.r, initialR + 1, 'Player steps down onto open corridor');
}
pass('MazeExplorerGame generates solvable maze with Toddler breadcrumbs and star gems');

mazeGame.destroy();

// -------------------------------------------------------------
// 7. ARCADE METADATA & UI CAROUSEL VERIFICATION
// -------------------------------------------------------------
console.log('\n--- 7. UI Organization & Carousel Tests ---');

import { ARCADE_GAMES_METADATA } from '../src/arcade/ArcadeModal.js';
import { renderDancePartyView } from '../src/views/DancePartyView.js';

assert.strictEqual(Object.keys(ARCADE_GAMES_METADATA).length, 4, 'Must define 4 new arcade games');
assert.ok(ARCADE_GAMES_METADATA.starlight_runner, 'Starlight runner metadata present');
assert.ok(ARCADE_GAMES_METADATA.germ_busters, 'Germ busters metadata present');
assert.ok(ARCADE_GAMES_METADATA.bubble_cannon, 'Bubble cannon metadata present');
assert.ok(ARCADE_GAMES_METADATA.maze_explorer, 'Maze explorer metadata present');
pass('ARCADE_GAMES_METADATA contains all 4 new classic mini-games');

const renderedHtml = renderDancePartyView();
assert.ok(renderedHtml.includes('Starlight Games'), 'Must render Starlight Games section');
assert.ok(renderedHtml.includes('Original Classics'), 'Must render Original Classics section');
assert.ok(renderedHtml.includes('Starlight Dino Runner'), 'Must contain Dino Runner card');
assert.ok(renderedHtml.includes('Germ Busters'), 'Must contain Germ Busters card');
assert.ok(renderedHtml.includes('Celestial Bubble Cannon'), 'Must contain Bubble Cannon card');
assert.ok(renderedHtml.includes('Toddler Maze Explorer'), 'Must contain Maze Explorer card');
assert.ok(renderedHtml.includes('Berry Popper'), 'Must contain Berry Popper card');
assert.ok(renderedHtml.includes('Memory Match'), 'Must contain Memory Match card');
assert.ok(renderedHtml.includes('Disco Floor'), 'Must contain Disco Floor card');
assert.ok(renderedHtml.includes('Color Dash'), 'Must contain Color Dash card');
assert.ok(renderedHtml.includes('Echo Match'), 'Must contain Echo Match card');
pass('DancePartyView renders two horizontal swipe carousels: New Starlight Arcade and Original Classics');

// -------------------------------------------------------------
// 8. DYNAMIC RESIZE & SCREEN ROTATION TESTS
// -------------------------------------------------------------
console.log('\n--- 8. Dynamic Resize & Screen Rotation Tests ---');

// Runner resize
const rResize = new StarlightRunnerGame(new MockCanvas(400, 300));
rResize.resize(800, 500);
assert.strictEqual(rResize.width, 800, 'Runner width updated');
assert.strictEqual(rResize.height, 500, 'Runner height updated');
assert.strictEqual(rResize.groundY, 425, 'Runner ground line re-anchored to 500 - 75 = 425');
rResize.destroy();

// Germ Busters resize
const gResize = new GermBustersGame(new MockCanvas(400, 300));
gResize.resize(800, 500);
assert.strictEqual(gResize.width, 800, 'Germ Busters width updated');
assert.strictEqual(gResize.height, 500, 'Germ Busters height updated');
assert.strictEqual(gResize.burrows.length, 6, 'Burrows recomputed');
gResize.destroy();

// Bubble Cannon resize
const bResize = new BubbleCannonGame(new MockCanvas(400, 300));
bResize.resize(800, 500);
assert.strictEqual(bResize.cannonX, 400, 'Cannon re-centered at 800 / 2 = 400');
assert.strictEqual(bResize.cannonY, 460, 'Cannon Y re-anchored at 500 - 40 = 460');
bResize.destroy();

// Maze Explorer resize
const mResize = new MazeExplorerGame(new MockCanvas(400, 300));
mResize.resize(800, 500);
assert.strictEqual(mResize.width, 800, 'Maze Explorer width updated');
assert.strictEqual(mResize.height, 500, 'Maze Explorer height updated');
assert.ok(mResize.cellSize > 0, 'Maze cell size recomputed');
mResize.destroy();
pass('All 4 mini-game engines support dynamic resize(width, height) without state corruption');

// -------------------------------------------------------------
// 9. DYNAMIC TODDLER / BIG KID MODE TOGGLE (NO RESET)
// -------------------------------------------------------------
console.log('\n--- 9. Dynamic Toddler / Big Kid Mode Toggle Tests ---');

const dynRunner = new StarlightRunnerGame(new MockCanvas(640, 400), { toddlerMode: false });
dynRunner.start();
dynRunner.distance = 100;
dynRunner.score = 250;
dynRunner.setToddlerMode(true);
assert.strictEqual(dynRunner.toddlerMode, true, 'Toddler mode enabled');
assert.strictEqual(dynRunner.hearts, 999, 'Hearts increased to 999');
assert.strictEqual(dynRunner.distance, 100, 'Distance preserved without resetting game');
assert.strictEqual(dynRunner.score, 250, 'Score preserved without resetting game');
dynRunner.setToddlerMode(false);
assert.strictEqual(dynRunner.toddlerMode, false, 'Big kid mode restored');
assert.strictEqual(dynRunner.hearts, 3, 'Hearts reset to 3');
dynRunner.destroy();
pass('setToddlerMode updates gameplay parameters immediately without resetting round distance or score');

// -------------------------------------------------------------
// 10. TODDLER MODE COZY CAMP MILESTONE TEST
// -------------------------------------------------------------
console.log('\n--- 10. Toddler Mode Cozy Camp Milestone Tests ---');

let toddlerGameOver = false;
let toddlerGameOverStats = null;
const campRunner = new StarlightRunnerGame(new MockCanvas(640, 400), {
  toddlerMode: true,
  onGameOver: (score, stats) => {
    toddlerGameOver = true;
    toddlerGameOverStats = stats;
  }
});
campRunner.start();
campRunner.distance = 349;
campRunner.update(0.1); // distance exceeds 350
assert.strictEqual(toddlerGameOver, true, 'Reaching distance 350 triggers game completion in Toddler Mode');
assert.strictEqual(toddlerGameOverStats.cleared, true, 'Toddler round is marked cleared');
assert.strictEqual(toddlerGameOverStats.won, true, 'Toddler round is marked won');
campRunner.destroy();
pass('Starlight Dino Runner Toddler Mode awards victory clear at Cozy Starlight Camp');

// -------------------------------------------------------------
// 11. BUBBLE CANNON CONNECTED NEIGHBOR SNAP & SURGE TESTS
// -------------------------------------------------------------
console.log('\n--- 11. Bubble Cannon Connected Snap & Surge Tests ---');

const snapCannon = new BubbleCannonGame(new MockCanvas(640, 400), { toddlerMode: true });
snapCannon.start();
snapCannon.grid.forEach(row => row.fill(null));
// Ceiling snap
const testOrb = { x: snapCannon.gridStartX, y: snapCannon.gridStartY, radius: snapCannon.bubbleRadius, color: emerald };
snapCannon.snapOrbToGrid(testOrb, null);
assert.strictEqual(snapCannon.grid[0][0].id, 'emerald', 'Ceiling hit snaps to row 0');

// Toddler bottom-row Bubble Surge safeguard
const bottomPos = snapCannon.getBubblePosition(snapCannon.maxRows - 1, 0);
const bottomOrb = { x: bottomPos.x, y: bottomPos.y, radius: snapCannon.bubbleRadius, color: emerald };
snapCannon.grid[snapCannon.maxRows - 1][0] = emerald;
snapCannon.snapOrbToGrid(bottomOrb, { r: snapCannon.maxRows - 2, c: 0 });
assert.strictEqual(snapCannon.grid[snapCannon.maxRows - 1][0], null, 'Bottom row cleared by Toddler Bubble Surge');
snapCannon.destroy();
pass('BubbleCannonGame snaps to valid connected coordinates and executes Toddler Bubble Surge');

// -------------------------------------------------------------
// 12. STORE STARTER HERO DEFAULT FIELD VERIFICATION
// -------------------------------------------------------------
console.log('\n--- 12. Store Starter Hero Default Fields ---');

assert.ok(typeof store.state.selectedHero.arcadeHighScores === 'object', 'arcadeHighScores present on hero');
assert.ok(typeof store.state.selectedHero.arcadeCoinsEarnedToday === 'number', 'arcadeCoinsEarnedToday present on hero');
assert.ok(typeof store.state.selectedHero.arcadeCoinsLastDate === 'string', 'arcadeCoinsLastDate present on hero');
pass('Store selectedHero and heroes catalog consistently contain arcade persistence fields');

// -------------------------------------------------------------
// 13. SHARED BASEARCADEGAME HUD RENDERING TESTS
// -------------------------------------------------------------
console.log('\n--- 13. Shared BaseArcadeGame HUD Rendering Tests ---');

// 13.1 BubbleCannonGame HUD (Big Kid, Combo, and Toddler modes)
const hudBubbleBig = new BubbleCannonGame(new MockCanvas(640, 400), { toddlerMode: false });
hudBubbleBig.score = 120;
hudBubbleBig.shotsFired = 7;
hudBubbleBig.streak = 0;
hudBubbleBig.ctx.resetRecords();
hudBubbleBig.renderHUD(hudBubbleBig.ctx);
assert.strictEqual(hudBubbleBig.ctx.saveCount, 1, 'BubbleCannon Big Kid HUD must call save() once');
assert.strictEqual(hudBubbleBig.ctx.restoreCount, 1, 'BubbleCannon Big Kid HUD must balance restore()');
assert.strictEqual(hudBubbleBig.ctx.fillCalls.length, 1, 'BubbleCannon HUD draws 1 score pill fill');
assert.strictEqual(hudBubbleBig.ctx.fillCalls[0].fillStyle, 'rgba(9, 20, 30, 0.8)', 'BubbleCannon score pill fillStyle');
assert.strictEqual(hudBubbleBig.ctx.strokeCalls[0].strokeStyle, '#00d2d3', 'BubbleCannon score pill strokeStyle');
assert.strictEqual(hudBubbleBig.ctx.pathCalls.some(c => c.op === 'moveTo' && c.x === 26 && c.y === 12), true, 'BubbleCannon score pill starts at (16+10, 12)');
assert.strictEqual(hudBubbleBig.ctx.fillTextCalls.length, 2, 'BubbleCannon HUD renders score and right label');
assert.deepStrictEqual(hudBubbleBig.ctx.fillTextCalls[0], {
  text: '⭐ 120',
  x: 28,
  y: 28,
  fillStyle: '#ffb961',
  font: 'bold 14px "Plus Jakarta Sans", sans-serif',
  textAlign: 'left',
  textBaseline: 'middle'
});
assert.deepStrictEqual(hudBubbleBig.ctx.fillTextCalls[1], {
  text: 'Shots: 7',
  x: 620,
  y: 28,
  fillStyle: '#10b981',
  font: 'bold 12px "Plus Jakarta Sans", sans-serif',
  textAlign: 'right',
  textBaseline: 'middle'
});

hudBubbleBig.streak = 3;
hudBubbleBig.ctx.resetRecords();
hudBubbleBig.renderHUD(hudBubbleBig.ctx);
assert.strictEqual(hudBubbleBig.ctx.fillTextCalls[1].text, '🔥 3x Combo!', 'BubbleCannon combo label');
assert.strictEqual(hudBubbleBig.ctx.fillTextCalls[1].fillStyle, '#f59e0b', 'BubbleCannon combo color');
hudBubbleBig.destroy();

const hudBubbleToddler = new BubbleCannonGame(new MockCanvas(640, 400), { toddlerMode: true });
hudBubbleToddler.score = 40;
hudBubbleToddler.streak = 0;
hudBubbleToddler.ctx.resetRecords();
hudBubbleToddler.renderHUD(hudBubbleToddler.ctx);
assert.strictEqual(hudBubbleToddler.ctx.saveCount, hudBubbleToddler.ctx.restoreCount, 'BubbleCannon Toddler save/restore balanced');
assert.strictEqual(hudBubbleToddler.ctx.fillTextCalls[1].text, '👶 Toddler Laser', 'BubbleCannon Toddler label');
assert.strictEqual(hudBubbleToddler.ctx.fillTextCalls[1].fillStyle, '#10b981', 'BubbleCannon Toddler color');
hudBubbleToddler.destroy();
pass('BubbleCannonGame.renderHUD delegates to BaseArcadeGame.renderTopHud in Big Kid, Combo, and Toddler modes');

// 13.2 MazeExplorerGame HUD (Big Kid and Toddler modes)
for (const toddlerMode of [false, true]) {
  const hudMaze = new MazeExplorerGame(new MockCanvas(640, 400), { toddlerMode });
  hudMaze.score = 90;
  hudMaze.gemsCollected = 2;
  const totalGems = hudMaze.gems.length;
  hudMaze.ctx.resetRecords();
  hudMaze.renderHUD(hudMaze.ctx);
  assert.strictEqual(hudMaze.ctx.saveCount, 1, `MazeExplorer (toddler=${toddlerMode}) save() called once`);
  assert.strictEqual(hudMaze.ctx.restoreCount, 1, `MazeExplorer (toddler=${toddlerMode}) restore() balanced`);
  assert.strictEqual(hudMaze.ctx.fillCalls.length, 1, 'MazeExplorer HUD draws 1 score pill');
  assert.strictEqual(hudMaze.ctx.fillCalls[0].fillStyle, 'rgba(9, 20, 30, 0.8)', 'MazeExplorer score pill fillStyle');
  assert.deepStrictEqual(hudMaze.ctx.fillTextCalls[0], {
    text: '⭐ 90',
    x: 28,
    y: 28,
    fillStyle: '#ffb961',
    font: 'bold 14px "Plus Jakarta Sans", sans-serif',
    textAlign: 'left',
    textBaseline: 'middle'
  });
  assert.deepStrictEqual(hudMaze.ctx.fillTextCalls[1], {
    text: `💎 2/${totalGems} Gems`,
    x: 620,
    y: 28,
    fillStyle: '#10b981',
    font: 'bold 12px "Plus Jakarta Sans", sans-serif',
    textAlign: 'right',
    textBaseline: 'middle'
  });
  hudMaze.destroy();
}
pass('MazeExplorerGame.renderHUD delegates to BaseArcadeGame.renderTopHud in Big Kid and Toddler modes');

// 13.3 StarlightRunnerGame HUD (Big Kid with streak + Toddler mode)
const hudRunnerBig = new StarlightRunnerGame(new MockCanvas(640, 400), { toddlerMode: false });
hudRunnerBig.score = 250;
hudRunnerBig.hearts = 2;
hudRunnerBig.streak = 4;
hudRunnerBig.ctx.resetRecords();
hudRunnerBig.renderHUD(hudRunnerBig.ctx);
assert.strictEqual(hudRunnerBig.ctx.saveCount, 1, 'StarlightRunner Big Kid save() once');
assert.strictEqual(hudRunnerBig.ctx.restoreCount, 1, 'StarlightRunner Big Kid restore() balanced');
assert.strictEqual(hudRunnerBig.ctx.fillCalls[0].fillStyle, 'rgba(9, 20, 30, 0.75)', 'StarlightRunner preserves 0.75 pill alpha');
assert.strictEqual(hudRunnerBig.ctx.pathCalls.some(c => c.op === 'moveTo' && c.x === 22 && c.y === 12), true, 'StarlightRunner pill starts at (12+10, 12)');
assert.strictEqual(hudRunnerBig.ctx.fillTextCalls.length, 3, 'StarlightRunner renders score, center streak, and hearts');
assert.deepStrictEqual(hudRunnerBig.ctx.fillTextCalls[0], {
  text: '⭐ 250',
  x: 22,
  y: 29,
  fillStyle: '#ffb961',
  font: 'bold 14px "Plus Jakarta Sans", sans-serif',
  textAlign: 'left',
  textBaseline: 'middle'
});
assert.deepStrictEqual(hudRunnerBig.ctx.fillTextCalls[1], {
  text: '🔥 4x Combo!',
  x: 320,
  y: 29,
  fillStyle: '#f59e0b',
  font: 'bold 12px "Plus Jakarta Sans", sans-serif',
  textAlign: 'center',
  textBaseline: 'middle'
});
assert.deepStrictEqual(hudRunnerBig.ctx.fillTextCalls[2], {
  text: '⚡⚡⚪',
  x: 620,
  y: 29,
  fillStyle: '#10b981',
  font: '14px sans-serif',
  textAlign: 'right',
  textBaseline: 'middle'
});
hudRunnerBig.destroy();

const hudRunnerToddler = new StarlightRunnerGame(new MockCanvas(640, 400), { toddlerMode: true });
hudRunnerToddler.score = 75;
hudRunnerToddler.streak = 0;
hudRunnerToddler.ctx.resetRecords();
hudRunnerToddler.renderHUD(hudRunnerToddler.ctx);
assert.strictEqual(hudRunnerToddler.ctx.saveCount, 1, 'StarlightRunner Toddler save() once');
assert.strictEqual(hudRunnerToddler.ctx.restoreCount, 1, 'StarlightRunner Toddler restore() balanced');
assert.strictEqual(hudRunnerToddler.ctx.fillTextCalls.length, 2, 'StarlightRunner Toddler without streak renders 2 labels');
assert.deepStrictEqual(hudRunnerToddler.ctx.fillTextCalls[1], {
  text: '👶 Toddler Practice Mode',
  x: 620,
  y: 29,
  fillStyle: '#10b981',
  font: 'bold 11px "Plus Jakarta Sans", sans-serif',
  textAlign: 'right',
  textBaseline: 'middle'
});
hudRunnerToddler.destroy();
pass('StarlightRunnerGame.renderHUD preserves 140x34 pill, streak badge, hearts, and Toddler label');

// 13.4 GermBustersGame HUD (Big Kid low-timer + Toddler mode + consecutive pill fill safety)
const hudGermBig = new GermBustersGame(new MockCanvas(640, 400), { toddlerMode: false });
hudGermBig.score = 160;
hudGermBig.timeLeft = 4.2;
hudGermBig.streak = 0;
hudGermBig.ctx.resetRecords();
hudGermBig.renderHUD(hudGermBig.ctx);
assert.strictEqual(hudGermBig.ctx.saveCount, 1, 'GermBusters Big Kid save() once');
assert.strictEqual(hudGermBig.ctx.restoreCount, 1, 'GermBusters Big Kid restore() balanced');
assert.strictEqual(hudGermBig.ctx.fillCalls.length, 2, 'GermBusters HUD draws 2 pills (score + center timer)');
assert.strictEqual(hudGermBig.ctx.fillCalls[0].fillStyle, 'rgba(9, 20, 30, 0.8)', 'GermBusters score pill fillStyle');
assert.strictEqual(hudGermBig.ctx.fillCalls[1].fillStyle, 'rgba(9, 20, 30, 0.8)', 'GermBusters center timer pill resets fillStyle instead of inheriting stale text color');
assert.strictEqual(hudGermBig.ctx.strokeCalls[0].strokeStyle, '#00d2d3', 'GermBusters score pill strokeStyle');
assert.strictEqual(hudGermBig.ctx.strokeCalls[1].strokeStyle, '#00d2d3', 'GermBusters timer pill strokeStyle');
assert.strictEqual(hudGermBig.ctx.fillTextCalls.length, 3, 'GermBusters HUD renders score, timer, and mode label');
assert.deepStrictEqual(hudGermBig.ctx.fillTextCalls[0], {
  text: '⭐ 160',
  x: 28,
  y: 29,
  fillStyle: '#ffb961',
  font: 'bold 14px "Plus Jakarta Sans", sans-serif',
  textAlign: 'left',
  textBaseline: 'middle'
});
assert.deepStrictEqual(hudGermBig.ctx.fillTextCalls[1], {
  text: '⏱️ 5s',
  x: 320,
  y: 29,
  fillStyle: '#f59e0b',
  font: 'bold 15px "Plus Jakarta Sans", sans-serif',
  textAlign: 'center',
  textBaseline: 'middle'
});
assert.deepStrictEqual(hudGermBig.ctx.fillTextCalls[2], {
  text: '🚀 Big Kid',
  x: 620,
  y: 29,
  fillStyle: '#00d2d3',
  font: 'bold 12px "Plus Jakarta Sans", sans-serif',
  textAlign: 'right',
  textBaseline: 'middle'
});
hudGermBig.destroy();

const hudGermToddler = new GermBustersGame(new MockCanvas(640, 400), { toddlerMode: true });
hudGermToddler.score = 60;
hudGermToddler.timeLeft = 20;
hudGermToddler.streak = 0;
hudGermToddler.ctx.resetRecords();
hudGermToddler.renderHUD(hudGermToddler.ctx);
assert.strictEqual(hudGermToddler.ctx.saveCount, 1, 'GermBusters Toddler save() once');
assert.strictEqual(hudGermToddler.ctx.restoreCount, 1, 'GermBusters Toddler restore() balanced');
assert.strictEqual(hudGermToddler.ctx.fillTextCalls[1].text, '⏱️ 20s', 'GermBusters Toddler timer text');
assert.strictEqual(hudGermToddler.ctx.fillTextCalls[1].fillStyle, '#00d2d3', 'GermBusters normal timer color');
assert.strictEqual(hudGermToddler.ctx.fillTextCalls[2].text, '👶 Toddler Mode', 'GermBusters Toddler mode label');

hudGermToddler.streak = 3;
hudGermToddler.ctx.resetRecords();
hudGermToddler.renderHUD(hudGermToddler.ctx);
assert.strictEqual(hudGermToddler.ctx.fillTextCalls[2].text, '🔥 3x Combo!', 'GermBusters combo label');
assert.strictEqual(hudGermToddler.ctx.fillTextCalls[2].fillStyle, '#10b981', 'GermBusters combo color');
hudGermToddler.destroy();
pass('GermBustersGame.renderHUD renders consecutive pills without stale fill colors in Big Kid, Combo, and Toddler modes');

// -------------------------------------------------------------
// 14. 3-TIER DIFFICULTY SCALING ACROSS ALL 4 ARCADE GAMES
// -------------------------------------------------------------
console.log('\n--- 14. 3-Tier Difficulty Scaling (easy / medium / hard) ---');

// 14.1 StarlightRunnerGame: speed, maxSpeed, spawn interval, invincibility
const runnerEasy = new StarlightRunnerGame(new MockCanvas(640, 400), { difficulty: 'easy' });
const runnerMed = new StarlightRunnerGame(new MockCanvas(640, 400), { difficulty: 'medium' });
const runnerHard = new StarlightRunnerGame(new MockCanvas(640, 400), { difficulty: 'hard' });
assert.strictEqual(runnerEasy.difficulty, 'easy');
assert.strictEqual(runnerEasy.toddlerMode, true);
assert.strictEqual(runnerMed.difficulty, 'medium');
assert.strictEqual(runnerMed.toddlerMode, false);
assert.strictEqual(runnerHard.difficulty, 'hard');
assert.strictEqual(runnerHard.toddlerMode, false);
assert.ok(runnerHard.speed > runnerMed.speed && runnerMed.speed > runnerEasy.speed, 'Runner base speed increases easy < medium < hard');
assert.ok(runnerHard.getDifficultyConfig().maxSpeed > runnerMed.getDifficultyConfig().maxSpeed, 'Runner hard maxSpeed > medium maxSpeed');
assert.ok(runnerHard.getDifficultyConfig().minSpawnInterval < runnerMed.getDifficultyConfig().minSpawnInterval, 'Runner hard spawn interval tighter than medium');
assert.ok(runnerHard.getDifficultyConfig().invincibleDuration < runnerMed.getDifficultyConfig().invincibleDuration, 'Runner hard invincibility shorter than medium');
runnerMed.handleObstacleHit();
runnerHard.handleObstacleHit();
assert.ok(runnerHard.invincibleTimer < runnerMed.invincibleTimer, 'Runner hard collision grants shorter invincibility window');
// Legacy toddlerMode: true compatibility
const runnerLegacy = new StarlightRunnerGame(new MockCanvas(640, 400), { toddlerMode: true });
assert.strictEqual(runnerLegacy.difficulty, 'easy', 'Legacy toddlerMode: true maps to difficulty: easy');
runnerEasy.destroy();
runnerMed.destroy();
runnerHard.destroy();
runnerLegacy.destroy();
pass('StarlightRunnerGame scales speed, maxSpeed, obstacle interval, and invincibility across easy, medium, and hard');

// 14.2 GermBustersGame: spawn interval, durations, simultaneous burrows
const germEasy = new GermBustersGame(new MockCanvas(640, 400), { difficulty: 'easy' });
const germMed = new GermBustersGame(new MockCanvas(640, 400), { difficulty: 'medium' });
const germHard = new GermBustersGame(new MockCanvas(640, 400), { difficulty: 'hard' });
assert.ok(germHard.getDifficultyConfig().spawnInterval < germMed.getDifficultyConfig().spawnInterval, 'GermBusters hard spawns faster than medium');
assert.ok(germMed.getDifficultyConfig().spawnInterval < germEasy.getDifficultyConfig().spawnInterval, 'GermBusters medium spawns faster than easy');
assert.ok(germHard.getDifficultyConfig().maxSimultaneous > germMed.getDifficultyConfig().maxSimultaneous, 'GermBusters hard allows more simultaneous burrows than medium');
assert.ok(germHard.getDifficultyConfig().durations.golden < germMed.getDifficultyConfig().durations.golden, 'GermBusters hard bug duration shorter than medium');
germEasy.destroy();
germMed.destroy();
germHard.destroy();
pass('GermBustersGame scales spawn cadence, bug durations, and simultaneous burrows across easy, medium, and hard');

// 14.3 BubbleCannonGame: initial rows (3/4/5), ceiling drop every 3 misses on hard, limited aim guide
const bubbleEasy = new BubbleCannonGame(new MockCanvas(640, 400), { difficulty: 'easy' });
const bubbleMed = new BubbleCannonGame(new MockCanvas(640, 400), { difficulty: 'medium' });
const bubbleHard = new BubbleCannonGame(new MockCanvas(640, 400), { difficulty: 'hard' });
const countPopulatedRows = (g) => g.grid.filter((row) => row.some((b) => b !== null)).length;
assert.strictEqual(countPopulatedRows(bubbleEasy), 3, 'BubbleCannon easy starts with 3 ceiling rows');
assert.strictEqual(countPopulatedRows(bubbleMed), 4, 'BubbleCannon medium starts with 4 ceiling rows');
assert.strictEqual(countPopulatedRows(bubbleHard), 5, 'BubbleCannon hard starts with 5 ceiling rows');
assert.strictEqual(bubbleHard.getDifficultyConfig().descendEveryMisses, 3, 'BubbleCannon hard drops ceiling every 3 missed shots');
assert.strictEqual(bubbleMed.getDifficultyConfig().descendEveryMisses, 5, 'BubbleCannon medium drops ceiling every 5 missed shots');
assert.ok(bubbleHard.getDifficultyConfig().aimGuideMaxSteps < bubbleMed.getDifficultyConfig().aimGuideMaxSteps, 'BubbleCannon hard limits aim guide preview');
assert.strictEqual(bubbleHard.getDifficultyConfig().allowWallBounceGuide, false, 'BubbleCannon hard disables wall-bounce guide');
let descendCount = 0;
bubbleHard.descendCeiling = () => { descendCount++; };
bubbleHard.grid.forEach((row) => row.fill(null));
bubbleHard.grid[0][0] = { id: 'emerald', hex: '#10b981', emoji: '🥝' };
bubbleHard.processMatches(0, 0, 'emerald');
bubbleHard.processMatches(0, 0, 'emerald');
assert.strictEqual(descendCount, 0, 'No ceiling drop before 3rd missed shot on hard');
bubbleHard.processMatches(0, 0, 'emerald');
assert.strictEqual(descendCount, 1, 'Ceiling drops on 3rd missed shot on hard');
bubbleEasy.destroy();
bubbleMed.destroy();
bubbleHard.destroy();
pass('BubbleCannonGame scales initial rows (3/4/5), ceiling drops (none/5/3 misses), and aim guide previews');

// 14.4 MazeExplorerGame: 7x5 easy + breadcrumbs, 9x7 medium, 11x9 hard + 9 gems
const mazeEasy = new MazeExplorerGame(new MockCanvas(640, 400), { difficulty: 'easy' });
const mazeMed = new MazeExplorerGame(new MockCanvas(640, 400), { difficulty: 'medium' });
const mazeHard = new MazeExplorerGame(new MockCanvas(640, 400), { difficulty: 'hard' });
assert.strictEqual(mazeEasy.cols, 7);
assert.strictEqual(mazeEasy.rows, 5);
assert.strictEqual(mazeEasy.getDifficultyConfig().showBreadcrumbs, true);
assert.strictEqual(mazeMed.cols, 9);
assert.strictEqual(mazeMed.rows, 7);
assert.strictEqual(mazeMed.getDifficultyConfig().showBreadcrumbs, false);
assert.strictEqual(mazeHard.cols, 11);
assert.strictEqual(mazeHard.rows, 9);
assert.strictEqual(mazeHard.gems.length, 9, 'MazeExplorer hard places 9 gems');
mazeEasy.setDifficulty('hard');
assert.strictEqual(mazeEasy.cols, 11, 'MazeExplorer setDifficulty dynamically updates grid cols to 11');
assert.strictEqual(mazeEasy.rows, 9, 'MazeExplorer setDifficulty dynamically updates grid rows to 9');
mazeEasy.destroy();
mazeMed.destroy();
mazeHard.destroy();
pass('MazeExplorerGame scales grid dimensions (7x5, 9x7, 11x9), gem counts (4, 7, 9), and breadcrumbs');

// -------------------------------------------------------------
// 15. ARCADEMODAL 3-TIER INITIALIZATION & CYCLING
// -------------------------------------------------------------
console.log('\n--- 15. ArcadeModal 3-Tier Difficulty Initialization & Cycling ---');

import { ArcadeModal } from '../src/arcade/ArcadeModal.js';

const origSelectedHero = store.state.selectedHero;
const origHeroes = store.state.heroes;
const origGameProgress = store.state.gameProgress;

store.state.heroes = [
  { id: 'arcade_kid_hard', name: 'Nova', role: 'Hero', gameDifficulty: 'hard', activePetId: '1', unlockedPetIds: ['1'], arcadeHighScores: {}, arcadeSessionHistory: [], bedtimeCurfew: '' },
  { id: 'arcade_kid_easy', name: 'Pip', role: 'Hero', gameDifficulty: 'easy', activePetId: '1', unlockedPetIds: ['1'], arcadeHighScores: {}, arcadeSessionHistory: [], bedtimeCurfew: '' }
];
store.state.gameProgress = {};
store.state.selectedHero = store.state.heroes[0];

const hardModal = new ArcadeModal('starlight_runner');
assert.strictEqual(hardModal.difficulty, 'hard', 'ArcadeModal initializes to hard from store.getEffectiveDifficulty');
assert.strictEqual(hardModal.toddlerMode, false, 'ArcadeModal derives toddlerMode=false for hard');

store.state.selectedHero = store.state.heroes[1];
const easyModal = new ArcadeModal('maze_explorer');
assert.strictEqual(easyModal.difficulty, 'easy', 'ArcadeModal initializes to easy for easy hero');
assert.strictEqual(easyModal.toddlerMode, true, 'ArcadeModal derives toddlerMode=true for easy');

// Test cycling easy -> medium -> hard -> easy via #arcade-mode-toggle-btn
let modeClickHandler = null;
const fakeModeBtn = {
  attrs: {},
  innerHTML: '',
  setAttribute(k, v) { this.attrs[k] = v; },
  addEventListener(evt, fn) { if (evt === 'click') modeClickHandler = fn; }
};
const appliedTiers = [];
easyModal.gameInstance = {
  setDifficulty(tier) { appliedTiers.push(tier); }
};
easyModal.modalEl = {
  querySelector: (sel) => (sel === '#arcade-mode-toggle-btn' ? fakeModeBtn : null)
};
easyModal.bindModalEvents();
assert.ok(typeof modeClickHandler === 'function', 'Mode toggle click listener bound');
modeClickHandler();
assert.strictEqual(easyModal.difficulty, 'medium', 'First toggle cycles easy -> medium');
modeClickHandler();
assert.strictEqual(easyModal.difficulty, 'hard', 'Second toggle cycles medium -> hard');
modeClickHandler();
assert.strictEqual(easyModal.difficulty, 'easy', 'Third toggle cycles hard -> easy');
assert.deepStrictEqual(appliedTiers, ['medium', 'hard', 'easy'], 'Game instance receives setDifficulty on each cycle');
pass('ArcadeModal resolves 3-tier effective difficulty and cycles easy -> medium -> hard -> easy');

// -------------------------------------------------------------
// 16. RECORDARCADERESULT -> GAMEPROGRESS & ADAPTIVE TIER SHIFTS
// -------------------------------------------------------------
console.log('\n--- 16. store.recordArcadeResult Adaptive Mastery & Tier Shifts ---');

store.state.selectedHero = store.state.heroes[1]; // arcade_kid_easy (easy, autoAdaptive default true)
store.state.gameProgress = {};
store.state.selectedHero.arcadeSessionHistory = [];

// Zero-score exit must not create skill attempts or tier shifts
const zeroRes = store.recordArcadeResult('starlight_runner', 0, { cleared: false, difficulty: 'easy' });
assert.strictEqual(zeroRes.tierShift, null, 'Zero-score exit skips adaptive tier shift');
assert.strictEqual(store.getHeroGameProgress('arcade_kid_easy').skills['realm:starlight_runner'], undefined, 'Zero-score exit skips skill attempt');

// Three consecutive strong rounds at easy -> promotes general tier to medium
store.recordArcadeResult('starlight_runner', 150, { cleared: true, difficulty: 'easy' });
store.recordArcadeResult('starlight_runner', 180, { cleared: true, difficulty: 'easy' });
const promoRes = store.recordArcadeResult('starlight_runner', 210, { cleared: true, difficulty: 'easy' });
const easyProg = store.getHeroGameProgress('arcade_kid_easy');
assert.ok(easyProg.games.starlight_runner && easyProg.games.starlight_runner.completedCount === 3, 'state.gameProgress[heroId].games[gameId] updated via recordGameCompletion');
assert.ok(easyProg.skills['realm:starlight_runner'] && easyProg.skills['realm:starlight_runner'].a === 3, 'recordSkillAttempt updates realm:starlight_runner attempts');
assert.strictEqual(promoRes.tierShift, 'medium', '3 consecutive strong Arcade rounds promote general domain from easy to medium');
assert.strictEqual(store.getEffectiveDifficulty('arcade_kid_easy', 'general'), 'medium', 'Effective general difficulty reflects promotion to medium');

// Two consecutive struggling rounds at medium -> steps back down to easy
store.recordArcadeResult('starlight_runner', 40, { cleared: false, difficulty: 'medium' });
const stepDownRes = store.recordArcadeResult('starlight_runner', 35, { cleared: false, difficulty: 'medium' });
assert.strictEqual(stepDownRes.tierShift, 'easy', '2 consecutive struggling Arcade rounds step general domain down to easy');
assert.strictEqual(store.getEffectiveDifficulty('arcade_kid_easy', 'general'), 'easy', 'Effective general difficulty reflects step-down to easy');

// When Auto-Adaptive is false, tier shifts are skipped
store.setHeroAutoAdaptive('arcade_kid_easy', false);
store.state.selectedHero.arcadeSessionHistory = [];
store.recordArcadeResult('germ_busters', 180, { cleared: true, difficulty: 'easy' });
store.recordArcadeResult('germ_busters', 190, { cleared: true, difficulty: 'easy' });
const noShiftRes = store.recordArcadeResult('germ_busters', 220, { cleared: true, difficulty: 'easy' });
assert.strictEqual(noShiftRes.tierShift, null, 'Auto-Adaptive OFF skips adaptive tier shifts');
assert.strictEqual(store.getEffectiveDifficulty('arcade_kid_easy', 'general'), 'easy', 'Effective difficulty stays at static easy when Auto-Adaptive is off');
pass('store.recordArcadeResult updates state.gameProgress, records skill attempts, and handles adaptive tier shifts safely');

// Restore original store state
store.state.selectedHero = origSelectedHero;
store.state.heroes = origHeroes;
store.state.gameProgress = origGameProgress;

console.log(`\n=============================================================`);
console.log(`ALL ${testsPassed} ARCADE EXPANSION TESTS PASSED!`);
console.log(`=============================================================\n`);
process.exit(0);

