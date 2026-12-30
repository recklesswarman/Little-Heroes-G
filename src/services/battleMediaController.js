import { Sound } from '../audio/sfx.js';
import { ignoreExpectedError } from './telemetryService.js';
import { renderIconButton } from '../utils/icon.js';
import { STARTER_BATTLE_VIDEOS, pickBattleVideoId } from '../data/battleVideos.js';

// The starter brushing songs, used when the battle isn't given the household's
// own list (parentSettings.battleVideos). These are standard YouTube
// embeds, so ads always remain possible -- that's outside what this app can
// control -- but using bare video IDs (no playlist/radio params) at least
// keeps autoplay from wandering into an unrelated "Up Next" video.
export const BATTLE_VIDEO_IDS = STARTER_BATTLE_VIDEOS.map((v) => v.id);
const LAST_VIDEO_KEY = 'littleheroes_last_battle_video';

const SONG_VOLUME_KEY = 'littleheroes_battle_song_volume';

export const BATTLE_VIDEO_DUCK_VOLUME = 25;
export const BATTLE_VIDEO_NORMAL_VOLUME = 100;
// What the mute button goes back to when the slider was all the way down.
export const BATTLE_VIDEO_UNMUTE_VOLUME = 50;
export const YOUTUBE_API_LOAD_TIMEOUT_MS = 4000;

let battleVideoRemainingIds = [...BATTLE_VIDEO_IDS];
let battleVideoCurrentId = null;
let battleVideoPlayer = null;
let isPipMounted = false;
let isPipPlaying = false;
let isPipLocalMuted = false;
let musicEnabled = true;
let isHeld = false;
let isDucked = false;
let songVolume = readSongVolume();
let youtubeApiLoadTimeoutId = null;
let youtubeApiLoadAttemptId = 0;
let activeFallbackCallback = null;
let onSongChange = null;
let lastAutoResumeAttemptAt = 0;
const AUTO_RESUME_COOLDOWN_MS = 4000;

// How loud the song is, from 0 to 100. Remembered on this device.
function readSongVolume() {
  try {
    const saved = globalThis.localStorage?.getItem(SONG_VOLUME_KEY);
    const volume = saved ? Number(saved) : NaN;
    return volume >= 0 && volume <= 100 ? Math.round(volume) : BATTLE_VIDEO_NORMAL_VOLUME;
  } catch (err) {
    ignoreExpectedError('battleMediaController.readSongVolume', err);
    return BATTLE_VIDEO_NORMAL_VOLUME;
  }
}

function getYtPlayingState() {
  return (typeof window !== 'undefined' && window.YT?.PlayerState?.PLAYING) ?? 1;
}

function getYtPausedState() {
  return (typeof window !== 'undefined' && window.YT?.PlayerState?.PAUSED) ?? 2;
}


function isKnownOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function clearYouTubeApiLoadTimeout() {
  if (youtubeApiLoadTimeoutId) {
    clearTimeout(youtubeApiLoadTimeoutId);
    youtubeApiLoadTimeoutId = null;
  }
}

// Random, but not the song this device played last time (when there is another).
function pickNextBattleVideoId() {
  let lastId = null;
  try { lastId = localStorage.getItem(LAST_VIDEO_KEY); } catch (err) { ignoreExpectedError('battleMediaController.readLastVideo', err); }
  const id = pickBattleVideoId(battleVideoRemainingIds, lastId);
  try { if (id) localStorage.setItem(LAST_VIDEO_KEY, id); } catch (err) { ignoreExpectedError('battleMediaController.saveLastVideo', err); }
  return id;
}

const YT_ENDED = 0;

function isPipEffectivelyMuted() {
  return Boolean(Sound?.isMuted?.() || isPipLocalMuted || songVolume === 0);
}

