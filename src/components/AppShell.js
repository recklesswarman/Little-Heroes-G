/**
 * src/components/AppShell.js
 *
 * Shared application shell and standalone view wrapper.
 * Enforces:
 * - Skip-to-main-content link as the first focusable element (WCAG 2.2 SC 2.4.1)
 * - Single <main id="main-content" tabindex="-1"> landmark (WCAG 2.2 SC 1.3.1, H101, ARIA11)
 * - Guaranteed <h1> heading per screen (optional sr-only heading via G115/G141)
 * - Route announcements go through the app's one shared announcer
 *   (src/utils/liveAnnouncer.js): its polite region lives on <body>, outside #app, so it
 *   survives the app re-rendering #app on every store change.
 */
import { escapeHtml } from '../utils/escapeHtml.js';
import { announceStatus, initLiveRegions, LIVE_REGION_POLITE_ID } from '../utils/liveAnnouncer.js';
import { observeStickyTopChrome } from '../utils/stickyChromeOffset.js';

const SKIP_LINK_CLASSES =
  'sr-only focus:not-sr-only focus:fixed focus:top-safe-2 focus:left-safe-2 focus:z-[300] ' +
  'focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-primary focus:text-on-primary ' +
  'focus:font-headline focus:font-black focus:text-sm focus:shadow-xl ' +
  'focus:ring-4 focus:ring-white/80';

const DEFAULT_ROOT_CLASS =
  'min-h-screen w-full min-w-0 max-w-full bg-background text-on-surface flex flex-col font-body ' +
  'selection:bg-primary selection:text-on-primary';

const DEFAULT_STANDARD_MAIN_CLASS = 'flex-1 w-full min-w-0 max-w-7xl mx-auto scroll-mt-sticky pb-safe';
const DEFAULT_STANDALONE_MAIN_CLASS = 'flex-1 flex flex-col min-h-0 w-full min-w-0 max-w-full';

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
 * @param {string} [options.bannerHtml=''] - In-flow status banner HTML rendered below headerHtml (standard mode)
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
  bannerHtml = '',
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

  const bannerSlotHtml = typeof bannerHtml === 'string' && bannerHtml.trim() !== ''
    ? `<div id="app-banner-slot" class="w-full min-w-0">${bannerHtml}</div>`
    : '';

  return `
    <div${rootIdAttr} data-app-shell="standard" class="${rootClass}">
      ${skipLinkHtml}
      <div id="app-shell-header" data-shell-slot="header" class="contents">${headerHtml}</div>
      ${bannerSlotHtml}
      <main id="main-content" data-shell-slot="main" tabindex="-1" class="${resolvedMainClass}"${extraMainAttrs}>
        ${srHeadingHtml}
        ${content}
      </main>
      <div id="app-shell-nav" data-shell-slot="nav" class="contents">${navHtml}</div>
      <div id="app-shell-modals" data-shell-slot="modals" class="contents">${modalsHtml}</div>
    </div>
  `;
}

/**
 * Returns the persistent standard shell slot elements if already mounted inside appRoot,
 * otherwise null (e.g. before initial mount or when a standalone view like #fridge or
 * the landing auth wall is mounted).
 */
export function getAppShellSlots(appRoot) {
  if (!appRoot || typeof appRoot.querySelector !== 'function') return null;
  const root = appRoot.querySelector('[data-app-shell="standard"]');
  if (!root) return null;
  const headerSlot = appRoot.querySelector('[data-shell-slot="header"]');
  const mainSlot = appRoot.querySelector('#main-content');
  const navSlot = appRoot.querySelector('[data-shell-slot="nav"]');
  const modalsSlot = appRoot.querySelector('[data-shell-slot="modals"]');
  if (!headerSlot || !mainSlot || !navSlot || !modalsSlot) return null;
  return {
    root,
    skipLink: appRoot.querySelector('[data-skip-link]'),
    headerSlot,
    mainSlot,
    navSlot,
    modalsSlot
  };
}

