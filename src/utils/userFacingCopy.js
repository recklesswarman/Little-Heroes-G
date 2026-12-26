/**
 * Centralized parent-facing copy, status formatters, error sanitizers,
 * device display helpers, and collapsible Support details disclosure markup.
 *
 * Keeps Parent Portal surfaces in calm, plain family language while retaining
 * escaped technical diagnostics inside collapsed-by-default <details> disclosures.
 */
import { escapeHtml } from './escapeHtml.js';
import { renderIcon } from './icon.js';

export const SYNC_STATUS_COPY = Object.freeze({
  SAVED: 'Saved',
  SAVED_LOCAL_PAUSED: 'Saved on this device. Cloud sync is paused for today.',
  SAVED_LOCAL_ERROR: 'Saved on this device. Cloud sync needs attention.',
  BADGE_PAUSED: 'Saved on this device',
  BADGE_ERROR: 'Sync needs attention',
  BADGE_ERROR_RETRYING: 'Sync needs attention (retrying)',
  BADGE_OK_FALLBACK: 'Synced just now'
});

export const INVITE_COPY = Object.freeze({
  COPY_CODE_LABEL: 'Copy Code',
  COPIED_LABEL: 'Copied!',
  INVITE_CODE_COPIED: 'Invite code copied',
  INVITE_CODE_COPY_FAILED: 'Could not copy invite code automatically',
  INVITES_REVOKED: 'All active invite codes have been revoked.',
  INVITES_REVOKE_FAILED: 'Could not revoke invite codes.'
});

export const VOICE_COPY = Object.freeze({
  OFFLINE_VOICE_HELP:
    'When offline, Rex uses the closest voice built into this device. Live companion voice plays through your home hub.',
  DOWNLOAD_OFFLINE_VOICES: 'Download Offline Voices',
  DOWNLOADING_VOICES: 'Downloading...',
  NO_VOICES_TO_DOWNLOAD: 'No voices to download',
  DOWNLOAD_VOICES_FAILED: "Couldn't download voices"
});

export const WEEKLY_REPORT_COPY = Object.freeze({
  SCHEDULE_DESC:
    "Last 7 days. Sent to your phone notifications every Sunday at 6 PM. Picture books don't count as reading sessions.",
  FRIDGE_DESC:
    "Fridge Display: a big family board of today's chores, streaks and calendar. You can also open it from your home hub's Fridge Display shortcut. Calendar chores show up the evening before (📅).",
  SENT_SUCCESS: 'Sent! Check your phone notifications.',
  SEND_ERROR: 'Could not send the report right now. Check that your home hub is online and try again.'
});

export const MEAL_PLANNER_COPY = Object.freeze({
  ADVANCED_SETUP_SUMMARY: 'Advanced setup',
  ADVANCED_SETUP_BODY:
    'Self-hosted households can connect external recipe apps through your home hub using your family meal sync key.'
});

export const HOME_HUB_DEFAULT_ERROR =
  'Could not reach your home hub. Check that it is powered on and connected to home Wi-Fi.';

/**
 * Formats a short, plain save confirmation based on current cloud sync health.
 * Hides quota jargon and raw error codes from routine parent feedback.
 *
 * @param {{ mode?: string, lastErrorCode?: string, error?: string } | null | undefined} health
 * @returns {string}
 */
export function formatSavedLabel(health) {
  const mode = health?.mode || 'local';
  if (mode === 'ok' || mode === 'local') return SYNC_STATUS_COPY.SAVED;
  if (mode === 'paused') return SYNC_STATUS_COPY.SAVED_LOCAL_PAUSED;
  return SYNC_STATUS_COPY.SAVED_LOCAL_ERROR;
}

/**
 * Formats the household sync status badge copy and optional technical diagnostic
 * string for the collapsed Support details disclosure.
 *
 * @param {{ mode?: string, retrying?: boolean, lastErrorCode?: string, error?: string } | null | undefined} health
 * @param {string} [lastSync='']
 * @returns {{ tone: 'ok' | 'paused' | 'error', label: string, diagnostic: string } | null}
 */
export function formatSyncHealthBadge(health, lastSync = '') {
  const mode = health?.mode || 'local';
  if (mode === 'error') {
    const rawCode = String(health?.lastErrorCode || health?.error || '').trim();
    return {
      tone: 'error',
      label: health?.retrying ? SYNC_STATUS_COPY.BADGE_ERROR_RETRYING : SYNC_STATUS_COPY.BADGE_ERROR,
      diagnostic: rawCode || 'sync-error'
    };
  }
  if (mode === 'paused') {
    const rawCode = String(health?.lastErrorCode || health?.error || '').trim();
    return {
      tone: 'paused',
      label: SYNC_STATUS_COPY.BADGE_PAUSED,
      diagnostic: rawCode || 'sync-paused-daily-limit'
    };
  }
  if (mode === 'ok') {
    const cleanSync = String(lastSync || '').trim();
    return {
      tone: 'ok',
      label: cleanSync || SYNC_STATUS_COPY.BADGE_OK_FALLBACK,
      diagnostic: ''
    };
  }
  return null;
}

