import { escapeHtml } from './escapeHtml.js';
import { safeImageUrl } from './safeImageUrl.js';
import { mergeTokenList, renderFormField, setFieldError } from './formFieldCore.js';

export { renderFormField, setFieldError };

/**
 * Renders a keyboard-accessible radio card group wrapped in <fieldset> and <legend>
 * (WCAG 2.2 SC 1.3.1 / Technique H71 and SC 2.1.1 / Technique G202).
 * Each option uses a <label class="radio-card ..."> wrapping a visually hidden
 * <input type="radio" class="sr-only peer ..." /> so Tab and Arrow keys work natively.
 *
 * @param {object} options
 * @param {string} options.name - Required non-empty radio group name attribute.
 * @param {string} options.legend - Required non-empty legend text describing the group.
 * @param {string} [options.legendPrefixHtml=''] - Optional decorative HTML placed before legend text inside <legend>.
 * @param {string} [options.legendClass=''] - Optional CSS classes for <legend>.
 * @param {string} [options.fieldsetClass=''] - Optional CSS classes for <fieldset>.
 * @param {string} [options.groupClass='grid grid-cols-3 gap-2'] - Optional CSS classes for the option grid wrapper.
 * @param {string} [options.selectedValue=''] - Value of the currently checked option.
 * @param {Array<object>} [options.options=[]] - Radio options ({ value, label, contentHtml, checked, labelClass, inputClass, id }).
 * @returns {string}
 */
