// Rich text: sanitizing, rendering and editing HTML that contains three kinds of "chips":
//   <span class="var-chip" data-var="key">            -> interpolated skill variable (multiplier per level)
//   <span class="status-chip" data-char data-status>  -> dynamic status name (renames propagate)
//   <span class="ref-chip" data-char [data-skill]>    -> link to a character or one of its skills (hover card)
import { h, uid, showMenu, openModal, selectEl, field } from './util.js';
import { store, getChar, getSkill, getStatus, skillTitle, skillSlots, lineLabel, isArchivedChar, archivedCharLabel, activeCharacters } from './store.js';
import { elOf, EL, ELEMENTS, ANY_SEAL, sealElOf, CATEGORIES, CAT, LEVEL_SEP } from './constants.js';

const ALLOWED = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'P', 'DIV', 'UL', 'OL', 'LI', 'HR', 'SPAN', 'H3', 'H4', 'BLOCKQUOTE']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'IMG', 'VIDEO', 'AUDIO']);
const CHIPS = ['var-chip', 'status-chip', 'ref-chip', 'element-chip'];
const CHIP_ATTRS = ['data-var', 'data-status', 'data-char', 'data-skill', 'data-lines', 'data-element'];
const CHIP_SEL = '.var-chip,.status-chip,.ref-chip,.element-chip';

export function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  clean(doc.body);
  return doc.body.innerHTML;
}
function clean(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) continue;
    if (child.nodeType !== 1) { child.remove(); continue; }
    const tag = child.tagName;
    if (DROP.has(tag)) { child.remove(); continue; }
    if (!ALLOWED.has(tag)) { clean(child); child.replaceWith(...child.childNodes); continue; }
    const chip = tag === 'SPAN' ? CHIPS.find((c) => child.classList.contains(c)) : null;
    const keep = {};
    if (chip) {
      keep.class = chip;
      for (const a of CHIP_ATTRS) if (child.hasAttribute(a)) keep[a] = child.getAttribute(a);
    }
    for (const a of [...child.attributes]) child.removeAttribute(a.name);
    for (const [k, v] of Object.entries(keep)) child.setAttribute(k, v);
    if (tag === 'SPAN' && !chip) { clean(child); child.replaceWith(...child.childNodes); continue; }
    if (chip) child.textContent = child.textContent;
    else clean(child);
  }
}

export function isEmptyHtml(html) {
  if (!html) return true;
  const d = document.createElement('div');
  d.innerHTML = html;
  return !d.textContent.replace(/ /g, ' ').trim() && !d.querySelector(CHIP_SEL + ',hr');
}

/* ---------- interpolation ---------- */
export const levelCount = (skill) => Math.max(1, ...(skill?.variables || []).map((v) => v.values.length || 1));
export function varValue(skill, key, level = 0) {
  const v = skill?.variables?.find((x) => x.key === key);
  if (!v) return null;
  if (!v.values.length) return '—';
  return v.values[Math.min(level, v.values.length - 1)];
}

