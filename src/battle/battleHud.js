// Buttons, bars and panels drawn over the brushing battle. `battleHudHtml` builds
// the current screen; `patchBattleHud` moves the numbers and bars in place, many
// times a second, without rebuilding anything a kid may be touching.
import { escapeHtml } from '../utils/escapeHtml.js';
import { resolvePublicAssetUrl } from '../utils/assetUrl.js';
import { BATTLE_ASSET_FOLDER } from './battleData.js';

const SHAPES = {
  star: '<path fill="currentColor" d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>',
  flame:
    '<path fill="currentColor" d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2.5-7C10 8 11 9 11 10c1-2 1.5-5 1-8z"/>',
  note: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  close: '<path stroke-width="3" d="M6 6l12 12M18 6L6 18"/>',
  options: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  pause: '<path stroke-width="4" d="M8 5v14M16 5v14"/>',
  play: '<path fill="currentColor" d="M7 4l13 8-13 8z"/>',
  drop: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>',
  shield: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/>',
  check: '<path stroke-width="3.4" d="M5 12.5l4.5 4.5L19 7.5"/>',
  next: '<path stroke-width="3" d="M5 12h13M13 6l6 6-6 6"/>',
  camera: '<path d="M4 8h4l1.5-2.5h5L16 8h4v11H4z"/><circle cx="12" cy="13" r="3.2"/>',
  pair: '<circle cx="8" cy="8" r="3.5"/><circle cx="17" cy="9" r="2.8"/><path d="M2 20c0-4 2.5-6 6-6s6 2 6 6M16 14.5c3.5 0 5.5 1.7 5.5 5"/>',
  again: '<path d="M19 12a7 7 0 1 1-2-5M19 4v4h-4"/>',
  sound: '<path d="M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6"/>',
  drum: '<ellipse cx="12" cy="8" rx="8" ry="3.5"/><path d="M4 8v8c0 2 3.5 3.5 8 3.5s8-1.5 8-3.5V8M5 3l5 4M19 3l-5 4"/>',
  flip: '<path d="M5 9a7.5 7.5 0 0 1 13-2l2 2M20 4v5h-5M19 15a7.5 7.5 0 0 1-13 2l-2-2M4 20v-5h5"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>',
  bolt: '<path fill="currentColor" d="M13 2L5 14h6l-1 8 9-13h-6z"/>',
  spark: '<path fill="currentColor" d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>',
  trophy: '<path d="M7 4h10v6a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3 5M17 6h3c0 3-1 5-3 5M12 15v4M8 20h8"/>',
  moon: '<path d="M19 14.5A8 8 0 0 1 9.5 5 8 8 0 1 0 19 14.5z"/>',
  back: '<path stroke-width="3" d="M19 12H6M11 6l-6 6 6 6"/>'
};

const icon = (name) =>
  `<svg class="bh-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${SHAPES[name]}</svg>`;

const picture = (file) => resolvePublicAssetUrl(BATTLE_ASSET_FOLDER + file);

