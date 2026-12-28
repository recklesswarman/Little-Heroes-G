// Parent Portal > Security & Access: the family's Android app, to download and install.
// The server hands the build out only with a parent's sign-in, so it is fetched here and then
// given to the browser as a file, instead of from a link that would work for anyone.
import { store } from '../state/store.js';
import { getHouseholdAuthHeaders, serverApiUrl, tracedFetch } from '../services/serverApi.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';

const APK_TYPE = 'application/vnd.android.package-archive';
const COPY = Object.freeze({
  checking: 'Looking for the newest version…',
  none: 'The app isn’t ready to download yet. It will show up here.',
  locked: 'Lock the Parent Portal, open it again with your PIN, and try once more.',
  elsewhere: 'Open Little Heroes on the internet to download the app. It isn’t on this home device.',
  offline: 'The download didn’t work. Check the internet and try again.',
  broken: 'The file arrived damaged and wasn’t saved. Try again.',
  saved: 'Downloaded. Open it from your browser’s downloads to install it.'
});

const fresh = () => ({ step: 'idle', release: null, text: '', helpOpen: false });
let status = fresh();

export function resetAndroidAppCard() {
  status = fresh();
}

/** Fails with one of the messages above. */
class CardError extends Error {}

async function ask(path, { fetchImpl = globalThis.fetch, state = store.getState?.() || {}, authImpl, storage } = {}) {
  const headers = await getHouseholdAuthHeaders({
    authImpl, storage, householdCode: usableHouseholdCode(state?.household?.syncCode) || undefined
  });
  let res;
  try {
    res = await tracedFetch(serverApiUrl(path), { method: 'POST', headers }, fetchImpl);
  } catch {
    throw new CardError(COPY.offline);
  }
  if (res.ok) return res;
  if (res.status === 401 || res.status === 403) throw new CardError(COPY.locked);
  const answer = await res.json().catch(() => null);
  throw new CardError(/on this server/.test(answer?.error) ? COPY.elsewhere : COPY.offline);
}

/** The newest build, or null when there is none yet. */
export async function findAndroidApp(options) {
  const res = await ask('/api/android/release', options);
  const answer = await res.json().catch(() => null);
  if (!answer?.ok) throw new CardError(COPY.offline);
  return answer.release || null;
}

/** Every byte of the build, and only when it is exactly the one that was signed. */
export async function fetchAndroidApp(release, { onProgress = () => {}, ...options } = {}) {
  const res = await ask('/api/android/release/file', options);
  if (!String(res.headers.get('content-type')).startsWith(APK_TYPE)) throw new CardError(COPY.offline);
  const parts = [];
  let size = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
      onProgress(Math.min(99, Math.floor((size / release.sizeBytes) * 100)));
    }
  } catch {
    throw new CardError(COPY.offline);
  }
  const file = new Blob(parts, { type: APK_TYPE });
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const sha256 = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  if (sha256 !== release.sha256) throw new CardError(COPY.broken);
  return file;
}

function save(file, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function describe({ versionName, versionCode, sizeBytes, builtAt }) {
  const day = new Date(builtAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return `Version ${versionName} (${versionCode}), ${day}, ${Math.max(1, Math.round(sizeBytes / 1_000_000))} MB`;
}

const STEPS = [
  'Open this page on the phone or tablet that gets the app, and tap Download.',
  'Open the downloaded file. If Android asks, allow your browser to install apps, and go back.',
  'Tap Install. For a new version, do the same: it replaces the old one and keeps everything.',
  'On a kid’s tablet, first allow it in your Family Link app: pick your child, then the tablet under their devices, and turn on Apps from unknown sources. Turn it off again afterwards.'
];

export function renderAndroidAppCard() {
  const { step, release, text, helpOpen } = status;
  const busy = step === 'loading' || step === 'saving';
  const button = release
    ? `<button type="button" id="android-app-download-btn" class="bg-primary text-on-primary font-headline text-sm font-black px-5 min-h-[48px] rounded-xl chunky-btn-sm flex items-center justify-center gap-2 active:scale-95 shrink-0 ${busy ? 'opacity-60' : ''}" ${busy ? 'disabled' : ''}>${renderIcon('download')}<span id="android-app-download-label">${step === 'saving' ? 'Downloading…' : 'Download'}</span></button>`
    : (step === 'error' || step === 'none'
      ? `<button type="button" id="android-app-again-btn" class="bg-surface-container-high text-inverse-surface font-headline text-sm font-black px-5 min-h-[48px] rounded-xl border border-surface-container-highest active:scale-95 shrink-0">Check again</button>`
      : '');
  const line = release ? describe(release) : (step === 'none' ? COPY.none : (step === 'error' ? '' : COPY.checking));
  return `
    <section id="android-app-card" aria-labelledby="android-app-title" class="bg-surface-container rounded-3xl p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-4 mt-6">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 shrink-0 rounded-2xl bg-primary/15 text-primary border border-primary/40 flex items-center justify-center text-2xl">${renderIcon('smartphone')}</div>
          <div>
            <h3 id="android-app-title" class="font-headline font-black text-base text-inverse-surface">Little Heroes for Android</h3>
            ${line ? `<p class="text-sm text-on-surface-variant font-medium">${escapeHtml(line)}</p>` : ''}
          </div>
        </div>
        ${button}
      </div>
      <p id="android-app-status" role="status" class="text-sm font-bold ${step === 'error' ? 'text-error' : 'text-primary'} ${text ? '' : 'hidden'}">${escapeHtml(text)}</p>
      <details id="android-app-help" ${helpOpen ? 'open' : ''} class="border-t border-surface-container-highest pt-2">
        <summary class="cursor-pointer font-headline text-sm font-black text-inverse-surface min-h-[44px] flex items-center">How to install it</summary>
        <ol class="list-decimal pl-5 flex flex-col gap-2 text-sm text-on-surface-variant font-medium">
          ${STEPS.map((each) => `<li>${each}</li>`).join('')}
        </ol>
      </details>
    </section>`;
}

function show(next) {
  status = { ...status, ...next };
  store.notify?.(['parent_portal']);
}

const messageOf = (err) => (err instanceof CardError ? err.message : COPY.offline);

async function look() {
  show({ step: 'loading', release: null, text: '' });
  try {
    const release = await findAndroidApp();
    show({ step: release ? 'ready' : 'none', release });
  } catch (err) {
    show({ step: 'error', text: messageOf(err) });
  }
}

async function download() {
  const { release } = status;
  if (!release || status.step === 'saving') return;
  show({ step: 'saving', text: '' });
  try {
    const file = await fetchAndroidApp(release, {
      // Only the button's words, so the page isn't drawn again for every percent.
      onProgress: (percent) => {
        const label = document.getElementById('android-app-download-label');
        if (label) label.textContent = `Downloading ${percent}%`;
      }
    });
    save(file, `little-heroes-${release.versionCode}.apk`);
    show({ step: 'ready', text: COPY.saved });
  } catch (err) {
    // Looks again before the next try: a newer version may have taken this one's place.
    show({ step: 'error', release: null, text: messageOf(err) });
  }
}

export function bindAndroidAppCard() {
  document.getElementById('android-app-download-btn')?.addEventListener('click', download);
  document.getElementById('android-app-again-btn')?.addEventListener('click', look);
  // Remembered, because the page is drawn again when the download starts.
  const help = document.getElementById('android-app-help');
  help?.addEventListener('toggle', () => { status.helpOpen = help.open; });
  if (status.step === 'idle' && document.getElementById('android-app-card')) void look();
}
