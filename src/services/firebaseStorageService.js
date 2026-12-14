/**
 * Little Heroes Adventures - Cloud Storage Service
 * 
 * Direct Firebase Storage & Google Cloud Storage SDK integration for:
 * - Chore completion photo proofs
 * - Hero avatars & toddler drawings
 * - Bedtime stories, illustrations & lullaby audio assets
 * 
 * Includes offline resilience, upload progress callbacks, metadata attribution,
 * and automatic fallbacks to preserve seamless toddler/parent UX.
 */

import * as firebaseCfg from "../config/firebase.js";
import { sendThrottledOpsAlert } from "./parentNotifyService.js";
import { ignoreExpectedError } from "./telemetryService.js";

// Attribution tag for Google Cloud Storage operations
const STORAGE_ATTRIBUTION_METADATA = {
  agent: "gcs-skills/1.0",
  skill: "google-cloud-storage-basics",
  app: "littleheroes-g1",
  version: "1.0.0"
};

let _storageSdkPromise = null;
function loadStorageSdk() {
  if (!_storageSdkPromise) {
    _storageSdkPromise = import("firebase/storage").catch((err) => {
      // Retry on the next upload instead of remembering an offline chunk failure.
      _storageSdkPromise = null;
      throw err;
    });
  }
  return _storageSdkPromise;
}

class FirebaseStorageService {
  constructor() {
    this._storage = null;
    this._storageExplicitlyCleared = false;
    this._sdk = null;
    this.isAvailable = Boolean(firebaseCfg.isStorageAvailable);
    this.bucketName = firebaseCfg.firebaseConfig?.storageBucket || "little-heroes-quest-8842.firebasestorage.app";
    this.memoryCache = new Map();
  }

  get storage() {
    return this._storage;
  }

  set storage(val) {
    this._storage = val;
    this._storageExplicitlyCleared = val === null;
  }

  /**
   * Lazily initializes Firebase Storage SDK and instance on first use.
   */
  async _ensureStorage() {
    if (this._storageExplicitlyCleared) return false;
    if (this._storage && this._sdk) return true;
    try {
      const storagePromise = typeof firebaseCfg.getFirebaseStorage === 'function'
        ? firebaseCfg.getFirebaseStorage()
        : Promise.resolve(firebaseCfg.storage || null);
      const [storageInstance, sdk] = await Promise.all([
        storagePromise,
        loadStorageSdk()
      ]);
      if (storageInstance && sdk) {
        this._storage = storageInstance;
        this._sdk = sdk;
        this.isAvailable = true;
        return true;
      }
    } catch (err) {
      console.warn('[FirebaseStorage] Lazy initialization notice:', err?.message || err);
    }
    return false;
  }

  /**
   * Check if Cloud Storage is ready or configured for lazy initialization.
   * @returns {boolean}
   */
  isReady() {
    return Boolean(this.storage || this.isAvailable || firebaseCfg.isStorageAvailable);
  }

  /**
   * Create a storage reference
   * @param {string} path - Storage path (e.g., 'households/abc/chores/123.webp')
   * @returns {StorageReference|null}
   */
  getRef(path) {
    if (!this.storage || !this._sdk) {
      console.warn(`[FirebaseStorage] Storage not initialized for path: ${path}`);
      return null;
    }
    const cleanPath = path.startsWith('/') ? path.slice(1) : path;
    return this._sdk.ref(this.storage, cleanPath);
  }

