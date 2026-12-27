import { getCompanionCopy } from '../utils/userCopy.js';
import { store } from '../state/store.js';

const MAX_CONCURRENT_HERO_SYNCS = 4;

function createAbortError() {
  const err = new Error('Chore photo analysis aborted');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

/**
 * Service to handle client-side image compression, offline queuing,
 * and AI vision analysis for chore photo proof submissions.
 */
class AIVisionChoreService {
  constructor() {
    this.storageKey = 'little_heroes_offline_chore_proofs';
    this._syncPromise = null;
    this.maxConcurrentHeroSyncs = MAX_CONCURRENT_HERO_SYNCS;
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.syncOfflineProofs();
      });
    }
  }

  /**
   * Compresses an image file or base64 data URL using an in-memory canvas.
   * Ensures output is lightweight (< 250KB WebP or JPEG).
   * @param {File|string} source - File object or data URL string
   * @param {number} [maxWidth=1024]
   * @param {number} [maxHeight=1024]
   * @param {number} [quality=0.82]
   * @returns {Promise<string>} Compressed base64 data URL
   */
  async compressImage(source, maxWidth = 1024, maxHeight = 1024, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > maxWidth || height > maxHeight) {
          if (width / height > maxWidth / maxHeight) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxHeight) / height);
            maxHeight = height;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        // Export as WebP if supported, fallback to JPEG
        let dataUrl;
        try {
          dataUrl = canvas.toDataURL('image/webp', quality);
          if (!dataUrl.startsWith('data:image/webp')) {
            dataUrl = canvas.toDataURL('image/jpeg', quality);
          }
        } catch {
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }

        resolve(dataUrl);
      };

      img.onerror = (err) => reject(new Error('Failed to load image for compression: ' + err.message));

      if (typeof source === 'string') {
        img.src = source;
      } else if (source instanceof Blob || source instanceof File) {
        const reader = new FileReader();
        reader.onload = (e) => {
          img.src = e.target.result;
        };
        reader.onerror = (e) => reject(new Error('Failed to read file: ' + e.target.error));
        reader.readAsDataURL(source);
      } else {
        reject(new Error('Invalid image source type provided'));
      }
    });
  }

  /**
   * Intelligently analyzes a chore photo with Gemini 2.5 Flash / Cloud Function,
   * with robust offline and category-based heuristic fallbacks.
   * @param {Object} params
   * @param {string} params.taskId
   * @param {string} params.taskTitle
   * @param {string} [params.heroId]
   * @param {string} [params.heroName='Little Hero']
   * @param {string} [params.childName]
   * @param {number} [params.childAge]
   * @param {string} [params.ageTier]
   * @param {string} [params.readingLevel]
   * @param {string} [params.gameDifficulty]
   * @param {string[]} [params.interests]
   * @param {string[]} [params.focusHabits]
   * @param {string} [params.tone]
   * @param {string[]} [params.avoidTopics]
   * @param {string} [params.petId]
   * @param {string} [params.petName]
   * @param {Object} [params.customPet]
   * @param {string} params.photoDataUrl
   * @param {string} [params.householdId='']
   * @param {AbortSignal} [params.signal]
   * @returns {Promise<{verified: boolean, confidenceScore: number, feedbackForKid: string, parentRecommendation: string, xpEarned: number, coinsEarned: number, badgeEarned?: string, photoUrl: string}>}
   */
  async analyzeChorePhoto({
    taskId,
    taskTitle,
    heroId,
    heroName = 'Little Hero',
    childName,
    childAge,
    ageTier,
    readingLevel,
    gameDifficulty,
    interests,
    focusHabits,
    tone,
    avoidTopics,
    petId,
    petName,
    customPet,
    photoDataUrl,
    householdId = '',
    signal = undefined
  }) {
    throwIfAborted(signal);

    const resolvedHeroName = (typeof childName === 'string' && childName.trim())
      || (typeof heroName === 'string' && heroName.trim())
      || 'Little Hero';
    const activePet = store.getActivePet?.() || null;
    const resolvedPetForCopy = petName || customPet?.name
      ? {
          ...(activePet && (!petId || String(activePet.id) === String(petId)) ? activePet : {}),
          ...(customPet && typeof customPet === 'object' ? customPet : {}),
          ...(petName ? { name: petName } : {})
        }
      : activePet;
    const companion = getCompanionCopy(resolvedPetForCopy);

    // Compress first to minimize memory & upload bandwidth
    throwIfAborted(signal);
    let compressedUrl = photoDataUrl;
    try {
      compressedUrl = await this.compressImage(photoDataUrl);
    } catch (e) {
      throwIfAborted(signal);
      console.warn('Image compression skipped, using original:', e);
    }
    throwIfAborted(signal);

    // Persist photo to Cloud Storage if available and linked to a household (non-blocking)
    let finalPhotoUrl = compressedUrl;
    const activeHouseholdId = String(householdId || '').trim();
    if (activeHouseholdId) {
      try {
        const { firebaseStorageService } = await import('./firebaseStorageService.js');
        throwIfAborted(signal);
        if (firebaseStorageService.isReady()) {
          const uploadResult = await firebaseStorageService.uploadChorePhotoProof(
            activeHouseholdId,
            resolvedHeroName,
            taskId,
            compressedUrl
          );
          throwIfAborted(signal);
          if (uploadResult?.downloadUrl) {
            finalPhotoUrl = uploadResult.downloadUrl;
          }
        }
      } catch (storageErr) {
        if (storageErr?.name === 'AbortError' || signal?.aborted) {
          throw createAbortError();
        }
        console.warn('[AIVisionChoreService] Cloud storage upload notice:', storageErr);
      }
    }
    throwIfAborted(signal);

    const sharedContext = {
      heroId: heroId || resolvedHeroName,
      heroName: resolvedHeroName,
      childName: resolvedHeroName,
      ...(childAge !== undefined ? { childAge } : {}),
      ...(ageTier !== undefined ? { ageTier } : {}),
      ...(readingLevel !== undefined ? { readingLevel } : {}),
      ...(gameDifficulty !== undefined ? { gameDifficulty } : {}),
      ...(Array.isArray(interests) ? { interests } : {}),
      ...(Array.isArray(focusHabits) ? { focusHabits } : {}),
      ...(tone !== undefined ? { tone } : {}),
      ...(Array.isArray(avoidTopics) ? { avoidTopics } : {}),
      ...(petId !== undefined ? { petId } : {}),
      ...(petName !== undefined ? { petName } : {}),
      ...(customPet ? { customPet } : {})
    };

    // Try cloud function verification if online. Whatever it honestly reports
    // (verified or not) is returned as-is -- it must never be silently
    // overridden into a fabricated approval, since the Parent Portal shows
    // this confidence score / recommendation as if it were a real AI check.
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        const { cloudFunctionsService } = await import('./cloudFunctionsService.js');
        throwIfAborted(signal);
        const cloudResult = await cloudFunctionsService.verifyChoreSubmission({
          ...sharedContext,
          taskId,
          taskTitle,
          evidenceText: 'Submitted via Little Heroes Kid Camera',
          evidenceImageBase64: compressedUrl.split(',')[1] || compressedUrl
        });
        throwIfAborted(signal);

        if (cloudResult) {
          return {
            ...cloudResult,
            photoUrl: finalPhotoUrl
          };
        }
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) {
          throw createAbortError();
        }
        console.warn('Cloud chore verification failed:', err);
      }
    } else {
      throwIfAborted(signal);
      // Offline: queue for background sync
      this.queueOfflineProof({
        ...sharedContext,
        taskId,
        taskTitle,
        photoUrl: finalPhotoUrl,
        timestamp: Date.now()
      });
    }

    throwIfAborted(signal);
    // Verification could not be performed (offline, or the cloud call
    // failed above) -- report that honestly instead of guessing "Approve"
    // with a fabricated confidence score.
    return {
      verified: false,
      confidenceScore: 0,
      feedbackForKid: `Nice job, ${resolvedHeroName}! ${companion.shortName} will check your photo with a grown-up soon! ${companion.emoji}`,
      parentRecommendation: 'AI verification unavailable -- please review this photo manually.',
      xpEarned: 0,
      coinsEarned: 0,
      badgeEarned: undefined,
      photoUrl: finalPhotoUrl
    };
  }

  /**
   * Queues an offline proof in localStorage
   */
  queueOfflineProof(proof) {
    try {
      const existing = JSON.parse(localStorage.getItem(this.storageKey) || '[]');
      existing.push(proof);
      localStorage.setItem(this.storageKey, JSON.stringify(existing));
    } catch (e) {
      console.warn('Failed to queue offline proof to localStorage:', e);
    }
  }

  /**
   * Syncs queued offline proofs when internet connectivity is restored.
   * Deduplicates overlapping runs with an in-flight guard and runs distinct
   * hero chains concurrently under a bounded worker pool while keeping each
   * hero's own proofs strictly serial.
   */
  syncOfflineProofs() {
    if (this._syncPromise) {
      return this._syncPromise;
    }

    const run = this._runOfflineProofSync().finally(() => {
      if (this._syncPromise === run) {
        this._syncPromise = null;
      }
    });
    this._syncPromise = run;
    return run;
  }

  async _runOfflineProofSync() {
    try {
      const queue = JSON.parse(localStorage.getItem(this.storageKey) || '[]');
      if (!Array.isArray(queue) || !queue.length) return;

      console.log('🌐 Syncing ' + queue.length + ' offline chore proofs...');

      let cloudFunctionsService;
      try {
        ({ cloudFunctionsService } = await import('./cloudFunctionsService.js'));
      } catch (err) {
        // Still offline for this chunk: keep the whole queue for the next sync.
        console.warn('[AIVisionChoreService] Cloud verification unavailable, keeping queued proofs:', err?.message || err);
        return;
      }

      // Group proofs by hero in insertion order. Proofs missing both heroId
      // and heroName share the empty-string bucket so household-level
      // cooldowns remain strictly serialized.
      const heroBuckets = new Map();
      for (let index = 0; index < queue.length; index += 1) {
        const item = queue[index];
        const heroKey = String(item?.heroId || item?.heroName || '').trim();
        let bucket = heroBuckets.get(heroKey);
        if (!bucket) {
          bucket = [];
          heroBuckets.set(heroKey, bucket);
        }
        bucket.push({ item, index });
      }

      const failedIndices = new Set();
      const bucketEntries = Array.from(heroBuckets.values());
      const workerCap = Number.isInteger(this.maxConcurrentHeroSyncs) && this.maxConcurrentHeroSyncs > 0
        ? this.maxConcurrentHeroSyncs
        : MAX_CONCURRENT_HERO_SYNCS;
      const concurrency = Math.max(1, Math.min(workerCap, bucketEntries.length));
      let nextBucketIndex = 0;

      const processHeroBucket = async (bucket) => {
        for (let i = 0; i < bucket.length; i += 1) {
          const { item, index } = bucket[i];
          try {
            await cloudFunctionsService.verifyChoreSubmission({
              heroId: item.heroId || item.heroName,
              ...(item.heroName ? { heroName: item.heroName } : {}),
              ...(item.childName ? { childName: item.childName } : {}),
              taskId: item.taskId,
              taskTitle: item.taskTitle,
              ...(item.childAge !== undefined ? { childAge: item.childAge } : {}),
              ...(item.ageTier !== undefined ? { ageTier: item.ageTier } : {}),
              ...(item.readingLevel !== undefined ? { readingLevel: item.readingLevel } : {}),
              ...(item.gameDifficulty !== undefined ? { gameDifficulty: item.gameDifficulty } : {}),
              ...(Array.isArray(item.interests) ? { interests: item.interests } : {}),
              ...(Array.isArray(item.focusHabits) ? { focusHabits: item.focusHabits } : {}),
              ...(item.tone !== undefined ? { tone: item.tone } : {}),
              ...(Array.isArray(item.avoidTopics) ? { avoidTopics: item.avoidTopics } : {}),
              ...(item.petId !== undefined ? { petId: item.petId } : {}),
              ...(item.petName !== undefined ? { petName: item.petName } : {}),
              ...(item.customPet ? { customPet: item.customPet } : {}),
              evidenceText: 'Submitted via Little Heroes Kid Camera',
              evidenceImageBase64: item.photoUrl?.split(',')[1] || item.photoUrl
            });
          } catch (err) {
            failedIndices.add(index);
            if (err?.code === 'resource-exhausted' || err?.code === 'functions/resource-exhausted') {
              for (let j = i + 1; j < bucket.length; j += 1) {
                failedIndices.add(bucket[j].index);
              }
              break;
            }
          }
        }
      };

      const runWorker = async () => {
        while (nextBucketIndex < bucketEntries.length) {
          const bucket = bucketEntries[nextBucketIndex];
          nextBucketIndex += 1;
          await processHeroBucket(bucket);
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

      const remaining = [];
      for (let index = 0; index < queue.length; index += 1) {
        if (failedIndices.has(index)) {
          remaining.push(queue[index]);
        }
      }

      // Preserve any proofs queued while this sync pass was in flight.
      let appendedDuringSync = [];
      try {
        const latestQueue = JSON.parse(localStorage.getItem(this.storageKey) || '[]');
        if (Array.isArray(latestQueue) && latestQueue.length > queue.length) {
          appendedDuringSync = latestQueue.slice(queue.length);
        }
      } catch (readErr) {
        console.warn('[AIVisionChoreService] Failed to re-read offline proof queue after sync:', readErr);
      }

      const nextQueue = remaining.concat(appendedDuringSync);
      localStorage.setItem(this.storageKey, JSON.stringify(nextQueue));
      if (nextQueue.length === 0) {
        console.log('✅ All offline chore proofs successfully synchronized!');
      }
    } catch (err) {
      console.warn('Error during offline proof sync:', err);
    }
  }
}

export const aiVisionChoreService = new AIVisionChoreService();