function syncBattleVideoIframeA11y() {
  if (typeof document === 'undefined') return;
  let iframe;
  try {
    iframe = typeof battleVideoPlayer?.getIframe === 'function' ? battleVideoPlayer.getIframe() : null;
  } catch {
    iframe = null;
  }
  if (!iframe) {
    const root = document.getElementById('battle-video-pip-root');
    iframe = root?.querySelector?.('iframe') || null;
  }
  if (iframe && typeof iframe.setAttribute === 'function') {
    iframe.setAttribute('tabindex', '-1');
    iframe.setAttribute('title', 'Battle song video');
  }
}

function syncMuteButtonUi() {
  if (typeof document === 'undefined') return;
  const muted = isPipEffectivelyMuted();
  const muteBtn = document.getElementById('battle-video-mute-btn');
  if (muteBtn && typeof muteBtn.setAttribute === 'function') {
    muteBtn.setAttribute('aria-pressed', String(muted));
    muteBtn.setAttribute('aria-label', muted ? 'Unmute battle song video' : 'Mute battle song video');
    muteBtn.title = muted ? 'Unmute video' : 'Mute video';
  }
  const muteIcon = document.getElementById('battle-video-mute-icon');
  if (muteIcon) {
    muteIcon.textContent = muted ? 'volume_off' : 'volume_up';
  }
}

function applyPipMuteState(player = battleVideoPlayer) {
  try {
    if (isPipEffectivelyMuted()) {
      player?.mute?.();
    } else {
      player?.unMute?.();
      player?.setVolume?.(isDucked ? Math.min(songVolume, BATTLE_VIDEO_DUCK_VOLUME) : songVolume);
    }
  } catch (err) {
    ignoreExpectedError('battleMediaController.applyPipMuteState', err);
  }
  syncMuteButtonUi();
}

function setVolume(volume) {
  songVolume = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
  if (songVolume > 0) isPipLocalMuted = false;
  try {
    globalThis.localStorage?.setItem(SONG_VOLUME_KEY, String(songVolume));
  } catch (err) {
    ignoreExpectedError('battleMediaController.saveSongVolume', err);
  }
  applyPipMuteState();
  onSongChange?.();
}

function setMuted(muted) {
  if (!muted && songVolume === 0) {
    setVolume(BATTLE_VIDEO_UNMUTE_VOLUME);
    return;
  }
  isPipLocalMuted = Boolean(muted);
  applyPipMuteState();
  onSongChange?.();
}

function setPlaying(playing) {
  isPipPlaying = playing;
  onSongChange?.();
}

function destroyBattleVideoPipDomAndPlayer() {
  clearYouTubeApiLoadTimeout();
  try {
    battleVideoPlayer?.stopVideo?.();
  } catch (err) {
    ignoreExpectedError('battleMediaController.stopVideo', err);
  }
  try {
    battleVideoPlayer?.destroy?.();
  } catch (err) {
    ignoreExpectedError('battleMediaController.destroyPlayer', err);
  }
  battleVideoPlayer = null;
  battleVideoCurrentId = null;
  isPipMounted = false;
  isPipPlaying = false;
  isPipLocalMuted = false;
  isHeld = false;
  isDucked = false;
  if (typeof document !== 'undefined') {
    const root = document.getElementById('battle-video-pip-root');
    if (root && typeof root.remove === 'function') root.remove();
  }
}

// No song this time (offline, blocked, none of the videos work): the battle goes on
// with its own beat.
function giveUpOnSong() {
  const onFallback = activeFallbackCallback;
  activeFallbackCallback = null;
  destroyBattleVideoPipDomAndPlayer();
  onFallback?.();
  onSongChange?.();
}

