// Parent Admin Portal > Story Controls tab.
// Per child: reading level, tone, the child's pronouns, the pet's pronouns.
// Household: topics to avoid, web research on/off, the parent's own story ideas, and the safety log.
// All text that comes from storage is escaped; the controls themselves are validated by
// shared/storyEngine/controls.js (the same code the server-side request builder trusts nothing past).

import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderFormField } from '../utils/formFieldHelpers.js';
import { TONES } from '../../shared/storyEngine/bible.js';
import {
  AGE_BANDS, PRONOUN_CHOICES, PET_PRONOUN_CHOICES, AVOID_MAX, IDEAS_MAX, SAFETY_LOG_MAX, cleanTopic, checkParentIdea
} from '../../shared/storyEngine/controls.js';
import { checkCharacterSheet, getSheetCheck, sheetRefreshAdvice, ensureCharacterSheet } from '../services/characterSheetService.js';
import { heroSheetLook, storyPetName } from '../services/storySheetLook.js';
import { renderIcon } from '../utils/icon.js';
import { attachTwoTapConfirm, ARMED_DELETE_PILL_CLASS } from '../utils/twoTapConfirm.js';
import { renderBedtimeNarratorSection, scheduleRexRulesSync } from './SettingsTabPanel.js';
import { aiDevelopmentalReportService } from '../services/aiDevelopmentalReportService.js';
import {
  clearParentPortalFormDirty,
  markParentPortalFormDirty
} from '../utils/parentPortalDirtyState.js';
export { getSelectedBedtimeNarratorHeroId, setSelectedBedtimeNarratorHeroId } from './SettingsTabPanel.js';

const AGE_LABELS = { '3-4': 'Ages 3-4 (very simple)', '5-6': 'Ages 5-6 (simple)', '7-8': 'Ages 7-8 (richer)' };
const TONE_LABELS = { calm: 'Calm and sleepy', cozy: 'Cozy and warm', silly: 'Gently silly', adventurous: 'Gentle adventure' };
const PRONOUN_LABELS = { they: 'they/them (no guessing)', she: 'she/her', he: 'he/him', it: 'it/its' };
const KIND_LABELS = {
  'wish-blocked': 'A bedtime wish was not used',
  'chapter-fallback': 'A chapter used the offline backup text',
  'plan-fallback': 'The story plan used the offline backup',
  'chat-reply-blocked': 'A pet chat reply was replaced with a safe line',
  'chat-message-blocked': 'A chat message about a blocked topic was redirected',
  'library-book-filtered': 'Picture Book Library hid books matching a safety filter'
};

const select = (id, heroId, field, value, options, labels) => `
  <select id="${escapeHtml(id)}" data-story-hero="${escapeHtml(heroId)}" data-story-field="${field}" class="bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm font-bold min-h-[44px] w-full">
    ${options.map(o => `<option value="${escapeHtml(o)}" ${o === value ? 'selected' : ''}>${escapeHtml(labels[o] || o)}</option>`).join('')}
  </select>`;