/* ---------- chips ---------- */
export function decorateChip(c, ctx = {}, mode = 'view') {
  if (c.classList.contains('var-chip')) {
    const key = c.dataset.var;
    const ok = !!ctx.skill?.variables?.some((x) => x.key === key);
    c._skill = ctx.skill;
    c._charId = ctx.charId;
    c._level = ctx.level || 0;
    c.classList.toggle('missing', !ok);
    c.textContent = mode === 'edit' || !ok ? `{${key}}` : varValue(ctx.skill, key, ctx.level || 0);
  } else if (c.classList.contains('status-chip')) {
    const st = getStatus(c.dataset.char, c.dataset.status);
    const ch = getChar(c.dataset.char);
    // a status of an archived character you can't see: "Unknown (Archived)" (admins still see its name)
    const hidden = !st && isArchivedChar(c.dataset.char);
    c.classList.toggle('missing', !st && !hidden);
    c.classList.toggle('archived-ref', hidden);
    c.textContent = st ? st.name || '(unnamed status)' : hidden ? 'Unknown (Archived)' : '(removed status)';
    // a status with its own element takes that colour; otherwise the character's
    if (st?.element) c.style.setProperty('--c', elOf(st.element).color);
    else if (ch) c.style.setProperty('--c', elOf(ch.element).color);
  } else if (c.classList.contains('element-chip')) {
    // an element link: "🔥 Fire Element" in its colour (stored as an id, so it always shows the current name)
    const known = !!EL[c.dataset.element] || c.dataset.element === ANY_SEAL.id;
    const e = sealElOf(c.dataset.element);
    c.classList.toggle('missing', !known);
    // "Non-Elemental" already says it: no "Element" suffix there
    c.textContent = known ? `${e.icon} ${e.name}${/elemental$/i.test(e.name) ? '' : ' Element'}` : '(unknown element)';
    c.style.setProperty('--c', e.color);
  } else if (c.classList.contains('ref-chip')) {
    // a link to an archived character (or its skills): "Unknown (Archived)" — admins see "<Name> (Archived)"
    if (isArchivedChar(c.dataset.char)) {
      c.classList.remove('missing');
      c.classList.add('archived-ref');
      c.classList.toggle('is-char', !c.dataset.skill);
      c.textContent = archivedCharLabel(c.dataset.char);
      c.style.removeProperty('--c');
      if (mode === 'edit') c.setAttribute('contenteditable', 'false');
      return c;
    }
    c.classList.remove('archived-ref');
    const ch = getChar(c.dataset.char);
    const sk = c.dataset.skill ? getSkill(c.dataset.char, c.dataset.skill) : null;
    const missing = !ch || (c.dataset.skill && !sk);
    c.classList.toggle('missing', !!missing);
    c.classList.toggle('is-char', !c.dataset.skill);
    // specific lines of the part: "Cinder Mark · Star Resonance Skill › L2" (removed lines are ignored)
    const lines = sk && c.dataset.lines ? lineLabel(sk, c.dataset.lines.split(',')) : '';
    c.textContent = missing ? '(removed reference)' : sk ? skillTitle(ch, sk) + (lines ? ` › ${lines}` : '') : ch.name;
    if (ch) c.style.setProperty('--c', elOf(ch.element).color);
  }
  if (mode === 'edit') c.setAttribute('contenteditable', 'false');
  return c;
}
export function decorate(root, ctx, mode) {
  root.querySelectorAll(CHIP_SEL).forEach((c) => decorateChip(c, ctx, mode));
}
export const makeRefChip = (charId, skillId, mode = 'view', lineIds = []) =>
  decorateChip(h('span', {
    class: 'ref-chip', 'data-char': charId, 'data-skill': skillId || null,
    'data-lines': skillId && lineIds?.length ? lineIds.join(',') : null,
  }), {}, mode);
export const makeElementChip = (elementId, mode = 'view') =>
  decorateChip(h('span', { class: 'element-chip', 'data-element': elementId }), {}, mode);
export const makeStatusChip = (charId, statusId, mode = 'view') =>
  decorateChip(h('span', { class: 'status-chip', 'data-char': charId, 'data-status': statusId }), {}, mode);
const makeVarChip = (key, ctx) => decorateChip(h('span', { class: 'var-chip', 'data-var': key }), ctx, 'edit');

export function renderRich(html, ctx = {}) {
  const d = h('div', { class: 'rich' });
  d.innerHTML = sanitize(html);
  decorate(d, ctx, 'view');
  return d;
}

