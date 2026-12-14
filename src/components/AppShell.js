/**
 * src/components/AppShell.js
 *
 * Shared application shell and standalone view wrapper.
 * Enforces:
 * - Skip-to-main-content link as the first focusable element (WCAG 2.2 SC 2.4.1)
 * - Single <main id="main-content" tabindex="-1"> landmark (WCAG 2.2 SC 1.3.1, H101, ARIA11)
 * - Guaranteed <h1> heading per screen (optional sr-only heading via G115/G141)
 * - One polite live region (#route-announcer) for screen-reader route announcements.
 *   It lives on <body>, outside #app, so it survives the app re-rendering #app on every
 *   store change; a live region that is replaced right after its text is set is often
 *   not read out.
 */
import { escapeHtml } from '../utils/escapeHtml.js';

const SKIP_LINK_CLASSES =
  'sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[300] ' +
  'focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-primary focus:text-on-primary ' +
  'focus:font-headline focus:font-black focus:text-sm focus:shadow-xl ' +
  'focus:ring-4 focus:ring-white/80';

const DEFAULT_ROOT_CLASS =
  'min-h-screen bg-background text-on-surface flex flex-col font-body ' +
  'selection:bg-primary selection:text-on-primary';

const DEFAULT_STANDARD_MAIN_CLASS = 'flex-1 w-full max-w-7xl mx-auto';
const DEFAULT_STANDALONE_MAIN_CLASS = 'flex-1 flex flex-col min-h-0';

function hasPrimaryHeading(html) {
  return typeof html === 'string' && /<h1[\s>]/i.test(html);
}

/**
 * Renders the shared application shell around view content.
 *
 * @param {object} options
 * @param {'standard'|'standalone'} [options.mode='standard']
 * @param {string} [options.content=''] - Inner HTML for <main>
 * @param {string} [options.pageTitle=''] - Human-readable title for sr-only <h1> and announcements
 * @param {boolean|'auto'} [options.srOnlyHeading=false] - true: always render sr-only <h1>; 'auto': render when content lacks <h1>
 * @param {boolean} [options.showSkipLink] - Defaults to true in standard mode, Boolean(headerHtml) in standalone mode
 * @param {string} [options.headerHtml=''] - TopHeader or custom standalone header HTML
 * @param {string} [options.navHtml=''] - BottomNav HTML (standard mode)
 * @param {string} [options.modalsHtml=''] - Modals/widgets HTML (standard mode)
 * @param {string} [options.rootId=''] - Optional id on root container (e.g. 'fridge-display-root')
 * @param {string} [options.rootClass] - Optional override for root container classes
 * @param {string} [options.mainClass] - Optional override for <main> classes
 * @param {string} [options.mainAttrs=''] - Optional extra attributes for <main> (e.g. 'data-fridge-body')
 */
export function renderAppShell({
  mode = 'standard',
  content = '',
  pageTitle = '',
  srOnlyHeading = false,
  showSkipLink,
  headerHtml = '',
  navHtml = '',
  modalsHtml = '',
  rootId = '',
  rootClass = DEFAULT_ROOT_CLASS,
  mainClass,
  mainAttrs = ''
} = {}) {
  const isStandalone = mode === 'standalone';
  const includeSkipLink =
    typeof showSkipLink === 'boolean'
      ? showSkipLink
      : (isStandalone ? Boolean(headerHtml) : true);

  const resolvedMainClass =
    mainClass !== undefined
      ? mainClass
      : (isStandalone ? DEFAULT_STANDALONE_MAIN_CLASS : DEFAULT_STANDARD_MAIN_CLASS);

  const shouldRenderSrOnlyH1 =
    Boolean(pageTitle) &&
    (srOnlyHeading === true || (srOnlyHeading === 'auto' && !hasPrimaryHeading(content)));

  const skipLinkHtml = includeSkipLink
    ? `<a href="#main-content" data-skip-link class="${SKIP_LINK_CLASSES}">Skip to main content</a>`
    : '';

  const srHeadingHtml = shouldRenderSrOnlyH1
    ? `<h1 class="sr-only">${escapeHtml(pageTitle)}</h1>`
    : '';

  const rootIdAttr = rootId ? ` id="${escapeHtml(rootId)}"` : '';
  const extraMainAttrs = mainAttrs ? ` ${mainAttrs.trim()}` : '';

  if (isStandalone) {
    return `
      <div${rootIdAttr} class="${rootClass}">
        ${skipLinkHtml}
        ${headerHtml}
        <main id="main-content" tabindex="-1" class="${resolvedMainClass}"${extraMainAttrs}>
          ${srHeadingHtml}
          ${content}
        </main>
      </div>
    `;
  }

  return `
    <div${rootIdAttr} class="${rootClass}">
      ${skipLinkHtml}
      ${headerHtml}
      <main id="main-content" tabindex="-1" class="${resolvedMainClass}"${extraMainAttrs}>
        ${srHeadingHtml}
        ${content}
      </main>
      ${navHtml}
      ${modalsHtml}
    </div>
  `;
}

