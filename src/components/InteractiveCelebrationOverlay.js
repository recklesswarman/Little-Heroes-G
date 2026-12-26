import { Sound } from '../audio/sfx.js';
import { speakRex } from '../services/voiceService.js';
import { store } from '../state/store.js';
import {
  applyCanvasAccessibility,
  bindCanvasKeydown,
  focusCanvasSafely
} from '../utils/canvasAccessibility.js';
import { renderIcon } from '../utils/icon.js';
import { announceStatus, renderTimingControls, syncTimingControls } from '../utils/ariaControls.js';
import { createAdjustableTimer, resolveTimerDurationMs } from '../utils/adjustableTimer.js';
import { createCanvasAnimationLoop } from '../utils/canvasAnimationLoop.js';
import {
  initModalDialogA11y,
  captureOpenerForExternalModal,
  modalDialogAttrs,
  registerModalDismissHandler,
  syncModalDialogA11y
} from '../utils/modalDialogA11y.js';

let activeParticles = [];
let celebrationAnimLoop = null;
let canvas = null;
let ctx = null;
let isOverlayActive = false;
let poppedStarsCount = 0;
let resizeHandler = null;
let keydownCleanup = null;

class InteractiveParticle {
  constructor(w, h) {
    this.reset(w, h, true);
  }

  reset(w, h, initial = false) {
    this.x = Math.random() * w;
    this.y = initial ? Math.random() * (h * 0.8) + (h * 0.1) : h + 20;
    this.vx = (Math.random() - 0.5) * 1.5;
    this.vy = -(Math.random() * 1.8 + 0.8); // Gentle upward float
    this.size = Math.random() * 18 + 16;   // 16px to 34px - easy for toddlers to touch
    this.rotation = Math.random() * Math.PI * 2;
    this.vRot = (Math.random() - 0.5) * 0.04;
    this.type = Math.random() > 0.4 ? 'star' : Math.random() > 0.5 ? 'gem' : 'bubble';
    this.color = ['#54e98a', '#ffb961', '#3498db', '#f1c40f', '#e056fd', '#ff7675'][Math.floor(Math.random() * 6)];
    this.opacity = 0.95;
    this.isPopped = false;
  }

  update(w, h) {
    this.x += this.vx;
    this.y += this.vy;
    this.rotation += this.vRot;

    // Soft wall bounce
    if (this.x < 20) {
      this.x = 20;
      this.vx *= -0.7;
    } else if (this.x > w - 20) {
      this.x = w - 20;
      this.vx *= -0.7;
    }

    // Respawn from bottom if floated past top
    if (this.y < -40) {
      this.reset(w, h);
    }
  }

  draw(context) {
    if (this.isPopped) return;
    context.save();
    context.translate(this.x, this.y);
    context.rotate(this.rotation);
    context.globalAlpha = this.opacity;

    // Glowing shadow
    context.shadowColor = this.color;
    context.shadowBlur = 12;

    if (this.type === 'star') {
      this.drawStar(context, 0, 0, 5, this.size, this.size * 0.45, this.color);
    } else if (this.type === 'gem') {
      this.drawGem(context, 0, 0, this.size, this.color);
    } else {
      this.drawBubble(context, 0, 0, this.size * 0.8, this.color);
    }

    context.restore();
  }

  drawStar(context, cx, cy, spikes, outerRadius, innerRadius, color) {
    let rot = (Math.PI / 2) * 3;
    let x;
    let y;
    const step = Math.PI / spikes;

    context.beginPath();
    context.moveTo(cx, cy - outerRadius);
    for (let i = 0; i < spikes; i++) {
      x = cx + Math.cos(rot) * outerRadius;
      y = cy + Math.sin(rot) * outerRadius;
      context.lineTo(x, y);
      rot += step;

      x = cx + Math.cos(rot) * innerRadius;
      y = cy + Math.sin(rot) * innerRadius;
      context.lineTo(x, y);
      rot += step;
    }
    context.lineTo(cx, cy - outerRadius);
    context.closePath();
    context.fillStyle = color;
    context.fill();

    // Star core gleam
    context.beginPath();
    context.arc(cx, cy, innerRadius * 0.5, 0, Math.PI * 2);
    context.fillStyle = '#ffffff';
    context.fill();
  }

