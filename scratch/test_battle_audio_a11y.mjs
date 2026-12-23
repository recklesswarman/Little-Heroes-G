// Accessible Battle PiP Controls & Live Captions verification
// Covers WCAG 2.2 SC 1.4.2 (Audio Control), SC 1.2.1 (Audio-only),
// SC 1.2.2 (Captions), and SC 4.1.2 (Name, Role, Value).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

// Ensure window event bus works in mock env so Sound, announcer, battleHypeAudio, and BattleView communicate
const windowListeners = new Map();
window.addEventListener = (type, fn) => {
  if (!windowListeners.has(type)) windowListeners.set(type, []);
  windowListeners.get(type).push(fn);
};
window.removeEventListener = (type, fn) => {
  const list = windowListeners.get(type);
  if (!list) return;
  windowListeners.set(type, list.filter((f) => f !== fn));
};
window.dispatchEvent = (evt) => {
  const list = windowListeners.get(evt?.type) || [];
  for (const fn of [...list]) fn(evt);
  return true;
};

const { Sound } = await import('../src/audio/sfx.js');
const announcer = await import('../src/services/announcerService.js');
const hypeAudio = await import('../src/services/battleHypeAudioService.js');
const BattleView = await import('../src/views/BattleView.js');

console.log('🧪 Running Accessible Battle PiP Controls & Live Captions tests...\n');

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

await test('Sound.toggleMute() and Sound.setMute() broadcast sound-mute-changed with { muted }', () => {
  Sound.setMute(false);
  const events = [];
  const handler = (e) => events.push(e.detail);
  window.addEventListener('sound-mute-changed', handler);
  try {
    const afterToggle = Sound.toggleMute();
    assert.equal(afterToggle, true);
    assert.equal(Sound.isMuted(), true);
    Sound.setMute(false);
    assert.equal(Sound.isMuted(), false);
    assert.deepEqual(events, [{ muted: true }, { muted: false }]);
  } finally {
    window.removeEventListener('sound-mute-changed', handler);
    Sound.setMute(false);
  }
});

await test('battleHypeAudioService gates playHypeAudio() on Sound.isMuted() and stops on sound-mute-changed', async () => {
  Sound.setMute(false);
  hypeAudio._resetHypeAudio();
  let audioConstructed = 0;
  let pausedCount = 0;
  const origAudio = globalThis.Audio;
  const origFetch = globalThis.fetch;
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;
  globalThis.Audio = class MockAudio {
    constructor() {
      audioConstructed += 1;
      this.listeners = {};
    }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    play() { return Promise.resolve(); }
    pause() { pausedCount += 1; }
  };
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    blob: async () => new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' })
  });
  URL.createObjectURL = () => 'blob:hype-a11y-test-1';
  URL.revokeObjectURL = () => {};
  try {
    const fetchImpl = async () => ({
      headers: { get: () => 'application/json' },
      json: async () => ({ status: 'ready', id: 'a'.repeat(24) })
    });
    await hypeAudio.prepareHypeAudio('Boom!', { fetchImpl });

    // While muted, playHypeAudio must return false and construct no Audio
    Sound.setMute(true);
    assert.equal(hypeAudio.playHypeAudio('Boom!'), false);
    assert.equal(audioConstructed, 0);

    // While unmuted, plays audio, and muting via Sound.setMute(true) stops it immediately
    Sound.setMute(false);
    assert.equal(hypeAudio.playHypeAudio('Boom!'), true);
    for (let t = 0; t < 200 && audioConstructed < 1; t++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(audioConstructed, 1);
    Sound.setMute(true);
    assert.equal(pausedCount, 1, 'sound-mute-changed(true) must pause active hype audio');
    Sound.setMute(false);
  } finally {
    globalThis.Audio = origAudio;
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
  }
});