/**
 * Extracts a trimmed diagnostic message string from an Error or raw value.
 *
 * @param {unknown} rawError
 * @returns {string}
 */
function extractErrorString(rawError) {
  if (!rawError) return '';
  if (typeof rawError === 'string') return rawError.trim();
  if (typeof rawError === 'object' && typeof rawError.message === 'string') {
    return rawError.message.trim();
  }
  return String(rawError).trim();
}

/**
 * Converts a raw home-hub or network error into calm plain-language recovery copy,
 * preserving the original error text for an optional collapsed Support details disclosure.
 *
 * @param {unknown} rawError
 * @param {string} [fallbackMessage]
 * @returns {{ message: string, supportDetails: string }}
 */
export function formatHomeHubError(rawError, fallbackMessage = HOME_HUB_DEFAULT_ERROR) {
  const supportDetails = extractErrorString(rawError);
  const message = String(fallbackMessage || HOME_HUB_DEFAULT_ERROR).trim() || HOME_HUB_DEFAULT_ERROR;
  return { message, supportDetails };
}

/**
 * Formats a weekly report delivery failure into plain family language while
 * keeping any underlying diagnostic text available in Support details.
 *
 * @param {unknown} rawError
 * @returns {{ message: string, supportDetails: string }}
 */
export function formatWeeklyReportError(rawError) {
  return formatHomeHubError(rawError, WEEKLY_REPORT_COPY.SEND_ERROR);
}

/**
 * Normalizes a device or member identifier for display inside a collapsed
 * Support details disclosure (never rendered inline on default device cards).
 *
 * @param {unknown} rawId
 * @returns {string}
 */
export function formatDeviceReference(rawId) {
  return String(rawId || '').trim();
}

/**
 * Formats a concise, identifier-free device summary line for parent device lists.
 *
 * @param {{ name?: string, role?: string, lastActive?: string }} [device]
 * @returns {string}
 */
export function formatDeviceSummary({ name = '', role = '', lastActive = '' } = {}) {
  const cleanName = String(name || '').trim() || 'Family Device';
  const cleanRole = String(role || '').trim();
  const cleanLastActive = String(lastActive || '').trim();
  const parts = [cleanName];
  if (cleanRole) parts.push(`(${cleanRole})`);
  if (cleanLastActive) parts.push(`· ${cleanLastActive}`);
  return parts.join(' ');
}

/**
 * Renders a native, accessible, collapsed-by-default <details> Support details disclosure.
 * All dynamic labels, details, and reference values are escaped with escapeHtml.
 * The <summary> trigger enforces a >= 44px touch target.
 *
 * @param {object} [options]
 * @param {string} [options.summary='Support details']
 * @param {string} [options.details=''] - Single diagnostic string (e.g. error code/reference).
 * @param {Array<{ label?: string, value?: string }>} [options.items=[]] - Optional list of labeled reference values.
 * @param {string} [options.id=''] - Optional id attribute on the <details> element.
 * @param {string} [options.className=''] - Optional extra Tailwind classes for the <details> wrapper.
 * @returns {string}
 */
export function renderSupportDetailsDisclosure({
  summary = 'Support details',
  details = '',
  items = [],
  id = '',
  className = ''
} = {}) {
  const cleanDetails = String(details || '').trim();
  const cleanItems = Array.isArray(items)
    ? items
        .map((item) => ({
          label: String(item?.label || '').trim(),
          value: String(item?.value || '').trim()
        }))
        .filter((item) => item.value)
    : [];

  if (!cleanDetails && cleanItems.length === 0) return '';

  const trimmedId = String(id || '').trim();
  const idAttr = trimmedId ? ` id="${escapeHtml(trimmedId)}"` : '';
  const extraClass = String(className || '').trim();
  const wrapperClass = ['group text-xs text-on-surface-variant', extraClass].filter(Boolean).join(' ');
  const safeSummary = escapeHtml(String(summary || 'Support details').trim() || 'Support details');

  const detailLine = cleanDetails
    ? `<p class="font-mono text-[11px] text-on-surface-variant break-all">Reference: ${escapeHtml(cleanDetails)}</p>`
    : '';

  const itemList = cleanItems.length
    ? `<ul class="flex flex-col gap-1 mt-1">${cleanItems
        .map((item) => {
          const prefix = item.label ? `<span class="font-bold text-inverse-surface">${escapeHtml(item.label)}:</span> ` : '';
          return `<li class="font-mono text-[11px] text-on-surface-variant break-all">${prefix}${escapeHtml(item.value)}</li>`;
        })
        .join('')}</ul>`
    : '';

  return `
    <details${idAttr} class="${escapeHtml(wrapperClass)}">
      <summary class="list-none [&::-webkit-details-marker]:hidden inline-flex items-center gap-1.5 min-h-[44px] py-2 font-headline text-xs font-bold text-on-surface-variant hover:text-inverse-surface cursor-pointer select-none transition-colors">
        ${renderIcon('chevron_right', { className: 'text-base transition-transform duration-200 group-open:rotate-90' })}
        <span>${safeSummary}</span>
      </summary>
      <div class="pl-5 pb-1 flex flex-col gap-1">
        ${detailLine}
        ${itemList}
      </div>
    </details>`;
}