  drawGem(context, cx, cy, size, color) {
    context.beginPath();
    context.moveTo(cx, cy - size);
    context.lineTo(cx + size * 0.8, cy);
    context.lineTo(cx, cy + size);
    context.lineTo(cx - size * 0.8, cy);
    context.closePath();
    context.fillStyle = color;
    context.fill();
    context.strokeStyle = '#ffffff';
    context.lineWidth = 2;
    context.stroke();
  }

  drawBubble(context, cx, cy, radius, color) {
    context.beginPath();
    context.arc(cx, cy, radius, 0, Math.PI * 2);
    context.fillStyle = color + '44';
    context.fill();
    context.strokeStyle = color;
    context.lineWidth = 2.5;
    context.stroke();

    // Bubble highlight
    context.beginPath();
    context.arc(cx - radius * 0.35, cy - radius * 0.35, radius * 0.25, 0, Math.PI * 2);
    context.fillStyle = '#ffffff';
    context.fill();
  }
}

const CELEBRATION_DURATION_SECONDS = 15;
let celebrationTimer = null;

export function triggerInteractiveCelebration(particleCount = 50) {
  if (typeof document === 'undefined') return;
  initModalDialogA11y();
  const opener = captureOpenerForExternalModal();
  isOverlayActive = true;
  poppedStarsCount = 0;

  if (celebrationTimer) {
    celebrationTimer.cancel();
    celebrationTimer = null;
  }

  const timerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
  const initialDurationMs = resolveTimerDurationMs(CELEBRATION_DURATION_SECONDS * 1000, timerMode);
  const initialSeconds = initialDurationMs === null ? null : Math.ceil(initialDurationMs / 1000);

  let overlay = document.getElementById('interactive-celebration-container');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'interactive-celebration-container';
    overlay.setAttribute('data-modal-backdrop', '');
    overlay.className = 'fixed inset-0 z-50 pointer-events-auto flex flex-col justify-between p-4 overflow-hidden animate-fade-in select-none';
    document.body.appendChild(overlay);
  }

  const timingControlsHtml = initialSeconds !== null
    ? renderTimingControls({
        id: 'celebration-timing-controls',
        className: 'pointer-events-auto flex flex-wrap items-center gap-2',
        ariaLabel: 'Celebration timer controls',
        paused: false,
        pauseId: 'celebration-timer-pause-btn',
        pauseLabel: 'Pause',
        resumeLabel: 'Resume',
        extendId: 'celebration-timer-extend-btn',
        extendLabel: '+30s',
        statusId: 'celebration-timer-status',
        pauseClassName: 'min-h-[44px] min-w-[44px] bg-surface-container/95 hover:bg-surface-container-highest text-on-surface border-2 border-tertiary rounded-full px-3 py-1.5 font-headline text-xs font-black flex items-center justify-center gap-1 active:scale-95 transition-all focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer shadow-md',
        extendClassName: 'min-h-[44px] min-w-[44px] bg-surface-container/95 hover:bg-surface-container-highest text-on-surface border-2 border-tertiary rounded-full px-3 py-1.5 font-headline text-xs font-black flex items-center justify-center gap-1 active:scale-95 transition-all disabled:opacity-45 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer shadow-md',
        iconClassName: 'text-tertiary text-base shrink-0'
      })
    : '';

  overlay.innerHTML = `
    <div ${modalDialogAttrs('interactive-celebration', 'interactive-celebration-title')} data-modal-initial-focus="dialog" class="relative w-full h-full flex flex-col justify-between">
      <!-- Top Pop Counter & Encouragement -->
      <div class="flex flex-wrap items-center justify-between pointer-events-none z-10 max-w-2xl mx-auto w-full gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <div class="bg-surface-container/90 backdrop-blur-md border-2 border-primary/50 px-3.5 py-2 rounded-2xl shadow-xl flex items-center gap-2">
            <span class="text-xl animate-bounce" aria-hidden="true">✨</span>
            <h2 id="interactive-celebration-title" class="font-headline text-xs sm:text-sm font-black text-primary">
              Tap, Press Space, or Click Pop Star!
            </h2>
            <span id="pop-counter-badge" class="bg-primary text-on-primary font-black text-xs px-2 py-0.5 rounded-full shadow-sm">
              ${poppedStarsCount} Popped
            </span>
          </div>

          ${initialSeconds !== null ? `
            <!-- Timed Super Hero Celebration Countdown -->
            <div class="bg-amber-400 text-amber-950 border-2 border-amber-300 font-headline text-xs sm:text-sm font-black px-3 py-2 rounded-2xl shadow-xl flex items-center gap-1">
              ${renderIcon('timer', { className: 'text-sm' })}
              <span id="celebration-timer-display">${initialSeconds}s</span>
            </div>
          ` : ''}
        </div>

        <div class="flex flex-wrap items-center gap-2 pointer-events-auto">
          ${timingControlsHtml}
          <button id="interactive-celebration-pop-btn" type="button" class="pointer-events-auto min-w-[44px] min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-[#09141e] font-headline text-xs sm:text-sm font-black px-4 py-2 rounded-xl border-2 border-cyan-300 chunky-btn-sm active:scale-95 shadow-lg focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer">
            Pop Star ⭐
          </button>
          <button type="button" id="interactive-celebration-close-btn" class="pointer-events-auto min-w-[44px] min-h-[44px] bg-surface-container-highest hover:bg-surface-bright text-on-surface font-headline text-xs font-black px-4 py-2 rounded-xl border border-surface-bright chunky-btn-sm active:scale-95 shadow-sm focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer">
            Done ✨
          </button>
        </div>
      </div>

      <!-- Interactive Canvas Layer -->
      <canvas id="interactive-celebration-canvas" tabindex="0" role="application" aria-label="Interactive celebration stars. Press Space or Enter to pop a glowing star, or Escape to close." class="absolute inset-0 w-full h-full cursor-pointer touch-none focus-visible:ring-2 focus-visible:ring-cyan-400"></canvas>

      <!-- Floating pop popup layer -->
      <div id="interactive-pop-floating-layer" class="absolute inset-0 pointer-events-none overflow-hidden"></div>
    </div>
  `;

  canvas = document.getElementById('interactive-celebration-canvas');
  if (canvas) {
    applyCanvasAccessibility(canvas, {
      label: 'Interactive celebration stars. Press Space or Enter to pop a glowing star, or Escape to close.'
    });
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    ctx = canvas.getContext('2d');

    activeParticles = [];
    for (let i = 0; i < particleCount; i++) {
      activeParticles.push(new InteractiveParticle(canvas.width, canvas.height));
    }

    startAnimationLoop();
    attachParticleInteractionListeners();
    focusCanvasSafely(canvas);
  }
  syncModalDialogA11y({ externalOpener: opener });

  // Announce celebration start milestone once (avoid announcing every 1s tick)
  if (initialSeconds !== null) {
    announceStatus(`Celebration started! ${initialSeconds} seconds to pop stars.`, { politeness: 'polite' });
  } else {
    announceStatus('Celebration started! Pop stars as long as you like.', { politeness: 'polite' });
  }

  const updateControlsUi = (timerState, statusMessage = null) => {
    const timerElem = document.getElementById('celebration-timer-display');
    if (timerElem && timerState.remainingSeconds !== null) {
      timerElem.textContent = timerState.paused
        ? `Paused (${timerState.remainingSeconds}s)`
        : `${timerState.remainingSeconds}s`;
    }
    syncTimingControls({
      pauseBtn: document.getElementById('celebration-timer-pause-btn'),
      extendBtn: document.getElementById('celebration-timer-extend-btn'),
      statusEl: document.getElementById('celebration-timer-status'),
      paused: timerState.paused,
      canExtend: timerState.canExtend,
      statusMessage
    });
    if (statusMessage) {
      announceStatus(statusMessage, { politeness: 'polite' });
    }
  };

  let announcedFiveSec = false;
  celebrationTimer = createAdjustableTimer({
    durationMs: CELEBRATION_DURATION_SECONDS * 1000,
    timerMode,
    extendMs: 30000,
    maxExtensions: 10,
    warnAtMs: 20000,
    onTick: (remainingSeconds, timerState) => {
      const timerElem = document.getElementById('celebration-timer-display');
      if (timerElem) {
        timerElem.textContent = timerState.paused
          ? `Paused (${remainingSeconds}s)`
          : `${remainingSeconds}s`;
      }
      if (!announcedFiveSec && remainingSeconds === 5 && timerState.extensionsUsed === 0 && timerMode === 'standard') {
        announcedFiveSec = true;
        announceStatus('5 seconds left!', { politeness: 'polite' });
      }
    },
    onWarn: (remainingSeconds, timerState) => {
      updateControlsUi(timerState, `${remainingSeconds} seconds left!`);
    },
    onPause: (timerState) => {
      updateControlsUi(timerState, 'Celebration timer paused.');
    },
    onResume: (timerState) => {
      updateControlsUi(timerState, `Celebration timer resumed. ${timerState.remainingSeconds} seconds remaining.`);
    },
    onExtend: (timerState) => {
      updateControlsUi(timerState, `Added 30 seconds. ${timerState.remainingSeconds} seconds remaining.`);
    },
    onExpire: () => {
      announceStatus(`Celebration complete! You popped ${poppedStarsCount} stars.`, { politeness: 'polite' });
      closeInteractiveCelebration();
      if (store && store.getState().rewardModal) {
        store.closeReward();
      }
    }
  });
  celebrationTimer.start();

  const pauseBtn = document.getElementById('celebration-timer-pause-btn');
  if (pauseBtn) {
    pauseBtn.addEventListener('click', () => {
      Sound.click();
      celebrationTimer?.togglePause();
    });
  }

  const extendBtn = document.getElementById('celebration-timer-extend-btn');
  if (extendBtn) {
    extendBtn.addEventListener('click', () => {
      Sound.click();
      celebrationTimer?.extend(30000);
    });
  }

  // Pop Star button listener
  const popBtn = document.getElementById('interactive-celebration-pop-btn');
  if (popBtn) {
    popBtn.addEventListener('click', () => {
      popNextAvailableParticle();
    });
  }

  // Close button listener
  const closeBtn = document.getElementById('interactive-celebration-close-btn');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      Sound.pop();
      closeInteractiveCelebration();
      if (store && store.getState().rewardModal) {
        store.closeReward();
      }
    });
  }

  // Cheerful Rex voice prompt for kids to pop particles
  if (store.isEasyMode()) {
    speakRex("Super hero celebration! Pop all the glowing stars with your fingers!");
  }
}

