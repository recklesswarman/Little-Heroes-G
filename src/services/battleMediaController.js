import { Sound } from '../audio/sfx.js';
import { ignoreExpectedError } from './telemetryService.js';
import { renderIcon } from '../utils/icon.js';

// Curated kid-brushing songs from other channels. These are standard YouTube
// embeds, so ads always remain possible -- that's outside what this app can
// control -- but using bare video IDs (no playlist/radio params) at least
// keeps autoplay from wandering into an unrelated "Up Next" video.
export const BATTLE_VIDEO_IDS = ['gdcn9KbNTQY', 'wCio_xVlgQ0', '3X4Udn7lbuY', 'Ek7SaRfqvB4'];

export const BATTLE_VIDEO_DUCK_VOLUME = 25;
export const BATTLE_VIDEO_NORMAL_VOLUME = 100;
export const YOUTUBE_API_LOAD_TIMEOUT_MS = 4000;

let battleVideoRemainingIds = [...BATTLE_VIDEO_IDS];
let battleVideoCurrentId = null;
let battleVideoPlayer = null;
let isPipMounted = false;
let isPipPlaying = false;
let musicEnabled = true;
let userPausedPip = false;
let isBattleActive = false;
let youtubeApiLoadTimeoutId = null;
let youtubeApiLoadAttemptId = 0;
let activeFallbackCallback = null;

function getYtPlayingState() {
  return (typeof window !== 'undefined' && window.YT?.PlayerState?.PLAYING) ?? 1;
}

function getYtPausedState() {
  return (typeof window !== 'undefined' && window.YT?.PlayerState?.PAUSED) ?? 2;
}

function getYtEndedState() {
  return (typeof window !== 'undefined' && window.YT?.PlayerState?.ENDED) ?? 0;
}

