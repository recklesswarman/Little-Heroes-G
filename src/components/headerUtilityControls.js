import { store } from '../state/store.js';
import { Sound } from '../audio/soundFacade.js';
import { renderIcon } from '../utils/icon.js';
import { renderToggleButton } from '../utils/ariaControls.js';
import {
  osPrefersReducedMotion,
  prefersReducedMotion,
  getCalmMotionPreference,
  toggleCalmMotion
} from '../utils/reducedMotion.js';

/**
 * Computes the shared Calm Motion and Sound utility toggle state for Kid,
 * Parent, and Guest Preview headers.
 */
export function getHeaderUtilityToggleState() {
  const isMuted = Sound.isMuted();
  // Calm Motion is a per-device setting (src/utils/reducedMotion.js): OS default, toggle overrides.
  const isCalmMotion = prefersReducedMotion();
  const calmMotionFollowsOs = getCalmMotionPreference() === 'system' && osPrefersReducedMotion();
  const motionTitle = calmMotionFollowsOs
    ? "Calm Motion is on (from this device's reduce-motion setting). Tap to turn animations back on"
    : isCalmMotion
      ? 'Calm Motion is on for this device. Tap to turn animations back on'
      : 'Calm Motion: tap to pause moving decorations on this device';

  return { isMuted, isCalmMotion, calmMotionFollowsOs, motionTitle };
}

function getVariantClasses(variant, { isMuted, isCalmMotion }) {
  if (variant === 'parent') {
    return {
      motionClassName: `bg-surface-container text-on-surface-variant rounded-full w-11 h-11 min-w-[44px] min-h-[44px] border ${
        isCalmMotion ? 'border-primary/60' : 'border-surface-container-highest'
      } hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0 cursor-pointer`,
      motionIconClassName: `text-lg ${isCalmMotion ? 'text-primary' : 'text-tertiary'}`,
      soundClassName:
        'bg-surface-container text-on-surface-variant rounded-full w-11 h-11 min-w-[44px] min-h-[44px] border border-surface-container-highest hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0 cursor-pointer',
      soundIconClassName: `text-lg ${isMuted ? 'text-error' : 'text-primary'}`
    };
  }

  if (variant === 'preview') {
    return {
      motionClassName: `w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border ${
        isCalmMotion
          ? 'border-emerald-400/70 text-emerald-400'
          : 'border-slate-700/80 text-slate-300 hover:text-emerald-400 hover:border-emerald-500/50'
      } flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0`,
      motionIconClassName: `text-[18px] leading-none ${isCalmMotion ? 'text-emerald-400' : 'text-slate-300'}`,
      soundClassName: `w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-slate-900/90 border ${
        isMuted
          ? 'border-rose-400/60 text-rose-400'
          : 'border-slate-700/80 text-emerald-400 hover:border-emerald-500/50'
      } flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0`,
      soundIconClassName: `text-[18px] leading-none ${isMuted ? 'text-rose-400' : 'text-emerald-400'}`
    };
  }

  return {
    motionClassName: `bg-surface-container text-on-surface-variant rounded-xl w-10 h-10 sm:w-11 sm:h-11 min-w-[40px] sm:min-w-[44px] min-h-[40px] sm:min-h-[44px] chunky-btn-sm ${
      isCalmMotion ? 'border-primary/60' : 'border-surface-container-low'
    } hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0`,
    motionIconClassName: `text-base sm:text-lg md:text-xl ${isCalmMotion ? 'text-primary' : 'text-tertiary'}`,
    soundClassName:
      'bg-surface-container text-on-surface-variant rounded-xl w-11 h-11 min-w-[44px] min-h-[44px] chunky-btn-sm border-surface-container-low hover:bg-surface-bright active:scale-95 flex items-center justify-center transition-all shrink-0',
    soundIconClassName: `text-[18px] sm:text-[20px] ${isMuted ? 'text-error' : 'text-primary'}`
  };
}

/**
 * Renders the Calm Motion toggle button (#header-motion-btn).
 */
export function renderCalmMotionToggle({
  variant = 'kid',
  state = getHeaderUtilityToggleState(),
  className,
  iconClassName
} = {}) {
  const classes = getVariantClasses(variant, state);
  const { isCalmMotion, motionTitle } = state;
  return renderToggleButton({
    id: 'header-motion-btn',
    pressed: isCalmMotion,
    title: motionTitle,
    ariaLabel: 'Calm Motion',
    className: className ?? classes.motionClassName,
    content: renderIcon(isCalmMotion ? 'motion_photos_off' : 'animation', {
      className: iconClassName ?? classes.motionIconClassName,
      filled: true
    })
  });
}

/**
 * Renders the Sound FX toggle switch (#header-sound-btn).
 */
export function renderSoundToggle({
  variant = 'kid',
  state = getHeaderUtilityToggleState(),
  className,
  iconClassName
} = {}) {
  const classes = getVariantClasses(variant, state);
  const { isMuted } = state;
  return renderToggleButton({
    id: 'header-sound-btn',
    role: 'switch',
    checked: !isMuted,
    title: 'Toggle Sound FX',
    ariaLabel: 'Toggle Sound',
    className: className ?? classes.soundClassName,
    content: renderIcon(isMuted ? 'volume_off' : 'volume_up', {
      className: iconClassName ?? classes.soundIconClassName,
      filled: true
    })
  });
}

/**
 * Renders both Calm Motion (#header-motion-btn) and Sound (#header-sound-btn)
 * toggle controls for the requested header variant ('kid' | 'parent' | 'preview').
 */
export function renderHeaderUtilityToggles({
  variant = 'kid',
  state = getHeaderUtilityToggleState(),
  motionClassName,
  motionIconClassName,
  soundClassName,
  soundIconClassName
} = {}) {
  return `
    ${renderCalmMotionToggle({
      variant,
      state,
      className: motionClassName,
      iconClassName: motionIconClassName
    })}
    ${renderSoundToggle({
      variant,
      state,
      className: soundClassName,
      iconClassName: soundIconClassName
    })}
  `;
}

function restoreToggleFocus(id) {
  // The header re-renders on the next frame; keep keyboard focus on the (new) toggle.
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => document.getElementById(id)?.focus?.());
  }
}

/**
 * Wires click handlers for #header-motion-btn and #header-sound-btn.
 * - Calm Motion is per-device, so it triggers store.notify() (no cloud save).
 * - Sound calls store.saveState(), which persists in authenticated modes and
 *   short-circuits to store.notify() in read-only Guest Preview.
 * Both restore keyboard focus after the header re-renders.
 */
export function attachHeaderUtilityToggleListeners() {
  const motionBtn = document.getElementById('header-motion-btn');
  if (motionBtn) {
    motionBtn.addEventListener('click', () => {
      toggleCalmMotion();
      Sound.click();
      store.notify(['header', 'reducedMotion']);
      restoreToggleFocus('header-motion-btn');
    });
  }

  const soundBtn = document.getElementById('header-sound-btn');
  if (soundBtn) {
    soundBtn.addEventListener('click', () => {
      Sound.toggleMute();
      Sound.click();
      store.saveState();
      restoreToggleFocus('header-sound-btn');
    });
  }
}