function startAnimationLoop() {
  if (celebrationAnimLoop) {
    celebrationAnimLoop.stop();
    celebrationAnimLoop = null;
  }

  celebrationAnimLoop = createCanvasAnimationLoop({
    maxDt: 32,
    unit: 'ms',
    onFrame: () => {
      if (!isOverlayActive || !canvas || !ctx) {
        if (celebrationAnimLoop) {
          celebrationAnimLoop.stop();
        }
        return;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (const p of activeParticles) {
        p.update(canvas.width, canvas.height);
        p.draw(ctx);
      }
    }
  });

  celebrationAnimLoop.start();
}

function attachParticleInteractionListeners() {
  if (!canvas) return;

  const handlePointer = (clientX, clientY, isSwipe = false) => {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    const touchRadius = isSwipe ? 65 : 45;

    for (let i = activeParticles.length - 1; i >= 0; i--) {
      const p = activeParticles[i];
      if (p.isPopped) continue;

      const dist = Math.hypot(p.x - x, p.y - y);

      if (dist < touchRadius) {
        if (isSwipe) {
          // Push away with swipe velocity
          const angle = Math.atan2(p.y - y, p.x - x);
          p.vx += Math.cos(angle) * 7;
          p.vy += Math.sin(angle) * 7;
        } else {
          // Direct Pop!
          popParticle(p, x, y);
          break; // Pop one per tap
        }
      }
    }
  };

  // Pointer Down = Direct Pop
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handlePointer(e.clientX, e.clientY, false);
  });

  // Pointer Move = Swipe Away with Fluid Physics
  canvas.addEventListener('pointermove', (e) => {
    if (e.buttons > 0 || e.pointerType === 'touch') {
      e.preventDefault();
      handlePointer(e.clientX, e.clientY, true);
    }
  });

  if (keydownCleanup) {
    keydownCleanup();
    keydownCleanup = null;
  }
  keydownCleanup = bindCanvasKeydown(
    canvas,
    (e) => {
      if (!isOverlayActive) return;
      const key = e.key;
      const code = e.code;
      if (key === 'Escape' || code === 'Escape') {
        if (e.preventDefault) e.preventDefault();
        Sound.pop();
        closeInteractiveCelebration();
        if (store && store.getState().rewardModal) {
          store.closeReward();
        }
        return;
      }
      if (key === ' ' || code === 'Space' || key === 'Enter' || code === 'Enter') {
        // Let focused buttons (like Done or Pop Star) handle their own Enter/Space activation
        if (e.target && e.target.tagName === 'BUTTON') return;
        if (e.preventDefault) e.preventDefault();
        popNextAvailableParticle();
      }
    },
    { target: typeof window !== 'undefined' ? window : canvas }
  );

  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler);
  }
  resizeHandler = () => {
    if (canvas && isOverlayActive) {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
  };
  window.addEventListener('resize', resizeHandler);
}