/* ---------- editor ---------- */
// ctx: { charId, skill } — skill enables variable insertion.
// onNewVariable: called after "Make this a variable" adds one to ctx.skill (so the Variables table can refresh).
export function createEditor({ html = '', ctx = {}, onChange, placeholder = 'Write…', vars = false, onNewVariable }) {
  const area = h('div', { class: 'editor-area rich', contenteditable: 'true', 'data-placeholder': placeholder });
  area.innerHTML = sanitize(html);
  decorate(area, ctx, 'edit');

  let saved = null;
  const remember = () => {
    const s = getSelection();
    if (s.rangeCount && area.contains(s.getRangeAt(0).commonAncestorContainer)) saved = s.getRangeAt(0).cloneRange();
  };
  const emit = () => onChange?.(sanitize(area.innerHTML));
  const restore = () => {
    area.focus();
    const s = getSelection();
    s.removeAllRanges();
    if (saved && area.contains(saved.commonAncestorContainer)) s.addRange(saved);
    else {
      const r = document.createRange();
      r.selectNodeContents(area);
      r.collapse(false);
      s.addRange(r);
    }
  };
  const exec = (cmd, arg) => { restore(); document.execCommand(cmd, false, arg); remember(); emit(); };
  const insertNode = (node) => {
    restore();
    const s = getSelection();
    const r = s.getRangeAt(0);
    r.deleteContents();
    const space = document.createTextNode(' ');
    r.insertNode(space);
    r.insertNode(node);
    r.setStartAfter(space);
    r.collapse(true);
    s.removeAllRanges();
    s.addRange(r);
    saved = r.cloneRange();
    emit();
  };
  // the highlighted plain text in this box ('' if nothing, several lines, or it includes a link / chip)
  const selectedText = () => {
    if (!saved || saved.collapsed || !area.contains(saved.commonAncestorContainer)) return '';
    if (saved.cloneContents().querySelector(CHIP_SEL)) return '';
    const text = saved.toString().trim();
    return text && !/[\r\n]/.test(text) && text.length <= 200 ? text : '';
  };
  // "Make this a variable": a new variable (next free key m1, m2, …) whose levels come from the
  // highlighted text ("180% | 198%" → two levels); the text is replaced by its {key} chip
  const makeVariable = (text) => {
    const s = ctx.skill;
    let n = s.variables.length + 1;
    while (s.variables.some((v) => v.key === 'm' + n)) n++;
    const key = 'm' + n;
    s.variables.push({ id: uid('v'), key, label: '', values: text.split(LEVEL_SEP).map((x) => x.trim()).filter(Boolean) });
    insertNode(makeVarChip(key, ctx));
    onNewVariable?.();
  };

  area.addEventListener('keyup', remember);
  area.addEventListener('mouseup', remember);
  area.addEventListener('input', () => { remember(); emit(); });
  area.addEventListener('blur', remember);
  area.addEventListener('paste', (e) => {
    e.preventDefault();
    const htmlData = e.clipboardData.getData('text/html');
    if (htmlData) document.execCommand('insertHTML', false, sanitize(htmlData));
    else document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    decorate(area, ctx, 'edit');
    emit();
  });

  const btn = (label, title, fn, cls = '') =>
    h('button', { type: 'button', class: 'tb ' + cls, title, onmousedown: (e) => e.preventDefault(), onclick: (e) => fn(e.currentTarget) }, label);

  const toolbar = h('div', { class: 'toolbar' },
    btn(h('b', {}, 'B'), 'Bold', () => exec('bold')),
    btn(h('i', {}, 'I'), 'Italic', () => exec('italic')),
    btn(h('u', {}, 'U'), 'Underline', () => exec('underline')),
    btn('H', 'Heading', () => exec('formatBlock', '<h4>')),
    btn('¶', 'Paragraph', () => exec('formatBlock', '<div>')),
    btn('•', 'Bullet list', () => exec('insertUnorderedList')),
    btn('1.', 'Numbered list', () => exec('insertOrderedList')),
    btn('―', 'Insert divider', () => exec('insertHorizontalRule')),
    h('span', { class: 'tb-sep' }),
    vars ? btn('{x} Variable', 'Insert a multiplier from this skill, or highlight a value and make it a variable', (b) => {
      const list = ctx.skill?.variables || [];
      const picked = ctx.skill ? selectedText() : '';
      const items = [];
      if (picked) {
        items.push({
          label: `＋ Make "${picked.length > 30 ? picked.slice(0, 30) + '…' : picked}" a variable`,
          sub: `New variable from the highlighted text (levels: separate with ${LEVEL_SEP})`,
          onPick: () => makeVariable(picked),
        });
        if (list.length) items.push({ header: 'Existing variables' });
      }
      items.push(...list.map((v) => ({
        label: `{${v.key}}`,
        sub: `${v.label || ''}${v.values.length ? ' — ' + v.values.join(' / ') : ''}`,
        onPick: () => insertNode(makeVarChip(v.key, ctx)),
      })));
      showMenu(b, items, 'Highlight a value in the text to make it a variable, or add one in the Variables table above.');
    }, 'accent') : null,
    btn('◈ Element', 'Insert an element (hover shows its strong / weak)', (b) => {
      showMenu(b, [...ELEMENTS, ANY_SEAL].map((e) => ({ label: `${e.icon} ${e.name}`, onPick: () => insertNode(makeElementChip(e.id, 'edit')) })));
    }, 'accent'),
    btn('◆ Status', 'Insert a status (name stays in sync)', (b) => {
      const items = [];
      const chars = activeCharacters().sort((a, z) => (a.id === ctx.charId ? -1 : z.id === ctx.charId ? 1 : 0)); // archived characters can't be picked
      for (const c of chars) {
        if (!c.statuses.length) continue;
        items.push({ header: c.name });
        for (const st of c.statuses) items.push({ label: st.name || '(unnamed)', onPick: () => insertNode(makeStatusChip(c.id, st.id, 'edit')) });
      }
      showMenu(b, items, 'No statuses defined yet. Add them in a character\'s Statuses section.');
    }, 'accent'),
    btn('🔗 Skill / Kit', 'Insert a reference to a character or skill (hover shows details)', () => {
      pickReference(ctx.charId, (cid, sid, lineIds) => insertNode(makeRefChip(cid, sid, 'edit', lineIds)));
    }, 'accent'));

  return h('div', { class: 'editor' }, toolbar, area);
}

