import { escapeHtml } from '../utils/escapeHtml.js';
import { renderIcon } from '../utils/icon.js';
import { announceStatus } from '../utils/ariaControls.js';
import { Sound } from '../audio/soundFacade.js';
import { speakCompanion } from '../services/voiceFacade.js';
import { walletService } from '../services/walletService.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { reportError } from '../services/telemetryService.js';
import { MESSAGE_REPLIES } from '../../shared/ledger/messages.js';

export const MESSAGE_REPLY_LABELS = Object.freeze({
  heart: 'Heart',
  thumbs_up: 'Thumbs up',
  smile: 'Smile',
  laugh: 'Laugh',
  party: 'Party',
  hug: 'Hug'
});

const messageRepliesInFlight = new Set();
let messageVoiceSpeakFn = speakCompanion;

export function setParentMessageVoiceForTest(fn) {
  messageVoiceSpeakFn = typeof fn === 'function' ? fn : speakCompanion;
}

export function resetParentMessagesState() {
  messageRepliesInFlight.clear();
  messageVoiceSpeakFn = speakCompanion;
}

export function renderParentMessagesForHero(heroId) {
  if (!heroId) return '';
  walletService.ensureKidMessages();
  return renderParentMessagesSection(walletService.getKidMessages(heroId));
}

export function renderParentMessagesSection(messages = []) {
  if (!Array.isArray(messages) || messages.length === 0) return '';

  const cardsHtml = messages
    .map((msg) => {
      const id = escapeHtml(msg.messageId);
      const text = escapeHtml(msg.text);
      const hasReply = Boolean(msg.reply);
      const sending = messageRepliesInFlight.has(msg.messageId);
      const emoji = hasReply ? (MESSAGE_REPLIES[msg.reply] || '') : '';
      const label = hasReply ? (MESSAGE_REPLY_LABELS[msg.reply] || 'Answered') : '';

      const replyAreaHtml = hasReply
        ? `<div class="parent-message-answered-state flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-surface-container-highest" data-message-reply="${escapeHtml(msg.reply)}"${msg.pendingReply ? ' data-reply-pending="true"' : ''}>
            <span class="inline-flex items-center gap-1.5 text-xs font-black text-emerald-300">${renderIcon('check_circle', { className: 'text-base shrink-0', filled: true })}<span>${msg.pendingReply ? 'Saved — will send when back online' : 'You answered'}</span></span>
            <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-xs font-black text-inverse-surface" aria-label="Answered with ${escapeHtml(label)}">${emoji ? `<span aria-hidden="true" class="text-base leading-none">${escapeHtml(emoji)}</span>` : ''}<span>${escapeHtml(label)}</span></span>
          </div>`
        : `<div class="flex flex-col gap-1.5 pt-1 border-t border-surface-container-highest">
            <span class="text-[11px] font-bold text-on-surface-variant">Tap an emoji to answer:</span>
            <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Reply to parent message">
              ${Object.entries(MESSAGE_REPLIES)
                .map(([key, icon]) => {
                  const lbl = MESSAGE_REPLY_LABELS[key] || key;
                  return `<button type="button" class="parent-message-reply-btn min-w-[44px] min-h-[44px] px-3 py-2 rounded-xl bg-surface-container-high border-2 border-surface-container-highest hover:border-primary/50 text-xl leading-none flex items-center justify-center transition-all active:scale-95 cursor-pointer${sending ? ' opacity-75 cursor-wait' : ''}" data-message-id="${id}" data-reply-key="${escapeHtml(key)}" aria-label="Reply with ${escapeHtml(lbl)}" title="${escapeHtml(lbl)}"${sending ? ' disabled' : ''}><span aria-hidden="true">${escapeHtml(icon)}</span></button>`;
                })
                .join('')}
            </div>
          </div>`;

      return `<article data-parent-message-card="${id}" data-message-answered="${hasReply ? 'true' : 'false'}" class="parent-message-card rounded-2xl bg-surface-container border-2 border-sky-500/30 px-3.5 py-3 sm:px-4 flex flex-col gap-2.5 card-shadow w-full min-w-0">
          <button type="button" class="parent-message-speak-btn btn-reset min-h-[44px] w-full flex items-start justify-between gap-3 text-left cursor-pointer rounded-xl focus-ring" data-message-id="${id}" aria-label="Hear message from Parent: ${text}">
            <span class="flex items-start gap-3 min-w-0 flex-1">
              <span class="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300 flex items-center justify-center shrink-0">${renderIcon('forum', { className: 'text-xl', filled: true })}</span>
              <span class="min-w-0 flex-1">
                <span class="text-[10px] font-black uppercase tracking-wide text-sky-300 block">From Parent</span>
                <span class="font-headline text-sm sm:text-base font-extrabold text-inverse-surface leading-snug block mt-0.5">${text}</span>
              </span>
            </span>
            <span class="inline-flex items-center justify-center gap-1 px-2.5 py-2 min-w-[44px] min-h-[44px] rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300 font-headline text-xs font-black shrink-0">${renderIcon('volume_up', { className: 'text-base', filled: true })}<span class="hidden sm:inline">Hear</span></span>
          </button>
          ${replyAreaHtml}
        </article>`;
    })
    .join('');

  return `<section data-purpose="parent-messages-section" aria-label="Messages from Parent" class="flex flex-col gap-2.5 w-full max-w-full min-w-0">${cardsHtml}</section>`;
}

