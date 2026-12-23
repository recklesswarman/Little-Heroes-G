import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { getCompanionCopy, getCompanionGreeting } from '../utils/userCopy.js';

export { getCompanionGreeting };

/**
 * Renders a decorative active-companion badge (sanitized avatar image when available,
 * otherwise the companion's emoji) for loading, error, and status slots.
 * @param {object | null | undefined} pet
 * @param {{ imgClassName?: string, emojiClassName?: string }} [options]
 * @returns {string}
 */
export function renderCompanionBadgeHtml(pet = null, {
  imgClassName = 'w-12 h-12 rounded-xl object-cover',
  emojiClassName = 'text-3xl leading-none'
} = {}) {
  const avatarUrl = safeImageUrl(pet?.avatar || '', '');
  if (avatarUrl) {
    return `<img src="${escapeHtml(avatarUrl)}" alt="" aria-hidden="true" class="${escapeHtml(imgClassName)}" referrerpolicy="no-referrer" />`;
  }
  const companion = getCompanionCopy(pet);
  return `<span aria-hidden="true" class="${escapeHtml(emojiClassName)}">${companion.emojiHtml}</span>`;
}