  /**
   * Upload a File or Blob with optional progress tracking
   * @param {string} path - Target storage path
   * @param {Blob|File} fileOrBlob - File or Blob object
   * @param {Object} [options] - Options including metadata and onProgress callback
   * @returns {Promise<{ downloadUrl: string, fullPath: string, size: number, name: string }>}
   */
  async uploadFile(path, fileOrBlob, options = {}) {
    await this._ensureStorage();
    const { onProgress, metadata = {} } = options;
    const storageRef = this.getRef(path);

    if (!storageRef || !this._sdk) {
      console.warn(`[FirebaseStorage] Storage unavailable. Using local fallback for ${path}`);
      this._recordStorageFallback('uploadFile', path, { code: 'storage-unavailable', message: 'Storage unavailable' });
      return this._handleFallbackUpload(path, fileOrBlob);
    }

    const { uploadBytes, uploadBytesResumable, getDownloadURL } = this._sdk;

    const mergedMetadata = {
      contentType: fileOrBlob.type || 'application/octet-stream',
      customMetadata: {
        ...STORAGE_ATTRIBUTION_METADATA,
        ...(metadata.customMetadata || {}),
        uploadedAt: new Date().toISOString()
      },
      ...metadata
    };

    try {
      if (typeof onProgress === 'function') {
        const uploadTask = uploadBytesResumable(storageRef, fileOrBlob, mergedMetadata);

        return new Promise((resolve, reject) => {
          uploadTask.on(
            'state_changed',
            (snapshot) => {
              const progress = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
              onProgress({
                progress: Math.round(progress),
                bytesTransferred: snapshot.bytesTransferred,
                totalBytes: snapshot.totalBytes,
                state: snapshot.state
              });
            },
            (error) => {
              console.error(`[FirebaseStorage] Resumable upload failed for ${path}:`, error);
              this._recordStorageFallback('uploadFile_resumable', path, error);
              resolve(this._handleFallbackUpload(path, fileOrBlob));
            },
            async () => {
              const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
              resolve({
                downloadUrl,
                fullPath: uploadTask.snapshot.ref.fullPath,
                name: uploadTask.snapshot.ref.name,
                size: uploadTask.snapshot.totalBytes
              });
            }
          );
        });
      } else {
        const snapshot = await uploadBytes(storageRef, fileOrBlob, mergedMetadata);
        const downloadUrl = await getDownloadURL(snapshot.ref);
        return {
          downloadUrl,
          fullPath: snapshot.ref.fullPath,
          name: snapshot.ref.name,
          size: snapshot.metadata.size
        };
      }
    } catch (err) {
      console.error(`[FirebaseStorage] Upload failed for ${path}:`, err);
      this._recordStorageFallback('uploadFile', path, err);
      return this._handleFallbackUpload(path, fileOrBlob);
    }
  }

  /**
   * Upload a base64 / data-url string directly to Cloud Storage
   * @param {string} path - Target storage path
   * @param {string} dataUrl - 'data:image/webp;base64,...' or raw base64 string
   * @param {Object} [options] - Optional custom metadata
   * @returns {Promise<{ downloadUrl: string, fullPath: string }>}
   */
  async uploadDataUrl(path, dataUrl, options = {}) {
    await this._ensureStorage();
    const storageRef = this.getRef(path);

    if (!storageRef || !dataUrl || !this._sdk) {
      console.warn(`[FirebaseStorage] Storage unavailable or invalid data URL for ${path}`);
      const reason = !storageRef ? 'storage-unavailable' : 'invalid-data-url';
      this._recordStorageFallback('uploadDataUrl', path, { code: reason, message: reason });
      return {
        downloadUrl: dataUrl,
        fullPath: path,
        isFallback: true
      };
    }

    const { uploadString, getDownloadURL } = this._sdk;

    try {
      // Determine format
      const isDataUrl = dataUrl.startsWith('data:');
      const format = isDataUrl ? 'data_url' : 'base64';

      // Detect MIME type from header if data URL
      let contentType = 'image/webp';
      if (isDataUrl) {
        const match = dataUrl.match(/^data:([^;]+);/);
        if (match) contentType = match[1];
      }

      const metadata = {
        contentType,
        customMetadata: {
          ...STORAGE_ATTRIBUTION_METADATA,
          ...(options.customMetadata || {}),
          uploadedAt: new Date().toISOString()
        }
      };

      const snapshot = await uploadString(storageRef, dataUrl, format, metadata);
      const downloadUrl = await getDownloadURL(snapshot.ref);

      return {
        downloadUrl,
        fullPath: snapshot.ref.fullPath,
        name: snapshot.ref.name,
        isFallback: false
      };
    } catch (err) {
      console.error(`[FirebaseStorage] uploadDataUrl failed for ${path}:`, err);
      this._recordStorageFallback('uploadDataUrl', path, err);
      return {
        downloadUrl: dataUrl,
        fullPath: path,
        isFallback: true,
        error: err.message
      };
    }
  }

