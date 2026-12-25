import { escapeHtml } from './escapeHtml.js';

export function normalizeTokenList(value) {
  if (Array.isArray(value)) {
    return value.flatMap((v) => String(v ?? '').trim().split(/\s+/)).filter(Boolean);
  }
  return String(value ?? '').trim().split(/\s+/).filter(Boolean);
}

export function mergeTokenList(existing, additions) {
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
 * association and optional persistent hint and ARIA validation/description links.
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
 * Atomically updates imperative validation state on a form control and its linked error element.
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
