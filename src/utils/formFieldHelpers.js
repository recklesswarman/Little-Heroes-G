import { escapeHtml } from './escapeHtml.js';
import { safeImageUrl } from './safeImageUrl.js';

function normalizeTokenList(value) {
  if (Array.isArray(value)) {
    return value.flatMap((v) => String(v ?? '').trim().split(/\s+/)).filter(Boolean);
  }
  return String(value ?? '').trim().split(/\s+/).filter(Boolean);
}

function mergeTokenList(existing, additions) {
  const result = [];
  for (const token of [...normalizeTokenList(existing), ...normalizeTokenList(additions)]) {
    if (token && !result.includes(token)) {
      result.push(token);
    }
  }
  return result;
}

function injectControlAriaAttrs(controlHtml, safeId, { isInvalid, describedByIds, isRequired }) {
  const html = String(controlHtml ?? '');
  if (!html || (!isInvalid && !describedByIds.length && !isRequired)) {
    return html;
  }

  const doubleQuoteToken = `id="${safeId}"`;
  const singleQuoteToken = `id='${safeId}'`;
  let idIndex = html.indexOf(doubleQuoteToken);
  if (idIndex === -1) {
    idIndex = html.indexOf(singleQuoteToken);
  }
  if (idIndex === -1) {
    return html;
  }

  const tagStart = html.lastIndexOf('<', idIndex);
  const tagEnd = html.indexOf('>', idIndex);
  if (tagStart === -1 || tagEnd === -1) {
    return html;
  }

  const rawTag = html.slice(tagStart, tagEnd + 1);
  const isSelfClosing = rawTag.endsWith('/>');
  let tagBody = (isSelfClosing ? rawTag.slice(0, -2) : rawTag.slice(0, -1)).trimEnd();

  if (describedByIds.length) {
    const descDouble = 'aria-describedby="';
    const descSingle = "aria-describedby='";
    let descIdx = tagBody.indexOf(descDouble);
    let quote = '"';
    if (descIdx === -1) {
      descIdx = tagBody.indexOf(descSingle);
      quote = "'";
    }
    if (descIdx !== -1) {
      const valStart = descIdx + 'aria-describedby='.length + 1;
      const valEnd = tagBody.indexOf(quote, valStart);
      if (valEnd !== -1) {
        const merged = mergeTokenList(tagBody.slice(valStart, valEnd), describedByIds);
        tagBody = `${tagBody.slice(0, valStart)}${escapeHtml(merged.join(' '))}${tagBody.slice(valEnd)}`;
      }
    } else {
      tagBody += ` aria-describedby="${escapeHtml(describedByIds.join(' '))}"`;
    }
  }

  if (isInvalid && !tagBody.includes('aria-invalid=')) {
    tagBody += ' aria-invalid="true"';
  }

  if (isRequired && !tagBody.includes('aria-required=')) {
    tagBody += ' aria-required="true"';
  }

  const updatedTag = isSelfClosing ? `${tagBody} />` : `${tagBody}>`;
  return `${html.slice(0, tagStart)}${updatedTag}${html.slice(tagEnd + 1)}`;
}

const DEFAULT_LABEL_CLASS = 'block text-[11px] font-black uppercase tracking-wider text-on-surface-variant text-left mb-1';
const DEFAULT_WRAPPER_CLASS = 'flex flex-col gap-1';
const DEFAULT_HINT_CLASS = 'text-[11px] text-on-surface-variant text-left mt-1';

/**
 * Renders an accessible form field with an explicit persistent visible <label for="...">
 * association (WCAG 2.2 SC 3.3.2 / SC 4.1.2 / Technique H44 / G131 / G162) and optional
 * persistent hint and ARIA validation/description links (WCAG 2.2 SC 1.3.1 ARIA1 & SC 3.3.1 ARIA21).
 * Escapes label, id, hint, and class attributes via escapeHtml.
 *
 * @param {object} options
 * @param {string} options.id - Required non-empty id matching the control's id attribute.
 * @param {string} options.label - Required non-empty label text.
 * @param {string} [options.controlHtml=''] - Raw HTML string for the form control.
 * @param {string} [options.labelClass=''] - Optional CSS classes overriding the default visible compact label style.
 * @param {string|null|false} [options.wrapperClass] - Optional wrapper <div> classes merged with stacked layout ('flex flex-col gap-1'); pass null or false to omit the wrapper <div>.
 * @param {boolean} [options.srOnlyLabel=false] - @deprecated Ignored so text inputs and selects always keep persistent visible labels.
 * @param {string} [options.hint=''] - Optional persistent helper text rendered below the control and linked via aria-describedby.
 * @param {string} [options.hintId=''] - Optional id for the hint element (defaults to `${id}-hint` when hint is provided).
 * @param {string} [options.hintClass=''] - Optional CSS classes overriding the default hint paragraph style.
 * @param {boolean} [options.invalid=false] - When true, injects aria-invalid="true" on the control matching id.
 * @param {string} [options.errorId=''] - Optional id of the error message element to link via aria-describedby when invalid.
 * @param {string} [options.errorMessage=''] - Optional inline error text; when non-empty, marks field invalid and renders an alert <p>.
 * @param {string|string[]} [options.describedBy=''] - Optional static hint/description element id(s) to include in aria-describedby.
 * @param {boolean} [options.required=false] - When true, injects aria-required="true" on the control matching id.
 * @returns {string}
 */
