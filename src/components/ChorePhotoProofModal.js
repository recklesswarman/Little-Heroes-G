import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { aiVisionChoreService } from '../services/aiVisionChoreService.js';
import { guardReplyText } from '../services/companionSafety.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { safeConfetti as confetti } from '../utils/safeConfetti.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { processPhotoFitWithinBounds } from '../utils/photoUploader.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import {
  modalDialogAttrs,
  initModalDialogA11y,
  captureOpenerForExternalModal,
  syncModalDialogA11y,
  registerModalDismissHandler
} from '../utils/modalDialogA11y.js';
import { sensorPermissionService } from '../services/sensorPermissionService.js';
import { renderPermissionPrimerCard } from './PermissionPrimerCard.js';

/**
 * Kid-Friendly Chore Photo Proof Modal
 * Allows kids to capture webcam or upload gallery photo proof of completed chore
 * for +5 Bonus Tokens and immediate cheering Rex feedback.
 */
class ChorePhotoProofModal {
  constructor() {
    this.isOpen = false;
    this.task = null;
    this.heroId = null;
    this.stream = null;
    this.hasActiveStream = false;
    this.photoDataUrl = null;
    this.isAnalyzing = false;
    this.submitAbortController = null;
    this.unsubscribeHeroSwitch = null;
    this.permissionState = 'prompt'; // 'granted' | 'prompt' | 'denied' | 'unsupported'
    this.errorState = null;
    this.openToken = 0;
  }

  _abortPendingAnalysis() {
    if (!this.submitAbortController) return;
    const controller = this.submitAbortController;
    this.submitAbortController = null;
    try {
      controller.abort();
    } catch (err) {
      ignoreExpectedError('aborting chore photo analysis controller', err);
    }
  }

  _unsubscribeFromHeroSwitch() {
    if (typeof this.unsubscribeHeroSwitch === 'function') {
      this.unsubscribeHeroSwitch();
      this.unsubscribeHeroSwitch = null;
    }
  }

  _isStaleSubmission(token, expectedHeroId) {
    if (!this.isOpen || token !== this.openToken) return true;
    const currentHeroId = store.getSelectedHero?.()?.id || store.state?.selectedHero?.id || null;
    if (expectedHeroId && currentHeroId !== expectedHeroId) return true;
    return false;
  }

  open(task) {
    initModalDialogA11y();
    const opener = captureOpenerForExternalModal();
    this._abortPendingAnalysis();
    this._unsubscribeFromHeroSwitch();
    this.stopCamera();
    this.task = task;
    this.heroId = store.getSelectedHero?.()?.id || store.state?.selectedHero?.id || null;
    this.isOpen = true;
    this.photoDataUrl = null;
    this.isAnalyzing = false;
    this.hasActiveStream = false;
    this.errorState = null;
    const token = ++this.openToken;

    if (typeof store.onHeroSwitch === 'function') {
      this.unsubscribeHeroSwitch = store.onHeroSwitch(() => {
        if (this.isOpen) {
          this.close();
        }
      });
    }

    this.render();
    this.bindEvents();
    syncModalDialogA11y({ externalOpener: opener });
    this.setSnapButtonActive(false);
    this.setSubmitButtonEnabled(false);

    // Gate camera launch behind the shared permission service so first-run
    // users see an inline primer instead of an unguided browser prompt,
    // while returning granted users jump straight into the live camera feed.
    this.checkPermissionAndInit(token);
  }

  async checkPermissionAndInit(token = this.openToken) {
    const state = await sensorPermissionService.queryPermission('camera');
    if (!this.isOpen || token !== this.openToken) return;

    this.permissionState = state;
    if (state === 'granted') {
      await this.startCamera(token);
      return;
    }

    if (state === 'prompt') {
      this.showPermissionPanel('primer');
      return;
    }

    if (state === 'denied') {
      this.errorState = sensorPermissionService.getSensorErrorCopy('denied', 'Camera');
      this.showPermissionPanel('denied', this.errorState);
      return;
    }

    this.errorState = sensorPermissionService.getSensorErrorCopy('unsupported', 'Camera');
    this.showPermissionPanel('unsupported', this.errorState);
  }