function ensureYouTubeApiLoaded(onReady, onFail) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.YT && typeof window.YT.Player === 'function') {
    onReady();
    return;
  }

  const attemptId = ++youtubeApiLoadAttemptId;
  let settled = false;
  clearYouTubeApiLoadTimeout();

  const succeed = () => {
    if (settled || attemptId !== youtubeApiLoadAttemptId) return;
    settled = true;
    clearYouTubeApiLoadTimeout();
    onReady();
  };

  const fail = () => {
    if (settled || attemptId !== youtubeApiLoadAttemptId) return;
    settled = true;
    clearYouTubeApiLoadTimeout();
    if (typeof onFail === 'function') onFail();
  };

  youtubeApiLoadTimeoutId = setTimeout(fail, YOUTUBE_API_LOAD_TIMEOUT_MS);

  // Chain a callback someone else installed, but not our own wrapper from an
  // earlier battle (that attempt is stale anyway), so repeated offline launches
  // don't grow an ever-longer chain of closures.
  const previousCallback = window.onYouTubeIframeAPIReady;
  const foreignCallback = typeof previousCallback === 'function'
    ? (previousCallback._lhBattleMedia ? previousCallback._lhForeign || null : previousCallback)
    : null;
  const readyWrapper = () => {
    if (foreignCallback) {
      try { foreignCallback(); } catch (err) { ignoreExpectedError('battleMediaController.foreignReadyCallback', err); }
    }
    succeed();
  };
  readyWrapper._lhBattleMedia = true;
  readyWrapper._lhForeign = foreignCallback;
  window.onYouTubeIframeAPIReady = readyWrapper;

  const existingScript = document.getElementById('youtube-iframe-api-script');
  if (!existingScript && document.head && typeof document.head.appendChild === 'function') {
    const script = document.createElement('script');
    script.id = 'youtube-iframe-api-script';
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      if (typeof script.remove === 'function') script.remove();
      fail();
    };
    script.onerror._lhBattleMedia = true;
    document.head.appendChild(script);
  } else if (existingScript) {
    const prevOnError = existingScript.onerror;
    const foreignOnError = typeof prevOnError === 'function'
      ? (prevOnError._lhBattleMedia ? prevOnError._lhForeign || null : prevOnError)
      : null;
    const errorWrapper = (err) => {
      if (foreignOnError) {
        try { foreignOnError(err); } catch (cbErr) { ignoreExpectedError('battleMediaController.foreignErrorCallback', cbErr); }
      }
      if (typeof existingScript.remove === 'function') existingScript.remove();
      fail();
    };
    errorWrapper._lhBattleMedia = true;
    errorWrapper._lhForeign = foreignOnError;
    existingScript.onerror = errorWrapper;
  }
}

function createBattleVideoPlayer() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (!isPipMounted) return;
  if (!window.YT || typeof window.YT.Player !== 'function' || !battleVideoCurrentId) return;
  if (!document.getElementById('battle-video-pip-player')) return;
  const attemptId = youtubeApiLoadAttemptId;
  const isCurrent = () => isPipMounted && attemptId === youtubeApiLoadAttemptId;
  try {
    battleVideoPlayer?.destroy?.();
  } catch (err) {
    ignoreExpectedError('battleMediaController.destroyPreviousPlayer', err);
  }
  try {
    battleVideoPlayer = new window.YT.Player('battle-video-pip-player', {
      videoId: battleVideoCurrentId,
      playerVars: {
        autoplay: musicEnabled && !isHeld ? 1 : 0,
        mute: isPipEffectivelyMuted() ? 1 : 0,
        controls: 0,
        playsinline: 1,
        modestbranding: 1,
        rel: 0,
        cc_load_policy: 1,
        cc_lang_pref: 'en'
      },
      events: {
        onReady: (event) => {
          if (!isCurrent()) return;
          syncBattleVideoIframeA11y();
          applyPipMuteState(event?.target || battleVideoPlayer);
        },
        onError: () => {
          if (isCurrent()) retryBattleVideoWithNextId();
        },
        onStateChange: (event) => {
          if (!isCurrent()) return;
          const isPlaying = event?.data === getYtPlayingState();
          setPlaying(isPlaying);
          if (event?.data === YT_ENDED && !isHeld && musicEnabled) {
            playAnotherSong();
          } else if (isPlaying && (isHeld || !musicEnabled)) {
            pauseVideo();
          } else if (event?.data === getYtPausedState() && !isHeld && musicEnabled) {
            // The kid never paused it: some mobile browsers hand the audio session to
            // the mic/camera the moment the battle's sensors come online and pause
            // other playback as a side effect. Try once to take it straight back.
            const now = Date.now();
            if (now - lastAutoResumeAttemptAt > AUTO_RESUME_COOLDOWN_MS) {
              lastAutoResumeAttemptAt = now;
              playVideo();
            }
          }
        }
      }
    });
    syncBattleVideoIframeA11y();
  } catch {
    retryBattleVideoWithNextId();
  }
}