export function renderFormField({
  id,
  label,
  controlHtml = '',
  labelClass = '',
  wrapperClass,
  // eslint-disable-next-line no-unused-vars -- deprecated opt-out intentionally ignored to enforce visible labels
  srOnlyLabel = false,
  hint = '',
  hintId = '',
  hintClass = '',
  invalid = false,
  errorId = '',
  errorMessage = '',
  describedBy = '',
  required = false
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

  const extraLabelClass = String(labelClass ?? '').trim();
  const resolvedLabelClass = extraLabelClass || DEFAULT_LABEL_CLASS;

  const trimmedHint = String(hint ?? '').trim();
  const trimmedHintId = String(hintId ?? '').trim();
  const resolvedHintId = trimmedHint ? (trimmedHintId || `${trimmedId}-hint`) : '';
  const resolvedHintClass = String(hintClass ?? '').trim() || DEFAULT_HINT_CLASS;

  const trimmedErrorMessage = String(errorMessage ?? '').trim();
  const isInvalid = Boolean(invalid) || Boolean(trimmedErrorMessage);
  const trimmedErrorId = String(errorId ?? '').trim();
  const resolvedErrorId = trimmedErrorId || (trimmedErrorMessage ? `${trimmedId}-error` : '');

  const describedByIds = mergeTokenList(
    mergeTokenList(describedBy, resolvedHintId ? [resolvedHintId] : []),
    isInvalid && resolvedErrorId ? [resolvedErrorId] : []
  );

  const enhancedControlHtml = injectControlAriaAttrs(controlHtml, safeId, {
    isInvalid,
    describedByIds,
    isRequired: Boolean(required)
  });

  const hintHtml = trimmedHint
    ? `<p id="${escapeHtml(resolvedHintId)}" class="${escapeHtml(resolvedHintClass)}">${escapeHtml(trimmedHint)}</p>`
    : '';

  const inlineErrorHtml = trimmedErrorMessage
    ? `<p id="${escapeHtml(resolvedErrorId)}" role="alert" class="text-xs text-error font-bold mt-1">${escapeHtml(trimmedErrorMessage)}</p>`
    : '';

  const labelClassAttr = ` class="${escapeHtml(resolvedLabelClass)}"`;
  const fieldHtml = `<label for="${safeId}"${labelClassAttr}>${safeLabel}</label>${enhancedControlHtml}${hintHtml}${inlineErrorHtml}`;

  if (wrapperClass === null || wrapperClass === false) {
    return fieldHtml;
  }

  const trimmedWrapper = typeof wrapperClass === 'string' ? wrapperClass.trim() : '';
  const resolvedWrapperClasses = trimmedWrapper
    ? mergeTokenList(DEFAULT_WRAPPER_CLASS, trimmedWrapper).join(' ')
    : DEFAULT_WRAPPER_CLASS;
  return `<div class="${escapeHtml(resolvedWrapperClasses)}">${fieldHtml}</div>`;
}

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
 * Atomically updates imperative validation state on a form control and its linked error element.
 * Sets/removes aria-invalid, merges/detaches errorEl.id in aria-describedby (preserving static hint IDs),
 * toggles border-error on the input, and shows/hides the error element with message text.
 *
 * @param {HTMLElement|null|undefined} inputEl
 * @param {HTMLElement|null|undefined} errorEl
 * @param {string} [message=''] - Non-empty error message to show, or empty string to clear the error.
 */
export function setFieldError(inputEl, errorEl, message = '') {
  const trimmedMessage = String(message ?? '').trim();
  const hasError = Boolean(trimmedMessage);
  const errorId = errorEl?.id ? String(errorEl.id).trim() : '';

  if (inputEl) {
    const currentDescribedBy = typeof inputEl.getAttribute === 'function'
      ? (inputEl.getAttribute('aria-describedby') || '')
      : '';
    const tokens = normalizeTokenList(currentDescribedBy);

    if (hasError) {
      if (typeof inputEl.setAttribute === 'function') {
        inputEl.setAttribute('aria-invalid', 'true');
        if (errorId) {
          const nextTokens = mergeTokenList(tokens, [errorId]);
          inputEl.setAttribute('aria-describedby', nextTokens.join(' '));
        }
      }
      inputEl.classList?.add?.('border-error');
    } else {
      if (typeof inputEl.removeAttribute === 'function') {
        inputEl.removeAttribute('aria-invalid');
      }
      if (errorId) {
        const remaining = tokens.filter((t) => t !== errorId);
        if (remaining.length) {
          inputEl.setAttribute?.('aria-describedby', remaining.join(' '));
        } else {
          inputEl.removeAttribute?.('aria-describedby');
        }
      }
      inputEl.classList?.remove?.('border-error');
    }
  }

  if (errorEl) {
    if (hasError) {
      errorEl.textContent = trimmedMessage;
      errorEl.classList?.remove?.('hidden');
    } else {
      errorEl.textContent = '';
      errorEl.classList?.add?.('hidden');
    }
  }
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