  close() {
    this.openToken++;
    this.isAnalyzing = false;
    this._abortPendingAnalysis();
    this._unsubscribeFromHeroSwitch();
    this.stopCamera();
    this.isOpen = false;
    this.heroId = null;
    const modalEl = document.getElementById('chore-photo-modal-root');
    if (modalEl) modalEl.remove();
    syncModalDialogA11y();
  }

  setSnapButtonActive(active) {
    const snapBtn = document.getElementById('chore-snap-btn');
    if (!snapBtn) return;
    snapBtn.disabled = !active;
    if (active) {
      snapBtn.classList.remove('hidden');
      snapBtn.removeAttribute('aria-hidden');
    } else {
      snapBtn.classList.add('hidden');
      snapBtn.setAttribute('aria-hidden', 'true');
    }
  }

  setSubmitButtonEnabled(enabled) {
    const submitBtn = document.getElementById('chore-submit-proof-btn');
    if (!submitBtn) return;
    submitBtn.disabled = !enabled;
    if (enabled) {
      submitBtn.classList.remove('opacity-50', 'pointer-events-none', 'cursor-not-allowed');
      submitBtn.classList.add('animate-bounce', 'cursor-pointer');
    } else {
      submitBtn.classList.add('opacity-50', 'pointer-events-none', 'cursor-not-allowed');
      submitBtn.classList.remove('animate-bounce', 'cursor-pointer');
    }
  }

  resetSubmitButton() {
    const submitBtn = document.getElementById('chore-submit-proof-btn');
    if (!submitBtn) return;
    submitBtn.innerHTML = `<span>Send</span>${renderIcon('send', { className: 'text-base' })}`;
    this.setSubmitButtonEnabled(Boolean(this.photoDataUrl));
  }

  clearInlineNotice() {
    const banner = document.getElementById('chore-inline-notice');
    if (!banner) return;
    banner.classList.add('hidden');
    banner.innerHTML = '';
  }

  showInlineNotice(message, variant = 'error', { showRetryPicker = false } = {}) {
    const banner = document.getElementById('chore-inline-notice');
    if (!banner) return;
    const isError = variant === 'error';
    banner.className = `w-full rounded-2xl border px-3.5 py-3 text-xs font-semibold flex flex-col gap-2.5 ${
      isError
        ? 'bg-amber-500/15 border-amber-400/50 text-amber-100'
        : 'bg-sky-500/15 border-sky-400/50 text-sky-100'
    }`;
    banner.innerHTML = `
      <div class="flex items-start gap-2">
        ${renderIcon(isError ? 'warning' : 'info', { className: `text-base shrink-0 mt-0.5 ${isError ? 'text-amber-300' : 'text-sky-300'}` })}
        <span class="leading-snug flex-1">${escapeHtml(message)}</span>
      </div>
      ${showRetryPicker ? `
        <div class="flex items-center justify-end">
          <label for="chore-file-input" id="chore-retry-upload-label" class="inline-flex items-center gap-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-headline text-xs font-black px-3.5 py-2 min-h-[44px] rounded-xl cursor-pointer active:scale-95 transition-all">
            ${renderIcon('photo_library', { className: 'text-base' })}
            <span>Choose Another Photo</span>
          </label>
        </div>
      ` : ''}
    `;
    banner.classList.remove('hidden');
  }