await test('announcerService gates voice on mute, emits battle-hype-start/end even when muted or without speechSynthesis', async () => {
  Sound.setMute(true);
  announcer._resetAnnouncerStateForTest();
  hypeAudio._resetHypeAudio();

  const spoken = [];
  window.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; }
  };
  window.speechSynthesis = {
    speaking: false,
    pending: false,
    getVoices: () => [],
    speak: (u) => spoken.push(u),
    cancel: () => {}
  };

  const started = [];
  const onStart = (e) => started.push(e.detail);
  window.addEventListener('battle-hype-start', onStart);
  try {
    announcer.speakHype('zoneSwitch', 10000);
    assert.equal(spoken.length, 0, 'must not call speechSynthesis.speak when muted');
    assert.equal(started.length, 1, 'must still emit battle-hype-start when muted');
    assert.equal(started[0].muted, true);
    assert.ok(announcer.HYPE_LINES.zoneSwitch.includes(started[0].line));

    // Also works when speechSynthesis is absent and unmuted
    Sound.setMute(false);
    const savedSpeech = window.speechSynthesis;
    window.speechSynthesis = undefined;
    try {
      announcer.speakHype('streak', 20000);
      assert.equal(started.length, 2, 'must emit battle-hype-start even when speechSynthesis is absent');
      assert.equal(started[1].muted, false);
      assert.ok(announcer.HYPE_LINES.streak.includes(started[1].line));
    } finally {
      window.speechSynthesis = savedSpeech;
    }
  } finally {
    window.removeEventListener('battle-hype-start', onStart);
    announcer._resetAnnouncerStateForTest();
    Sound.setMute(false);
  }
});

