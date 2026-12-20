import { escapeHtml } from './escapeHtml.js';
import { safeImageUrl } from './safeImageUrl.js';

/**
 * Renders a consistently clipped circular portrait frame for pet and hero images.
 * Uses `rounded-full`, `overflow-hidden`, and `object-cover` so opaque square
 * renders never spill sharp corners outside circular rings.
 */
export function renderPortraitFrame({
  src,
  fallback = '',
  alt = '',
  id = '',
  frameClass = '',
  imgClass = '',
  imgId = '',
  overlayHtml = ''
} = {}) {
  const safeSrc = safeImageUrl(src, fallback);
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const imgIdAttr = imgId ? ` id="${escapeHtml(imgId)}"` : '';
  const containerClasses = ['rounded-full', 'overflow-hidden', 'flex', 'items-center', 'justify-center', 'relative', frameClass]
    .filter(Boolean)
    .join(' ');
  const imageClasses = ['w-full', 'h-full', 'object-cover', imgClass]
    .filter(Boolean)
    .join(' ');

  return `<div${idAttr} class="${escapeHtml(containerClasses)}"><img${imgIdAttr} src="${escapeHtml(safeSrc)}" alt="${escapeHtml(alt)}" class="${escapeHtml(imageClasses)}" />${overlayHtml || ''}</div>`;
}
