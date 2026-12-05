// Hover cards for reference, status and variable chips anywhere on the page.
import { h, elBadge } from './util.js';
import { getChar, getSkill, getStatus, skillTitle, edit } from './store.js';
import { skillCard, charMini, skillMatchup } from './cards.js';
import { EL, ANY_SEAL } from './constants.js';
import { renderRich } from './richtext.js';

const SEL = '.ref-chip,.status-chip,.var-chip,.element-chip';
const SHOW_DELAY = 1000; // ms the mouse must rest on a link before its card opens
let pop, hideT, showT, cur, pending;

const cancelShow = () => { clearTimeout(showT); pending = null; };
// closes the open card only: a link the mouse has just moved onto keeps its pending timer
const closeCard = () => { pop?.classList.remove('show'); cur = null; };
// closes everything, pending cards too (page change, scroll)
export function hidePopover() {
  cancelShow();
  closeCard();
}
const schedule = () => { clearTimeout(hideT); hideT = setTimeout(closeCard, 160); };

export function initPopover() {
  pop = h('div', { class: 'popover', onmouseenter: () => clearTimeout(hideT), onmouseleave: schedule });
  document.body.append(pop);
  document.addEventListener('mouseover', (e) => {
    if (pop.contains(e.target)) return;
    // no hover cards while editing a character or team (they get in the way); back after Save / Cancel
    if (edit.session) { if (cur) hidePopover(); return; }
    const c = e.target.closest?.(SEL);
    if (!c || c === cur || c === pending) return;
    // wait a second before opening; leaving the link first cancels it
    cancelShow();
    pending = c;
    showT = setTimeout(() => {
      pending = null;
      if (!c.isConnected || edit.session) return;
      const content = build(c);
      if (!content) return;
      clearTimeout(hideT);
      cur = c;
      pop.replaceChildren(content);
      pop.classList.add('show');
      place(c);
    }, SHOW_DELAY);
  });
  document.addEventListener('mouseout', (e) => {
    const c = e.target.closest?.(SEL);
    if (!c || c.contains(e.relatedTarget)) return;
    if (c === pending) cancelShow();
    if (c === cur) schedule();
  });
  window.addEventListener('scroll', hidePopover, { passive: true });
}

function place(c) {
  pop.style.left = '0px';
  pop.style.top = '0px';
  const r = c.getBoundingClientRect();
  const w = pop.offsetWidth, ht = pop.offsetHeight;
  const x = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  let y = r.bottom + 6;
  if (y + ht > innerHeight - 8) y = Math.max(8, r.top - ht - 6);
  pop.style.left = x + 'px';
  pop.style.top = y + 'px';
}

function build(c) {
  if (c.classList.contains('ref-chip')) {
    const ch = getChar(c.dataset.char);
    if (!ch) return null;
    if (c.dataset.skill) {
      const sk = getSkill(ch.id, c.dataset.skill);
      const lineIds = c.dataset.lines ? c.dataset.lines.split(',') : [];
      return sk ? skillCard(ch, sk.category, [sk], { compact: true, lineIds }) : null;
    }
    return charMini(ch);
  }
  if (c.classList.contains('status-chip')) {
    const ch = getChar(c.dataset.char);
    const st = getStatus(c.dataset.char, c.dataset.status);
    if (!st) return null;
    return h('div', {}, h('div', { class: 'kicker' }, `Status · ${ch.name}`),
      h('h4', {}, st.name, st.element ? [' ', elBadge(st.element)] : null),
      renderRich(st.description, { charId: ch.id }));
  }
  // an element link: its strong / weak ("Any" has none)
  if (c.classList.contains('element-chip')) {
    const id = c.dataset.element;
    if (id === ANY_SEAL.id) return h('div', {}, h('div', { class: 'kicker' }, 'Element'), h('h4', {}, `${ANY_SEAL.icon} Any element`));
    if (!EL[id]) return null;
    return h('div', {}, h('div', { class: 'kicker' }, 'Element'), h('h4', {}, elBadge(id)), skillMatchup(id));
  }
  const s = c._skill;
  const v = s?.variables.find((x) => x.key === c.dataset.var);
  if (!v) return null;
  const curLv = Math.min(c._level || 0, v.values.length - 1);
  return h('div', {},
    h('div', { class: 'kicker' }, 'Variable · ' + skillTitle(getChar(c._charId), s)),
    h('h4', {}, v.label || v.key, ' ', h('code', {}, `{${v.key}}`)),
    h('div', { class: 'lv-list' }, v.values.map((x, i) =>
      h('span', { class: 'lv' + (i === curLv ? ' cur' : '') }, h('small', {}, 'Lv' + (i + 1)), x))));
}