// Skip failed IDs just for the rest of THIS battle launch rather than mutating
// the shared default list.
function retryBattleVideoWithNextId() {
  battleVideoRemainingIds = battleVideoRemainingIds.filter(id => id !== battleVideoCurrentId);
  if (!battleVideoRemainingIds.length) {
    giveUpOnSong();
    return;
  }
  battleVideoCurrentId = pickNextBattleVideoId();
  createBattleVideoPlayer();
}

// The song was shorter than the brushing: go on with another one from the list.
function playAnotherSong() {
  battleVideoCurrentId = pickNextBattleVideoId();
  try {
    battleVideoPlayer?.loadVideoById?.(battleVideoCurrentId);
  } catch (err) {
    ignoreExpectedError('battleMediaController.playAnotherSong', err);
  }
}

function playVideo() {
  try { battleVideoPlayer?.playVideo?.(); } catch (err) { ignoreExpectedError('battleMediaController.playVideo', err); }
}

function pauseVideo() {
  try { battleVideoPlayer?.pauseVideo?.(); } catch (err) { ignoreExpectedError('battleMediaController.pauseVideo', err); }
}

// Lives as a direct child of <body>, outside #app, because every view
// re-render in this codebase is a full app.innerHTML replace with no DOM
// diffing (see main.js) -- a YouTube iframe mounted inside that template
// would get torn down (and the song would stop) the instant anything
// triggers a re-render, including startBattle() itself. A body-level node
// survives every one of those replaces untouched. BattleView moves it with the
// battle's picture (placeSongVideo).
function ensureBattleVideoPipRoot() {
  if (typeof document === 'undefined' || !document.body) return null;
  let root = document.getElementById('battle-video-pip-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'battle-video-pip-root';
    root.className = 'fixed z-30 w-28 h-20 sm:w-44 sm:h-28 rounded-xl overflow-hidden border-2 border-cyan-400/80 shadow-[0_0_16px_rgba(6,182,212,0.55)] bg-slate-950 pointer-events-none';
    root.style.right = '8px';
    root.style.top = '160px';
    document.body.appendChild(root);
  }
  return root;
}

// Turn the song down while Rex or a villain speaks (the battle's
// 'battle-hype-start'/'-end' events) so the line is heard instead of buried
// under, or talking over, the music. A no-op whenever no PiP song is playing
// or the PiP is currently muted.
function duckBattleVideoForHype() {
  isDucked = true;
  if (!isPipEffectivelyMuted()) applyPipMuteState();
}

function restoreBattleVideoVolume() {
  isDucked = false;
  if (!isPipEffectivelyMuted()) applyPipMuteState();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  if (window._lhBattleMediaHypeStartHandler && typeof window.removeEventListener === 'function') {
    window.removeEventListener('battle-hype-start', window._lhBattleMediaHypeStartHandler);
  }
  if (window._lhBattleMediaHypeEndHandler && typeof window.removeEventListener === 'function') {
    window.removeEventListener('battle-hype-end', window._lhBattleMediaHypeEndHandler);
  }
  if (window._lhBattleMediaMuteChangedHandler && typeof window.removeEventListener === 'function') {
    window.removeEventListener('sound-mute-changed', window._lhBattleMediaMuteChangedHandler);
  }
  window._lhBattleMediaHypeStartHandler = duckBattleVideoForHype;
  window._lhBattleMediaHypeEndHandler = restoreBattleVideoVolume;
  window._lhBattleMediaMuteChangedHandler = () => applyPipMuteState();
  window.addEventListener('battle-hype-start', window._lhBattleMediaHypeStartHandler);
  window.addEventListener('battle-hype-end', window._lhBattleMediaHypeEndHandler);
  window.addEventListener('sound-mute-changed', window._lhBattleMediaMuteChangedHandler);
}

