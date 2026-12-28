// What the release workflow tells the parents' download page about a build (latest.json).
export const ANDROID_RELEASE_FOLDER = 'android-releases';

export const releaseFileName = (versionCode) => `little-heroes-${versionCode}.apk`;

/** What a parent may see of latest.json, or null when it isn't a build the page can offer. */
export function readRelease(raw) {
  const { file, versionCode, versionName, sizeBytes, sha256, builtAt } = raw && typeof raw === 'object' ? raw : {};
  const usable = Number.isSafeInteger(versionCode) && versionCode > 0
    && file === releaseFileName(versionCode)
    && Number.isSafeInteger(sizeBytes) && sizeBytes > 0
    && /^[0-9a-f]{64}$/.test(String(sha256))
    && /^[\w.+-]{1,40}$/.test(String(versionName))
    && Number.isFinite(Date.parse(builtAt));
  return usable ? { file, versionCode, versionName, sizeBytes, sha256, builtAt } : null;
}