  setControlsMode(mode) {
    // mode: 'camera' | 'preview' | 'primer' | 'recovery'
    const uploadLabel = document.getElementById('chore-upload-label');
    const helperText = document.getElementById('chore-controls-helper');
    const retakeBtn = document.getElementById('chore-retake-btn');
    const viewportBox = document.getElementById('chore-viewport-box');

    if (mode === 'camera') {
      if (viewportBox) {
        viewportBox.classList.add('aspect-4/3', 'bg-black', 'border-2', 'border-primary/40');
      }
      if (uploadLabel) uploadLabel.classList.remove('hidden');
      if (helperText) helperText.classList.add('hidden');
      if (retakeBtn) retakeBtn.classList.add('hidden');
      this.setSnapButtonActive(true);
      this.setSubmitButtonEnabled(false);
    } else if (mode === 'preview') {
      if (viewportBox) {
        viewportBox.classList.add('aspect-4/3', 'bg-black', 'border-2', 'border-primary/40');
      }
      if (uploadLabel) uploadLabel.classList.remove('hidden');
      if (helperText) helperText.classList.add('hidden');
      if (retakeBtn) retakeBtn.classList.remove('hidden');
      this.setSnapButtonActive(false);
      this.setSubmitButtonEnabled(true);
    } else {
      if (viewportBox) {
        viewportBox.classList.remove('aspect-4/3', 'bg-black', 'border-2', 'border-primary/40');
      }
      if (uploadLabel) uploadLabel.classList.add('hidden');
      if (helperText) helperText.classList.remove('hidden');
      if (retakeBtn) retakeBtn.classList.add('hidden');
      this.setSnapButtonActive(false);
      this.setSubmitButtonEnabled(false);
    }
  }

  showPermissionPanel(mode, errorCopy = null) {
    const streamContainer = document.getElementById('chore-stream-container');
    const previewContainer = document.getElementById('chore-preview-container');
    const panelContainer = document.getElementById('chore-file-fallback-prompt');

    if (streamContainer) streamContainer.classList.add('hidden');
    if (previewContainer) previewContainer.classList.add('hidden');

    this.setControlsMode(mode === 'primer' ? 'primer' : 'recovery');

    if (!panelContainer) return;
    panelContainer.classList.remove('hidden');

    if (mode === 'primer') {
      const companion = getCompanionCopy(store.getActivePet?.());
      panelContainer.innerHTML = renderPermissionPrimerCard({
        id: 'chore-permission-card',
        mode: 'primer',
        badgeIcon: 'photo_camera',
        title: 'Turn On Camera for Chore Proof?',
        description: `${companion.shortName} will cheer on your finished chore for +5 bonus coins, or you can pick a photo from your library.`,
        primaryAction: {
          id: 'chore-enable-camera-btn',
          label: 'Turn On Camera',
          icon: 'photo_camera'
        },
        secondaryAction: {
          id: 'chore-primer-browse-label',
          label: 'Browse Photos',
          icon: 'photo_library',
          isFileInput: true,
          fileInputId: 'chore-file-input-fallback'
        }
      });
    } else {
      const copy = errorCopy || sensorPermissionService.getSensorErrorCopy(mode, 'Camera');
      panelContainer.innerHTML = renderPermissionPrimerCard({
        id: 'chore-permission-card',
        mode: copy.kind,
        badgeIcon: 'shield',
        title: copy.title,
        description: copy.steps && copy.steps.length > 0 ? '' : copy.message,
        steps: copy.steps || [],
        primaryAction: {
          id: 'chore-recovery-browse-label',
          label: 'Browse Photos',
          icon: 'photo_library',
          isFileInput: true,
          fileInputId: 'chore-file-input-fallback'
        },
        secondaryAction: copy.canRetry
          ? {
              id: 'chore-retry-camera-btn',
              label: 'Try Camera Again',
              icon: 'refresh'
            }
          : null
      });
    }

    this.bindPermissionPanelEvents();
  }

