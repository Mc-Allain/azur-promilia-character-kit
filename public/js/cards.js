import { h, elBadge, typeBadge } from './util.js';
import { elOf, sealElOf, CAT, PURPOSE, CATEGORIES, STRONG, weakTo } from './constants.js';
import { renderRich, isEmptyHtml, levelCount, makeStatusChip, makeRefChip } from './richtext.js';
import { skillName, partsOf, lineLabel, skillElement } from './store.js';

// a seal tag: { seal: 'provide' | 'consume', element }
const sealChip = (s) => {
  const e = sealElOf(s.element); // an element, or "Any"
  return h('span', { class: `seal-chip seal-${s.seal}`, style: { '--c': e.color }, title: `${s.seal === 'provide' ? 'Provides' : 'Consumes'} a ${e.name} Seal` },
    `${s.seal === 'provide' ? '⊕ Provide' : '⊖ Consume'} ${e.icon} ${e.name} Seal`);
};
const purposePill = (p) => h('span', { class: `purpose-pill p-${p}` }, PURPOSE[p]?.name || p);

// A line's tags, on its top-left: purpose tags, then seal tags (separate)
function lineTags(line) {
  if (!line.purposes.length && !line.seals.length) return null;
  return h('span', { class: 'line-tags' }, line.purposes.map(purposePill), line.seals.map(sealChip));
}
const isTagged = (line) => line.purposes.length > 0 || line.seals.length > 0;
function lineEl(line, ctx) {
  const text = isEmptyHtml(line.text) ? null : renderRich(line.text, ctx);
  if (!text && !isTagged(line)) return null;
  // id lets a link to specific lines scroll to and highlight them (not on hover cards)
  return h('div', { class: 'desc-line' + (isTagged(line) ? ' tagged' : ''), id: ctx.compact ? null : 'line-' + line.id }, lineTags(line), text);
}

// A part's description: lines in their written order. A "While ◆ status" line sits where it was
// written, in a "While ◆ Ignition" box; back-to-back lines with the same status share one box.
function descriptionBlock(char, part, ctx) {
  const runs = [];
  for (const l of part.lines) {
    const el = lineEl(l, ctx);
    if (!el) continue;
    const last = runs[runs.length - 1];
    if (last && last.statusId === l.statusId) last.els.push(el);
    else runs.push({ statusId: l.statusId, els: [el] });
  }
  if (!runs.length) return h('p', { class: 'muted' }, 'No description yet.');
  return h('div', { class: 'desc' }, runs.map(({ statusId, els }) => {
    if (!statusId) return els;
    const st = char.statuses.find((s) => s.id === statusId);
    return h('div', { class: 'effect-cond' },
      h('div', { class: 'cond-head' }, 'While ', st ? makeStatusChip(char.id, st.id) : h('span', { class: 'muted' }, '(removed status)')),
      els);
  }));
}

// What the whole skill does, at a glance: purposes + seals across all its parts.
function summaryRow(parts) {
  const lines = parts.flatMap((p) => p.lines);
  const used = new Set(lines.flatMap((l) => l.purposes));
  const purposes = Object.keys(PURPOSE).filter((id) => used.has(id));
  const seals = new Map();
  lines.flatMap((l) => l.seals).forEach((s) => seals.set(s.seal + s.element, s));
  if (!purposes.length && !seals.size) return null;
  return h('div', { class: 'skill-summary' }, purposes.map(purposePill), [...seals.values()].map(sealChip));
}
// "▲ Strong vs … ▼ Weak vs …" for a skill's element
export function skillMatchup(el) {
  const strong = STRONG[el] || [];
  const weak = weakTo(el);
  if (!strong.length && !weak.length) return h('div', { class: 'matchup skill-matchup muted' }, 'No elemental strengths or weaknesses');
  return h('div', { class: 'matchup skill-matchup' },
    h('span', { class: 'mu-label good' }, '▲ Strong vs'), strong.length ? strong.map(elBadge) : h('span', { class: 'muted' }, '—'),
    h('span', { class: 'mu-label bad' }, '▼ Weak vs'), weak.length ? weak.map(elBadge) : h('span', { class: 'muted' }, '—'));
}

// One card per category skill: the skill's name once, ONE level selector, then a section per part
// (subcategory). `parts` defaults to all of the character's parts in that category; pass a single
// part to show just that part (used by hover cards).
export function skillCard(char, category, parts = partsOf(char, category), opts = {}) {
  let level = opts.level ?? 0;
  const cat = CAT[category];
  const hasSubs = !!cat?.subs.length;
  const el = skillElement(char, category); // the skill's own element (defaults to the character's primary)
  const root = h('article', {
    class: 'skill-card' + (opts.compact ? ' compact' : ''),
    id: opts.compact ? null : 'skillcat-' + category,
    style: { '--c': elOf(el).color },
  });
  const draw = () => {
    const n = Math.max(1, ...parts.map(levelCount));
    let lvSel = null;
    if (n > 1) {
      lvSel = h('select', { class: 'lv-sel', title: 'Skill level (applies to every part)', onchange: (e) => { level = +e.target.value; draw(); } },
        Array.from({ length: n }, (_, i) => h('option', { value: i }, 'Lv. ' + (i + 1))));
      lvSel.value = String(level);
    }
    const partEl = (p) => {
      const ctx = { charId: char.id, skill: p, level, compact: !!opts.compact };
      // opts.lineIds: show only those lines (a link to specific lines); falls back to all if none still exist
      const picked = opts.lineIds?.length ? p.lines.filter((l) => opts.lineIds.includes(l.id)) : [];
      const shown = picked.length ? { ...p, lines: picked } : p;
      return h('section', { class: 'skill-part', id: opts.compact ? null : 'skill-' + p.id },
        hasSubs ? h('div', { class: 'part-bar' }, h('span', { class: 'part-name' }, p.subcategory || '—'),
          picked.length ? h('span', { class: 'part-lines-note' }, `Lines ${lineLabel(p, opts.lineIds)}`) : null) : null,
        h('div', { class: 'part-body' },
          descriptionBlock(char, shown, ctx)));
    };
    root.replaceChildren(...[
      h('header', { class: 'skill-head' },
        h('div', {},
          opts.compact ? h('div', { class: 'kicker' }, `${elOf(char.element).icon} ${char.name}`) : null,
          h('div', { class: 'skill-cat' }, cat?.name || category),
          h('h4', {}, skillName(char, { category }) || 'Untitled skill'),
          h('div', { class: 'badges skill-el' }, elBadge(el))),
        lvSel),
      // strong / weak comes from the skill's element (characters themselves don't show one)
      opts.compact ? null : skillMatchup(el),
      opts.compact ? null : summaryRow(parts),
      ...(parts.length ? parts.map(partEl) : [h('p', { class: 'muted' }, 'No parts yet.')]),
    ].filter(Boolean));
  };
  draw();
  return root;
}

export function charMini(c) {
  return h('div', { class: 'char-mini', style: { '--c': elOf(c.element).color } },
    h('div', { class: 'kicker' }, 'Character'),
    h('h4', {}, c.name),
    h('div', { class: 'badges' }, elBadge(c.element), typeBadge(c.type)),
    h('div', { class: 'kit-list' },
      CATEGORIES.map((cat) => {
        const parts = partsOf(c, cat.id);
        if (!parts.length) return null;
        const subs = cat.subs.length ? ` (${parts.map((p) => p.subcategory).join(', ')})` : '';
        return h('div', {}, h('span', { class: 'muted' }, cat.name + ': '), (skillName(c, { category: cat.id }) || 'Untitled') + subs);
      })));
}

export { makeRefChip };
