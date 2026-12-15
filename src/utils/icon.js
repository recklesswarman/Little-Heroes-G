import { escapeHtml } from './escapeHtml.js';
import { safeIconName } from '../data/materialIconSubset.js';

const ATTR_NAME_RE = /^[a-zA-Z_:][-a-zA-Z0-9_:.]*$/;

function resolveIconName(name, options = {}) {
  const { safe = false, fallback } = options;
  if (safe || fallback !== undefined) {
    return safeIconName(name, fallback ?? 'stars');
  }
  const raw = name === null || name === undefined ? '' : String(name).trim();
  return escapeHtml(raw);
}

function buildIconStyle(filled, style) {
  const parts = [];
  const customStyle = typeof style === 'string' ? style.trim() : '';
  const hasFill = /font-variation-settings\s*:/i.test(customStyle);
  if (typeof filled === 'boolean' && !hasFill) {
    parts.push(`font-variation-settings: 'FILL' ${filled ? 1 : 0};`);
  }
  if (customStyle) {
    parts.push(customStyle);
  }
  return parts.join(' ');
}

/**
 * Renders a decorative Material Symbols icon span with aria-hidden="true".
 *
 * @param {string} name - Material Symbols ligature name (pass a quoted string literal for static icons so build-icon-subset.mjs detects it).
 * @param {object} [options]
 * @param {string} [options.className] - Extra CSS classes appended to material-symbols-outlined.
 * @param {boolean} [options.filled] - Sets font-variation-settings: 'FILL' 1 or 0 when boolean.
 * @param {string} [options.style] - Optional inline CSS style string.
 * @param {string} [options.id] - Optional element id attribute.
 * @param {boolean} [options.safe] - When true, validates name against MATERIAL_ICON_NAMES via safeIconName().
 * @param {string} [options.fallback] - Fallback icon name for safeIconName() (implies safe validation).
 * @returns {string}
 */
export function renderIcon(name, options = {}) {
  const { className = '', filled, style = '', id = '' } = options;
  const classes = ['material-symbols-outlined'];
  if (typeof className === 'string' && className.trim()) {
    classes.push(className.trim());
  }

  const attrs = [];
  if (id) attrs.push(`id="${escapeHtml(id)}"`);
  attrs.push(`class="${escapeHtml(classes.join(' '))}"`);
  const combinedStyle = buildIconStyle(filled, style);
  if (combinedStyle) attrs.push(`style="${escapeHtml(combinedStyle)}"`);
  attrs.push('aria-hidden="true"');

  const glyph = resolveIconName(name, options);
  return `<span ${attrs.join(' ')}>${glyph}</span>`;
}

/**
 * Creates a DOM <span> element for a decorative Material Symbols icon with aria-hidden="true".
 *
 * @param {string} name - Material Symbols ligature name.
 * @param {object} [options]
 * @returns {HTMLSpanElement}
 */
export function createIconElement(name, options = {}) {
  const { className = '', filled, style = '', id = '', safe = false, fallback } = options;
  const node = document.createElement('span');
  const trimmedClass = typeof className === 'string' ? className.trim() : '';
  node.className = trimmedClass ? `material-symbols-outlined ${trimmedClass}` : 'material-symbols-outlined';
  node.setAttribute('aria-hidden', 'true');
  if (id) node.id = String(id);

  const combinedStyle = buildIconStyle(filled, style);
  if (combinedStyle && node.style) {
    node.style.cssText = combinedStyle;
  }

  if (safe || fallback !== undefined) {
    node.textContent = safeIconName(name, fallback ?? 'stars');
  } else {
    node.textContent = name === null || name === undefined ? '' : String(name).trim();
  }
  return node;
}

/**
 * Renders an accessible icon-only <button type="button"> with a required aria-label
 * and an internal renderIcon() call.
 *
 * @param {object} config
 * @param {string} config.icon - Material Symbols ligature name.
 * @param {string} config.label - Required human-readable accessible name (aria-label).
 * @param {string} [config.id] - Optional button id.
 * @param {string} [config.className] - Optional button CSS classes.
 * @param {string} [config.title] - Optional tooltip title attribute.
 * @param {Record<string, string | number | boolean | null | undefined>} [config.attrs] - Additional HTML attributes
 *   (values are escaped; names must be plain attribute names, and inline on* handlers are refused).
 * @param {string} [config.iconClass] - Optional extra CSS classes for the inner icon span.
 * @param {boolean} [config.filled] - Optional filled state for the inner icon span.
 * @param {string} [config.iconStyle] - Optional inline style for the inner icon span.
 * @param {object} [config.iconOptions] - Optional full options object forwarded to renderIcon().
 * @param {string} [config.type='button'] - Button type attribute (defaults to 'button').
 * @returns {string}
 */
export function renderIconButton({
  icon,
  label,
  id = '',
  className = '',
  title = '',
  attrs = null,
  iconClass = '',
  filled,
  iconStyle = '',
  iconOptions = null,
  type = 'button'
} = {}) {
  const cleanLabel = typeof label === 'string' ? label.trim() : '';
  if (!cleanLabel) {
    throw new Error('renderIconButton requires a non-empty accessible label');
  }

  const parts = [`type="${escapeHtml(type || 'button')}"`];
  if (id) parts.push(`id="${escapeHtml(id)}"`);
  if (className && String(className).trim()) parts.push(`class="${escapeHtml(String(className).trim())}"`);
  if (title) parts.push(`title="${escapeHtml(title)}"`);
  parts.push(`aria-label="${escapeHtml(cleanLabel)}"`);

  if (attrs !== null && attrs !== undefined) {
    // Only an object: a raw attribute string would skip escaping.
    if (typeof attrs !== 'object' || Array.isArray(attrs)) {
      throw new Error('renderIconButton attrs must be an object of attribute names to values');
    }
    for (const [key, val] of Object.entries(attrs)) {
      if (!ATTR_NAME_RE.test(key) || /^on/i.test(key)) {
        throw new Error(`renderIconButton: invalid attribute name ${JSON.stringify(key)}`);
      }
      if (val === null || val === undefined || val === false) continue;
      if (val === true) {
        parts.push(key);
      } else {
        parts.push(`${key}="${escapeHtml(val)}"`);
      }
    }
  }

  const mergedIconOptions = {
    className: iconClass,
    filled,
    style: iconStyle,
    ...(iconOptions || {})
  };

  return `<button ${parts.join(' ')}>${renderIcon(icon, mergedIconOptions)}</button>`;
}