// The procedural rhythm stands in whenever the battle is on, music is wanted and
// the PiP song isn't actually playing (still loading, autoplay blocked, offline,
// or finished). The PiP's PLAYING event stops it again, so the two never overlap.
function startStandInRhythmIfWanted() {
  if (isBattleActive && musicEnabled && !userPausedPip && !isPipPlaying) {
    Sound.startBattleRhythm();
  }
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

function pickBattleVideoId() {
  const pool = battleVideoRemainingIds.length ? battleVideoRemainingIds : BATTLE_VIDEO_IDS;
  return pool[Math.floor(Math.random() * pool.length)];
}

function syncPipToggleIcon(playing) {
  if (typeof document === 'undefined') return;
  const icon = document.getElementById('battle-video-pip-toggle-icon');
  if (icon) icon.textContent = playing ? 'pause' : 'play_arrow';
  const btn = document.getElementById('battle-video-pip-toggle');
  if (btn && typeof btn.setAttribute === 'function') {
    btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
    btn.setAttribute('aria-label', playing ? 'Pause battle song' : 'Play battle song');
  }
}

function syncRhythmToggleIcon() {
  if (typeof document === 'undefined') return;
  const rhythmBtn = document.getElementById('rhythm-toggle-btn');
  if (!rhythmBtn) return;
  const icon = rhythmBtn.querySelector ? rhythmBtn.querySelector('span') : null;
  if (icon) icon.textContent = musicEnabled ? 'music_note' : 'music_off';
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
  if (typeof document !== 'undefined') {
    const root = document.getElementById('battle-video-pip-root');
    if (root && typeof root.remove === 'function') root.remove();
  }
}

function fallbackToProceduralRhythm() {
  const onFallback = activeFallbackCallback;
  activeFallbackCallback = null;
  destroyBattleVideoPipDomAndPlayer();
  if (typeof onFallback === 'function') {
    onFallback();
  }
  if (musicEnabled && !userPausedPip && isBattleActive) {
    Sound.startBattleRhythm();
  } else {
    Sound.stopBattleRhythm();
  }
  syncRhythmToggleIcon();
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
  const target = document.getElementById('battle-video-pip-player');
  if (!target) return;
  const attemptId = youtubeApiLoadAttemptId;
  try {
    battleVideoPlayer?.destroy?.();
  } catch (err) {
    ignoreExpectedError('battleMediaController.destroyPreviousPlayer', err);
  }
  try {
    battleVideoPlayer = new window.YT.Player('battle-video-pip-player', {
      videoId: battleVideoCurrentId,
      playerVars: {
        autoplay: musicEnabled && !userPausedPip ? 1 : 0,
        mute: 0,
        controls: 0,
        playsinline: 1,
        modestbranding: 1,
        rel: 0
      },
      events: {
        onError: () => {
          if (!isPipMounted || attemptId !== youtubeApiLoadAttemptId) return;
          retryBattleVideoWithNextId();
        },
        onStateChange: (event) => {
          if (!isPipMounted || attemptId !== youtubeApiLoadAttemptId) return;
          const playingState = getYtPlayingState();
          const pausedState = getYtPausedState();
          if (event?.data === playingState) {
            isPipPlaying = true;
            musicEnabled = true;
            userPausedPip = false;
            Sound.stopBattleRhythm();
            syncPipToggleIcon(true);
            syncRhythmToggleIcon();
          } else if (event?.data === pausedState) {
            isPipPlaying = false;
            // Keep music quiet when the PiP is paused -- never start procedural rhythm underneath.
            Sound.stopBattleRhythm();
            syncPipToggleIcon(false);
            if (userPausedPip) {
              musicEnabled = false;
              syncRhythmToggleIcon();
            }
          } else if (event?.data === getYtEndedState()) {
            // The song finished before the battle did: keep the beat going.
            isPipPlaying = false;
            syncPipToggleIcon(false);
            startStandInRhythmIfWanted();
          } else {
            isPipPlaying = false;
            syncPipToggleIcon(false);
          }
        }
      }
    });
  } catch {
    retryBattleVideoWithNextId();
  }
}

// Skip failed IDs just for the rest of THIS battle launch rather than mutating
// the shared default list. Once all IDs are exhausted, tear down the dead PiP
// and fall back to procedural rhythm music if music is enabled.
function retryBattleVideoWithNextId() {
  battleVideoRemainingIds = battleVideoRemainingIds.filter(id => id !== battleVideoCurrentId);
  if (!battleVideoRemainingIds.length) {
    fallbackToProceduralRhythm();
    return;
  }
  battleVideoCurrentId = pickBattleVideoId();
  createBattleVideoPlayer();
}

// Lives as a direct child of <body>, outside #app, because every view
// re-render in this codebase is a full app.innerHTML replace with no DOM
// diffing (see main.js) -- a YouTube iframe mounted inside that template
// would get torn down (and the song would stop) the instant anything
// triggers a re-render, including startBattle() itself. A body-level node
// survives every one of those replaces untouched. syncCanvasHudInset()
// repositions it every render to track the actual HUD height so it never
// sits under the boss HP card.
function ensureBattleVideoPipRoot() {
  if (typeof document === 'undefined' || !document.body) return null;
  let root = document.getElementById('battle-video-pip-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'battle-video-pip-root';
    root.className = 'fixed z-30 w-28 h-20 sm:w-32 sm:h-24 rounded-xl overflow-hidden border-2 border-cyan-400/80 shadow-[0_0_16px_rgba(6,182,212,0.55)] bg-slate-950 pointer-events-none';
    root.style.right = '8px';
    root.style.top = '160px';
    document.body.appendChild(root);
  }
  return root;
}

// Browsers can -- and kids-mode WebViews often do -- block autoplay-with-sound
// even on a battle launch that starts from a real tap, so the PiP always
// needs a way to start/stop it by hand, not just rely on autoplay succeeding.
function togglePipPlayback() {
  if (!isPipMounted) return;
  const playingState = getYtPlayingState();
  const currentlyPlaying = Boolean(
    isPipPlaying ||
    (battleVideoPlayer && typeof battleVideoPlayer.getPlayerState === 'function' && battleVideoPlayer.getPlayerState() === playingState)
  );
  if (currentlyPlaying) {
    userPausedPip = true;
    musicEnabled = false;
    isPipPlaying = false;
    Sound.stopBattleRhythm();
    try { battleVideoPlayer?.pauseVideo?.(); } catch (err) { ignoreExpectedError('battleMediaController.pauseVideo', err); }
    syncPipToggleIcon(false);
    syncRhythmToggleIcon();
  } else {
    userPausedPip = false;
    musicEnabled = true;
    // The YouTube player isn't created yet (its script is still loading): keep
    // the stand-in rhythm rather than going silent behind a "pause" icon.
    if (!battleVideoPlayer || typeof battleVideoPlayer.playVideo !== 'function') {
      startStandInRhythmIfWanted();
      syncRhythmToggleIcon();
      return;
    }
    Sound.stopBattleRhythm();
    // Called straight from the tap, so playVideo() runs inside the user gesture
    // and is allowed to start sound even where autoplay was blocked.
    try { battleVideoPlayer.playVideo(); } catch (err) { ignoreExpectedError('battleMediaController.playVideo', err); }
    syncPipToggleIcon(true);
    syncRhythmToggleIcon();
  }
}

// Duck the PiP song's volume while a hype line speaks (announcerService.js's
// 'battle-hype-start'/'-end' events) so the line is heard instead of buried
// under, or talking over, the music. A no-op whenever no PiP song is playing.
function duckBattleVideoForHype() {
  try { battleVideoPlayer?.setVolume?.(BATTLE_VIDEO_DUCK_VOLUME); } catch (err) { ignoreExpectedError('battleMediaController.duckVolume', err); }
}

function restoreBattleVideoVolume() {
  try { battleVideoPlayer?.setVolume?.(BATTLE_VIDEO_NORMAL_VOLUME); } catch (err) { ignoreExpectedError('battleMediaController.restoreVolume', err); }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  if (window._lhBattleMediaHypeStartHandler && typeof window.removeEventListener === 'function') {
    window.removeEventListener('battle-hype-start', window._lhBattleMediaHypeStartHandler);
  }
  if (window._lhBattleMediaHypeEndHandler && typeof window.removeEventListener === 'function') {
    window.removeEventListener('battle-hype-end', window._lhBattleMediaHypeEndHandler);
  }
  window._lhBattleMediaHypeStartHandler = duckBattleVideoForHype;
  window._lhBattleMediaHypeEndHandler = restoreBattleVideoVolume;
  window.addEventListener('battle-hype-start', window._lhBattleMediaHypeStartHandler);
  window.addEventListener('battle-hype-end', window._lhBattleMediaHypeEndHandler);
}

export const battleMediaController = {
  mountPip({ onPosition, onFallback } = {}) {
    activeFallbackCallback = typeof onFallback === 'function' ? onFallback : null;
    // Offline: the YouTube song can't load (it is never cached by the service
    // worker), so skip the PiP and go straight to the built-in rhythm.
    if (isKnownOffline()) {
      fallbackToProceduralRhythm();
      return;
    }
    const root = ensureBattleVideoPipRoot();
    if (!root) return;
    isPipMounted = true;
    isPipPlaying = false;
    userPausedPip = !musicEnabled;
    battleVideoRemainingIds = [...BATTLE_VIDEO_IDS];
    battleVideoCurrentId = pickBattleVideoId();

    // The toggle button is a sibling of the player div, not a child of it --
    // YT.Player replaces its target element outright when the iframe mounts,
    // so anything nested inside #battle-video-pip-player would be destroyed
    // along with it.
    root.innerHTML = `
      <div id="battle-video-pip-player" class="w-full h-full pointer-events-none"></div>
      <button id="battle-video-pip-toggle" type="button" aria-label="Play or pause the battle song" aria-pressed="false" class="absolute bottom-1 right-1 min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 hover:bg-slate-800 border-2 border-cyan-400/80 text-amber-300 shadow-[0_0_10px_rgba(6,182,212,0.4)] flex items-center justify-center pointer-events-auto cursor-pointer active:scale-95 transition-all">
        ${renderIcon('play_arrow', { id: 'battle-video-pip-toggle-icon', className: 'text-xl text-amber-300', filled: true })}
      </button>
    `;
    const toggleBtn = document.getElementById('battle-video-pip-toggle');
    if (toggleBtn) {
      if (typeof toggleBtn.addEventListener === 'function') {
        toggleBtn.addEventListener('click', togglePipPlayback);
      } else {
        toggleBtn.onclick = togglePipPlayback;
      }
    }

    if (typeof onPosition === 'function') {
      onPosition();
    }

    ensureYouTubeApiLoaded(createBattleVideoPlayer, fallbackToProceduralRhythm);
  },

  onBattleStart() {
    isBattleActive = true;
    // Music starts with the battle (from the kid's tap) instead of waiting for
    // the YouTube song, which may load slowly, be blocked from autoplaying with
    // sound, or never load offline. The rhythm stands in only until the PiP
    // reports PLAYING (which stops it), so the two never play together; a
    // paused/muted kid gets silence.
    if (isPipPlaying || userPausedPip || !musicEnabled) {
      Sound.stopBattleRhythm();
    } else {
      Sound.startBattleRhythm();
    }
    syncRhythmToggleIcon();
  },

  toggleMusic() {
    musicEnabled = !musicEnabled;
    if (musicEnabled) {
      userPausedPip = false;
      if (isPipMounted && battleVideoPlayer && typeof battleVideoPlayer.playVideo === 'function') {
        Sound.stopBattleRhythm();
        try { battleVideoPlayer.playVideo(); } catch (err) { ignoreExpectedError('battleMediaController.togglePlayVideo', err); }
        syncPipToggleIcon(true);
      } else {
        // No PiP, or its player isn't created yet: the rhythm plays (and the
        // PiP's PLAYING event takes over from it if the song starts later).
        Sound.startBattleRhythm();
      }
    } else {
      userPausedPip = true;
      isPipPlaying = false;
      Sound.stopBattleRhythm();
      if (isPipMounted) {
        try { battleVideoPlayer?.pauseVideo?.(); } catch (err) { ignoreExpectedError('battleMediaController.togglePauseVideo', err); }
        syncPipToggleIcon(false);
      }
    }
    syncRhythmToggleIcon();
    return musicEnabled;
  },

  togglePipPlayback,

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
    isBattleActive = false;
    destroyBattleVideoPipDomAndPlayer();
    Sound.stopBattleRhythm();
  },

  _resetForTest() {
    youtubeApiLoadAttemptId++;
    activeFallbackCallback = null;
    isBattleActive = false;
    musicEnabled = true;
    userPausedPip = false;
    destroyBattleVideoPipDomAndPlayer();
    Sound.stopBattleRhythm();
  }
};
