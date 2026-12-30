// The brushing song video: which song plays, pausing, muting, turning down for voices,
// and carrying on without it.
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const listeners = new Map();
window.addEventListener = (type, fn) => listeners.set(type, [...(listeners.get(type) || []), fn]);
window.removeEventListener = (type, fn) => listeners.set(type, (listeners.get(type) || []).filter((f) => f !== fn));
window.dispatchEvent = (event) => {
  (listeners.get(event.type) || []).forEach((fn) => fn(event));
  return true;
};
const scripts = [];
document.head = { appendChild: (el) => (scripts.push(el), el) };

const {
  battleMediaController: song,
  BATTLE_VIDEO_DUCK_VOLUME,
  BATTLE_VIDEO_IDS,
  BATTLE_VIDEO_NORMAL_VOLUME,
  YOUTUBE_API_LOAD_TIMEOUT_MS
} = await import('../src/services/battleMediaController.js');
const { Sound } = await import('../src/audio/sfx.js');

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n${err.stack}`);
  } finally {
    localStorage.removeItem('littleheroes_battle_song_volume');
    song._resetForTest();
    delete window.YT;
    scripts.length = 0;
  }
}
const box = () => document.getElementById('battle-video-pip-root');

// A stand-in for YouTube's player.
let players = [];
function useYouTube({ autoplay = true } = {}) {
  players = [];
  window.YT = {
    PlayerState: { PLAYING: 1, PAUSED: 2, ENDED: 0 },
    Player: class {
      constructor(id, options) {
        this.options = options;
        this.videos = [options.videoId];
        this.calls = [];
        players.push(this);
        options.events.onReady({ target: this });
        if (autoplay && options.playerVars.autoplay) this.say(1);
      }
      say(data) {
        this.options.events.onStateChange({ data });
      }
      playVideo() {
        this.calls.push('play');
        this.say(1);
      }
      pauseVideo() {
        this.calls.push('pause');
        this.say(2);
      }
      loadVideoById(id) {
        this.videos.push(id);
        this.say(1);
      }
      setVolume(volume) {
        this.calls.push(volume);
      }
      mute() {
        this.calls.push('mute');
      }
      unMute() {
        this.calls.push('unmute');
      }
      stopVideo() {}
      destroy() {}
    }
  };
}
const player = () => players.at(-1);

test('one song from the list plays, and not the same one twice in a row', () => {
  useYouTube();
  const list = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'];
  let last = null;
  const heard = new Set();
  for (let i = 0; i < 40; i++) {
    song.mountPip({ videoIds: list });
    const id = player().videos[0];
    assert.ok(list.includes(id));
    assert.notEqual(id, last);
    last = id;
    heard.add(id);
    song.teardown();
  }
  assert.equal(heard.size, 3, 'every song gets its turn');
});

test('a list with one song plays that song every time', () => {
  useYouTube();
  for (let i = 0; i < 2; i++) {
    song.mountPip({ videoIds: ['onlyonesong'] });
    assert.equal(player().videos[0], 'onlyonesong');
    song.teardown();
  }
});

test('a song that ends early is followed by another one', () => {
  useYouTube();
  song.mountPip({ videoIds: ['aaaaaaaaaaa', 'bbbbbbbbbbb'] });
  player().say(0);
  assert.equal(player().videos.length, 2);
  assert.notEqual(player().videos[0], player().videos[1]);
  assert.equal(song.isPipPlaying(), true);
});

test('pausing the battle holds the song, and it goes on after', () => {
  useYouTube();
  let changes = 0;
  song.mountPip({ onChange: () => changes++ });
  assert.equal(song.isPipPlaying(), true);
  assert.ok(changes > 0);
  song.hold(true);
  assert.equal(song.isPipPlaying(), false, 'it does not start itself again while held');
  song.hold(false);
  assert.equal(song.isPipPlaying(), true);
});

test('music off stays off for the next battle, until the kid turns it on', () => {
  useYouTube();
  song.mountPip();
  assert.equal(song.toggleMusic(), false);
  assert.equal(song.isPipPlaying(), false);
  song.hold(true);
  song.hold(false);
  assert.equal(song.isPipPlaying(), false);
  song.teardown();
  song.mountPip();
  assert.equal(player().options.playerVars.autoplay, 0);
  assert.equal(song.toggleMusic(), true);
  assert.equal(song.isPipPlaying(), true);
});

test('when the camera starting up pauses the song, it starts again by itself', () => {
  useYouTube();
  song.mountPip();
  player().say(2);
  assert.equal(song.isPipPlaying(), true);
});

test('where the browser blocks autoplay, one tap on Music starts it', () => {
  useYouTube({ autoplay: false });
  song.mountPip();
  assert.equal(song.isPipPlaying(), false);
  song.toggleMusic();
  song.toggleMusic();
  assert.equal(song.isPipPlaying(), true);
});

test('the song turns down while someone talks', () => {
  useYouTube();
  song.mountPip();
  window.dispatchEvent({ type: 'battle-hype-start' });
  assert.equal(player().calls.at(-1), BATTLE_VIDEO_DUCK_VOLUME);
  window.dispatchEvent({ type: 'battle-hype-end' });
  assert.equal(player().calls.at(-1), BATTLE_VIDEO_NORMAL_VOLUME);
  song.setMuted(true);
  const calls = player().calls.length;
  window.dispatchEvent({ type: 'battle-hype-start' });
  assert.equal(player().calls.length, calls, 'a muted song is left alone');
});

test('the slider sets how loud the song is, and it stays for the next battle', () => {
  useYouTube();
  song.mountPip();
  assert.equal(player().calls.at(-1), BATTLE_VIDEO_NORMAL_VOLUME);
  song.setVolume('40');
  assert.equal(player().calls.at(-1), 40);
  window.dispatchEvent({ type: 'battle-hype-start' });
  assert.equal(player().calls.at(-1), BATTLE_VIDEO_DUCK_VOLUME);
  song.setVolume(10);
  assert.equal(player().calls.at(-1), 10, 'a quiet song never gets louder for a voice');
  window.dispatchEvent({ type: 'battle-hype-end' });
  assert.equal(player().calls.at(-1), 10);
  song._resetForTest();
  song.mountPip();
  assert.equal(song.getVolume(), 10);
  assert.equal(player().calls.at(-1), 10);
});

test('all the way down is off; the mute button brings the song back', () => {
  useYouTube();
  let changes = 0;
  song.mountPip({ onChange: () => changes++ });
  const before = changes;
  song.setVolume(0);
  assert.equal(song.isMuted(), true);
  assert.equal(player().calls.at(-1), 'mute');
  assert.equal(changes, before + 1, 'the battle hears about it, so the beat can fill in');
  document.getElementById('battle-video-mute-btn').click();
  assert.equal(song.isMuted(), false);
  assert.equal(song.getVolume(), 50);
  song.setMuted(true);
  song.setVolume(70);
  assert.equal(song.isMuted(), false, 'moving the slider up turns the sound on');
});

test('a saved volume that makes no sense is ignored', () => {
  for (const [saved, volume] of [['loud', 100], ['-5', 100], ['400', 100], ['0', 0], ['35', 35]]) {
    localStorage.setItem('littleheroes_battle_song_volume', saved);
    song._resetForTest();
    assert.equal(song.getVolume(), volume, saved);
  }
});

test('the mute button says what it does, and works before the video is ready', () => {
  song.mountPip();
  const button = document.getElementById('battle-video-mute-btn');
  assert.equal(button.getAttribute('aria-label'), 'Mute battle song video');
  button.click();
  assert.equal(song.isMuted(), true);
  assert.equal(button.getAttribute('aria-label'), 'Unmute battle song video');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  useYouTube();
  window.onYouTubeIframeAPIReady();
  assert.equal(player().options.playerVars.mute, 1);
});

test('the app\'s own sound switch mutes the song too', () => {
  useYouTube();
  const real = Sound.isMuted;
  try {
    Sound.isMuted = () => true;
    song.mountPip();
    assert.equal(player().options.playerVars.mute, 1);
  } finally {
    Sound.isMuted = real;
  }
});

test('a song that can\'t play is skipped; with none left the battle goes on alone', () => {
  useYouTube();
  let without = 0;
  song.mountPip({ onFallback: () => without++ });
  for (let i = 0; i < BATTLE_VIDEO_IDS.length - 1; i++) player().options.events.onError();
  assert.equal(new Set(players.map((p) => p.videos[0])).size, BATTLE_VIDEO_IDS.length, 'each song was tried once');
  assert.equal(without, 0);
  player().options.events.onError();
  assert.equal(without, 1);
  assert.equal(box(), null);
});

test('offline, an empty list, a blocked page and a slow page all go on without the song', () => {
  let without = 0;
  const onFallback = () => without++;
  const online = Object.getOwnPropertyDescriptor(navigator, 'onLine');
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  song.mountPip({ onFallback });
  if (online) Object.defineProperty(navigator, 'onLine', online);
  else delete navigator.onLine;
  assert.equal(without, 1);
  assert.equal(box(), null);

  song.mountPip({ onFallback, videoIds: [] });
  assert.equal(without, 2);

  song.mountPip({ onFallback });
  document.getElementById('youtube-iframe-api-script').onerror();
  assert.equal(without, 3);
  assert.equal(box(), null);

  const real = globalThis.setTimeout;
  let slow = null;
  globalThis.setTimeout = (fn, ms) => (ms === YOUTUBE_API_LOAD_TIMEOUT_MS ? ((slow = fn), 0) : real(fn, ms));
  song.mountPip({ onFallback });
  globalThis.setTimeout = real;
  slow();
  assert.equal(without, 4);
  assert.equal(box(), null);
});

test('a video that loads after the kid left does not start', () => {
  song.mountPip();
  const late = window.onYouTubeIframeAPIReady;
  song.teardown();
  useYouTube();
  late();
  assert.equal(players.length, 0);
});

test('another page\'s YouTube callback is kept, and ours don\'t pile up', () => {
  let theirs = 0;
  window.onYouTubeIframeAPIReady = () => theirs++;
  for (let i = 0; i < 5; i++) {
    song.mountPip();
    song.teardown();
  }
  useYouTube();
  window.onYouTubeIframeAPIReady();
  assert.equal(theirs, 1);
  delete window.onYouTubeIframeAPIReady;
});

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ The brushing song passes.');
process.exit(failed ? 1 : 0);