await test('BattleView renders accessible PiP controls and live caption banner inside #battle-top-hud', () => {
  Sound.setMute(false);
  const html = BattleView.renderBattleView();
  const topHudMatch = html.match(/<section id="battle-top-hud"[\s\S]*?<\/section>/);
  assert.ok(topHudMatch, '#battle-top-hud must exist in BattleView markup');
  const topHudHtml = topHudMatch[0];

  assert.match(topHudHtml, /id="battle-video-pip-controls"[^>]*role="group"/, 'PiP controls group must be inside #battle-top-hud');
  assert.match(topHudHtml, /id="battle-video-pip-toggle"[^>]*aria-pressed="(true|false)"/, '#battle-video-pip-toggle must have aria-pressed');
  assert.match(topHudHtml, /id="battle-video-pip-mute"[^>]*aria-pressed="(true|false)"/, '#battle-video-pip-mute must have aria-pressed');
  assert.match(topHudHtml, /id="battle-video-pip-toggle-icon"[^>]*aria-hidden="true"/, 'toggle icon must have aria-hidden="true"');
  assert.match(topHudHtml, /id="battle-video-pip-mute-icon"[^>]*aria-hidden="true"/, 'mute icon must have aria-hidden="true"');
  assert.doesNotMatch(topHudHtml, /▶️|⏸️/, 'PiP controls must use Material Symbols icons, not raw emoji');
  assert.match(topHudHtml, /id="battle-hype-caption"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"/, '#battle-hype-caption must be a polite status live region');

  // Verify Explorer Color Palette on caption banner (slate, cyan, amber; no pink/purple/fuchsia/violet)
  const captionMatch = topHudHtml.match(/<div id="battle-hype-caption"[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(captionMatch, '#battle-hype-caption block must exist');
  assert.doesNotMatch(captionMatch[0], /\b(pink|purple|fuchsia|violet)-/i, 'caption banner must not use pink or purple tokens');
});

await test('BattleView configures YouTube PiP with cc_load_policy=1, iframe a11y, local mute precedence, and unmuted-only ducking', () => {
  Sound.setMute(false);
  const app = document.createElement('div');
  app.id = 'app';
  document.body.innerHTML = '';
  document.body.appendChild(app);
  app.innerHTML = BattleView.renderBattleView();

  const playerCalls = [];
  let createdIframe = null;
  let lastPlayerConfig = null;
  window.YT = {
    Player: class MockYTPlayer {
      constructor(id, config) {
        lastPlayerConfig = config;
        createdIframe = document.createElement('iframe');
        createdIframe.src = `https://www.youtube.com/embed/${config.videoId}?cc_load_policy=${config.playerVars.cc_load_policy}`;
        const root = document.getElementById('battle-video-pip-root');
        if (root) root.appendChild(createdIframe);
        this.state = 1;
        this.getIframe = () => createdIframe;
        this.getPlayerState = () => this.state;
        this.playVideo = () => { this.state = 1; playerCalls.push('play'); };
        this.pauseVideo = () => { this.state = 2; playerCalls.push('pause'); };
        this.mute = () => { playerCalls.push('mute'); };
        this.unMute = () => { playerCalls.push('unMute'); };
        this.setVolume = (v) => { playerCalls.push(`volume:${v}`); };
        this.destroy = () => { playerCalls.push('destroy'); };
        if (typeof config.events?.onReady === 'function') config.events.onReady({ target: this });
        if (typeof config.events?.onStateChange === 'function') config.events.onStateChange({ data: 1 });
      }
    }
  };

  BattleView.attachBattleListeners();

  // Trigger mount via a direct battle launch path if camera preflight didn't auto-mount
  assert.ok(lastPlayerConfig, 'YT.Player must be created when launching battle in non-camera environment');
  assert.equal(lastPlayerConfig.playerVars.cc_load_policy, 1, 'cc_load_policy must be 1');
  assert.equal(lastPlayerConfig.playerVars.cc_lang_pref, 'en', 'cc_lang_pref must be en');
  assert.equal(lastPlayerConfig.playerVars.mute, 0, 'starts unmuted when global Sound is unmuted');

  const pipRoot = document.getElementById('battle-video-pip-root');
  assert.ok(pipRoot, '#battle-video-pip-root must exist');
  assert.doesNotMatch(pipRoot.innerHTML, /battle-video-pip-toggle/, '#battle-video-pip-root must not contain #battle-video-pip-toggle');
  assert.equal(createdIframe.getAttribute('tabindex'), '-1', 'YouTube iframe must have tabindex="-1"');
  assert.equal(createdIframe.getAttribute('title'), 'Battle song video', 'YouTube iframe must have descriptive title');

  // Verify live caption banner updates and ducks volume when unmuted
  playerCalls.length = 0;
  window.dispatchEvent(new CustomEvent('battle-hype-start', { detail: { line: 'Scrub power!', muted: false } }));
  assert.equal(document.getElementById('battle-hype-caption-text')?.textContent, 'Scrub power!');
  assert.ok(playerCalls.includes('volume:25'), 'unmuted PiP should duck volume on battle-hype-start');

  // Rapid second hype line replaces first cleanly
  window.dispatchEvent(new CustomEvent('battle-hype-start', { detail: { line: 'On fire!', muted: false } }));
  assert.equal(document.getElementById('battle-hype-caption-text')?.textContent, 'On fire!');

  // Local mute button toggles PiP mute and survives global mute -> unmute cycle
  const muteBtn = document.getElementById('battle-video-pip-mute');
  assert.equal(muteBtn.getAttribute('aria-pressed'), 'false');
  playerCalls.length = 0;
  muteBtn.click();
  assert.equal(muteBtn.getAttribute('aria-pressed'), 'true');
  assert.ok(playerCalls.includes('mute'));

  // While muted, battle-hype-start must NOT duck volume
  playerCalls.length = 0;
  window.dispatchEvent(new CustomEvent('battle-hype-start', { detail: { line: 'Direct hit!', muted: false } }));
  assert.ok(!playerCalls.includes('volume:25'), 'muted PiP must not duck volume');

  // Global mute ON then global mute OFF must respect local PiP mute flag
  playerCalls.length = 0;
  Sound.setMute(true);
  Sound.setMute(false);
  assert.equal(muteBtn.getAttribute('aria-pressed'), 'true', 'local PiP mute must remain active after global unmute');
  assert.ok(!playerCalls.includes('unMute'), 'must not unMute PiP when local mute flag is set');

  // Clicking local mute again now unmutes PiP
  playerCalls.length = 0;
  muteBtn.click();
  assert.equal(muteBtn.getAttribute('aria-pressed'), 'false');
  assert.ok(playerCalls.includes('unMute'));

  // Clean up battle timers/PiP
  BattleView.quitBattle();
  Sound.setMute(false);
});

// Optional Playwright live browser verification when Chrome is present
const CHROME_PATH = '/usr/bin/google-chrome';
if (process.env.SKIP_PLAYWRIGHT !== '1' && fs.existsSync(CHROME_PATH)) {
  await test('Playwright browser check: BattleView PiP controls, focus order, cc_load_policy=1, and live captions', async () => {
    const { chromium } = await import('@playwright/test');
    const port = 4189;
    const baseUrl = process.env.TEST_URL || `http://127.0.0.1:${port}`;
    let serverProc = null;

    if (!process.env.TEST_URL) {
      serverProc = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
        stdio: 'ignore',
        detached: false
      });
      // Wait for Vite to listen
      const deadline = Date.now() + 20000;
      let ready = false;
      while (Date.now() < deadline) {
        try {
          const res = await fetch(baseUrl);
          if (res.ok) { ready = true; break; }
        } catch { /* retry */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(ready, `Vite dev server did not start on ${baseUrl}`);
    }

    const browser = await chromium.launch({
      headless: true,
      executablePath: CHROME_PATH,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
      const page = await context.newPage();

      // Stub YouTube iframe API so offline sandbox mounts a real iframe with playerVars reflected in src
      await page.addInitScript(() => {
        window.__YT_CALLS = [];
        window.YT = {
          Player: class StubYTPlayer {
            constructor(elId, config) {
              window.__YT_CONFIG = config;
              const host = document.getElementById(elId);
              const iframe = document.createElement('iframe');
              iframe.className = 'w-full h-full border-0';
              const params = new URLSearchParams(config.playerVars || {}).toString();
              iframe.srcdoc = '<!doctype html><html><body style="margin:0;background:#0f172a;color:#e2e8f0;font-family:sans-serif;display:flex;flex-direction:column;justify-content:flex-end;height:100vh;padding:6px;box-sizing:border-box;"><div style="font-size:10px;background:rgba(2,6,23,0.85);border:1px solid rgba(34,211,238,0.5);border-radius:6px;padding:3px 6px;text-align:center;">♪ Brush up and down! [CC]</div></body></html>';
              iframe.setAttribute('data-yt-src', `https://www.youtube.com/embed/${config.videoId}?${params}`);
              if (host && host.parentElement) {
                host.parentElement.replaceChild(iframe, host);
              }
              this._iframe = iframe;
              this._state = 1;
              this.getIframe = () => this._iframe;
              this.getPlayerState = () => this._state;
              this.playVideo = () => { this._state = 1; window.__YT_CALLS.push('play'); };
              this.pauseVideo = () => { this._state = 2; window.__YT_CALLS.push('pause'); };
              this.mute = () => { window.__YT_CALLS.push('mute'); };
              this.unMute = () => { window.__YT_CALLS.push('unMute'); };
              this.setVolume = (v) => { window.__YT_CALLS.push(`volume:${v}`); };
              this.destroy = () => { window.__YT_CALLS.push('destroy'); };
              setTimeout(() => {
                config.events?.onReady?.({ target: this });
                config.events?.onStateChange?.({ data: 1 });
              }, 30);
            }
          }
        };
      });

      await page.goto(`${baseUrl}/?battleVideoDelay=0#boost`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#battle-top-hud', { timeout: 15000 });
      await page.waitForTimeout(400);

      // If camera preflight primer is visible, click "Play Hero Shield Mode" so active battle & PiP mount
      const shieldBtn = page.getByRole('button', { name: /Play Hero Shield Mode/i });
      if (await shieldBtn.isVisible().catch(() => false)) {
        await shieldBtn.click();
        await page.waitForTimeout(3600);
      }

      // Trigger a live announcer caption so we can verify & screenshot it
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent('battle-hype-start', {
          detail: { line: 'Scrub power! Cavity crusher!', muted: false }
        }));
      });
      await page.waitForTimeout(200);

      // Open the collapsible Battle Options drawer so PiP controls are visible for hit-target & click checks
      const optionsBtn = page.locator('#battle-options-toggle-btn');
      if (await optionsBtn.isVisible().catch(() => false)) {
        await optionsBtn.click();
        await page.waitForTimeout(150);
      }

      const audit = await page.evaluate(() => {
        const hud = document.getElementById('battle-top-hud');
        const controls = document.getElementById('battle-video-pip-controls');
        const toggle = document.getElementById('battle-video-pip-toggle');
        const mute = document.getElementById('battle-video-pip-mute');
        const toggleIcon = document.getElementById('battle-video-pip-toggle-icon');
        const muteIcon = document.getElementById('battle-video-pip-mute-icon');
        const caption = document.getElementById('battle-hype-caption');
        const captionText = document.getElementById('battle-hype-caption-text');
        const pipRoot = document.getElementById('battle-video-pip-root');
        const iframe = pipRoot?.querySelector('iframe') || null;
        const toggleRect = toggle?.getBoundingClientRect();
        const muteRect = mute?.getBoundingClientRect();
        return {
          controlsInHud: Boolean(hud && controls && hud.contains(controls)),
          captionInHud: Boolean(hud && caption && hud.contains(caption)),
          toggleAriaPressed: toggle?.getAttribute('aria-pressed'),
          muteAriaPressed: mute?.getAttribute('aria-pressed'),
          toggleIconHidden: toggleIcon?.getAttribute('aria-hidden'),
          muteIconHidden: muteIcon?.getAttribute('aria-hidden'),
          toggleSize: toggleRect ? { w: Math.round(toggleRect.width), h: Math.round(toggleRect.height) } : null,
          muteSize: muteRect ? { w: Math.round(muteRect.width), h: Math.round(muteRect.height) } : null,
          captionRole: caption?.getAttribute('role'),
          captionAriaLive: caption?.getAttribute('aria-live'),
          captionText: captionText?.textContent,
          iframeTabIndex: iframe?.getAttribute('tabindex'),
          iframeTitle: iframe?.getAttribute('title'),
          iframeSrc: iframe?.getAttribute('data-yt-src') || iframe?.src || '',
          pipHasToggle: Boolean(pipRoot?.querySelector('#battle-video-pip-toggle'))
        };
      });

      assert.equal(audit.controlsInHud, true, 'PiP controls must be inside #battle-top-hud');
      assert.equal(audit.captionInHud, true, 'Live caption banner must be inside #battle-top-hud');
      assert.ok(audit.toggleAriaPressed === 'true' || audit.toggleAriaPressed === 'false');
      assert.ok(audit.muteAriaPressed === 'true' || audit.muteAriaPressed === 'false');
      assert.equal(audit.toggleIconHidden, 'true');
      assert.equal(audit.muteIconHidden, 'true');
      assert.ok(audit.toggleSize && audit.toggleSize.w >= 44 && audit.toggleSize.h >= 44, `toggle hit target >= 44x44, got ${JSON.stringify(audit.toggleSize)}`);
      assert.ok(audit.muteSize && audit.muteSize.w >= 44 && audit.muteSize.h >= 44, `mute hit target >= 44x44, got ${JSON.stringify(audit.muteSize)}`);
      assert.equal(audit.captionRole, 'status');
      assert.equal(audit.captionAriaLive, 'polite');
      assert.equal(audit.captionText, 'Scrub power! Cavity crusher!');
      assert.equal(audit.pipHasToggle, false, '#battle-video-pip-root must not host #battle-video-pip-toggle');
      assert.ok(audit.iframeSrc, 'YouTube PiP iframe must be mounted during active battle');
      assert.equal(audit.iframeTabIndex, '-1');
      assert.equal(audit.iframeTitle, 'Battle song video');
      assert.match(audit.iframeSrc, /cc_load_policy=1/);

      // Capture active-battle verification screenshot for PR before muting
      await page.screenshot({ path: '/tmp/battle-audio-a11y.png', fullPage: false });

      // Click global mute (#header-sound-btn) and confirm #battle-video-pip-mute syncs
      await page.locator('#header-sound-btn').click();
      await page.waitForTimeout(150);
      assert.equal(await page.locator('#battle-video-pip-mute').getAttribute('aria-pressed'), 'true', 'global mute must sync #battle-video-pip-mute to aria-pressed="true"');

      // Unmute globally and verify local mute toggle works independently
      await page.locator('#header-sound-btn').click();
      await page.waitForTimeout(150);
      assert.equal(await page.locator('#battle-video-pip-mute').getAttribute('aria-pressed'), 'false');
      if (await optionsBtn.isVisible().catch(() => false) && !(await page.locator('#battle-video-pip-mute').isVisible().catch(() => false))) {
        await optionsBtn.click();
        await page.waitForTimeout(150);
      }
      await page.locator('#battle-video-pip-mute').click();
      await page.waitForTimeout(100);
      assert.equal(await page.locator('#battle-video-pip-mute').getAttribute('aria-pressed'), 'true', '#battle-video-pip-mute aria-pressed must toggle on click');
    } finally {
      await browser.close();
      if (serverProc) {
        serverProc.kill('SIGTERM');
      }
    }
  });
}

if (failures > 0) {
  console.error(`\n❌ ${failures} Battle Audio A11y check(s) failed`);
  process.exit(1);
}
console.log('\n✅ All Battle Audio A11y checks passed!');
process.exit(0);