export function popNextAvailableParticle() {
  if (!isOverlayActive || !activeParticles || activeParticles.length === 0) return false;
  const candidate = activeParticles.find((p) => !p.isPopped);
  if (!candidate) return false;
  popParticle(candidate, candidate.x, candidate.y);
  return true;
}

function popParticle(particle, clickX, clickY) {
  particle.isPopped = true;
  poppedStarsCount++;

  // Audio pop
  if (poppedStarsCount % 3 === 0) {
    Sound.bubble();
  } else if (poppedStarsCount % 2 === 0) {
    Sound.chirp();
  } else {
    Sound.pop();
  }

  // Update badge counter
  const badge = document.getElementById('pop-counter-badge');
  if (badge) {
    badge.textContent = `${poppedStarsCount} Popped!`;
    badge.classList.add('scale-125');
    setTimeout(() => badge.classList.remove('scale-125'), 150);
  }
  if (poppedStarsCount > 0 && poppedStarsCount % 5 === 0) {
    announceStatus(`${poppedStarsCount} stars popped!`, { politeness: 'polite' });
  }

  // Spawn floating score label (+1 Star! ✨)
  const floatLayer = document.getElementById('interactive-pop-floating-layer');
  if (floatLayer) {
    const floatEl = document.createElement('div');
    floatEl.className = 'absolute font-headline text-sm font-black text-amber-300 drop-shadow-md select-none pointer-events-none transition-all duration-700 ease-out';
    floatEl.style.left = `${clickX - 25}px`;
    floatEl.style.top = `${clickY - 20}px`;
    floatEl.innerHTML = '+1 Star! ✨';

    floatLayer.appendChild(floatEl);

    requestAnimationFrame(() => {
      floatEl.style.transform = 'translateY(-40px) scale(1.2)';
      floatEl.style.opacity = '0';
    });

    setTimeout(() => floatEl.remove(), 750);
  }

  // Respawn particle after a short delay so celebration stays full and fun
  setTimeout(() => {
    if (canvas) {
      particle.reset(canvas.width, canvas.height);
    }
  }, 900);

  // Check milestone callouts
  if (poppedStarsCount === 10) {
    Sound.taskCompleteFanfare();
    if (store.isEasyMode()) {
      speakRex("Woohoo! 10 stars popped! You are a super popper!");
    }
  }
}

export function closeInteractiveCelebration() {
  isOverlayActive = false;
  if (celebrationTimer) {
    celebrationTimer.cancel();
    celebrationTimer = null;
  }
  if (celebrationAnimLoop) {
    celebrationAnimLoop.stop();
    celebrationAnimLoop = null;
  }
  if (keydownCleanup) {
    keydownCleanup();
    keydownCleanup = null;
  }
  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler);
    resizeHandler = null;
  }
  const overlay = document.getElementById('interactive-celebration-container');
  if (overlay) {
    overlay.remove();
  }
  syncModalDialogA11y();
}

registerModalDismissHandler('interactive-celebration', () => {
  if (!isOverlayActive) return false;
  Sound.pop();
  closeInteractiveCelebration();
  if (store && store.getState().rewardModal) {
    store.closeReward();
  }
  return true;
});