/* ---------- choosing specific description lines of a skill part ---------- */
const plainText = (html) => {
  const d = document.createElement('div');
  d.innerHTML = sanitize(html);
  decorate(d, {}, 'view'); // real status / skill names instead of placeholder text
  d.querySelectorAll('.var-chip').forEach((v) => { v.textContent = `{${v.dataset.var}}`; });
  return d.textContent.replace(/\s+/g, ' ').trim();
};
// One checkbox per line: "L2 · DAMAGE ⊕ fire · Applies a Fire Seal…". Returns { el, value() }.
export function lineChecklist(part, selected = []) {
  const boxes = (part?.lines || []).map((l, i) => {
    const cb = h('input', { type: 'checkbox', value: l.id });
    cb.checked = selected.includes(l.id);
    const tags = [...l.purposes.map((p) => p.toUpperCase()), ...l.seals.map((s) => `${s.seal === 'provide' ? '⊕' : '⊖'} ${s.element}`)].join(' ');
    const snippet = plainText(l.text);
    return h('label', { class: 'line-check' }, cb,
      h('span', { class: 'lc-num' }, `L${i + 1}`),
      tags ? h('span', { class: 'lc-tags' }, tags) : null,
      h('span', { class: 'lc-text' }, snippet ? (snippet.length > 70 ? snippet.slice(0, 70) + '…' : snippet) : '(no text)'),
      l.statusId ? h('span', { class: 'lc-tags' }, 'while status') : null);
  });
  const el = h('div', { class: 'line-checklist' },
    boxes.length ? boxes : h('p', { class: 'muted' }, 'This part has no lines.'),
    h('p', { class: 'hint' }, 'Leave all unticked to link the whole part.'));
  return { el, value: () => boxes.map((b) => b.querySelector('input')).filter((cb) => cb.checked).map((cb) => cb.value) };
}

// Modal: pick lines of one part; onDone(lineIds)
export function chooseLines(char, part, selected, onDone) {
  const list = lineChecklist(part, selected);
  openModal({
    title: `Lines of ${skillTitle(char, part)}`,
    body: list.el,
    okText: 'Use these lines',
    onOk: () => onDone(list.value()),
  });
}

export function pickReference(defaultCharId, onPick) {
  const chars = activeCharacters(); // archived characters can't be linked
  if (!chars.length) return alert('No characters yet.');
  const skSel = h('select');
  const linesBox = h('div', { class: 'field' });
  let checklist = null;
  const showLines = () => {
    const part = getSkill(chSel.value, skSel.value);
    checklist = part ? lineChecklist(part, []) : null;
    linesBox.replaceChildren(...(part ? [h('span', { class: 'field-label' }, 'Lines (optional)'), checklist.el] : []));
  };
  const fill = (cid) => {
    const c = getChar(cid);
    skSel.replaceChildren(
      h('option', { value: '' }, '— Whole character / kit —'),
      // every slot, even one with no name or description yet (it links by slot until it is added)
      ...skillSlots(c).map((s) => h('option', { value: s.id }, `${CAT[s.category].name}: ${skillTitle(c, s)}${s.empty ? ' (empty)' : ''}`)));
    showLines();
  };
  const first = getChar(defaultCharId) ? defaultCharId : chars[0].id;
  const chSel = selectEl(chars.map((c) => ({ value: c.id, label: `${elOf(c.element).icon} ${c.name}` })), first, fill);
  skSel.addEventListener('change', showLines);
  fill(first);
  openModal({
    title: 'Insert reference',
    body: h('div', { class: 'form' }, field('Character', chSel), field('Skill', skSel), linesBox),
    okText: 'Insert',
    onOk: () => onPick(chSel.value, skSel.value, checklist ? checklist.value() : []),
  });
}