/**
 * Attaches skip-link click interception so activating "Skip to main content"
 * focuses and scrolls #main-content without mutating window.location.hash.
 */
export function attachAppShellListeners(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelector !== 'function') return;
  const skipLink = root.querySelector('[data-skip-link]');
  if (!skipLink || skipLink.dataset?.skipLinkBound === '1') return;
  if (skipLink.dataset) skipLink.dataset.skipLinkBound = '1';

  skipLink.addEventListener('click', (e) => {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }
    const main =
      (typeof document !== 'undefined' && typeof document.getElementById === 'function'
        ? document.getElementById('main-content')
        : null) || root.querySelector('#main-content');
    if (main) {
      if (typeof main.focus === 'function') {
        main.focus();
      }
      if (typeof main.scrollIntoView === 'function') {
        main.scrollIntoView({ block: 'start' });
      }
    }
  });
}

/**
 * Announces a route transition via the polite live region (#route-announcer).
 * Clears and re-sets text on the next animation frame so screen readers
 * (especially VoiceOver/Safari) reliably announce repeated or rapid navigations.
 */
export const ROUTE_ANNOUNCER_ID = 'route-announcer';

/**
 * Returns the app's single polite live region, creating it on <body> the first time.
 * (Open PR #417 adds a shared announcer; once it lands, route announcements should go
 * through it instead of this region.)
 */
export function ensureRouteAnnouncer() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
  const existing = document.getElementById(ROUTE_ANNOUNCER_ID);
  if (existing) return existing;
  if (typeof document.createElement !== 'function' || !document.body || typeof document.body.appendChild !== 'function') {
    return null;
  }
  const el = document.createElement('div');
  el.id = ROUTE_ANNOUNCER_ID;
  el.className = 'sr-only';
  if (typeof el.setAttribute === 'function') {
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-atomic', 'true');
  }
  document.body.appendChild(el);
  return el;
}

export function announceRouteChange(pageTitle) {
  if (!pageTitle) return;
  const announcer = ensureRouteAnnouncer();
  if (!announcer) return;

  announcer.textContent = '';
  const apply = () => {
    const el = document.getElementById(ROUTE_ANNOUNCER_ID) || announcer;
    el.textContent = String(pageTitle);
  };

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(apply);
  } else {
    apply();
  }
}

/**
 * Moves focus to the screen's main heading (the first <h1> inside #main-content), or to
 * <main> itself if there is none. The heading gets tabindex="-1" so it can take focus
 * without joining the Tab order.
 */
export function focusMainHeading(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelector !== 'function') return null;
  const main = root.querySelector('#main-content');
  if (!main) return null;
  const heading = typeof main.querySelector === 'function' ? main.querySelector('h1') : null;
  const target = heading || main;
  if (heading && typeof heading.setAttribute === 'function') {
    if (typeof heading.hasAttribute !== 'function' || !heading.hasAttribute('tabindex')) {
      heading.setAttribute('tabindex', '-1');
    }
  }
  if (typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
  }
  return target;
}
