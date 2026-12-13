import { escapeHtml } from './escapeHtml.js';
import { safeImageUrl } from './safeImageUrl.js';

/**
 * Renders an accessible form field with an explicit <label for="..."> association
 * (WCAG 2.2 SC 4.1.2 / Technique H44). Escapes label, id, and class attributes via escapeHtml.
 *
 * @param {object} options
 * @param {string} options.id - Required non-empty id matching the control's id attribute.
 * @param {string} options.label - Required non-empty label text.
 * @param {string} [options.controlHtml=''] - Raw HTML string for the form control.
 * @param {string} [options.labelClass=''] - Optional CSS classes for the <label>.
 * @param {string|null|false} [options.wrapperClass] - Optional wrapper <div> classes; pass null or false to omit the wrapper <div>.
 * @param {boolean} [options.srOnlyLabel=false] - When true, visually hides the label with Tailwind's sr-only class.
 * @returns {string}
 */
export function renderFormField({
  id,
  label,
  controlHtml = '',
  labelClass = '',
  wrapperClass,
  srOnlyLabel = false
} = {}) {
  const trimmedId = String(id ?? '').trim();
  const trimmedLabel = String(label ?? '').trim();
  if (!trimmedId) {
    throw new Error('renderFormField requires a non-empty id');
  }
  if (!trimmedLabel) {
    throw new Error('renderFormField requires a non-empty label');
  }

  const safeId = escapeHtml(trimmedId);
  const safeLabel = escapeHtml(trimmedLabel);

  const labelClasses = [];
  if (srOnlyLabel) {
    labelClasses.push('sr-only');
  }
  const extraLabelClass = String(labelClass ?? '').trim();
  if (extraLabelClass) {
    for (const cls of extraLabelClass.split(/\s+/)) {
      if (cls && !labelClasses.includes(cls)) {
        labelClasses.push(cls);
      }
    }
  }

  const labelClassAttr = labelClasses.length ? ` class="${escapeHtml(labelClasses.join(' '))}"` : '';
  const fieldHtml = `<label for="${safeId}"${labelClassAttr}>${safeLabel}</label>${controlHtml}`;

  if (wrapperClass === null || wrapperClass === false) {
    return fieldHtml;
  }

  const trimmedWrapper = typeof wrapperClass === 'string' ? wrapperClass.trim() : '';
  if (trimmedWrapper) {
    return `<div class="${escapeHtml(trimmedWrapper)}">${fieldHtml}</div>`;
  }
  return `<div>${fieldHtml}</div>`;
}

/**
 * Renders an accessible <img> element with URL sanitization (safeImageUrl) and
 * WCAG 2.2 SC 1.1.1 compliant alt text (Technique H67 for decorative images, H37 for informative images).
 *
 * @param {object} options
 * @param {string} options.src - Image source URL.
 * @param {string} [options.fallbackSrc=''] - Fallback URL if src is rejected by safeImageUrl.
 * @param {string} [options.alt=''] - Descriptive alt text (required when decorative is false).
 * @param {boolean} [options.decorative=false] - When true, emits alt="" with no title attribute.
 * @param {string} [options.className=''] - Optional CSS classes for the <img>.
 * @param {string} [options.id=''] - Optional id attribute for the <img>.
 * @returns {string}
 */
export function renderAccessibleImage({
  src,
  fallbackSrc = '',
  alt = '',
  decorative = false,
  className = '',
  id = ''
} = {}) {
  const safeSrc = escapeHtml(safeImageUrl(src, fallbackSrc));
  const isDecorative = Boolean(decorative);

  let altAttr;
  if (isDecorative) {
    altAttr = 'alt=""';
  } else {
    const trimmedAlt = String(alt ?? '').trim();
    if (!trimmedAlt) {
      throw new Error('renderAccessibleImage requires a non-empty alt when decorative is false');
    }
    altAttr = `alt="${escapeHtml(trimmedAlt)}"`;
  }

  const attrs = [];
  const trimmedId = String(id ?? '').trim();
  if (trimmedId) {
    attrs.push(`id="${escapeHtml(trimmedId)}"`);
  }
  attrs.push(`src="${safeSrc}"`);
  attrs.push(altAttr);

  const trimmedClass = String(className ?? '').trim();
  if (trimmedClass) {
    attrs.push(`class="${escapeHtml(trimmedClass)}"`);
  }

  return `<img ${attrs.join(' ')} />`;
}
