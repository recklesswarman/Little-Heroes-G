// What the release workflow tells the parents' download page about a build (latest.json).
export const ANDROID_RELEASE_FOLDER = 'android-releases';

export const releaseFileName = (versionCode) => `little-heroes-${versionCode}.apk`;

const MAX_NEWS = 6;
const MAX_NEWS_CHARS = 120;

/** The lines under "What's new", as they may be shown. Older builds have none. */
export function readNews(raw) {
  const lines = Array.isArray(raw) ? raw : [];
  return lines.filter((line) => typeof line === 'string').map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line && line.length <= MAX_NEWS_CHARS).slice(0, MAX_NEWS);
}

/** What a parent may see of latest.json, or null when it isn't a build the page can offer. */
export function readRelease(raw) {
  const { file, versionCode, versionName, sizeBytes, sha256, builtAt, whatsNew } = raw && typeof raw === 'object' ? raw : {};
  const usable = Number.isSafeInteger(versionCode) && versionCode > 0
    && file === releaseFileName(versionCode)
    && Number.isSafeInteger(sizeBytes) && sizeBytes > 0
    && /^[0-9a-f]{64}$/.test(String(sha256))
    && /^[\w.+-]{1,40}$/.test(String(versionName))
    && Number.isFinite(Date.parse(builtAt));
  if (!usable) return null;
  const news = readNews(whatsNew);
  return { file, versionCode, versionName, sizeBytes, sha256, builtAt, ...(news.length ? { whatsNew: news } : {}) };
}