export function attachParentMessageListeners({ store, highlightSpeakingCard } = {}) {
  document.querySelectorAll('.parent-message-speak-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const messageId = btn.getAttribute('data-message-id');
      const heroId = store?.getState?.()?.selectedHero?.id;
      if (!messageId || !heroId) return;
      const msg = walletService.getKidMessages(heroId).find((m) => m.messageId === messageId);
      if (!msg || !msg.text) return;
      const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(messageId)
        : messageId.replace(/["\\]/g, '\\$&');
      const card = btn.closest?.('[data-parent-message-card]') || document.querySelector(`[data-parent-message-card="${escapedId}"]`);
      const onSpeechEnd = typeof highlightSpeakingCard === 'function' ? highlightSpeakingCard(card) : null;
      const activePet = store?.getActivePet?.() || null;
      messageVoiceSpeakFn(msg.text, activePet?.id || null, onSpeechEnd);
    });
  });

  document.querySelectorAll('.parent-message-reply-btn').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const messageId = btn.getAttribute('data-message-id');
      const replyKey = btn.getAttribute('data-reply-key');
      const heroId = store?.getState?.()?.selectedHero?.id;
      if (!messageId || !replyKey || !heroId) return;
      if (!Object.prototype.hasOwnProperty.call(MESSAGE_REPLIES, replyKey)) return;
      if (messageRepliesInFlight.has(messageId)) return;
      const existing = walletService.getKidMessages(heroId).find((m) => m.messageId === messageId);
      if (!existing || existing.reply) return;

      messageRepliesInFlight.add(messageId);
      Sound.click();
      walletService.applyOptimisticMessageReply(messageId, replyKey, { pending: false });

      try {
        const res = await ledgerClient.replyToMessage({ messageId, heroId, reply: replyKey });
        const replyLabel = MESSAGE_REPLY_LABELS[replyKey] || replyKey;
        if (res?.queued) {
          walletService.applyOptimisticMessageReply(messageId, replyKey, { pending: true });
          announceStatus(`Saved your ${replyLabel} reply to send when back online.`);
        } else {
          Sound.sparkle();
          announceStatus(`Answered parent message with ${replyLabel}.`);
        }
      } catch (err) {
        walletService.clearOptimisticMessageReply(messageId);
        reportError(err, { service: 'DashboardView', op: 'replyToMessage', severity: 'warning', code: err?.code });
        announceStatus('Could not send your reply right now. Please try again.', { politeness: 'assertive' });
      } finally {
        messageRepliesInFlight.delete(messageId);
      }
    });
  });
}