function renderChild(hero) {
  const p = store.getStoryProfile(hero.id);
  const memory = store.getStoryMemory(hero.id);
  const friends = Array.isArray(memory?.recurringCharacters) ? memory.recurringCharacters : [];
  const hasMemory = friends.length > 0 || (Array.isArray(memory?.ledger) && memory.ledger.length > 0);
  const childField = (label, fieldName, value, options, labels) => {
    const id = `story-${hero.id}-${fieldName}`;
    return renderFormField({
      id,
      label,
      labelClass: 'text-xs font-bold text-on-surface-variant',
      wrapperClass: 'flex flex-col gap-1',
      controlHtml: select(id, hero.id, fieldName, value, options, labels)
    });
  };
  return `
  <div class="bg-surface rounded-2xl border-2 border-secondary-container/60 p-4 flex flex-col gap-3" data-story-child="${escapeHtml(hero.id)}">
    <div class="font-headline font-black text-secondary">${escapeHtml(hero.name || 'Hero')}</div>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      ${childField('Reading level', 'ageBand', p.ageBand, AGE_BANDS, AGE_LABELS)}
      ${childField('Story tone', 'tone', p.tone, TONES, TONE_LABELS)}
      ${childField(`${hero.name || 'Hero'}'s pronouns`, 'pronouns', p.pronouns, PRONOUN_CHOICES, PRONOUN_LABELS)}
      ${childField('Pet companion pronouns', 'petPronouns', p.petPronouns, PET_PRONOUN_CHOICES, PRONOUN_LABELS)}
    </div>
    <div class="pt-3 border-t border-secondary-container/40 flex flex-col gap-2" data-story-memory-section="${escapeHtml(hero.id)}">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="text-xs font-headline font-black text-on-surface">Remembered story friends</div>
          <p class="text-[11px] text-on-surface-variant">Friends ${escapeHtml(hero.name || 'this child')} met in past bedtime stories.</p>
        </div>
        ${hasMemory ? `
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <button type="button" data-story-clear-memory="${escapeHtml(hero.id)}" aria-label="Clear story memory for ${escapeHtml(hero.name || 'Hero')}"
              class="text-xs font-black text-error border-2 border-error/40 hover:bg-error/10 rounded-xl px-3 min-h-[44px] active:scale-95 transition-all cursor-pointer">
              Clear story memory
            </button>
          </div>
        ` : ''}
      </div>
      <div class="flex flex-wrap gap-2" data-story-memory-friends="${escapeHtml(hero.id)}">
        ${friends.length ? friends.map((friend) => {
          const detail = [friend.role, friend.trait].filter(Boolean).join(' · ');
          const label = detail ? `${friend.name} (${detail})` : friend.name;
          return `<span class="inline-flex flex-wrap items-center gap-1 bg-secondary/15 text-secondary border border-secondary/30 rounded-full pl-3 pr-1 py-1 text-xs font-bold">
            <span>${escapeHtml(label)}</span>
            <button type="button" data-story-remove-friend="${escapeHtml(friend.name)}" data-story-friend-hero="${escapeHtml(hero.id)}"
              class="min-w-[44px] min-h-[44px] -my-1 -mr-1 rounded-full hover:bg-secondary/20 flex items-center justify-center cursor-pointer"
              aria-label="Remove remembered friend ${escapeHtml(friend.name)} for ${escapeHtml(hero.name || 'Hero')}">
              ${renderIcon('close', { className: 'text-base' })}
            </button>
          </span>`;
        }).join('') : '<span class="text-xs text-on-surface-variant">No remembered friends yet.</span>'}
      </div>
    </div>
  </div>`;
}

// Story looks being redrawn from this tab (hero id -> 'drawing' | 'failed').
const lookRedraw = new Map();

/** Kids whose story look (character sheet) failed the picture check, with what is off. Dismissing on Story Time doesn't hide them here. */
export function storyLooksToRedraw(heroes = store.getState().heroes || []) {
  const out = [];
  for (const hero of heroes) {
    let advice;
    try { advice = sheetRefreshAdvice(heroSheetLook(hero), { petName: storyPetName(hero) }); } catch { advice = null; }
    if (advice) out.push({ hero, reasons: advice.reasons });
  }
  return out;
}

/**
 * Checks each kid's saved story look once (sheets drawn before the check existed); re-renders if one needs a redraw.
 * Called when the Parent Portal opens. Each sheet is looked at once, ever: the result is saved with it.
 */
export function checkStoryLooks(heroes = store.getState().heroes || []) {
  // Only sheets without a saved result: re-rendering for a result that was already on screen is not needed.
  const jobs = heroes.filter((h) => h?.id && !getSheetCheck(heroSheetLook(h))).map((h) => checkCharacterSheet(heroSheetLook(h)).catch(() => null));
  return Promise.all(jobs).then((checks) => {
    if (checks.some((c) => c && !c.ok)) store.notify(['stories']);
    return checks;
  });
}

function renderStoryLooks(heroes) {
  const rows = storyLooksToRedraw(heroes);
  if (!rows.length) return '';
  return `
    <div class="bg-surface-container rounded-3xl p-6 border-2 border-tertiary/60 card-shadow flex flex-col gap-3" id="story-looks-redraw">
      <div>
        <h2 class="font-headline text-xl font-black text-tertiary">Story looks to redraw</h2>
        <p class="text-xs text-on-surface-variant font-medium">Every story picture copies a child's story look. These came out wrong, so their pictures can too.</p>
      </div>
      ${rows.map(({ hero, reasons }) => {
        const state = lookRedraw.get(hero.id);
        const note = state === 'drawing' ? 'Drawing a new look… a few seconds.' : state === 'failed' ? 'The picture maker is busy. Try again in a minute.' : `${reasons.join(', and ')}.`;
        return `
      <div class="bg-surface rounded-2xl border-2 border-tertiary/30 p-4 flex flex-col sm:flex-row sm:items-center gap-3" data-story-look="${escapeHtml(hero.id)}">
        <div class="flex-1 min-w-0">
          <div class="font-headline font-black text-tertiary">${escapeHtml(hero.name || 'Hero')}</div>
          <p class="text-xs text-on-surface-variant font-bold">${escapeHtml(note)}</p>
        </div>
        <button type="button" data-story-look-redraw="${escapeHtml(hero.id)}" ${state === 'drawing' ? 'disabled' : ''}
          class="self-start sm:self-auto bg-tertiary text-on-tertiary font-headline font-black text-xs px-4 rounded-xl min-h-[44px] active:scale-95 disabled:opacity-60">🔄 Draw it again</button>
      </div>`;
      }).join('')}
    </div>`;
}

function chip(text, attr) {
  return `<span class="inline-flex items-center gap-1 bg-secondary/15 text-secondary border border-secondary/30 rounded-full pl-3 pr-1 py-1 text-xs font-bold">
    ${escapeHtml(text)}
    <button type="button" ${attr}="${escapeHtml(text)}" class="w-8 h-8 rounded-full hover:bg-secondary/20 flex items-center justify-center" aria-label="Remove ${escapeHtml(text)}">
      ${renderIcon('close', { className: 'text-base' })}</button>
  </span>`;
}

export function renderStoryControlsTab() {
  const heroes = store.getState().heroes || [];
  const controls = store.getStoryControls();
  const log = store.getStorySafetyLog();
  const nameOf = (id) => heroes.find(h => h.id === id)?.name || '';
  return `
  <section id="story-controls-tab" class="flex flex-col gap-6 animate-fade-in">
    ${renderStoryLooks(heroes)}
    <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-4">
      <div>
        <h2 class="font-headline text-xl font-black text-secondary">Story Controls: each child</h2>
        <p class="text-xs text-on-surface-variant font-medium">Changes apply to the next bedtime story. A child's name is always in their story.</p>
      </div>
      ${heroes.length ? heroes.map(renderChild).join('') : '<p class="text-sm text-on-surface-variant">Add a child first.</p>'}
    </div>

    ${renderBedtimeNarratorSection()}

    <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-5">
      <h2 class="font-headline text-xl font-black text-secondary">Story Controls: whole household</h2>

      <div class="flex flex-col gap-2">
        <label for="story-avoid-input" class="font-headline font-black text-sm">Household blocked topics (Stories, Picture Book Library &amp; Rex)</label>
        <p class="text-xs text-on-surface-variant">Bedtime stories, bedtime wishes, Picture Book Library, and Rex voice chats will avoid these words (up to ${AVOID_MAX}).</p>
        <div id="story-avoid-chips" class="flex flex-wrap gap-2">${store.getUnifiedBlockedTopics().map(t => chip(t, 'data-story-remove-topic')).join('') || '<span class="text-xs text-on-surface-variant">None yet.</span>'}</div>
        <div class="flex gap-2">
          <input id="story-avoid-input" type="text" maxlength="30" placeholder="e.g. spiders" class="flex-1 bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm min-h-[44px]" />
          <button id="story-avoid-add" type="button" class="bg-secondary text-on-secondary font-headline font-black text-xs px-4 rounded-xl min-h-[44px]">Add</button>
        </div>
      </div>

      <label class="flex items-start gap-3 cursor-pointer">
        <input id="story-research-toggle" type="checkbox" class="mt-1 w-5 h-5" ${controls.researchEnabled ? 'checked' : ''} />
        <span class="text-sm"><strong>Fresh ideas from our reviewed story-idea list</strong><br/>
          <span class="text-xs text-on-surface-variant">Stories may use short, gentle idea sparks (nature wonders, folk-tale shapes, seasons) that were reviewed before being added. Turn off to use only your child's own wish and your ideas below.</span></span>
      </label>

      <div class="flex flex-col gap-2">
        <label for="story-idea-input" class="font-headline font-black text-sm">Your own story ideas</label>
        <p class="text-xs text-on-surface-variant">One short, gentle sentence each, up to ${IDEAS_MAX}. Stories may use them as inspiration. Names, numbers, links and quotes are not allowed; we tidy the capital letters for you.</p>
        <div id="story-idea-chips" class="flex flex-wrap gap-2">${controls.parentIdeas.map(t => chip(t, 'data-story-remove-idea')).join('') || '<span class="text-xs text-on-surface-variant">None yet.</span>'}</div>
        <div class="flex gap-2">
          <input id="story-idea-input" type="text" maxlength="200" placeholder="e.g. a dragon who collects lullabies" class="flex-1 bg-surface rounded-xl border-2 border-secondary-container px-3 py-2 text-sm min-h-[44px]" />
          <button id="story-idea-add" type="button" class="bg-secondary text-on-secondary font-headline font-black text-xs px-4 rounded-xl min-h-[44px]">Add</button>
        </div>
        <p id="story-idea-msg" class="text-xs text-error font-bold" role="status" aria-live="polite"></p>
        <p class="text-[11px] text-on-surface-variant">Adding your own websites is not available: stories never read outside web pages while a child waits. Type the idea instead.</p>
      </div>

      <div class="flex flex-col gap-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-headline font-black text-sm">Story safety log</div>
          ${log.length ? '<div class="flex flex-wrap items-center gap-2"><button id="story-log-clear" type="button" class="text-xs font-black text-error border-2 border-error/40 hover:bg-error/10 rounded-xl px-3 min-h-[44px] active:scale-95 transition-all cursor-pointer">Clear log</button></div>' : ''}
        </div>
        <p class="text-xs text-on-surface-variant">Shows when a safety filter changed a story. It never stores the words that were blocked. Last ${SAFETY_LOG_MAX} events.</p>
        <ul id="story-safety-log" class="flex flex-col gap-1 text-xs">
          ${log.map(e => `<li class="bg-surface rounded-xl border border-secondary-container/50 px-3 py-2">
              <strong>${escapeHtml(KIND_LABELS[e.kind] || e.kind)}</strong>
              ${nameOf(e.heroId) ? ` for ${escapeHtml(nameOf(e.heroId))}` : ''}
              <span class="text-on-surface-variant"> · ${escapeHtml(new Date(e.t).toLocaleString())} · ${escapeHtml(e.reason)}</span></li>`).join('') || '<li class="text-on-surface-variant">Nothing to show. All stories passed the filters.</li>'}
        </ul>
      </div>
    </div>
  </section>`;
}

/** Wire the tab's controls. Safe to call when the tab is not on screen (it finds nothing). */
export function bindStoryControlsTab(root = document) {
  const q = (sel) => root.querySelector(sel);
  const refresh = () => store.notify(['parent_portal']);

  root.querySelectorAll('[data-story-look-redraw]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const heroId = btn.getAttribute('data-story-look-redraw');
      const hero = (store.getState().heroes || []).find((h) => h.id === heroId);
      if (!hero || lookRedraw.get(heroId) === 'drawing') return;
      Sound.click();
      lookRedraw.set(heroId, 'drawing');
      refresh();
      const image = await ensureCharacterSheet(heroSheetLook(hero), { redraw: true });
      if (image) { lookRedraw.delete(heroId); Sound.fanfare(); } else lookRedraw.set(heroId, 'failed');
      refresh();
    });
  });

  root.querySelectorAll('[data-story-field]').forEach((el) => {
    el.addEventListener('change', () => {
      store.setStoryProfile(el.getAttribute('data-story-hero'), { [el.getAttribute('data-story-field')]: el.value });
      Sound.click();
      refresh();
    });
  });

  root.querySelectorAll('[data-story-remove-friend]').forEach((btn) => {
    const heroId = btn.getAttribute('data-story-friend-hero');
    const friendName = btn.getAttribute('data-story-remove-friend');
    if (!heroId || !friendName) return;
    attachTwoTapConfirm(btn, () => {
      store.removeRecurringCharacter(heroId, friendName);
      Sound.click();
      refresh();
    }, {
      armedHtml: '<span>Confirm remove</span>',
      armedTitle: `Tap again to remove ${friendName}`,
      armedAriaLabel: btn.getAttribute('aria-label') || `Remove ${friendName}`,
      armedAnnouncement: `Remove ${friendName} armed. Activate again to confirm, or press Cancel or Escape.`,
      armedClass: `${ARMED_DELETE_PILL_CLASS} bg-error-container! text-on-error-container! border-error!`
    });
  });

  root.querySelectorAll('[data-story-clear-memory]').forEach((btn) => {
    const heroId = btn.getAttribute('data-story-clear-memory');
    if (!heroId) return;
    attachTwoTapConfirm(btn, () => {
      store.clearStoryMemory(heroId);
      Sound.click();
      refresh();
    }, {
      armedLabel: 'Confirm clear memory',
      armedTitle: 'Tap again to permanently clear story memory',
      armedClass: 'bg-error-container! text-on-error-container! border-error!',
      armedAnnouncement: 'Clear story memory armed. Activate again to permanently clear remembered friends and story history, or press Cancel or Escape.'
    });
  });

  const avoidInput = q('#story-avoid-input');
  const syncAvoidDirty = () => {
    markParentPortalFormDirty('story-avoid', Boolean(avoidInput?.value?.trim()));
  };
  avoidInput?.addEventListener('input', syncAvoidDirty);
  avoidInput?.addEventListener('change', syncAvoidDirty);

  const addTopic = () => {
    const input = q('#story-avoid-input');
    const topic = cleanTopic(input?.value || '');
    if (!topic) return;
    clearParentPortalFormDirty('story-avoid');
    store.addBlockedTopic(topic);
    aiDevelopmentalReportService.clearCachedReports();
    Sound.click();
    scheduleRexRulesSync();
    refresh();
  };
  q('#story-avoid-add')?.addEventListener('click', addTopic);
  avoidInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTopic(); } });
  root.querySelectorAll('[data-story-remove-topic]').forEach((btn) => btn.addEventListener('click', () => {
    const t = btn.getAttribute('data-story-remove-topic');
    store.removeBlockedTopic(t);
    aiDevelopmentalReportService.clearCachedReports();
    scheduleRexRulesSync();
    refresh();
  }));

  q('#story-research-toggle')?.addEventListener('change', (e) => {
    store.updateStoryControls({ researchEnabled: !!e.target.checked });
    Sound.click();
    refresh();
  });

  const ideaInput = q('#story-idea-input');
  const syncIdeaDirty = () => {
    markParentPortalFormDirty('story-idea', Boolean(ideaInput?.value?.trim()));
  };
  ideaInput?.addEventListener('input', syncIdeaDirty);
  ideaInput?.addEventListener('change', syncIdeaDirty);

  const addIdea = () => {
    const input = q('#story-idea-input');
    const msg = q('#story-idea-msg');
    const result = checkParentIdea(input?.value || '');
    if (!result.ok) { if (msg) msg.textContent = result.reason; return; }
    const c = store.getStoryControls();
    if (c.parentIdeas.length >= IDEAS_MAX) { if (msg) msg.textContent = `You can keep up to ${IDEAS_MAX} ideas. Remove one first.`; return; }
    clearParentPortalFormDirty('story-idea');
    store.updateStoryControls({ parentIdeas: [...c.parentIdeas, result.text] });
    Sound.click();
    refresh();
  };
  q('#story-idea-add')?.addEventListener('click', addIdea);
  ideaInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addIdea(); } });
  root.querySelectorAll('[data-story-remove-idea]').forEach((btn) => btn.addEventListener('click', () => {
    const t = btn.getAttribute('data-story-remove-idea');
    store.updateStoryControls({ parentIdeas: store.getStoryControls().parentIdeas.filter(x => x !== t) });
    refresh();
  }));

  const clearLogBtn = q('#story-log-clear');
  if (clearLogBtn) {
    attachTwoTapConfirm(clearLogBtn, () => {
      store.clearStorySafetyLog();
      Sound.click();
      refresh();
    }, {
      armedLabel: 'Confirm clear log',
      armedTitle: 'Tap again to clear the story safety log',
      armedClass: 'bg-error-container! text-on-error-container! border-error!',
      armedAnnouncement: 'Clear story safety log armed. Activate again to confirm, or press Cancel or Escape.'
    });
  }
}