export const battleMediaController = {
  /**
   * Shows the song video and starts it.
   * @param {object} options
   * @param {() => void} [options.onPosition] called once the video's box is on the page
   * @param {() => void} [options.onFallback] called when there is no song to play
   * @param {() => void} [options.onChange] called when the song starts, stops, or is muted
   * @param {string[]} [options.videoIds]
   */
  mountPip({ onPosition, onFallback, onChange, videoIds = BATTLE_VIDEO_IDS } = {}) {
    activeFallbackCallback = typeof onFallback === 'function' ? onFallback : null;
    onSongChange = typeof onChange === 'function' ? onChange : null;
    // Offline: the YouTube song can't load (it is never cached by the service worker).
    if (isKnownOffline() || !videoIds.length) {
      giveUpOnSong();
      return;
    }
    const root = ensureBattleVideoPipRoot();
    if (!root) return;
    isPipMounted = true;
    isPipPlaying = false;
    isPipLocalMuted = false;
    isHeld = false;
    battleVideoRemainingIds = [...videoIds];
    battleVideoCurrentId = pickNextBattleVideoId();

    const muted = isPipEffectivelyMuted();
    // The mute button is a sibling of #battle-video-pip-player, since YT.Player
    // replaces its target.
    root.innerHTML = `
      <div id="battle-video-pip-player" class="w-full h-full pointer-events-none"></div>
      ${renderIconButton({
        icon: muted ? 'volume_off' : 'volume_up',
        label: muted ? 'Unmute battle song video' : 'Mute battle song video',
        id: 'battle-video-mute-btn',
        title: muted ? 'Unmute video' : 'Mute video',
        className: 'touch-target-min absolute bottom-1 left-1 w-9 h-9 rounded-full bg-slate-900/90 text-white flex items-center justify-center pointer-events-auto cursor-pointer',
        attrs: { 'aria-pressed': String(muted) },
        iconOptions: { id: 'battle-video-mute-icon', className: 'text-xl leading-none' }
      })}
    `;
    document.getElementById('battle-video-mute-btn')?.addEventListener?.('click', () => {
      Sound.click();
      setMuted(songVolume > 0 && !isPipLocalMuted);
    });
    onPosition?.();
    ensureYouTubeApiLoaded(createBattleVideoPlayer, giveUpOnSong);
  },

  /** The kid's own on/off choice; it stays for the next battles too. */
  toggleMusic() {
    musicEnabled = !musicEnabled;
    // Called straight from the tap, so playVideo() runs inside the user gesture and is
    // allowed to start sound even where autoplay was blocked.
    if (musicEnabled) playVideo();
    else pauseVideo();
    return musicEnabled;
  },

  /** Stop the song while the battle is paused, and carry on after it. */
  hold(held) {
    isHeld = Boolean(held);
    if (isHeld) pauseVideo();
    else if (musicEnabled) playVideo();
  },

  setMuted,

  /** How loud the song is, from 0 to 100; it stays for the next battles too. */
  setVolume,

  getVolume() {
    return songVolume;
  },

  isMuted: isPipEffectivelyMuted,

  isMusicEnabled() {
    return musicEnabled;
  },

  isPipMounted() {
    return isPipMounted;
  },

  isPipPlaying() {
    return isPipPlaying;
  },

  teardown() {
    youtubeApiLoadAttemptId++;
    activeFallbackCallback = null;
    onSongChange = null;
    destroyBattleVideoPipDomAndPlayer();
  },

  _resetForTest() {
    this.teardown();
    musicEnabled = true;
    songVolume = readSongVolume();
  }
};
