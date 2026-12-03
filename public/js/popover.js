// Hover cards for reference, status and variable chips anywhere on the page.
import { h } from './util.js';
import { getChar, getSkill, getStatus, skillTitle } from './store.js';
import { skillCard, charMini } from './cards.js';
import { renderRich } from './richtext.js';

const SEL = '.ref-chip,.status-chip,.var-chip';
let pop, hideT, cur;

export function hidePopover() {
  pop?.classList.remove('show');
  cur = null;
}
const schedule = () => { clearTimeout(hideT); hideT = setTimeout(hidePopover, 160); };

export function initPopover() {
  pop = h('div', { class: 'popover', onmouseenter: () => clearTimeout(hideT), onmouseleave: schedule });
  document.body.append(pop);
  document.addEventListener('mouseover', (e) => {
    if (pop.contains(e.target)) return;
    const c = e.target.closest?.(SEL);
    if (!c || c === cur) return;
    const content = build(c);
    if (!content) return;
    clearTimeout(hideT);
    cur = c;
    pop.replaceChildren(content);
    pop.classList.add('show');
    place(c);
  });
  document.addEventListener('mouseout', (e) => {
    const c = e.target.closest?.(SEL);
    if (c && c === cur && !c.contains(e.relatedTarget)) schedule();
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
    return h('div', {}, h('div', { class: 'kicker' }, `Status · ${ch.name}`), h('h4', {}, st.name), renderRich(st.description, { charId: ch.id }));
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