  bindPermissionPanelEvents() {
    const enableBtn = document.getElementById('chore-enable-camera-btn');
    if (enableBtn) {
      enableBtn.addEventListener('click', () => {
        if (typeof Sound?.tap === 'function') Sound.tap();
        this.startCamera(this.openToken);
      });
    }

    const retryBtn = document.getElementById('chore-retry-camera-btn');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        if (typeof Sound?.tap === 'function') Sound.tap();
        this.startCamera(this.openToken);
      });
    }

    const fallbackFileInput = document.getElementById('chore-file-input-fallback');
    if (fallbackFileInput) {
      fallbackFileInput.onchange = (e) => {
        if (e.target.files && e.target.files[0]) {
          this.handleFileUpload(e.target.files[0]);
        }
      };
    }
  }

  async startCamera(token = this.openToken) {
    const video = document.getElementById('chore-camera-stream');
    if (!video) return;

    this.stopCamera();
    this.hasActiveStream = false;
    this.setSnapButtonActive(false);

    const { stream, error, classification } = await sensorPermissionService.requestCamera(
      {
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      },
      'Camera'
    );

    if (!this.isOpen || token !== this.openToken) {
      if (stream && typeof stream.getTracks === 'function') {
        stream.getTracks().forEach((track) => {
          try { track.stop(); } catch (err) { ignoreExpectedError('camera MediaStreamTrack already stopped', err); }
        });
      }
      return;
    }

    if (stream) {
      // Two quick startCamera() calls can both resolve: stop the older stream so the camera never stays on.
      if (this.stream && this.stream !== stream && typeof this.stream.getTracks === 'function') {
        this.stream.getTracks().forEach((track) => { try { track.stop(); } catch (err) { ignoreExpectedError('previous camera MediaStreamTrack already stopped', err); } });
      }
      this.stream = stream;
      this.hasActiveStream = true;
      this.permissionState = 'granted';
      this.errorState = null;

      video.srcObject = this.stream;
      if (typeof video.play === 'function') {
        try {
          const playRes = video.play();
          if (playRes && typeof playRes.catch === 'function') {
            playRes.catch((err) => ignoreExpectedError('camera preview autoplay blocked or element detached', err));
          }
        } catch (err) {
          ignoreExpectedError('camera preview play threw synchronously', err);
        }
      }

      const streamContainer = document.getElementById('chore-stream-container');
      const previewContainer = document.getElementById('chore-preview-container');
      const fallbackUpload = document.getElementById('chore-file-fallback-prompt');
      if (streamContainer) streamContainer.classList.remove('hidden');
      if (previewContainer) previewContainer.classList.add('hidden');
      if (fallbackUpload) fallbackUpload.classList.add('hidden');
      this.setControlsMode('camera');
      return;
    }

    console.warn('Camera access denied or unavailable, showing recovery card:', error?.name || error);
    this.hasActiveStream = false;
    this.errorState = classification || sensorPermissionService.classifySensorError(error, 'Camera');
    this.permissionState = this.errorState.kind === 'denied' ? 'denied' : this.permissionState;
    this.showPermissionPanel(this.errorState.kind, this.errorState);
  }

  stopCamera() {
    if (this.stream && typeof this.stream.getTracks === 'function') {
      this.stream.getTracks().forEach((track) => {
        try { track.stop(); } catch (err) { ignoreExpectedError('camera MediaStreamTrack already stopped on cleanup', err); }
      });
    }
    this.stream = null;
    this.hasActiveStream = false;
    const video = typeof document !== 'undefined' ? document.getElementById('chore-camera-stream') : null;
    if (video && 'srcObject' in video) {
      video.srcObject = null;
    }
  }

  capturePhoto() {
    const video = document.getElementById('chore-camera-stream');
    if (!video || !this.stream || !this.hasActiveStream) return false;

    const videoTracks = typeof this.stream.getVideoTracks === 'function'
      ? this.stream.getVideoTracks()
      : [];
    const hasLiveTrack = videoTracks.some((track) => track && track.readyState === 'live');
    if (!hasLiveTrack) return false;

    const width = Number(video.videoWidth) || 0;
    const height = Number(video.videoHeight) || 0;
    if (width <= 0 || height <= 0) return false;

    if (typeof video.readyState === 'number' && video.readyState < 2) return false;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    this.photoDataUrl = canvas.toDataURL('image/jpeg', 0.85);
    this.clearInlineNotice();
    this.stopCamera();
    this.showPreview();
    Sound.camera();
    return true;
  }

  async handleFileUpload(file) {
    if (!file) return;
    const token = this.openToken;
    this.clearInlineNotice();
    try {
      // Downscale/compress before storing -- an unprocessed phone camera
      // photo can be several MB, which bloats every subsequent state save
      // and cloud sync (see processPhotoFitWithinBounds's doc comment for
      // why this can't just reuse processProfilePhoto's square crop).
      const processedUrl = await processPhotoFitWithinBounds(file);
      if (!this.isOpen || token !== this.openToken) return;
      this.photoDataUrl = processedUrl;
      this.stopCamera();
      this.showPreview();
      Sound.camera();
    } catch (err) {
      if (!this.isOpen || token !== this.openToken) return;
      const mainInput = document.getElementById('chore-file-input');
      const fallbackInput = document.getElementById('chore-file-input-fallback');
      if (mainInput) mainInput.value = '';
      if (fallbackInput) fallbackInput.value = '';
      this.showInlineNotice(
        err?.message || 'Unable to load that photo. Please pick a JPG, PNG, or WebP image.',
        'error',
        { showRetryPicker: true }
      );
    }
  }

  showPreview() {
    const streamContainer = document.getElementById('chore-stream-container');
    const previewContainer = document.getElementById('chore-preview-container');
    const fallbackUpload = document.getElementById('chore-file-fallback-prompt');
    const previewImg = document.getElementById('chore-preview-img');

    if (streamContainer) streamContainer.classList.add('hidden');
    if (fallbackUpload) fallbackUpload.classList.add('hidden');
    if (previewContainer) previewContainer.classList.remove('hidden');
    if (previewImg) previewImg.src = safeImageUrl(this.photoDataUrl, '');
    this.setControlsMode('preview');
  }

  retake() {
    this.photoDataUrl = null;
    this.clearInlineNotice();
    const previewContainer = document.getElementById('chore-preview-container');
    if (previewContainer) previewContainer.classList.add('hidden');
    this.setSubmitButtonEnabled(false);
    this.checkPermissionAndInit(this.openToken);
  }

  _handleRejectedSubmission(result, hero) {
    this.isAnalyzing = false;
    this.resetSubmitButton();
    if (result?.error === 'ledger_migrating') {
      this.showInlineNotice('Your family rewards are updating right now. Please try again in a moment.', 'info');
      return;
    }
    const waiting = store.isTaskPendingApproval?.(this.task.id, hero?.id);
    this.showInlineNotice(
      waiting
        ? `"${this.task.title}" is already waiting for parent review.`
        : `"${this.task.title}" was already completed today.`,
      'info'
    );
  }

  async submitProof() {
    if (!this.photoDataUrl || !this.task || this.isAnalyzing) return;
    this.isAnalyzing = true;
    this.clearInlineNotice();

    const token = this.openToken;
    const task = this.task;
    const photoDataUrl = this.photoDataUrl;
    const state = store.getState();
    const hero = store.getSelectedHero?.() || state.selectedHero || {};
    const heroId = this.heroId || hero.id || null;
    const activePet = store.getActivePet?.() || null;

    const companion = getCompanionCopy(activePet);

    this._abortPendingAnalysis();
    const abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.submitAbortController = abortController;

    // Show AI loading state
    const submitBtn = document.getElementById('chore-submit-proof-btn');
    if (submitBtn) {
      submitBtn.innerHTML = `${renderIcon('sync', { className: 'animate-spin text-lg' })} ${companion.shortNameHtml} is Checking...`;
      submitBtn.classList.add('pointer-events-none');
    }

    try {
      // Analyze with Vision Service
      const analysis = await aiVisionChoreService.analyzeChorePhoto({
        taskId: task.id,
        taskTitle: task.title,
        heroId: heroId || hero.id,
        heroName: hero.name,
        ...(Number.isFinite(Number(hero.age)) && Number(hero.age) > 0 ? { childAge: Number(hero.age) } : {}),
        ...(hero.readingLevel ? { readingLevel: hero.readingLevel } : {}),
        ...(hero.gameDifficulty ? { gameDifficulty: hero.gameDifficulty } : {}),
        ...(Array.isArray(hero.interests) ? { interests: hero.interests } : {}),
        ...(Array.isArray(hero.focusHabits) ? { focusHabits: hero.focusHabits } : {}),
        petId: activePet?.id,
        petName: activePet?.name || companion.fullName,
        ...(activePet?.isCustom === true ? { customPet: activePet } : {}),
        photoDataUrl,
        householdId: state.household?.syncCode || '',
        ...(abortController ? { signal: abortController.signal } : {})
      });

      if (this.submitAbortController === abortController) {
        this.submitAbortController = null;
      }
      if (abortController?.signal?.aborted || this._isStaleSubmission(token, heroId)) {
        if (this.openToken === token) {
          this.isAnalyzing = false;
        }
        return;
      }

      // Submit into store with photo evidence & +5 bonus tokens!
      const guardedKidFeedback = typeof analysis?.feedbackForKid === 'string' && analysis.feedbackForKid.trim()
        ? guardReplyText(analysis.feedbackForKid, {
            petName: companion.shortName,
            childName: hero.name || 'Little Hero',
            heroId: heroId || hero.id
          }).text
        : analysis?.feedbackForKid;
      const result = store.submitChoreWithPhoto({
        task,
        heroId,
        photoUrl: analysis.photoUrl,
        aiConfidence: analysis.confidenceScore,
        aiFeedback: analysis.parentRecommendation,
        kidFeedback: guardedKidFeedback,
        badgeEarned: analysis.badgeEarned
      });

      if (result?.alreadyDone || result?.success === false) {
        this._handleRejectedSubmission(result, hero);
        return;
      }

      Sound.fanfare();
      confetti({
        particleCount: 80,
        spread: 90,
        origin: { y: 0.6 },
        colors: ['#2ecc71', '#ffb961', '#3498db', '#f1c40f']
      });

      this.close();
    } catch (err) {
      if (this.submitAbortController === abortController) {
        this.submitAbortController = null;
      }
      if (
        err?.name === 'AbortError' ||
        abortController?.signal?.aborted ||
        this._isStaleSubmission(token, heroId)
      ) {
        if (this.openToken === token) {
          this.isAnalyzing = false;
          if (this.isOpen) {
            this.resetSubmitButton();
          }
        }
        return;
      }
      console.error('Error submitting chore proof:', err);
      // Fallback submit -- verification could not run, so report that honestly
      const fallbackResult = store.submitChoreWithPhoto({
        task,
        heroId,
        photoUrl: photoDataUrl,
        aiConfidence: 0,
        aiFeedback: 'AI verification unavailable -- please review this photo manually.',
        kidFeedback: `Great job snapping proof! ${companion.shortName} is super happy! ${companion.emoji}⭐`,
        badgeEarned: undefined
      });
      if (fallbackResult?.alreadyDone || fallbackResult?.success === false) {
        this._handleRejectedSubmission(fallbackResult, hero);
        return;
      }
      this.close();
    }
  }

  render() {
    let existing = document.getElementById('chore-photo-modal-root');
    if (existing) existing.remove();

    const companion = getCompanionCopy(store.getActivePet?.());
    const root = document.createElement('div');
    root.id = 'chore-photo-modal-root';
    root.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-md animate-fade-in';

    root.innerHTML = `
      <div ${modalDialogAttrs('chore-photo-proof', 'chore-photo-modal-title')} class="bg-[#111827] rounded-[28px] border-2 border-emerald-400/80 max-w-md w-full overflow-hidden shadow-2xl flex flex-col relative">
        
        <!-- Header with Cheering Rex Frame -->
        <div class="bg-linear-to-r from-emerald-400 via-emerald-500 to-teal-500 px-4 py-4 text-white flex items-center justify-between gap-2 relative">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-full bg-white/20 backdrop-blur-xs flex items-center justify-center shrink-0 border border-white/30">
              ${renderIcon('photo_camera', { className: 'text-2xl text-white' })}
            </div>
            <div class="min-w-0">
              <h2 id="chore-photo-modal-title" class="font-headline text-lg font-black leading-tight tracking-tight">Snap Chore Proof</h2>
              <p class="text-xs text-emerald-50 font-semibold truncate max-w-[180px] sm:max-w-[220px]">${escapeHtml(this.task.title)}</p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <span class="bg-amber-400 text-slate-900 text-[10px] font-black uppercase px-2.5 py-1 rounded-full shadow-xs tracking-wide">
              +5 BONUS
            </span>
            ${renderIconButton({ icon: 'close', label: 'Close Photo Proof', id: 'chore-modal-close-btn', className: 'w-10 h-10 min-w-[40px] min-h-[40px] rounded-full bg-black/20 hover:bg-black/35 text-white flex items-center justify-center transition-transform active:scale-90 cursor-pointer', title: 'Close Photo Proof', iconClass: 'text-xl' })}
          </div>
        </div>

        <!-- Camera / Preview / Permission Viewport -->
        <div class="p-4 flex flex-col items-center gap-4">
          <div id="chore-inline-notice" role="alert" aria-live="assertive" class="hidden w-full"></div>
          
          <div id="chore-viewport-box" class="relative w-full rounded-2xl overflow-hidden flex items-center justify-center">
            
            <!-- Video Stream (hidden until camera is granted and active) -->
            <div id="chore-stream-container" class="hidden w-full h-full relative flex items-center justify-center">
              <video id="chore-camera-stream" class="w-full h-full object-cover" playsinline autoplay muted></video>
              
              <!-- Rex Cheering Camera Overlay Frame -->
              <div class="absolute inset-0 pointer-events-none border-4 border-dashed border-emerald-400/50 rounded-2xl flex flex-col justify-between p-3">
                <div class="flex justify-between items-center text-xs font-black text-emerald-300 bg-slate-900/90 px-2.5 py-1 rounded-full w-max shadow-sm">
                  <span>${companion.emojiHtml} ${companion.shortNameHtml}: Point camera at your chore!</span>
                </div>
                <div class="self-end bg-amber-400 text-slate-900 text-[10px] font-black px-2 py-0.5 rounded-full shadow-sm">
                  Proof = +5 Extra Coins 🪙
                </div>
              </div>
            </div>

            <!-- Captured Image Preview -->
            <div id="chore-preview-container" class="w-full h-full hidden relative">
              <img id="chore-preview-img" class="w-full h-full object-cover" alt="Proof Preview" />
              <div class="absolute bottom-2 left-2 badge-accent-primary text-xs font-black px-3 py-1 rounded-xl flex items-center gap-1 shadow-sm">
                ${renderIcon('check_circle', { className: 'text-sm' })} Ready to Send!
              </div>
            </div>

            <!-- Inline Permission Primer / Recovery Card -->
            <div id="chore-file-fallback-prompt" class="w-full">
              <div class="w-full rounded-2xl bg-slate-800/75 border border-emerald-500/30 p-5 text-center text-xs text-slate-300 font-semibold">
                Checking camera readiness...
              </div>
            </div>

          </div>

          <!-- Controls Bar -->
          <div class="w-full flex items-center justify-between gap-3 pt-1">
            <!-- Left: Helper note when primer/recovery is shown, or Gallery Upload Button when camera/preview is active -->
            <p id="chore-controls-helper" class="text-slate-400 text-xs font-medium">
              Select a photo to send
            </p>
            <label id="chore-upload-label" for="chore-file-input" class="hidden relative bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 font-headline text-xs font-bold px-3 py-2.5 min-h-[44px] rounded-2xl flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-xs focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 focus-within:ring-offset-slate-900" title="Choose from gallery">
              ${renderIcon('add_photo_alternate', { className: 'text-lg text-emerald-400' })}
              <span class="hidden sm:inline">Upload</span>
              <input type="file" id="chore-file-input" accept="image/*" aria-label="Upload chore proof photo from gallery" class="sr-only" />
            </label>

            <!-- Snap / Retake Center Button -->
            <div class="flex items-center gap-2">
              <button id="chore-snap-btn" type="button" disabled aria-hidden="true" class="hidden bg-linear-to-r from-emerald-500 to-teal-500 text-white font-headline text-sm font-black px-6 py-3 min-h-[48px] rounded-2xl chunky-btn shadow-lg flex items-center gap-2 hover:brightness-110 active:scale-95 cursor-pointer">
                ${renderIcon('photo_camera', { className: 'text-xl' })}
                <span>Snap Photo!</span>
              </button>

              <button id="chore-retake-btn" type="button" class="hidden bg-slate-800 text-slate-200 font-headline text-xs font-bold px-4 py-3 min-h-[44px] rounded-2xl border border-slate-600 active:scale-95 flex items-center gap-1 cursor-pointer">
                ${renderIcon('replay', { className: 'text-sm' })} Retake
              </button>
            </div>

            <!-- Submit Button -->
            <button id="chore-submit-proof-btn" type="button" disabled class="opacity-50 pointer-events-none cursor-not-allowed bg-linear-to-r from-amber-400 to-amber-500 text-slate-900 font-headline text-sm font-bold px-5 py-2.5 min-h-[44px] rounded-full shadow-[0_3px_0_0_#92400e] flex items-center gap-1.5 hover:brightness-110 active:scale-95">
              <span>Send</span>
              ${renderIcon('send', { className: 'text-base' })}
            </button>
          </div>

        </div>

        <!-- Footer Encouragement -->
        <div class="border-t border-slate-800 bg-slate-900/50 px-4 py-3 flex items-center justify-between gap-2 text-[11px] font-semibold">
          <span class="flex items-center gap-1.5 text-slate-300">
            <span class="text-amber-400">✨</span> ${companion.shortNameHtml} and Mom/Dad will see your photo!
          </span>
          <span class="text-amber-400 font-bold text-right shrink-0">Optional bonus quest</span>
        </div>

      </div>
    `;

    document.body.appendChild(root);
  }

  bindEvents() {
    const closeBtn = document.getElementById('chore-modal-close-btn');
    if (closeBtn) closeBtn.onclick = () => this.close();

    const snapBtn = document.getElementById('chore-snap-btn');
    if (snapBtn) snapBtn.onclick = () => this.capturePhoto();

    const retakeBtn = document.getElementById('chore-retake-btn');
    if (retakeBtn) retakeBtn.onclick = () => this.retake();

    const submitBtn = document.getElementById('chore-submit-proof-btn');
    if (submitBtn) submitBtn.onclick = () => this.submitProof();

    const fileInput = document.getElementById('chore-file-input');
    if (fileInput) {
      fileInput.onchange = (e) => {
        if (e.target.files && e.target.files[0]) {
          this.handleFileUpload(e.target.files[0]);
        }
      };
    }

    this.bindPermissionPanelEvents();
  }
}

export const chorePhotoProofModal = new ChorePhotoProofModal();

registerModalDismissHandler('chore-photo-proof', () => {
  if (!chorePhotoProofModal.isOpen) return false;
  chorePhotoProofModal.close();
  return true;
});