export function formatBattleTime(sec) {
  const left = Math.max(0, Math.ceil(sec));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** What the bar at the top shows: the villain, or the sugar bugs while flossing. */
export function battleBar(m) {
  const flossing = m.phase === 'floss';
  const part = Math.max(0, Math.min(1, flossing ? m.sec / (m.total || 1) : m.hp));
  return {
    label: flossing ? 'Sugar bugs' : `${m.gold ? 'Golden ' : ''}${m.villain.name}`,
    percent: Math.round(part * 100),
    color: part > 0.5 ? '#ff7a6b' : part > 0.2 ? '#ffb961' : '#54e98a'
  };
}

/** Rex's speech bubble: what he is saying now, else where to brush. */
export function battleTip(m) {
  if (m.paused) return 'Paused. Tap play to go on.';
  if (m.caption) return m.caption;
  if (m.phase === 'floss')
    return m.sec > m.total / 2
      ? 'Floss first! Pop the sugar bugs hiding between the teeth.'
      : 'Halfway! Now the back teeth.';
  if (!m.brushing) return 'Keep brushing! That is what loads the blasters.';
  const part = m.sec / (m.total || 1);
  if (part > 0.75) return 'Brush your top right teeth!';
  if (part > 0.5) return 'Now your top left teeth!';
  if (part > 0.25) return 'Bottom right teeth now!';
  if (part > 0.083) return 'Bottom left teeth!';
  return 'Brush your tongue! Finish it!';
}

const roundButton = (id, name, label, extra = '') =>
  `<button type="button" id="${id}" class="bh-round" aria-label="${escapeHtml(label)}" ${extra}>${icon(name)}</button>`;

const choice = ({ id, tone = 'plain', name, title, text, pressed }) => `
  <button type="button" id="${id}" class="bh-choice bh-${tone}"${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>
    ${icon(name)}<span><b>${escapeHtml(title)}</b>${text ? `<span>${escapeHtml(text)}</span>` : ''}</span>
  </button>`;

const wideButton = ({ id, tone = 'plain', name, text, big = false }) =>
  `<button type="button" id="${id}" class="bh-wide bh-${tone}${big ? ' bh-big' : ''}">${name ? icon(name) : ''}<span>${escapeHtml(text)}</span></button>`;

const panel = (id, title, body, extra = '', footer = '') => `
  <section id="${id}" class="bh-panel" aria-labelledby="${id}-title" ${extra}>
    <div class="bh-panel-in">
      <h2 id="${id}-title" tabindex="-1">${escapeHtml(title)}</h2>
      ${body}
    </div>${footer ? `<div class="bh-foot">${footer}</div>` : ''}
  </section>`;

/** A parent's own picture. It stays hidden until it has loaded, so a broken one never shows. */
const ownPicture = (url, className) =>
  url ? `<img class="${className}" src="${escapeHtml(url)}" alt="" onload="this.classList.add('is-in')" />` : '';

function villainGrid(m) {
  return `<div role="group" aria-label="Villains" class="bh-villains">${m.villains
    .map(
      (v) => `
      <button type="button" class="villain-switch-btn" data-villain-id="${escapeHtml(v.id)}" aria-pressed="${v.on}">
        <span class="bh-face"><span style="background-image:url('${escapeHtml(picture(v.pic))}')"></span>${ownPicture(v.own, 'bh-own')}</span>
        <span class="bh-villain-name">${escapeHtml(v.name)}</span>
      </button>`
    )
    .join('')}</div>`;
}

function readyHtml(m) {
  const mate = m.mates.find((x) => x.id === m.mateId) || m.mates[0];
  const choices = `
    <div class="bh-stack">
      ${
        m.hasCamera
          ? choice({
              id: 'battle-preflight-enable-btn',
              tone: 'go',
              name: 'camera',
              title: 'Brush with the camera',
              text: 'Rex can tell when you brush. Nothing is shown, saved or sent.'
            })
          : ''
      }
      ${choice({
        id: 'battle-preflight-fallback-btn',
        tone: m.hasCamera ? 'plain' : 'go',
        name: 'play',
        title: m.hasCamera ? 'Brush without the camera' : 'Start brushing',
        text: 'The teeth shoot while you brush along.'
      })}
      ${choice({
        id: 'battle-duo-btn',
        tone: m.duo ? 'gold' : 'plain',
        name: 'pair',
        title: m.duo ? `${m.heroName} and ${mate.short}` : 'Brush together',
        text: m.duo ? 'One on each side. Tap to go back to one hero.' : 'Two heroes, one tablet. You both win.',
        pressed: m.duo
      })}
    </div>
    ${
      m.duo
        ? `<div role="group" aria-label="Who is with you?" class="bh-mates"><span>Who is with you?</span>${m.mates
            .map(
              (x) =>
                `<button type="button" class="battle-mate-btn" data-mate-id="${escapeHtml(x.id)}" aria-pressed="${x.id === mate.id}">${escapeHtml(x.name)}</button>`
            )
            .join('')}</div>`
        : ''
    }`;
  return `
    ${roundButton('battle-quit-btn', 'back', m.back)}
    ${panel(
      'battle-preflight-card',
      `Beat the ${m.villain.name}!`,
      `<p>You brush, and your tooth warriors shoot. Tap or drag to help them aim.</p>
      ${m.cheer ? `<p class="bh-note" data-interest-encouragement="battle">${escapeHtml(m.cheer)}</p>` : ''}
      ${m.floss ? '<p class="bh-note">Floss first today. Then the battle!</p>' : ''}
      ${m.pick ? villainGrid(m) : choices}
      ${wideButton({ id: 'battle-pick-villain-btn', text: m.pick ? 'Done' : 'Pick another villain' })}`
    )}`;
}

function offHtml(m) {
  return `
    ${roundButton('battle-quit-btn', 'back', m.back)}
    ${panel(
      'battle-preflight-card',
      m.off.title,
      `<p>${escapeHtml(m.off.text)}</p>
      ${m.off.steps.length ? `<ol class="bh-steps">${m.off.steps.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ol>` : ''}
      ${choice({
        id: 'battle-preflight-fallback-btn',
        tone: 'go',
        name: 'play',
        title: 'Play without the camera',
        text: 'The teeth shoot while you brush along.'
      })}
      ${m.off.canRetry ? wideButton({ id: 'battle-preflight-enable-btn', name: 'camera', text: 'Try the camera again' }) : ''}`
    )}`;
}

const volumeSlider = (volume) => `<label class="bh-volume"><span>Song volume</span>
      <input type="range" id="battle-song-volume" min="0" max="100" step="5" value="${volume}" aria-valuetext="${volume} percent" style="--part: ${volume}%" />
      <output id="battle-song-volume-text" for="battle-song-volume" aria-hidden="true">${volume}%</output></label>`;

/** The slider itself is left alone, so a finger on it keeps its hold. */
export function patchSongVolume(volume) {
  const slider = el('battle-song-volume');
  slider?.setAttribute?.('aria-valuetext', `${volume} percent`);
  slider?.style?.setProperty?.('--part', `${volume}%`);
  setText('battle-song-volume-text', `${volume}%`);
}

function songHtml(m) {
  return `
    ${roundButton('battle-quit-btn', 'close', 'Stop')}
    <h2 class="bh-get-ready">Get your toothbrush ready!</h2>
    <div class="bh-countdown">
      <span role="timer" class="bh-countdown-t">Battle in <b id="battle-intro-seconds">${m.vid}</b></span>
      <span class="bh-track"><span id="battle-intro-bar"></span></span>
      ${wideButton({ id: 'battle-skip-intro-btn', tone: 'go', name: 'next', text: 'Skip' })}
    </div>
    <div class="bh-song-volume">${volumeSlider(m.songVolume)}</div>`;
}

const PRESSED = { true: 'true', false: 'false' };
const toggle = (id, name, on, text, level) =>
  `<button type="button" id="${id}" class="bh-toggle${level === 1 ? ' bh-soft' : ''}" aria-pressed="${PRESSED[Boolean(on)]}">${icon(name)}<span>${escapeHtml(text)}</span></button>`;
const LOUDNESS = ['off', 'soft', 'loud'];

function optionsHtml(m) {
  const o = m.options;
  return panel(
    'battle-options-drawer',
    'Options',
    `${roundButton('battle-options-close-btn', 'close', 'Close options')}
    <h3>Song and sounds</h3>
    ${o.song === null ? '' : toggle('rhythm-toggle-btn', 'note', o.song, `Song video ${o.song ? 'on' : 'off'}`)}
    ${o.song ? volumeSlider(m.songVolume) : ''}
    <div class="bh-row">
      ${toggle('battle-voices-btn', 'sound', o.voice, `Voices ${LOUDNESS[o.voice]}`, o.voice)}
      ${toggle('battle-sounds-btn', 'sound', o.loud, `Sounds ${LOUDNESS[o.loud]}`, o.loud)}
      ${toggle('battle-beat-btn', 'drum', o.beat, `Beat ${o.beat ? 'on' : 'off'}`)}
    </div>
    ${
      o.camera === null
        ? ''
        : `<h3>Camera, so Rex can tell you are brushing</h3>
    <div class="bh-row">
      ${toggle('vision-fallback-toggle-btn', 'camera', o.camera, `Camera ${o.camera ? 'on' : 'off'}`)}
      <button type="button" id="camera-flip-btn" class="bh-toggle"${o.camera ? '' : ' disabled'}>${icon('flip')}<span>${o.front ? 'Front camera' : 'Back camera'}</span></button>
    </div>`
    }
    <h3>Switch villain</h3>
    ${villainGrid(m)}`,
    'role="dialog"'
  );
}

function playHtml(m) {
  const flossing = m.phase === 'floss';
  return `
    <div id="battle-top-hud" class="bh-top">
      ${roundButton('battle-quit-btn', 'close', 'Stop brushing')}
      <div class="bh-bar">
        <div class="bh-bar-t"><span id="battle-boss-name-hud"></span><span id="boss-hp-percent"></span></div>
        <div id="battle-hp-track" class="bh-track" role="img"><span id="boss-hp-bar"></span></div>
      </div>
      <div id="battle-timer-display" role="timer" class="bh-timer"></div>
      ${roundButton('battle-options-toggle-btn', 'options', 'Options', 'aria-expanded="false" aria-haspopup="dialog"')}
      ${roundButton('battle-pause-btn', m.paused ? 'play' : 'pause', m.paused ? 'Play' : 'Pause')}
    </div>
    <div class="bh-rex">
      <img src="${escapeHtml(picture('rex-tip.webp'))}" alt="" />
      <div>
        <div id="battle-tip" role="status" class="bh-tip"></div>
        <div id="battle-combo" class="bh-combo" hidden>${icon('flame')}<span id="battle-combo-t"></span></div>
      </div>
    </div>
    <div id="battle-star" class="bh-star" role="status" hidden>
      ${icon('star')}<span><b>Hit the star 8 times!</b><span class="bh-track"><span id="battle-star-bar"></span></span></span><b id="battle-star-sec"></b>
    </div>
    ${
      flossing
        ? wideButton({ id: 'battle-done-floss-btn', tone: 'go', name: 'check', text: 'Done flossing!' })
        : `<button type="button" id="supernova-blast-btn" class="bh-power bh-left"><span>${icon('drop')}<span>Blast</span></span></button>
    <button type="button" id="minty-shield-btn" class="bh-power bh-right"><span>${icon('shield')}<span id="battle-shield-t">Shield</span></span></button>`
    }`;
}

const prize = (name, color, amount, label) =>
  `<div class="bh-prize"><span style="color:${color}">${icon(name)}</span><span><b style="color:${color}">+${amount}</b>${label}</span></div>`;
const news = (name, bg, ink, title, text) =>
  `<li><span class="bh-dot" style="background:${bg};color:${ink}">${icon(name)}</span><span><b>${escapeHtml(title)}</b>${escapeHtml(text)}</span></li>`;

function winHtml(m) {
  const w = m.win;
  const items = [
    w.points > 0 ? news('star', '#ffb961', '#472a00', `${w.points} gold points`, 'Waiting for a yes') : '',
    w.goldenCoins ? news('coin', '#ffd76a', '#3a2400', `Golden bonus: ${w.goldenCoins} more coins`, 'Golden villains are super rare!') : '',
    news('trophy', '#54e98a', '#003919', w.trophy, 'It is in your Hero HQ'),
    w.level ? news('bolt', '#e6b3ff', '#2d0050', w.level.title, w.level.text) : '',
    w.mate ? news('pair', '#8fd0ff', '#0b2338', `${w.mate.name} brushed with you`, w.mate.text) : '',
    w.streak ? news('flame', '#ff8a5c', '#3a1400', w.streak.title, w.streak.text) : '',
    w.badges.length
      ? news(
          'shield',
          '#a3d3ff',
          '#0b2338',
          w.badges.length === 1 ? 'New badge' : `${w.badges.length} new badges`,
          w.badges.join(', ')
        )
      : ''
  ].join('');
  return panel(
    'colosseum-victory-modal',
    w.mate ? 'You both won!' : 'You won!',
    `${ownPicture(w.own, 'bh-own-win')}
    <p>${escapeHtml(w.villain)} is clean now. It might come back to help you!</p>
    ${
      w.paid
        ? `<div class="bh-prizes">
      <div class="bh-prize"><span style="color:#a3d3ff">${icon('coin')}</span><span><b id="victory-coin-counter" data-target-coins="${w.coins}" style="color:#a3d3ff">+${w.coins}</b>coins</span></div>
      ${prize('bolt', '#e6b3ff', w.xp, 'hero XP')}
      ${prize('spark', '#ffb961', w.sparks, 'sparks')}
    </div>`
        : '<p class="bh-note">You already won the coins for this brush today. Your teeth still love it!</p>'
    }
    ${
      w.rinse
        ? `<button type="button" id="mouthwash-modal-ack-btn" class="bh-rinse" aria-pressed="${w.rinsed}">${icon('drop')}<span>${w.rinsed ? 'Rinsed! So minty.' : 'Tap when you have rinsed'}</span>${w.rinsed ? icon('check') : ''}</button>`
        : ''
    }
    <ul class="bh-news">${items}</ul>`,
    '',
    `<div class="bh-row">
      ${wideButton({ id: 'colosseum-play-again-btn', name: 'again', text: 'Fight again' })}
      ${wideButton({ id: 'colosseum-visit-hq-btn', name: 'trophy', text: 'My trophy' })}
    </div>
    ${wideButton({ id: w.next.id, tone: 'go', name: w.next.icon, text: w.next.text, big: true })}`
  );
}

function awayHtml(m) {
  return panel(
    'colosseum-defeat-modal',
    'The villain got away!',
    `<p>Brush the whole time next time. Then you clean the villain and win coins, sparks and a trophy.</p>
    ${wideButton({ id: 'colosseum-defeat-retry-btn', tone: 'go', name: 'again', text: 'Try again', big: true })}
    ${wideButton({ id: 'colosseum-defeat-return-btn', text: m.back })}`
  );
}

export function battleHudHtml(m) {
  if (m.screen === 'ready') return readyHtml(m);
  if (m.screen === 'off') return offHtml(m);
  if (m.screen === 'song') return songHtml(m);
  if (m.screen === 'play') return m.optionsOpen ? optionsHtml(m) : playHtml(m);
  if (m.screen === 'win') return winHtml(m);
  if (m.screen === 'away') return awayHtml(m);
  return '';
}

/** Changes only when the screen has to be built again, not on every tick. */
export function battleHudKey(m) {
  const { sec, hp, vid, caption, brushing, blast, shield, shieldUp, combo, star, starGot, songVolume, ...rest } = m;
  void [sec, hp, vid, caption, brushing, blast, shield, shieldUp, combo, star, starGot, songVolume];
  return JSON.stringify(rest);
}

const el = (id) => document.getElementById(id);
function setText(id, text) {
  const node = el(id);
  if (node && node.textContent !== text) node.textContent = text;
}
function setStyle(id, name, value) {
  const node = el(id);
  if (node?.style && node.style[name] !== value) node.style[name] = value;
}
function setHidden(id, hidden) {
  const node = el(id);
  if (node && node.hidden !== hidden) node.hidden = hidden;
}
function setPower(id, part, state, name) {
  const node = el(id);
  if (!node) return;
  const turn = `${Math.round(Math.max(0, Math.min(1, part)) * 360)}deg`;
  if (node.dataset.turn !== turn) {
    node.dataset.turn = turn;
    node.style.setProperty?.('--turn', turn);
  }
  if (node.dataset.state !== state) node.dataset.state = state;
  if (node.getAttribute('aria-label') !== name) node.setAttribute('aria-label', name);
}

export function patchBattleHud(m) {
  if (typeof document === 'undefined') return;
  if (m.screen === 'song') {
    setText('battle-intro-seconds', String(m.vid));
    setStyle('battle-intro-bar', 'width', `${Math.round((1 - m.vid / (m.vidTotal || 1)) * 100)}%`);
    return;
  }
  if (m.screen !== 'play' || m.optionsOpen) return;
  const bar = battleBar(m);
  setText('battle-boss-name-hud', bar.label);
  setText('boss-hp-percent', `${bar.percent}%`);
  setStyle('boss-hp-bar', 'width', `${bar.percent}%`);
  setStyle('boss-hp-bar', 'background', bar.color);
  const track = el('battle-hp-track');
  const said = `${bar.label}: ${bar.percent}% left`;
  if (track && track.getAttribute('aria-label') !== said) track.setAttribute('aria-label', said);
  setText('battle-timer-display', formatBattleTime(m.sec));
  setText('battle-tip', battleTip(m));
  const tip = el('battle-tip');
  if (tip?.classList) tip.classList.toggle('bh-warn', !m.brushing && !m.paused);
  setHidden('battle-combo', !(m.combo > 4) || m.phase === 'floss');
  setText('battle-combo-t', `${m.combo} hits!`);
  setHidden('battle-star', !(m.star > 0));
  setStyle('battle-star-bar', 'width', `${Math.round((m.starGot / 8) * 100)}%`);
  setText('battle-star-sec', String(Math.ceil(m.star)));
  const ready = m.blast >= 100;
  setPower('supernova-blast-btn', m.blast / 100, ready ? 'ready' : 'filling', ready ? 'Blast' : `Blast, ${Math.round(m.blast / 10) * 10}% full`);
  const up = m.shieldUp > 0;
  const can = m.shield >= 40;
  setText('battle-shield-t', up ? String(Math.ceil(m.shieldUp)) : 'Shield');
  setPower(
    'minty-shield-btn',
    up ? m.shieldUp / (m.shieldFor || 5) : m.shield / 100,
    up ? 'up' : can ? 'ready' : 'filling',
    up ? `Shield up, ${Math.ceil(m.shieldUp)}` : can ? 'Shield' : `Shield, ${Math.round(m.shield / 10) * 10}% full`
  );
}
