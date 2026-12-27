import { Sound } from '../audio/sfx.js';
import { ignoreExpectedError } from './telemetryService.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { STARTER_BATTLE_VIDEOS, pickBattleVideoId } from '../data/battleVideos.js';

// The starter brushing songs, used when the battle isn't given the household's
// own list (parentSettings.battleVideos). These are standard YouTube
// embeds, so ads always remain possible -- that's outside what this app can
// control -- but using bare video IDs (no playlist/radio params) at least
// keeps autoplay from wandering into an unrelated "Up Next" video.
export const BATTLE_VIDEO_IDS = STARTER_BATTLE_VIDEOS.map((v) => v.id);
const LAST_VIDEO_KEY = 'littleheroes_last_battle_video';

export const BATTLE_VIDEO_DUCK_VOLUME = 25;
export const BATTLE_VIDEO_NORMAL_VOLUME = 100;
export const YOUTUBE_API_LOAD_TIMEOUT_MS = 4000;

let battleVideoRemainingIds = [...BATTLE_VIDEO_IDS];
let battleVideoCurrentId = null;
let battleVideoPlayer = null;
let isPipMounted = false;
let isPipPlaying = false;
let isPipLocalMuted = false;
let musicEnabled = true;
let userPausedPip = false;
let isBattleActive = false;
let youtubeApiLoadTimeoutId = null;
let youtubeApiLoadAttemptId = 0;
let activeFallbackCallback = null;
let activeSkipIntroCallback = null;
let lastAutoResumeAttemptAt = 0;
const AUTO_RESUME_COOLDOWN_MS = 4000;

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
// the PiP song isn't audibly playing (still loading, autoplay blocked, offline,
// muted by the user, or finished). The PiP's PLAYING event stops it again when
// unmuted, so the two tracks never overlap.
function startStandInRhythmIfWanted() {
  if (isBattleActive && musicEnabled && !userPausedPip && (!isPipPlaying || isPipEffectivelyMuted())) {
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

// Random, but not the song this device played last time (when there is another).
function pickNextBattleVideoId() {
  let lastId = null;
  try { lastId = localStorage.getItem(LAST_VIDEO_KEY); } catch (err) { ignoreExpectedError('battleMediaController.readLastVideo', err); }
  const id = pickBattleVideoId(battleVideoRemainingIds, lastId);
  try { if (id) localStorage.setItem(LAST_VIDEO_KEY, id); } catch (err) { ignoreExpectedError('battleMediaController.saveLastVideo', err); }
  return id;
}

function syncPipToggleIcon(playing) {
  if (typeof document === 'undefined') return;
  const icon = document.getElementById('battle-video-pip-toggle-icon');
  if (icon) icon.textContent = playing ? 'pause' : 'play_arrow';
  const btn = document.getElementById('battle-video-pip-toggle');
  if (btn && typeof btn.setAttribute === 'function') {
    const label = playing ? 'Pause battle song' : 'Play battle song';
    btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }
}

function isPipEffectivelyMuted() {
  return Boolean(Sound?.isMuted?.() || isPipLocalMuted);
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

function syncPipMuteButton() {
  if (typeof document === 'undefined') return;
  const muted = isPipEffectivelyMuted();
  const muteBtn = document.getElementById('battle-video-pip-mute');
  if (muteBtn && typeof muteBtn.setAttribute === 'function') {
    const label = muted ? 'Unmute battle song' : 'Mute battle song';
    muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    muteBtn.setAttribute('aria-label', label);
    muteBtn.setAttribute('title', label);
    if (muteBtn.classList) {
      muteBtn.classList.toggle('border-amber-400/80', muted);
      muteBtn.classList.toggle('text-amber-300', muted);
      muteBtn.classList.toggle('border-cyan-400/80', !muted);
      muteBtn.classList.toggle('text-cyan-300', !muted);
    }
  }
  const icon = document.getElementById('battle-video-pip-mute-icon');
  if (icon) icon.textContent = muted ? 'volume_off' : 'volume_up';
}

function applyPipMuteState(player = battleVideoPlayer) {
  const muted = isPipEffectivelyMuted();
  try {
    if (muted) {
      player?.mute?.();
    } else {
      player?.unMute?.();
    }
  } catch (err) {
    ignoreExpectedError('battleMediaController.applyPipMuteState', err);
  }
  syncPipMuteButton();
  syncMuteButtonUi();
}

function togglePipMute() {
  setMuted(!isPipLocalMuted);
  return isPipEffectivelyMuted();
}

function syncRhythmToggleIcon() {
  if (typeof document === 'undefined') return;
  const rhythmBtn = document.getElementById('rhythm-toggle-btn');
  if (!rhythmBtn) return;
  if (typeof rhythmBtn.setAttribute === 'function') {
    rhythmBtn.setAttribute('aria-pressed', String(musicEnabled));
  }
  const icon = rhythmBtn.querySelector ? rhythmBtn.querySelector('span') : null;
  if (icon) icon.textContent = musicEnabled ? 'music_note' : 'music_off';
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

function syncIntroControls({ pending = false, remainingSec = 0 } = {}) {
  if (typeof document === 'undefined') return;
  const skipBtn = document.getElementById('battle-video-skip-btn');
  if (skipBtn && skipBtn.classList) {
    if (pending) {
      skipBtn.classList.remove('hidden');
      skipBtn.classList.add('flex');
    } else {
      skipBtn.classList.add('hidden');
      skipBtn.classList.remove('flex');
    }
  }
  const introLabel = document.getElementById('battle-video-intro-label');
  if (introLabel && introLabel.classList) {
    if (pending && remainingSec > 0) {
      introLabel.textContent = `Song Intro · ${remainingSec}s`;
      introLabel.classList.remove('hidden');
    } else {
      introLabel.classList.add('hidden');
    }
  }
}

function setMuted(muted) {
  isPipLocalMuted = Boolean(muted);
  applyPipMuteState();
  const effectivelyMuted = isPipEffectivelyMuted();
  if (effectivelyMuted) {
    startStandInRhythmIfWanted();
  } else {
    const playingState = getYtPlayingState();
    const currentlyPlaying = Boolean(
      isPipPlaying ||
      (battleVideoPlayer && typeof battleVideoPlayer.getPlayerState === 'function' && battleVideoPlayer.getPlayerState() === playingState)
    );
    if (currentlyPlaying) {
      Sound.stopBattleRhythm();
    }
  }
  syncRhythmToggleIcon();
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
  activeSkipIntroCallback = null;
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
    const startMuted = isPipEffectivelyMuted();
    battleVideoPlayer = new window.YT.Player('battle-video-pip-player', {
      videoId: battleVideoCurrentId,
      playerVars: {
        autoplay: musicEnabled && !userPausedPip ? 1 : 0,
        mute: startMuted ? 1 : 0,
        controls: 0,
        playsinline: 1,
        modestbranding: 1,
        rel: 0,
        cc_load_policy: 1,
        cc_lang_pref: 'en'
      },
      events: {
        onReady: (event) => {
          if (!isPipMounted || attemptId !== youtubeApiLoadAttemptId) return;
          syncBattleVideoIframeA11y();
          applyPipMuteState(event?.target || battleVideoPlayer);
        },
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
            if (!isPipEffectivelyMuted()) {
              Sound.stopBattleRhythm();
            } else {
              startStandInRhythmIfWanted();
            }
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
            } else if (isBattleActive && musicEnabled) {
              // The kid never tapped pause: some mobile browsers hand the audio
              // session to the mic/camera the moment the battle's sensors come
              // online (right as the 3,2,1 countdown starts) and pause other
              // playback as a side effect. Try once to take it straight back;
              // if the platform still blocks it, the PiP toggle button (now
              // always reachable -- see battle-video-pip-toggle) lets the kid
              // resume it by hand instead of being stuck on mute.
              const now = Date.now();
              if (now - lastAutoResumeAttemptAt > AUTO_RESUME_COOLDOWN_MS) {
                lastAutoResumeAttemptAt = now;
                try { battleVideoPlayer?.playVideo?.(); } catch (err) { ignoreExpectedError('battleMediaController.autoResumeVideo', err); }
              }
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
    syncBattleVideoIframeA11y();
    syncPipMuteButton();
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
  battleVideoCurrentId = pickNextBattleVideoId();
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
    root.className = 'fixed z-30 w-28 h-20 sm:w-44 sm:h-28 rounded-xl overflow-hidden border-2 border-cyan-400/80 shadow-[0_0_16px_rgba(6,182,212,0.55)] bg-slate-950 pointer-events-none';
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
// under, or talking over, the music. A no-op whenever no PiP song is playing
// or the PiP is currently muted.
function duckBattleVideoForHype() {
  if (isPipEffectivelyMuted()) return;
  try { battleVideoPlayer?.setVolume?.(BATTLE_VIDEO_DUCK_VOLUME); } catch (err) { ignoreExpectedError('battleMediaController.duckVolume', err); }
}

function restoreBattleVideoVolume() {
  if (isPipEffectivelyMuted()) return;
  try { battleVideoPlayer?.setVolume?.(BATTLE_VIDEO_NORMAL_VOLUME); } catch (err) { ignoreExpectedError('battleMediaController.restoreVolume', err); }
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
  window._lhBattleMediaMuteChangedHandler = applyPipMuteState;
  window.addEventListener('battle-hype-start', window._lhBattleMediaHypeStartHandler);
  window.addEventListener('battle-hype-end', window._lhBattleMediaHypeEndHandler);
  window.addEventListener('sound-mute-changed', window._lhBattleMediaMuteChangedHandler);
}

export const battleMediaController = {
  mountPip({ onPosition, onFallback, onSkipIntro, introPending = false, introRemainingSec = 0, videoIds = BATTLE_VIDEO_IDS } = {}) {
    activeFallbackCallback = typeof onFallback === 'function' ? onFallback : null;
    activeSkipIntroCallback = typeof onSkipIntro === 'function' ? onSkipIntro : null;
    // Offline: the YouTube song can't load (it is never cached by the service
    // worker), so skip the PiP and go straight to the built-in rhythm.
    if (isKnownOffline() || !videoIds.length) {
      fallbackToProceduralRhythm();
      return;
    }
    const root = ensureBattleVideoPipRoot();
    if (!root) return;
    isPipMounted = true;
    isPipPlaying = false;
    isPipLocalMuted = false;
    userPausedPip = !musicEnabled;
    battleVideoRemainingIds = [...videoIds];
    battleVideoCurrentId = pickNextBattleVideoId();

    const muted = isPipEffectivelyMuted();
    // Primary PiP playback controls (#battle-video-pip-toggle and #battle-video-pip-mute)
    // live inside #battle-top-hud for proper keyboard tab order. The body-level root hosts
    // the non-interactive YouTube player container plus optional intro-skip and quick mute
    // overlays (siblings of #battle-video-pip-player, since YT.Player replaces its target).
    root.innerHTML = `
      <div id="battle-video-pip-player" class="w-full h-full pointer-events-none"></div>
      <span id="battle-video-intro-label" class="${introPending && introRemainingSec > 0 ? '' : 'hidden'} absolute top-1 left-1 px-1.5 py-0.5 rounded-full bg-slate-950/85 border border-cyan-400/50 text-[9px] font-black text-cyan-200 tracking-wide pointer-events-none">Song Intro · ${introRemainingSec}s</span>
      <button id="battle-video-skip-btn" type="button" aria-label="Skip song intro and start battle" class="${introPending ? 'flex' : 'hidden'} touch-target-min absolute top-1 right-1 items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline text-[10px] font-black shadow-xs pointer-events-auto cursor-pointer active:scale-95 transition-all">
        ${renderIcon('skip_next', { className: 'text-xs leading-none' })}
        <span>Skip</span>
      </button>
      ${renderIconButton({
        icon: muted ? 'volume_off' : 'volume_up',
        label: muted ? 'Unmute battle song video' : 'Mute battle song video',
        id: 'battle-video-mute-btn',
        title: muted ? 'Unmute video' : 'Mute video',
        className: 'absolute bottom-1 left-1 w-8 h-8 rounded-full bg-slate-900/90 hover:bg-slate-800 border-2 border-cyan-400/80 text-cyan-300 flex items-center justify-center pointer-events-auto cursor-pointer active:scale-95 transition-all',
        attrs: { 'aria-pressed': String(muted) },
        iconOptions: { id: 'battle-video-mute-icon', className: 'text-sm leading-none' }
      })}
    `;
    const skipBtn = document.getElementById('battle-video-skip-btn');
    if (skipBtn) {
      const handleSkip = () => {
        if (typeof activeSkipIntroCallback === 'function') {
          activeSkipIntroCallback();
        }
      };
      if (typeof skipBtn.addEventListener === 'function') {
        skipBtn.addEventListener('click', handleSkip);
      } else {
        skipBtn.onclick = handleSkip;
      }
    }
    const muteBtn = document.getElementById('battle-video-mute-btn');
    if (muteBtn) {
      const handleMute = () => {
        Sound.click();
        setMuted(!isPipLocalMuted);
      };
      if (typeof muteBtn.addEventListener === 'function') {
        muteBtn.addEventListener('click', handleMute);
      } else {
        muteBtn.onclick = handleMute;
      }
    }
    syncPipToggleIcon(false);
    syncPipMuteButton();
    syncMuteButtonUi();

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
    // reports PLAYING (which stops it when unmuted), so the two never play
    // together; a paused/disabled music setting gets silence.
    if ((isPipPlaying && !isPipEffectivelyMuted()) || userPausedPip || !musicEnabled) {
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
      if (isPipMounted && !isPipEffectivelyMuted() && battleVideoPlayer && typeof battleVideoPlayer.playVideo === 'function') {
        Sound.stopBattleRhythm();
        try { battleVideoPlayer.playVideo(); } catch (err) { ignoreExpectedError('battleMediaController.togglePlayVideo', err); }
        syncPipToggleIcon(true);
      } else {
        // No PiP, muted PiP, or its player isn't created yet: the rhythm plays
        // (and the PiP's PLAYING event takes over from it if unmuted later).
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
  togglePipMute,
  setMuted,
  syncIntroControls,

  isMuted() {
    return isPipEffectivelyMuted();
  },

  isMusicEnabled() {
    return musicEnabled;
  },

  isPipMounted() {
    return isPipMounted;
  },

  isPipPlaying() {
    return isPipPlaying;
  },

  isPipEffectivelyMuted,

  teardown() {
    youtubeApiLoadAttemptId++;
    activeFallbackCallback = null;
    isBattleActive = false;
    isPipLocalMuted = false;
    destroyBattleVideoPipDomAndPlayer();
    syncPipToggleIcon(false);
    syncPipMuteButton();
    Sound.stopBattleRhythm();
  },

  _resetForTest() {
    youtubeApiLoadAttemptId++;
    activeFallbackCallback = null;
    isBattleActive = false;
    musicEnabled = true;
    userPausedPip = false;
    isPipLocalMuted = false;
    destroyBattleVideoPipDomAndPlayer();
    syncPipToggleIcon(false);
    syncPipMuteButton();
    Sound.stopBattleRhythm();
  }
};
