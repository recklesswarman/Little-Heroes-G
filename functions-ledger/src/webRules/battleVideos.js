// The brushing song videos a parent picks in the Parent Panel (Tasks & Routines).
// Saved as parentSettings.battleVideos: [{ id, title }]. Until a parent changes
// the list, the starter songs play. An empty list means "no videos": the battle
// plays its built-in beat.

export const STARTER_BATTLE_VIDEOS = Object.freeze([
  Object.freeze({ id: 'gdcn9KbNTQY', title: 'The Tooth Brushing Song (Danny Go!)' }),
  Object.freeze({ id: 'wCio_xVlgQ0', title: 'Brush Your Teeth (Super Simple Songs)' }),
  Object.freeze({ id: '3X4Udn7lbuY', title: 'Brush Your Teeth (Finny The Shark)' })
]);

export const MAX_BATTLE_VIDEOS = 20;
const MAX_TITLE_LENGTH = 100;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com']);

/** The 11-character video id in a pasted YouTube link, or null when there is none. */
export function parseYouTubeVideoId(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = parts[0];
  else if (YOUTUBE_HOSTS.has(host)) {
    id = ['shorts', 'embed', 'live', 'v'].includes(parts[0]) ? parts[1] : url.searchParams.get('v');
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

/** The household's songs: valid, without repeats, at most MAX_BATTLE_VIDEOS. */
export function resolveBattleVideos(saved) {
  if (!Array.isArray(saved)) return STARTER_BATTLE_VIDEOS.map((v) => ({ ...v }));
  const seen = new Set();
  const list = [];
  for (const entry of saved) {
    const id = entry?.id;
    if (typeof id !== 'string' || !VIDEO_ID.test(id) || seen.has(id)) continue;
    seen.add(id);
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, MAX_TITLE_LENGTH) : '';
    list.push({ id, title: title || 'YouTube video' });
    if (list.length === MAX_BATTLE_VIDEOS) break;
  }
  return list;
}

/** A random id from the list, never the one that played last when there is another. */
export function pickBattleVideoId(ids, lastId = null, random = Math.random) {
  const others = ids.filter((id) => id !== lastId);
  const pool = others.length ? others : ids;
  return pool.length ? pool[Math.floor(random() * pool.length)] : null;
}

/**
 * Asks YouTube for the video's title, and whether it may play inside other apps.
 * status: 'ok' | 'missing' | 'blocked' | 'unknown' (YouTube couldn't be reached).
 */
export async function lookUpYouTubeVideo(id, { fetchFn = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const link = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
    const res = await fetchFn(`https://www.youtube.com/oembed?format=json&url=${link}`, controller ? { signal: controller.signal } : {});
    if (res.status === 401 || res.status === 403) return { status: 'blocked' };
    if (res.status === 400 || res.status === 404) return { status: 'missing' };
    if (!res.ok) return { status: 'unknown' };
    const data = await res.json();
    return { status: 'ok', title: String(data?.title || '').trim().slice(0, MAX_TITLE_LENGTH) };
  } catch {
    return { status: 'unknown' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
