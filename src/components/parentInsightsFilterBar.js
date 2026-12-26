import { KID_AVATARS } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { renderAccessibleImage } from '../utils/formFieldHelpers.js';

export function renderInsightsFilterBar({ heroes = [], selectedKidId = 'all', timeframe = '7d', showTimeframe = false } = {}) {
  const heroList = Array.isArray(heroes) ? heroes : [];
  const kidPillsHtml = `
    <button type="button" data-analytics-kid="all" aria-pressed="${selectedKidId === 'all' ? 'true' : 'false'}" class="analytics-kid-pill shrink-0 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${
      selectedKidId === 'all'
        ? 'bg-secondary text-on-secondary shadow-xs'
        : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
    }">
      All Children (${heroList.length})
    </button>
    ${heroList.map((h) => `
      <button type="button" data-analytics-kid="${escapeHtml(h.id)}" aria-pressed="${selectedKidId === h.id ? 'true' : 'false'}" class="analytics-kid-pill shrink-0 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all flex items-center gap-2 ${
        selectedKidId === h.id
          ? 'bg-secondary text-on-secondary shadow-xs'
          : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
      }">
        ${renderAccessibleImage({
          src: h.avatar,
          fallbackSrc: KID_AVATARS[0].url,
          decorative: true,
          className: 'w-4 h-4 rounded-full object-cover border border-white/40'
        })}
        <span>${escapeHtml(h.name)}</span>
      </button>
    `).join('')}
  `;

  return `
    <div id="insights-shared-filter-bar" class="bg-surface-container rounded-3xl p-3.5 sm:p-4 border border-surface-container-highest card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
      <div class="flex items-center gap-2 overflow-x-auto pb-0.5 hide-scrollbar w-full sm:w-auto" id="analytics-kid-pill-bar" role="group" aria-label="Filter insights by child">
        ${kidPillsHtml}
      </div>
      ${
        showTimeframe
          ? `
        <div class="flex items-center gap-1.5 bg-surface-container-low p-1 rounded-2xl border border-surface-container-highest self-end sm:self-auto shrink-0" id="analytics-timeframe-bar" role="group" aria-label="Filter insights by timeframe">
          <button type="button" data-analytics-timeframe="7d" aria-pressed="${timeframe === '7d' ? 'true' : 'false'}" class="analytics-timeframe-btn px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${timeframe === '7d' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}">Last 7 Days</button>
          <button type="button" data-analytics-timeframe="30d" aria-pressed="${timeframe === '30d' ? 'true' : 'false'}" class="analytics-timeframe-btn px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${timeframe === '30d' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface'}">Last 30 Days</button>
        </div>
      `
          : ''
      }
    </div>
  `;
}