export function renderRadioCardGroup({
  name,
  legend,
  legendPrefixHtml = '',
  legendClass = '',
  fieldsetClass = '',
  groupClass = 'grid grid-cols-3 gap-2',
  selectedValue = '',
  options = []
} = {}) {
  const trimmedName = String(name ?? '').trim();
  const trimmedLegend = String(legend ?? '').trim();
  if (!trimmedName) {
    throw new Error('renderRadioCardGroup requires a non-empty name');
  }
  if (!trimmedLegend) {
    throw new Error('renderRadioCardGroup requires a non-empty legend');
  }

  const safeName = escapeHtml(trimmedName);
  const safeLegend = escapeHtml(trimmedLegend);
  const trimmedFieldsetClass = String(fieldsetClass ?? '').trim();
  const trimmedLegendClass = String(legendClass ?? '').trim();
  const trimmedGroupClass = String(groupClass ?? '').trim();

  const fieldsetClassAttr = trimmedFieldsetClass ? ` class="${escapeHtml(trimmedFieldsetClass)}"` : '';
  const legendClassAttr = trimmedLegendClass ? ` class="${escapeHtml(trimmedLegendClass)}"` : '';
  const groupClassAttr = trimmedGroupClass ? ` class="${escapeHtml(trimmedGroupClass)}"` : '';

  const legendInner = legendPrefixHtml
    ? `<span class="flex items-center gap-1.5">${legendPrefixHtml}<span>${safeLegend}</span></span>`
    : safeLegend;

  const itemsHtml = (Array.isArray(options) ? options : []).map((opt) => {
    const optValue = String(opt?.value ?? '');
    const isChecked = typeof opt?.checked === 'boolean'
      ? opt.checked
      : (String(selectedValue ?? '') !== '' && optValue === String(selectedValue));

    const labelClasses = mergeTokenList('radio-card', opt?.labelClass || '');
    const inputClasses = mergeTokenList('sr-only peer', opt?.inputClass || '');
    const idAttr = opt?.id ? ` id="${escapeHtml(String(opt.id).trim())}"` : '';
    const checkedAttr = isChecked ? ' checked' : '';
    const innerHtml = opt?.contentHtml != null
      ? String(opt.contentHtml)
      : escapeHtml(String(opt?.label ?? optValue));

    return `<label class="${escapeHtml(labelClasses.join(' '))}"><input type="radio"${idAttr} name="${safeName}" value="${escapeHtml(optValue)}" class="${escapeHtml(inputClasses.join(' '))}"${checkedAttr} />${innerHtml}</label>`;
  }).join('');

  return `<fieldset${fieldsetClassAttr}><legend${legendClassAttr}>${legendInner}</legend><div${groupClassAttr}>${itemsHtml}</div></fieldset>`;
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

const boundFileUploadTriggers = new WeakSet();

/**
 * Renders a keyboard- and screen-reader-accessible native <button type="button">
 * that triggers a paired <input type="file"> (WCAG 2.2 SC 2.1.1 / G202 & G90,
 * SC 4.1.2 / G108 & ARIA14, SC 2.4.7 / C40 & C45).
 *
 * Pair with bindFileUploadTriggers() after mounting so clicking the button
 * synchronously invokes input.click() within the same user gesture.
 *
 * @param {object} options
 * @param {string} options.inputId - Required non-empty id of the target <input type="file">.
 * @param {string} [options.label=''] - Plain visible button text (HTML-escaped).
 * @param {string} [options.contentHtml=''] - Optional rich inner HTML for the button (e.g. icon + span).
 * @param {string} [options.ariaLabel=''] - Explicit aria-label (required for icon-only or responsive-hidden-text buttons).
 * @param {string} [options.title=''] - Optional title tooltip attribute.
 * @param {string} [options.id=''] - Optional id attribute for the <button>.
 * @param {string} [options.className=''] - Optional CSS classes for the <button>.
 * @param {string} [options.buttonClass=''] - Alias for className.
 * @param {boolean} [options.disabled=false] - When true, adds the disabled attribute to the <button>.
 * @param {boolean} [options.includeInput=false] - When true, also renders the paired hidden <input type="file">.
 * @param {string} [options.accept=''] - Optional accept attribute for the paired <input type="file">.
 * @param {boolean|string} [options.capture=false] - Optional capture attribute for the paired <input type="file">.
 * @param {boolean} [options.multiple=false] - Optional multiple attribute for the paired <input type="file">.
 * @returns {string}
 */
export function renderFileUploadTrigger({
  inputId,
  label = '',
  contentHtml = '',
  ariaLabel = '',
  title = '',
  id = '',
  className = '',
  buttonClass = '',
  disabled = false,
  includeInput = false,
  accept = '',
  capture = false,
  multiple = false
} = {}) {
  const trimmedInputId = String(inputId ?? '').trim();
  if (!trimmedInputId) {
    throw new Error('renderFileUploadTrigger requires a non-empty inputId');
  }

  const trimmedLabel = String(label ?? '').trim();
  const rawContentHtml = contentHtml != null ? String(contentHtml) : '';
  const trimmedAriaLabel = String(ariaLabel ?? '').trim();
  if (!trimmedLabel && !rawContentHtml.trim() && !trimmedAriaLabel) {
    throw new Error('renderFileUploadTrigger requires label, contentHtml, or ariaLabel');
  }

  const safeInputId = escapeHtml(trimmedInputId);
  const btnAttrs = ['type="button"'];

  const trimmedId = String(id ?? '').trim();
  if (trimmedId) {
    btnAttrs.push(`id="${escapeHtml(trimmedId)}"`);
  }

  btnAttrs.push(`data-file-trigger-for="${safeInputId}"`);

  if (trimmedAriaLabel) {
    btnAttrs.push(`aria-label="${escapeHtml(trimmedAriaLabel)}"`);
  }

  const trimmedTitle = String(title ?? '').trim();
  if (trimmedTitle) {
    btnAttrs.push(`title="${escapeHtml(trimmedTitle)}"`);
  }

  const resolvedClass = String(buttonClass || className || '').trim();
  if (resolvedClass) {
    btnAttrs.push(`class="${escapeHtml(resolvedClass)}"`);
  }

  if (disabled) {
    btnAttrs.push('disabled');
  }

  const innerHtml = rawContentHtml.trim() ? rawContentHtml : escapeHtml(trimmedLabel);
  const buttonHtml = `<button ${btnAttrs.join(' ')}>${innerHtml}</button>`;

  if (!includeInput) {
    return buttonHtml;
  }

  const inputAttrs = ['type="file"', `id="${safeInputId}"`];
  const trimmedAccept = String(accept ?? '').trim();
  if (trimmedAccept) {
    inputAttrs.push(`accept="${escapeHtml(trimmedAccept)}"`);
  }
  if (typeof capture === 'string' && capture.trim()) {
    inputAttrs.push(`capture="${escapeHtml(capture.trim())}"`);
  } else if (capture === true) {
    inputAttrs.push('capture');
  }
  if (multiple) {
    inputAttrs.push('multiple');
  }
  inputAttrs.push('class="hidden"', 'tabindex="-1"', 'aria-hidden="true"');

  return `${buttonHtml}<input ${inputAttrs.join(' ')} />`;
}

/**
 * Binds synchronous click listeners to all [data-file-trigger-for] buttons within root
 * so each button invokes input.click() on its target <input type="file"> within the
 * same user gesture (required by Safari / iOS WebKit).
 *
 * Safe to call repeatedly; buttons already bound are skipped via WeakSet.
 *
 * @param {Document|HTMLElement|null} [root]
 * @returns {number} Number of newly bound trigger buttons.
 */
export function bindFileUploadTriggers(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return 0;
  }

  const triggers = root.querySelectorAll('[data-file-trigger-for]');
  let boundCount = 0;

  triggers.forEach((btn) => {
    if (!btn || typeof btn.addEventListener !== 'function' || boundFileUploadTriggers.has(btn)) {
      return;
    }
    boundFileUploadTriggers.add(btn);
    btn.addEventListener('click', () => {
      const targetId = typeof btn.getAttribute === 'function'
        ? btn.getAttribute('data-file-trigger-for')
        : btn.dataset?.fileTriggerFor;
      if (!targetId) return;

      const ownerDoc = btn.ownerDocument || (typeof document !== 'undefined' ? document : null);
      const input = ownerDoc?.getElementById?.(targetId)
        || (typeof root.getElementById === 'function' ? root.getElementById(targetId) : null)
        || (typeof root.querySelector === 'function' ? root.querySelector(`#${targetId}`) : null);

      if (input && !input.disabled && typeof input.click === 'function') {
        input.click();
      }
    });
    boundCount += 1;
  });

  return boundCount;
}