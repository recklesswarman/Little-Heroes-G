// "Tap a word" in stories: Rex says the word and a small card shows a short meaning.
//
// wrapTappableWords() turns story text into safe HTML where every word is a tappable span.
// attachWordHelper() listens for taps on those spans. Meanings come from /api/dictionary/define
// on the app server (App Hosting for the static sites). If the lookup fails, the word is still
// spoken, so nothing breaks offline.
import { escapeHtml } from '../utils/escapeHtml.js';
import { createIconElement } from '../utils/icon.js';
import { serverApiUrl, tracedFetch } from './serverApi.js';
import { getMemberAuthHeaders } from './memberAuthClient.js';
import { speakCompanion, isRexSpeaking } from './voiceService.js';

const WORD_PATTERN = /([A-Za-z][A-Za-z'’]*)/;
const POPOVER_ID = 'lh-word-popover';
const POPOVER_TITLE_ID = 'lh-word-popover-title';
const TAP_CLASS = 'lh-tap-word';

let activeOpener = null;
let activeEscapeHandler = null;

/** Plain text in, escaped HTML out, with each word wrapped in a tappable span. */
export function wrapTappableWords(text) {
  return String(text ?? '')
    .split(WORD_PATTERN)
    .map((part, i) => {
      if (i % 2 === 0) return escapeHtml(part);
      const clean = part.replace(/’/g, "'");
      return `<span class="${TAP_CLASS}" data-word="${escapeHtml(clean)}" role="button" tabindex="0">${escapeHtml(part)}</span>`;
    })
    .join('');
}

const cache = new Map();

/** Fetches a short meaning. Resolves to { word, phonetic, meanings } or null. */
export async function lookupWord(word, fetchImpl = globalThis.fetch, { getAuthHeaders = getMemberAuthHeaders } = {}) {
  const key = String(word || '').toLowerCase();
  if (!key || typeof fetchImpl !== 'function') return null;
  if (cache.has(key)) return cache.get(key);
  try {
    const { headers, token, householdCode } = await getAuthHeaders();
    if (!token || !householdCode) return null;
    const res = await tracedFetch(
      serverApiUrl(`/api/dictionary/define?word=${encodeURIComponent(key)}`),
      { headers },
      fetchImpl
    );
    const type = res.headers?.get?.('content-type') || '';
    if (!res.ok || !type.includes('json')) return null;
    const data = await res.json();
    const value = data?.ok ? { word: data.word, phonetic: data.phonetic || '', meanings: data.meanings || [], source: data.source || '' } : null;
    if (value) cache.set(key, value);
    return value;
  } catch {
    return null;
  }
}

const phonicsCache = new Map();

/** "Sound it out" parts from /api/phonics/word. Resolves to { syllables, sounds, parts } or null. */
export async function lookupPhonics(word, fetchImpl = globalThis.fetch) {
  const key = String(word || '').toLowerCase();
  if (!key || typeof fetchImpl !== 'function') return null;
  if (phonicsCache.has(key)) return phonicsCache.get(key);
  try {
    const res = await tracedFetch(serverApiUrl(`/api/phonics/word?word=${encodeURIComponent(key)}`), {}, fetchImpl);
    const type = res.headers?.get?.('content-type') || '';
    if (!res.ok || !type.includes('json')) return null;
    const data = await res.json();
    const value = data?.ok ? { syllables: Number(data.syllables) || 0, sounds: Array.isArray(data.sounds) ? data.sounds.slice(0, 20) : [], parts: Array.isArray(data.parts) ? data.parts.slice(0, 20) : [] } : null;
    if (value) phonicsCache.set(key, value);
    return value;
  } catch {
    return null;
  }
}

/** Sound-it-out chips: letters on top, the sound under each. textContent only. */
function phonicsRow(phonics) {
  if (!phonics || (!phonics.parts.length && !phonics.sounds.length)) return null;
  const row = el('div', 'mt-2 flex flex-wrap items-end gap-1.5 kid-read');
  row.setAttribute('data-word-phonics', '');
  const chips = phonics.parts.length ? phonics.parts : phonics.sounds.map((s) => ({ letters: '', sound: s }));
  chips.forEach((p) => {
    const chip = el('div', 'flex flex-col items-center rounded-lg bg-slate-800 border border-slate-600 px-2 py-1');
    if (p.letters) chip.appendChild(el('span', 'text-lg font-black text-white leading-none', String(p.letters)));
    chip.appendChild(el('span', 'text-[11px] font-bold text-[#00d2d3]', `/${String(p.sound)}/`));
    row.appendChild(chip);
  });
  if (phonics.syllables > 1) row.appendChild(el('span', 'ml-1 text-xs font-bold text-slate-400', `${phonics.syllables} claps`));
  return row;
}

function focusElement(node) {
  if (!node || typeof node.focus !== 'function') return false;
  try {
    node.focus({ preventScroll: true });
  } catch {
    node.focus();
  }
  return true;
}

function isElementConnected(node) {
  if (!node) return false;
  if (typeof node.isConnected === 'boolean') return node.isConnected;
  if (typeof document !== 'undefined' && typeof document.contains === 'function') {
    return document.contains(node);
  }
  return Boolean(node.parentElement);
}

function restoreFocus(opener) {
  if (opener && isElementConnected(opener) && focusElement(opener)) {
    return;
  }
  const main = typeof document !== 'undefined' && typeof document.querySelector === 'function'
    ? document.querySelector('main')
    : null;
  if (main) {
    if (typeof main.getAttribute === 'function' && main.getAttribute('tabindex') === null && typeof main.setAttribute === 'function') {
      main.setAttribute('tabindex', '-1');
    }
    focusElement(main);
  }
}

function closePopover({ restoreFocus: shouldRestoreFocus = true } = {}) {
  const opener = activeOpener;
  activeOpener = null;
  if (activeEscapeHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', activeEscapeHandler);
  }
  activeEscapeHandler = null;
  const card = typeof document !== 'undefined' ? document.getElementById(POPOVER_ID) : null;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const hadFocusInside = Boolean(card && active && (active === card || card.contains?.(active)));
  card?.remove();
  if (shouldRestoreFocus && (opener || hadFocusInside)) {
    restoreFocus(opener);
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent only: dictionary text is never parsed as HTML
  return node;
}

function clearChildren(node) {
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
  } else {
    node.textContent = '';
    if (Array.isArray(node.children)) node.children.length = 0;
  }
}

function iconButton(attr, label, icon, className) {
  const button = el('button', `min-h-[40px] min-w-[40px] rounded-xl font-black flex items-center justify-center ${className}`);
  button.type = 'button';
  button.setAttribute(attr, '');
  button.setAttribute('aria-label', label);
  button.appendChild(createIconElement(icon));
  return button;
}

/** Builds the stable dialog shell once so header controls keep focus across async loads. */
function buildPopoverCard(word) {
  const card = el('div', 'fixed left-1/2 -translate-x-1/2 bottom-24 z-[90] w-[min(92vw,26rem)] rounded-2xl border-2 border-[#00d2d3]/60 bg-[#0b1d2c] p-4 shadow-2xl');
  card.id = POPOVER_ID;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', POPOVER_TITLE_ID);
  card.setAttribute('tabindex', '-1');

  const head = el('div', 'flex items-start justify-between gap-3');
  const title = el('div');
  const heading = el('div', 'font-headline text-xl font-black text-white', word);
  heading.id = POPOVER_TITLE_ID;
  const phoneticSlot = el('div', 'text-xs text-slate-400');
  phoneticSlot.setAttribute('data-word-phonetic', '');
  phoneticSlot.hidden = true;
  title.appendChild(heading);
  title.appendChild(phoneticSlot);

  const buttons = el('div', 'flex gap-1');
  buttons.appendChild(iconButton('data-word-say', 'Hear the word', 'volume_up', 'bg-[#00d2d3] text-slate-900'));
  buttons.appendChild(iconButton('data-word-close', 'Close', 'close', 'bg-slate-700 text-white'));

  head.appendChild(title);
  head.appendChild(buttons);

  const bodySlot = el('div');
  bodySlot.setAttribute('data-word-body', '');

  card.appendChild(head);
  card.appendChild(bodySlot);
  return { card, phoneticSlot, bodySlot };
}

/** Fills only the dynamic phonetic and body slots: info = null while loading, or { phonetic, meanings }. */
function fillPopover(phoneticSlot, bodySlot, info, loading, phonics = null) {
  if (info?.phonetic) {
    phoneticSlot.textContent = info.phonetic;
    phoneticSlot.hidden = false;
  } else {
    phoneticSlot.textContent = '';
    phoneticSlot.hidden = true;
  }

  clearChildren(bodySlot);
  const sounds = phonicsRow(phonics);
  if (sounds) bodySlot.appendChild(sounds);

  const meanings = info?.meanings || [];
  if (meanings.length > 0) {
    const list = el('ul', 'mt-2 text-sm text-slate-100 list-none p-0');
    meanings.forEach((m) => {
      const item = el('li', 'mt-1');
      if (m.partOfSpeech) item.appendChild(el('span', 'italic text-slate-400 mr-1', m.partOfSpeech));
      item.appendChild(document.createTextNode(m.definition));
      list.appendChild(item);
    });
    bodySlot.appendChild(list);
    if (info?.source) bodySlot.appendChild(el('p', 'mt-2 text-[10px] text-slate-500', `Meanings from ${info.source} (CC BY-SA)`));
  } else {
    bodySlot.appendChild(el('p', 'mt-2 text-sm text-slate-300', loading ? 'Looking it up...' : 'Tap the speaker to hear it again.'));
  }
}

/** Says a word (always works offline through the browser voice if needed). */
export function sayWord(word) {
  return speakCompanion(String(word || '').replace(/[^\w']/g, ''), { petId: 'rex' });
}

export async function showWordCard(word, triggerEl = null) {
  if (typeof document === 'undefined') return;
  const existingCard = document.getElementById(POPOVER_ID);
  let opener = triggerEl || null;
  if (!opener) {
    const active = document.activeElement;
    const insideExisting = existingCard && active && (active === existingCard || existingCard.contains?.(active));
    if (insideExisting) {
      opener = activeOpener;
    } else if (active && active !== document.body && active !== document.documentElement) {
      opener = active;
    }
  }
  closePopover({ restoreFocus: false });

  const { card, phoneticSlot, bodySlot } = buildPopoverCard(word);
  fillPopover(phoneticSlot, bodySlot, null, true);
  document.body.appendChild(card);

  activeOpener = opener;
  activeEscapeHandler = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (document.getElementById(POPOVER_ID) !== card) {
      closePopover({ restoreFocus: false });
      return;
    }
    e.preventDefault();
    closePopover({ restoreFocus: true });
  };
  document.addEventListener('keydown', activeEscapeHandler);

  focusElement(card);

  card.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('[data-word-close]')) closePopover({ restoreFocus: true });
    else if (target?.closest('[data-word-say]')) sayWord(word);
  });
  const [info, phonics] = await Promise.all([lookupWord(word), lookupPhonics(word)]);
  if (document.getElementById(POPOVER_ID) === card) {
    fillPopover(phoneticSlot, bodySlot, info, false, phonics);
  }
}

/**
 * Makes every .lh-tap-word inside `root` respond to taps.
 * While Rex is narrating the story the tap only shows the meaning (so the narration isn't cut off);
 * the speaker button in the card says the word on request.
 */
export function attachWordHelper(root) {
  if (!root || root.__lhWordHelper) return;
  root.__lhWordHelper = true;
  const handle = (e) => {
    const tapEl = e.target instanceof Element ? e.target.closest(`.${TAP_CLASS}`) : null;
    if (!tapEl) return;
    if (e.type === 'keydown') {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.key === ' ') e.preventDefault();
    }
    const word = tapEl.getAttribute('data-word') || '';
    if (!word) return;
    if (!isRexSpeaking()) sayWord(word);
    showWordCard(word, tapEl);
  };
  root.addEventListener('click', handle);
  root.addEventListener('keydown', handle);
}