  /**
   * Upload a JavaScript object as a JSON object file in Cloud Storage
   * @param {string} path - Storage path (e.g. 'bedtime/stories/story_123.json')
   * @param {Object} jsonObject - The data to serialize
   * @param {Object} [options]
   * @returns {Promise<{ downloadUrl: string, fullPath: string }>}
   */
  async uploadJson(path, jsonObject, options = {}) {
    const jsonString = JSON.stringify(jsonObject, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    return this.uploadFile(path, blob, {
      ...options,
      metadata: {
        contentType: 'application/json',
        ...(options.metadata || {})
      }
    });
  }

  /**
   * Retrieve the public / signed download URL for an object
   * @param {string} path - Storage path
   * @returns {Promise<string|null>}
   */
  async getDownloadURL(path) {
    await this._ensureStorage();
    const storageRef = this.getRef(path);
    if (!storageRef || !this._sdk) {
      return this.memoryCache.get(path) || null;
    }

    try {
      return await this._sdk.getDownloadURL(storageRef);
    } catch (err) {
      console.warn(`[FirebaseStorage] Failed to get download URL for ${path}:`, err.message);
      return this.memoryCache.get(path) || null;
    }
  }

  /**
   * Delete an object from Cloud Storage
   * @param {string} path - Storage path
   * @returns {Promise<boolean>}
   */
  async deleteFile(path) {
    await this._ensureStorage();
    const storageRef = this.getRef(path);
    if (!storageRef || !this._sdk) return false;

    try {
      await this._sdk.deleteObject(storageRef);
      this.memoryCache.delete(path);
      return true;
    } catch (err) {
      console.error(`[FirebaseStorage] Delete failed for ${path}:`, err);
      return false;
    }
  }

  /**
   * List all objects and prefixes in a storage folder
   * @param {string} folderPath - Path to directory
   * @returns {Promise<{ items: Array<{ name: string, fullPath: string }>, prefixes: string[] }>}
   */
  async listAllFiles(folderPath) {
    await this._ensureStorage();
    const storageRef = this.getRef(folderPath);
    if (!storageRef || !this._sdk) return { items: [], prefixes: [] };

    try {
      const res = await this._sdk.listAll(storageRef);
      const items = res.items.map(item => ({
        name: item.name,
        fullPath: item.fullPath
      }));
      const prefixes = res.prefixes.map(prefix => prefix.fullPath);
      return { items, prefixes };
    } catch (err) {
      console.error(`[FirebaseStorage] listAll failed for ${folderPath}:`, err);
      return { items: [], prefixes: [] };
    }
  }

  // =========================================================================
  // DOMAIN-SPECIFIC HIGH-LEVEL HELPERS
  // =========================================================================

  /**
   * Specialized helper to upload a Chore Photo Proof
   * Path: households/{householdId}/chores/{choreId}_{timestamp}.webp
   * @param {string} householdId - Household identifier
   * @param {string} heroId - Hero completing the chore
   * @param {string} choreId - Chore identifier
   * @param {string|Blob|File} imageSource - Base64 data URL, Blob, or File
   * @returns {Promise<{ downloadUrl: string, storagePath: string, isFallback: boolean }>}
   */
  async uploadChorePhotoProof(householdId = 'demo-household', heroId = 'hero', choreId = 'chore', imageSource) {
    const safeHousehold = householdId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeChore = choreId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = Date.now();
    const storagePath = `households/${safeHousehold}/chores/${safeChore}_${heroId}_${timestamp}.webp`;

    const customMetadata = {
      householdId: safeHousehold,
      heroId,
      choreId: safeChore,
      category: 'chore_proof'
    };

    if (typeof imageSource === 'string' && imageSource.startsWith('data:')) {
      const res = await this.uploadDataUrl(storagePath, imageSource, { customMetadata });
      return {
        downloadUrl: res.downloadUrl,
        storagePath: res.fullPath,
        isFallback: !!res.isFallback
      };
    } else if (imageSource instanceof Blob || (typeof File !== 'undefined' && imageSource instanceof File)) {
      const res = await this.uploadFile(storagePath, imageSource, {
        metadata: { customMetadata }
      });
      return {
        downloadUrl: res.downloadUrl,
        storagePath: res.fullPath,
        isFallback: !!res.isFallback
      };
    } else {
      console.warn('[FirebaseStorage] Invalid imageSource provided for chore proof');
      return {
        downloadUrl: typeof imageSource === 'string' ? imageSource : '',
        storagePath,
        isFallback: true
      };
    }
  }

  /**
   * Specialized helper to upload a custom Hero Avatar image
   * Path: households/{householdId}/heroes/{heroId}/avatar_{timestamp}.webp
   * @param {string} householdId - Active household identifier
   * @param {string} heroId - Hero identifier
   * @param {string|Blob} imageSource - Data URL or Blob
   * @returns {Promise<{ downloadUrl: string, storagePath: string, isFallback?: boolean }>}
   */
  async uploadHeroAvatar(householdId, heroId = 'default_hero', imageSource) {
    const safeHousehold = String(householdId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (!safeHousehold) {
      console.warn('[FirebaseStorage] uploadHeroAvatar requires a valid householdId');
      return {
        downloadUrl: typeof imageSource === 'string' ? imageSource : '',
        storagePath: '',
        isFallback: true
      };
    }

    const safeHeroId = String(heroId || 'default_hero').replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestamp = Date.now();
    const storagePath = `households/${safeHousehold}/heroes/${safeHeroId}/avatar_${timestamp}.webp`;

    const customMetadata = {
      householdId: safeHousehold,
      heroId: safeHeroId,
      category: 'hero_avatar'
    };

    if (typeof imageSource === 'string' && imageSource.startsWith('data:')) {
      const res = await this.uploadDataUrl(storagePath, imageSource, { customMetadata });
      return {
        downloadUrl: res.downloadUrl,
        storagePath: res.fullPath,
        isFallback: !!res.isFallback
      };
    } else if (imageSource instanceof Blob || (typeof File !== 'undefined' && imageSource instanceof File)) {
      const res = await this.uploadFile(storagePath, imageSource, {
        metadata: { customMetadata }
      });
      return {
        downloadUrl: res.downloadUrl,
        storagePath: res.fullPath,
        isFallback: !!res.isFallback
      };
    } else {
      console.warn('[FirebaseStorage] Invalid imageSource provided for hero avatar');
      return {
        downloadUrl: typeof imageSource === 'string' ? imageSource : '',
        storagePath,
        isFallback: true
      };
    }
  }

  /**
   * Specialized helper to archive a Bedtime Story Session JSON
   * Path: bedtime/{householdId}/stories/{storyId}.json
   * @param {string} householdId - Household identifier
   * @param {string} storyId - Unique story session ID
   * @param {Object} storyData - Complete story chapters and prompt data
   * @returns {Promise<{ downloadUrl: string, storagePath: string }>}
   */
  async uploadBedtimeStoryRecord(householdId = 'demo-household', storyId, storyData) {
    const safeHousehold = householdId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeStoryId = (storyId || `story_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const storagePath = `bedtime/${safeHousehold}/stories/${safeStoryId}.json`;

    const res = await this.uploadJson(storagePath, storyData, {
      metadata: {
        customMetadata: {
          householdId: safeHousehold,
          storyId: safeStoryId,
          category: 'bedtime_story'
        }
      }
    });

    return {
      downloadUrl: res.downloadUrl,
      storagePath: res.fullPath
    };
  }

  // =========================================================================
  // INTERNAL FALLBACK UTILITIES
  // =========================================================================

  _recordStorageFallback(operation, path, err) {
    const safePrefix = String(path || 'unknown').split('/').slice(0, 2).join('/').slice(0, 48);
    const errorCode = String(err?.code || err?.name || 'upload-failed').slice(0, 48);
    const reason = String(err?.message || errorCode).replace(/data:image\/[^;\s]+;base64,[A-Za-z0-9+/=]+/g, '[redacted]').slice(0, 80);
    try {
      console.warn(JSON.stringify({
        event: 'firebase_storage_fallback',
        operation,
        pathPrefix: safePrefix,
        errorCode,
        reason
      }));
    } catch (logErr) {
      ignoreExpectedError('firebase_storage_fallback_log', logErr);
    }
    sendThrottledOpsAlert('firebase_storage_fallback', {
      kidName: 'Firebase Storage',
      title: `${operation}: ${errorCode}`
    }).catch((alertErr) => ignoreExpectedError('firebase_storage_fallback_alert', alertErr));
  }

  _handleFallbackUpload(path, fileOrBlob) {
    let fallbackUrl = '';
    if (typeof fileOrBlob === 'string') {
      fallbackUrl = fileOrBlob;
    } else if (typeof URL !== 'undefined' && URL.createObjectURL && fileOrBlob instanceof Blob) {
      try {
        fallbackUrl = URL.createObjectURL(fileOrBlob);
      } catch {
        fallbackUrl = '';
      }
    }

    if (fallbackUrl) {
      this.memoryCache.set(path, fallbackUrl);
    }

    return {
      downloadUrl: fallbackUrl,
      fullPath: path,
      name: path.split('/').pop(),
      size: fileOrBlob.size || 0,
      isFallback: true
    };
  }
}

export const firebaseStorageService = new FirebaseStorageService();