/**
 * Mounts the shared standard application shell skeleton once inside appRoot
 * and attaches the skip-link listener. Subsequent updates patch individual
 * slots (header, main, nav, modals) without replacing appRoot.innerHTML.
 */
export function mountAppShell(appRoot, options = {}) {
  const existing = getAppShellSlots(appRoot);
  if (existing) return existing;
  if (!appRoot) return null;
  appRoot.innerHTML = renderAppShell({
    mode: 'standard',
    content: '',
    headerHtml: '',
    navHtml: '',
    modalsHtml: '',
    ...options
  });
  attachAppShellListeners(appRoot);
  return getAppShellSlots(appRoot);
}

/**
 * Ensures an sr-only <h1> heading is present inside mainSlot when required
 * (srOnlyHeading === true, or 'auto' when mainSlot lacks an <h1>).
 */
export function ensureSrOnlyHeading(mainSlot, pageTitle = '', srOnlyHeading = 'auto') {
  if (!mainSlot || !pageTitle) return;
  const existingSrH1 = mainSlot.querySelector?.('h1[data-shell-sr-heading="1"]');
  const hasOtherH1 = Boolean(
    mainSlot.querySelector?.('h1:not([data-shell-sr-heading="1"])')
  );
  const shouldRender =
    srOnlyHeading === true || (srOnlyHeading === 'auto' && !hasOtherH1);

  if (!shouldRender) {
    existingSrH1?.remove?.();
    return;
  }
  if (existingSrH1) {
    existingSrH1.textContent = String(pageTitle);
    return;
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const h1 = document.createElement('h1');
    h1.className = 'sr-only';
    h1.setAttribute?.('data-shell-sr-heading', '1');
    h1.textContent = String(pageTitle);
    if (typeof mainSlot.prepend === 'function') {
      mainSlot.prepend(h1);
    } else if (typeof mainSlot.insertBefore === 'function') {
      mainSlot.insertBefore(h1, mainSlot.firstChild || null);
    }
  }
}

/**
 * Replaces the inner content of the persistent <main id="main-content"> slot
 * for legacy string-rendered views while preserving the outer shell skeleton.
 */
export function setMainSlotContent(mainSlot, { content = '', pageTitle = '', srOnlyHeading = 'auto' } = {}) {
  if (!mainSlot) return;
  const shouldRenderSrOnlyH1 =
    Boolean(pageTitle) &&
    (srOnlyHeading === true || (srOnlyHeading === 'auto' && !hasPrimaryHeading(content)));
  const srHeadingHtml = shouldRenderSrOnlyH1
    ? `<h1 class="sr-only" data-shell-sr-heading="1">${escapeHtml(pageTitle)}</h1>`
    : '';
  mainSlot.innerHTML = `${srHeadingHtml}${content}`;
}

/**
 * Attaches skip-link click interception so activating "Skip to main content"
 * focuses and scrolls #main-content without mutating window.location.hash,
 * and starts observing the active sticky top header for CSS scroll offset clearance.
 */
export function attachAppShellListeners(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelector !== 'function') return;
  observeStickyTopChrome(root);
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
        try {
          main.focus({ preventScroll: true });
        } catch {
          main.focus();
        }
      }
      if (typeof main.scrollIntoView === 'function') {
        main.scrollIntoView({ block: 'start' });
      }
    }
  });
}

/** Route changes are read from the shared polite live region. */
export const ROUTE_ANNOUNCER_ID = LIVE_REGION_POLITE_ID;

/**
 * Mounts the shared live regions on <body> (call before the first render) and returns
 * the polite one that route changes are announced in.
 */
export function ensureRouteAnnouncer() {
  const regions = initLiveRegions();
  return regions ? regions.polite : null;
}

/** Announces a route change (the new screen's title) politely, without moving focus. */
export function announceRouteChange(pageTitle) {
  if (!pageTitle) return;
  announceStatus(String(pageTitle), { politeness: 'polite' });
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
