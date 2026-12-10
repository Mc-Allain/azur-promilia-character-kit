import { h, uid, selectEl, field, elBadge, typeBadge } from './util.js';
import { ELEMENTS, elOf, sealElOf, ANY_SEAL, KIBO_SKILL_ID, STRONG, weakTo, TYPES, CATEGORIES, CAT, PURPOSES, SEALS, LEVEL_SEP, OPTION_TAGS } from './constants.js';
import {
  store, load, save, removeEntity, api, getChar, getTeam, getSkill, fetchTeam, isAdmin, canEdit, canManageCharacters, canManageTeam,
  pendingFor, skillTitle, partsOf, partSeals, lineLabel, edit, beginEdit, discardEdit, commitEdit, hasUnsaved,
  isArchivedChar, archivedCharLabel, activeCharacters, skillElement, resolveSkill, skillSlots,
} from './store.js';
import { createEditor, renderRich, isEmptyHtml, makeRefChip, chooseLines } from './richtext.js';
import { skillCard, kitSummary } from './cards.js';
import { initPopover, hidePopover } from './popover.js';
import { viewLogin, viewReview, viewUsers, viewMySubmissions } from './admin.js';

const app = document.getElementById('app');
const openSkills = new Set();
const charFilter = { q: '', element: '', type: '' };
let lastPath = '';

/* ================= router ================= */
function route() {
  hidePopover();
  const hash = location.hash.slice(1) || '/characters';
  const [path, qs] = hash.split('?');
  const p = path.split('/').filter(Boolean);
  const q = new URLSearchParams(qs || '');
  const editing = p[2] === 'edit' ? { kind: p[0], id: p[1] } : null;

  // Leaving an editor: ask before throwing away unsaved changes, then put the original back.
  const s = edit.session;
  if (s && !(editing && editing.kind === s.kind && editing.id === s.id)) {
    if (hasUnsaved() && s.dirty && !confirm('You have unsaved changes. Discard them?')) {
      location.replace(`#/${s.kind}/${s.id}/edit`);
      return;
    }
    discardEdit();
  }

  // Entering an editor: needs permission, then works on a draft copy (nothing is saved until Save).
  if (editing) {
    const allowed = editing.kind === 'character' ? canManageCharacters() : editing.kind === 'team' ? canManageTeam(getTeam(editing.id)) : false;
    if (!allowed) { location.replace(`#/${p[0]}/${p[1]}`); return; }
    beginEdit(editing.kind, editing.id);
  }

  const keepScroll = path === lastPath;
  const y = scrollY;
  lastPath = path;
  const section = p[0] === 'character' ? 'characters' : p[0] === 'team' ? 'teams' : p[0];
  renderHeader();
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === section));
  app.replaceChildren();
  const ctx = { app, rerender, reload, card };
  switch (p[0]) {
    case 'character': p[2] === 'edit' ? editCharacter(p[1], q) : viewCharacter(p[1], q); break;
    case 'teams': viewTeams(); break;
    case 'team': p[2] === 'edit' ? editTeam(p[1]) : viewTeam(p[1]); break;
    case 'elements': viewElements(); break;
    case 'login': viewLogin(ctx); break;
    case 'review': isAdmin() ? viewReview(ctx) : location.replace('#/characters'); break;
    case 'users': isAdmin() ? viewUsers(ctx) : location.replace('#/characters'); break;
    case 'submissions': canEdit() ? viewMySubmissions(ctx) : location.replace('#/characters'); break;
    default: viewCharacters();
  }
  scrollTo(0, keepScroll ? y : 0);
  // ?skill=<part>[&lines=<id>,<id>]: scroll to the skill part and highlight it, or just the linked lines
  const focus = q.get('skill');
  if (focus) {
    const lineIds = (q.get('lines') || '').split(',').filter(Boolean);
    requestAnimationFrame(() => {
      const lineEls = lineIds.map((id) => document.getElementById('line-' + id)).filter(Boolean);
      const el = lineEls[0] || document.getElementById('skill-' + focus);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      (lineEls.length ? lineEls : [el]).forEach((x) => x.classList.add('flash'));
    });
  }
}
const rerender = () => route();
async function reload() {
  await load();
  route();
}

// Top bar of an editor: title, extra buttons, Cancel and Save.
function editBar(kind, id, title, extras = null) {
  const viewHash = `#/${kind}/${id}`;
  const listHash = kind === 'team' ? '#/teams' : '#/characters';
  const cancel = h('button', {
    type: 'button', class: 'btn', title: 'Throw away your changes',
    onclick: () => {
      const s = edit.session;
      if (s?.dirty && !confirm('Discard your unsaved changes?')) return;
      const wasNew = s?.isNew;
      discardEdit();
      location.hash = wasNew ? listHash : viewHash;
    },
  }, 'Cancel');
  const saveBtn = h('button', {
    type: 'button', class: 'btn primary', title: isAdmin() ? 'Save your changes' : 'Save and send to an admin for approval',
    onclick: async () => {
      saveBtn.disabled = true;
      try {
        await commitEdit();
      } catch (err) {
        alert('Save failed: ' + err.message);
        saveBtn.disabled = false;
        return;
      }
      location.hash = viewHash;
      await reload();
    },
  }, isAdmin() ? '✓ Save' : '✓ Save & submit');
  return h('div', { class: 'page-head sticky' },
    h('div', {}, h('div', { class: 'crumbs' }, kind === 'team' ? 'Editing team' : 'Editing character'), title),
    h('span', { class: 'spacer' }),
    extras, cancel, saveBtn);
}

/* ================= header (user menu only appears after logging in) ================= */
function renderHeader() {
  const nav = document.querySelector('.nav');
  nav.querySelectorAll('.auth-link').forEach((n) => n.remove());
  const area = document.getElementById('user-area');
  area.replaceChildren();
  const u = store.user;
  if (!u) return;
  if (u.role === 'admin') {
    nav.append(
      h('a', { href: '#/review', 'data-nav': 'review', class: 'auth-link' }, 'Review', store.pendingCount ? h('span', { class: 'count' }, store.pendingCount) : null),
      h('a', { href: '#/users', 'data-nav': 'users', class: 'auth-link' }, 'Users'));
  } else {
    nav.append(h('a', { href: '#/submissions', 'data-nav': 'submissions', class: 'auth-link' }, 'My submissions',
      store.pending.length ? h('span', { class: 'count' }, store.pending.length) : null));
  }
  area.append(...[
    h('span', { class: 'user-chip', title: u.role }, `${u.role === 'admin' ? '★' : '✎'} ${u.username}`),
    h('button', {
      type: 'button', class: 'btn ghost sm', onclick: async () => {
        if (edit.session?.dirty && !confirm('You have unsaved changes. Discard them and log out?')) return;
        await api('POST', '/api/logout');
        await load();
        location.hash = '#/characters';
        route();
      },
    }, 'Log out')].filter(Boolean));
}
document.addEventListener('pending-changed', renderHeader);

function pendingBanner(kind, id) {
  const p = pendingFor(kind, id);
  if (!p) return null;
  return h('div', { class: 'banner' }, p.action === 'delete'
    ? '⏳ You asked to delete this. It stays until an admin approves.'
    : '⏳ You are seeing your own changes. Other visitors see the old version until an admin approves them. ',
  h('a', { href: '#/submissions' }, 'View my submissions'));
}

/* ================= shared bits ================= */
const card = (title, ...content) => h('section', { class: 'card' }, title ? h('h2', {}, title) : null, ...content);
const notFound = (what) => app.append(card(`${what} not found`, h('p', {}, h('a', { href: '#/' }, '← Back'))));

function matchup(el) {
  const strong = STRONG[el] || [];
  const weak = weakTo(el);
  if (!strong.length && !weak.length) return h('div', { class: 'matchup muted' }, 'No elemental strengths or weaknesses');
  return h('div', { class: 'matchup' },
    h('span', { class: 'mu-label good' }, '▲ Strong vs'), strong.map(elBadge),
    h('span', { class: 'mu-label bad' }, '▼ Weak vs'), weak.map(elBadge));
}

function moveBtns(arr, i) {
  const mv = (d) => (e) => {
    e.preventDefault(); e.stopPropagation();
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    save(); rerender();
  };
  return h('span', { class: 'btn-group' },
    h('button', { type: 'button', class: 'btn icon', title: 'Move up', disabled: i === 0, onclick: mv(-1) }, '↑'),
    h('button', { type: 'button', class: 'btn icon', title: 'Move down', disabled: i === arr.length - 1, onclick: mv(1) }, '↓'));
}
const delBtn = (fn, title = 'Delete') =>
  h('button', { type: 'button', class: 'btn icon danger', title, onclick: (e) => { e.preventDefault(); e.stopPropagation(); fn(); } }, '✕');

/* ================= steps (Skill Order + rotation) =================
 * step   = { id, text (optional step note), branches }      branches are joined by OR
 * branch = { id, skills: [{ skillId, lineIds }], tags, text } skills are joined by AND and share the tags */
const TAG_LABEL = Object.fromEntries(OPTION_TAGS.map((t) => [t.id, t.label]));
const tagBadges = (tags) => tags.map((t) => h('span', { class: `opt-tag tag-${t}` }, TAG_LABEL[t] || t));
const skillChip = (charId, x) => (x.skillId === KIBO_SKILL_ID ? kiboChip() : makeRefChip(charId, x.skillId, 'view', x.lineIds));
const newBranch = () => ({ id: uid('b'), skills: [{ skillId: '', lineIds: [] }], tags: [], text: '' });
const newStep = (prefix) => ({ id: uid(prefix), text: '', branches: [newBranch()] });

// read-only: note, then each branch ("Use A AND B  IMPORTANT" + its description), "OR" between branches
function stepBody(charId, s) {
  const branches = s.branches.filter((b) => b.skills.some((x) => x.skillId) || !isEmptyHtml(b.text));
  const out = [];
  branches.forEach((b, i) => {
    if (i) out.push(h('div', { class: 'or-line' }, h('span', { class: 'or-sep' }, 'OR')));
    const skills = b.skills.filter((x) => x.skillId);
    out.push(h('div', { class: 'branch' },
      h('div', { class: 'branch-head' },
        h('span', { class: 'muted' }, 'Use'),
        skills.length ? skills.flatMap((x, k) => [k ? h('span', { class: 'and-sep' }, 'AND') : null, skillChip(charId, x)]) : h('span', { class: 'muted' }, '—'),
        tagBadges(b.tags)),
      isEmptyHtml(b.text) ? null : renderRich(b.text, {})));
  });
  return [
    isEmptyHtml(s.text) ? null : h('div', { class: 'step-note' }, renderRich(s.text, {})),
    out.length ? h('div', { class: 'branches' }, out) : h('span', { class: 'muted' }, 'No skills yet.'),
  ];
}

function stepsView(steps, charIdOf, divider) {
  const wrap = h('div', { class: 'steps' });
  steps.forEach((s, i) => {
    if (i) wrap.append(h('div', { class: 'step-divider' }, h('span', {}, divider)));
    wrap.append(h('div', { class: 'step' },
      h('div', { class: 'step-num' }, i + 1),
      h('div', { class: 'step-body' }, stepBody(charIdOf(s), s))));
  });
  return wrap;
}

function stepsEditor(steps, char, ctx, divider, prefix) {
  const wrap = h('div', { class: 'steps edit' });
  steps.forEach((st, i) => {
    if (i) wrap.append(h('div', { class: 'step-divider' }, h('span', {}, divider)));
    wrap.append(h('div', { class: 'step' },
      h('div', { class: 'step-num' }, i + 1),
      h('div', { class: 'step-body' },
        h('div', { class: 'step-tools' }, h('span', { class: 'field-label' }, 'Step note (optional)'), h('span', { class: 'spacer' }), moveBtns(steps, i),
          delBtn(() => { steps.splice(i, 1); save(); rerender(); }, 'Delete step')),
        createEditor({
          html: st.text, ctx, placeholder: 'A note for the whole step (optional) — shown above the skills',
          onChange: (v) => { st.text = v; save(); },
        }),
        branchesEditor(st, char, ctx))));
  });
  wrap.append(h('button', { type: 'button', class: 'btn', onclick: () => { steps.push(newStep(prefix)); save(); rerender(); } }, '+ Add step'));
  return wrap;
}

// editor: branch boxes joined by OR; inside a branch, skills joined by AND, one set of tags, its own description
function branchesEditor(step, char, ctx) {
  const wrap = h('div', { class: 'branches-edit' });
  step.branches.forEach((b, i) => {
    if (i) wrap.append(h('div', { class: 'or-line' }, h('span', { class: 'or-sep' }, 'OR')));
    const toggles = OPTION_TAGS.map((t) => {
      const btn = h('button', {
        type: 'button', class: `opt-tag toggle tag-${t.id}${b.tags.includes(t.id) ? ' on' : ''}`, title: `Mark this branch as ${t.label}`,
        onclick: () => {
          const k = b.tags.indexOf(t.id);
          if (k >= 0) b.tags.splice(k, 1); else b.tags.push(t.id);
          btn.classList.toggle('on');
          save();
        },
      }, t.label);
      return btn;
    });
    const skillRows = [];
    b.skills.forEach((x, k) => {
      if (k) skillRows.push(h('div', { class: 'and-line' }, h('span', { class: 'and-sep' }, 'AND')));
      // "Lines: All" / "Lines: L2, L3" — specific description lines of the chosen part
      const part = char && x.skillId && x.skillId !== KIBO_SKILL_ID ? resolveSkill(char, x.skillId) : null;
      const chosen = part ? lineLabel(part, x.lineIds) : '';
      skillRows.push(h('div', { class: 'opt-row' },
        selectEl([{ value: '', label: char ? '— choose a skill —' : '— choose a character first —' }, ...partOptions(char)], x.skillId,
          (v) => { x.skillId = v; x.lineIds = []; save(); rerender(); }, { class: 'opt-skill' }),
        part && !part.empty ? h('button', {
          type: 'button', class: 'btn sm lines-btn' + (chosen ? ' on' : ''), title: 'Link specific lines of this skill part',
          onclick: () => chooseLines(char, part, x.lineIds, (ids) => { x.lineIds = ids; save(); rerender(); }),
        }, `Lines: ${chosen || 'All'}`) : null,
        h('span', { class: 'spacer' }),
        b.skills.length > 1 ? delBtn(() => { b.skills.splice(k, 1); save(); rerender(); }, 'Remove this skill from the AND group') : null));
    });
    wrap.append(h('div', { class: 'branch-edit' },
      h('div', { class: 'branch-tools' },
        h('span', { class: 'field-label' }, step.branches.length > 1 ? `Option ${String.fromCharCode(65 + i)}` : 'Skills'),
        h('span', { class: 'opt-tags' }, toggles),
        h('span', { class: 'spacer' }),
        step.branches.length > 1 ? moveBtns(step.branches, i) : null,
        delBtn(() => { step.branches.splice(i, 1); save(); rerender(); }, 'Remove this OR branch')),
      skillRows,
      h('button', {
        type: 'button', class: 'btn sm', title: 'Use another skill together with these (same tags)',
        onclick: () => { b.skills.push({ skillId: '', lineIds: [] }); save(); rerender(); },
      }, '+ AND'),
      createEditor({ html: b.text, ctx, placeholder: 'Describe this option (optional)…', onChange: (v) => { b.text = v; save(); } })));
  });
  wrap.append(h('button', {
    type: 'button', class: 'btn sm', title: 'Add an alternative way to do this step (its own skills, tags and description)',
    onclick: () => { step.branches.push(newBranch()); save(); rerender(); },
  }, step.branches.length ? '+ OR' : '+ Add skill'));
  return wrap;
}
function charTile(c) {
  const e = elOf(c.element);
  const seals = new Set();
  c.skills.forEach((s) => partSeals(s).forEach((t) => seals.add(`${t.seal === 'provide' ? '⊕' : '⊖'}${sealElOf(t.element).icon}`)));
  return h('a', { class: 'tile', href: '#/character/' + c.id, style: { '--c': e.color } },
    h('div', { class: 'tile-icon' }, e.icon),
    h('div', { class: 'tile-body' },
      h('div', { class: 'tile-name' }, c.name, c.archived ? h('span', { class: 'archived-badge' }, 'Archived') : null),
      h('div', { class: 'badges' }, elBadge(c.element), c.element2 ? elBadge(c.element2) : null, typeBadge(c.type)),
      h('div', { class: 'tile-meta' }, `${CATEGORIES.filter((cat) => partsOf(c, cat.id).length).length} skills`, seals.size ? ' · Seals ' + [...seals].join(' ') : '')));
}

/* ================= characters list ================= */
let charListMode = 'active'; // admins: 'active' | 'archived'

// A team member that is archived: "Unknown (Archived)" (admins: "<Name> (Archived)", still clickable)
function archivedTile(id) {
  const body = [h('div', { class: 'tile-icon' }, '◌'),
    h('div', { class: 'tile-body' }, h('div', { class: 'tile-name' }, archivedCharLabel(id)),
      h('div', { class: 'tile-meta' }, 'Archived character — left out of team calculations'))];
  return getChar(id)
    ? h('a', { class: 'tile archived-tile', href: '#/character/' + id }, body)
    : h('div', { class: 'tile archived-tile' }, body);
}

function characterArchivedBanner(c) {
  if (!c.archived) return null;
  const by = c.archivedByName ? ` by ${c.archivedByName}` : '';
  const when = c.archivedAt ? ` on ${new Date(c.archivedAt).toLocaleDateString()}` : '';
  return h('div', { class: 'banner archived-banner' },
    `🗄 Archived${by}${when}. Only admins can see this character; teams show it to everyone else as “Unknown (Archived)”.`);
}

// Archive / Restore a character (Master Admin and admins only)
function characterArchiveButton(c) {
  if (!isAdmin() || edit.session?.isNew) return null;
  return h('button', {
    type: 'button', class: 'btn',
    title: c.archived ? 'Bring it back for everyone' : 'Hide it from everyone except admins. Teams show it as “Unknown (Archived)”.',
    onclick: async () => {
      if (edit.session?.dirty) { alert('Save or cancel your changes first.'); return; }
      if (!c.archived && !confirm(`Archive "${c.name}"? Visitors and contributors will no longer see it; teams will show it as “Unknown (Archived)”. You can restore it any time.`)) return;
      try { await api('POST', `/api/characters/${encodeURIComponent(c.id)}/${c.archived ? 'restore' : 'archive'}`); } catch (err) { alert(err.message); return; }
      await reload();
    },
  }, c.archived ? '↩ Restore' : '🗄 Archive');
}

function viewCharacters() {
  const grid = h('div', { class: 'grid' });
  const archivedCount = store.db.characters.filter((c) => c.archived).length;
  if (!isAdmin() || !archivedCount) charListMode = 'active';
  const draw = () => {
    const q = charFilter.q.toLowerCase();
    const list = store.db.characters.filter((c) =>
      (charListMode === 'archived' ? c.archived : !c.archived) &&
      (!q || c.name.toLowerCase().includes(q)) &&
      (!charFilter.element || c.element === charFilter.element || c.element2 === charFilter.element) &&
      (!charFilter.type || c.type === charFilter.type));
    grid.replaceChildren(...(list.length ? list.map(charTile) : [h('p', { class: 'muted' }, 'No characters match.')]));
  };
  const elChips = h('div', { class: 'chip-row' },
    [{ id: '', name: 'All', icon: '' }, ...ELEMENTS].map((e) =>
      h('button', {
        type: 'button',
        class: 'chip' + (charFilter.element === e.id ? ' on' : ''),
        style: e.color ? { '--c': e.color } : null,
        onclick: () => { charFilter.element = e.id; rerender(); },
      }, `${e.icon} ${e.name}`.trim())));
  app.append(
    h('div', { class: 'page-head' },
      h('h1', {}, 'Characters'),
      h('span', { class: 'spacer' }),
      isAdmin() && archivedCount ? h('div', { class: 'chip-row', style: { marginBottom: '0' } },
        [['active', 'Active'], ['archived', `Archived (${archivedCount})`]].map(([k, label]) =>
          h('button', { type: 'button', class: 'chip' + (charListMode === k ? ' on' : ''), onclick: () => { charListMode = k; rerender(); } }, label))) : null,
      h('input', { type: 'search', placeholder: 'Search name…', value: charFilter.q, oninput: (e) => { charFilter.q = e.target.value; draw(); } }),
      selectEl([{ value: '', label: 'All types' }, ...TYPES.map((t) => ({ value: t, label: t }))], charFilter.type, (v) => { charFilter.type = v; draw(); }),
      canManageCharacters() ? h('button', { type: 'button', class: 'btn primary', onclick: newCharacter }, '+ New character') : null),
    elChips, grid);
  draw();
}

function newCharacter() {
  // a draft only: nothing is created on the server until Save
  const c = { id: uid('c'), name: 'New Character', element: 'none', type: 'Explosion', overview: '', statuses: [], skillNames: {}, skills: [], skillOrder: [] };
  beginEdit('character', c.id, c);
  location.hash = `#/character/${c.id}/edit`;
}

/* ================= character view ================= */
/* ---------- character page tabs (also used in the editor) ----------
 * The selected tab lives in the page address: ?tab=summary|kit|status|order|teams&cat=<skill category>.
 * The Overview is not a tab: it sits above the tabs.
 * A link to a skill (?skill=<part>[&lines=...]) opens the Kit tab on that skill's category. */
const CHAR_TABS = [['summary', 'Summary'], ['kit', 'Kit'], ['status', 'Status'], ['order', 'Skill Order'], ['teams', 'Teams']];
function charTabState(c, q, allowed) {
  const focusPart = q.get('skill') ? resolveSkill(c, q.get('skill')) : null;
  // the first tab opens by default (Summary on the page, Kit in the editor); a link to a skill opens Kit
  let tab = focusPart ? 'kit' : (q.get('tab') || allowed[0]);
  if (!allowed.includes(tab)) tab = allowed[0];
  let cat = focusPart?.category || q.get('cat');
  if (!CAT[cat]) cat = (CATEGORIES.find((x) => partsOf(c, x.id).length) || CATEGORIES[0]).id;
  return { tab, cat };
}
function tabBar(items, active, onPick, cls = '') {
  return h('div', { class: 'tabs ' + cls, role: 'tablist' }, items.map(([id, label, count, empty]) =>
    h('button', {
      type: 'button', role: 'tab', class: 'tab' + (id === active ? ' on' : '') + (empty ? ' empty' : ''),
      'aria-selected': id === active ? 'true' : 'false', onclick: () => onPick(id),
    }, label, count ? h('span', { class: 'tab-count' }, count) : null)));
}
// Skill category tabs: always all five, in their usual order (empty ones are dimmed)
function categoryTabs(c, cat, onPick) {
  return tabBar(CATEGORIES.map((x) => [x.id, x.name, null, !partsOf(c, x.id).length && !c.skillNames[x.id]]), cat, onPick, 'sub-tabs');
}

function viewCharacter(id, q) {
  const c = getChar(id);
  if (!c) return notFound('Character');
  const e = elOf(c.element);
  const teams = store.db.teams.filter((t) => t.members.includes(c.id) && !t.archived);
  const { tab, cat } = charTabState(c, q, CHAR_TABS.map((t) => t[0]));
  const go = (t, k = cat) => { location.hash = `#/character/${c.id}?tab=${t}&cat=${k}`; };

  if (canEdit()) app.append(pendingBanner('character', c.id) || '');
  app.append(characterArchivedBanner(c) || '');
  app.append(h('div', { class: 'hero', style: { '--c': e.color } },
    h('div', { class: 'hero-icon' }, e.icon),
    h('div', { class: 'hero-main' },
      h('div', { class: 'crumbs' }, h('a', { href: '#/characters' }, 'Characters'), ' /'),
      h('h1', {}, c.name),
      // no strong / weak here: matchups come from each skill's element
      h('div', { class: 'badges' }, elBadge(c.element), c.element2 ? elBadge(c.element2) : null, typeBadge(c.type))),
    canManageCharacters() ? h('div', { class: 'hero-actions' }, characterArchiveButton(c), h('a', { class: 'btn primary', href: `#/character/${c.id}/edit?tab=${tab}&cat=${cat}` }, '✎ Edit')) : null));

  // the overview sits above the tabs, not in one
  if (!isEmptyHtml(c.overview)) app.append(h('section', { class: 'card char-overview', style: { '--c': e.color } }, renderRich(c.overview, { charId: c.id })));

  const counts = { status: c.statuses.length, order: c.skillOrder.length, teams: teams.length };
  app.append(tabBar(CHAR_TABS.map(([t, label]) => [t, label, counts[t]]), tab, (t) => go(t), 'char-tabs'));

  const panel = h('section', { class: 'card tab-panel', style: { '--c': e.color } });
  if (tab === 'summary') {
    // auto-generated from the kit's links and tags: seals, statuses, skills at a glance
    panel.append(kitSummary(c) || h('p', { class: 'muted' }, 'Nothing to summarize yet.'));
  } else if (tab === 'kit') {
    const has = partsOf(c, cat).length || c.skillNames[cat];
    panel.append(categoryTabs(c, cat, (k) => go('kit', k)),
      has ? skillCard(c, cat) : h('p', { class: 'muted' }, `No ${CAT[cat].name} yet.`));
  } else if (tab === 'status') {
    panel.append(c.statuses.length
      ? h('div', { class: 'status-list' }, c.statuses.map((st) =>
          h('div', { class: 'status-item', style: { '--c': st.element ? elOf(st.element).color : e.color } },
            h('h4', {}, '◆ ', st.name, st.element ? [' ', elBadge(st.element)] : null),
            renderRich(st.description, { charId: c.id }))))
      : h('p', { class: 'muted' }, 'No statuses yet.'));
  } else if (tab === 'order') {
    panel.append(c.skillOrder.length ? stepsView(c.skillOrder, () => c.id, 'then') : h('p', { class: 'muted' }, 'No skill order yet.'));
  } else {
    panel.append(teams.length
      ? h('div', { class: 'grid' }, teams.map((t) => h('a', { class: 'tile team-tile', href: '#/team/' + t.id },
          h('div', { class: 'tile-body' }, h('div', { class: 'tile-name' }, t.name),
            h('div', { class: 'member-icons' }, t.members.map(getChar).filter(Boolean).map((m) =>
              h('span', { class: 'mi', style: { '--c': elOf(m.element).color } }, elOf(m.element).icon, ' ', m.name)))))))
      : h('p', { class: 'muted' }, 'Not in any team yet.'));
  }
  app.append(panel);
}

/* ================= character editor ================= */
// teams are edited on their own pages; the summary is generated, so it has nothing to edit
const EDIT_TABS = CHAR_TABS.filter(([t]) => t !== 'teams' && t !== 'summary');
function editCharacter(id, q) {
  const c = getChar(id);
  if (!c) return notFound('Character');
  const title = h('h1', {}, c.name);
  const isNew = !!edit.session?.isNew;
  const { tab, cat } = charTabState(c, q, EDIT_TABS.map((t) => t[0]));
  const go = (t, k = cat) => { location.hash = `#/character/${c.id}/edit?tab=${t}&cat=${k}`; };

  app.append(editBar('character', c.id, title, isNew ? null : [characterArchiveButton(c), h('button', {
    type: 'button', class: 'btn danger', onclick: async () => {
      if (!confirm(`Delete "${c.name}" permanently? It is also removed from teams, and references to it will show as removed.`)) return;
      try {
        await removeEntity('character', c.id);
        location.hash = '#/characters';
        await reload();
      } catch (err) { alert('Delete failed: ' + err.message); }
    },
  }, 'Delete character')]));
  app.append(characterArchivedBanner(c) || '');
  app.append(h('div', { class: 'banner info' }, isNew
    ? '✎ New character — nothing is saved until you press Save. Cancel throws it away.'
    : '✎ Changes are only saved when you press Save (switching tabs keeps them). Cancel throws them away.'));

  // basics stay above the tabs: they define the character
  app.append(card('Basics',
    h('div', { class: 'form-grid' },
      field('Name', h('input', { value: c.name, oninput: (e) => { c.name = e.target.value; title.textContent = c.name; save(); } })),
      field('Element', selectEl(ELEMENTS.map((e) => ({ value: e.id, label: `${e.icon} ${e.name}` })), c.element, (v) => {
        c.element = v;
        if (c.element2 === v) c.element2 = ''; // secondary can't equal the primary
        save(); rerender();
      })),
      field('Secondary element', selectEl(
        [{ value: '', label: '— None —' }, ...ELEMENTS.filter((e) => e.id !== 'none' && e.id !== c.element).map((e) => ({ value: e.id, label: `${e.icon} ${e.name}` }))],
        c.element2, (v) => { c.element2 = v; save(); }), 'Optional'),
      field('Type', selectEl(TYPES.map((t) => ({ value: t, label: t })), c.type, (v) => { c.type = v; save(); }))),
    h('p', { class: 'hint' }, 'Strong / weak matchups come from each skill’s element, set per skill category in the Kit tab.')));
  // the overview also stays above the tabs
  app.append(card('Overview', createEditor({ html: c.overview, ctx: { charId: c.id }, placeholder: 'Role, playstyle, key notes…', onChange: (v) => { c.overview = v; save(); } })));

  const counts = { status: c.statuses.length, order: c.skillOrder.length };
  app.append(tabBar(EDIT_TABS.map(([t, label]) => [t, label, counts[t]]), tab, (t) => go(t), 'char-tabs'));
  const panel = h('section', { class: 'card tab-panel' });

  if (tab === 'kit') {
    openSkills.add('cat:' + cat); // the selected category's editor is always open
    panel.append(
      h('p', { class: 'hint' }, 'Each category has one skill name. Its subcategories (e.g. Charge Attack, Starlink Attack) are parts of that same skill. Each part has its own variables and a description made of tagged lines.'),
      categoryTabs(c, cat, (k) => go('kit', k)),
      categoryEditor(c, CAT[cat]));
  } else if (tab === 'status') {
    const stWrap = h('div', { class: 'stack' });
    c.statuses.forEach((st) => stWrap.append(h('div', { class: 'sub-card' },
      h('div', { class: 'row' },
        field('Status name', h('input', { value: st.name, oninput: (e) => { st.name = e.target.value; save(); } })),
        // the status's own element (optional): colours its ◆ chips and shows as a badge
        field('Element (optional)', selectEl(
          [{ value: '', label: '— None —' }, ...ELEMENTS.filter((x) => x.id !== 'none').map((x) => ({ value: x.id, label: `${x.icon} ${x.name}` }))],
          st.element || '', (v) => { st.element = v; save(); })),
        h('span', { class: 'spacer' }),
        delBtn(() => {
          if (!confirm(`Delete status "${st.name}"?`)) return;
          c.statuses = c.statuses.filter((x) => x !== st);
          c.skills.forEach((s) => s.lines.forEach((l) => { if (l.statusId === st.id) l.statusId = ''; }));
          save(); rerender();
        }, 'Delete status')),
      field('Description', createEditor({ html: st.description, ctx: { charId: c.id }, placeholder: 'How it is gained, duration, what it does…', onChange: (v) => { st.description = v; save(); } })))));
    panel.append(
      h('p', { class: 'hint' }, 'Statuses are named after this kit (e.g. "Ignition"). Renaming one updates every place it is referenced. Description lines can be marked "While ◆ status".'),
      stWrap,
      h('button', { type: 'button', class: 'btn', onclick: () => { c.statuses.push({ id: uid('st'), name: 'New Status', description: '', element: '' }); save(); rerender(); } }, '+ Add status'));
  } else {
    panel.append(
      h('p', { class: 'hint' }, 'The order to use this character\'s skills/attacks. “+ AND” uses several skills together as one move (they share the tags). “+ OR” adds an alternative option with its own skills, tags and description. The step note (optional) applies to the whole step.'),
      stepsEditor(c.skillOrder, c, { charId: c.id }, 'then', 'so'));
  }
  app.append(panel);
}
function renameVar(s, oldKey, newKey) {
  const re = new RegExp(`data-var="${oldKey}"`, 'g');
  const to = `data-var="${newKey}"`;
  s.lines.forEach((l) => { l.text = l.text.replace(re, to); });
}

// Picker options for a character's skill parts, in category order: "Normal Attack: Blazing Strikes · Charge Attack"
// The fixed Kibo (pet companion) skill is offered for every character at the end.
function partOptions(c) {
  // "Blazing Strikes · Charge Attack"; categories without parts get their category name: "Inferno Bloom (Star Extreme Skill)"
  // Every slot is listed, even one with no name or description yet ("(empty)"): it links by slot until it is added.
  return [
    ...skillSlots(c).map((s) => ({
      value: s.id,
      label: (CAT[s.category].subs.length ? skillTitle(c, s) : `${skillTitle(c, s)} (${CAT[s.category].name})`) + (s.empty ? ' (empty)' : ''),
    })),
    { value: KIBO_SKILL_ID, label: '🐾 Kibo Skill' },
  ];
}
const kiboChip = () => h('span', { class: 'kibo-chip', title: 'Kibo (pet companion) skill' }, '🐾 Kibo Skill');

// One collapsible section per category: the skill name, then its parts.
function categoryEditor(c, cat) {
  const key = 'cat:' + cat.id;
  const parts = partsOf(c, cat.id);
  const hasSubs = cat.subs.length > 0;
  const nameSpan = h('span', { class: 'sum-name' }, c.skillNames[cat.id] || h('span', { class: 'muted' }, '— no skill yet —'));
  const d = h('details', { class: 'skill-edit', open: openSkills.has(key), ontoggle: () => (d.open ? openSkills.add(key) : openSkills.delete(key)) },
    h('summary', {},
      h('span', { class: 'sum-cat' }, cat.name),
      nameSpan,
      h('span', { class: 'spacer' }),
      hasSubs ? h('span', { class: 'muted small' }, parts.length ? parts.map((p) => p.subcategory).join(' · ') : 'no parts') : null));

  const addPart = (sub) => {
    const s = { id: uid('sk'), category: cat.id, subcategory: sub, variables: [], lines: [{ id: uid('ln'), text: '', statusId: '', purposes: [], seals: [] }] };
    c.skills.push(s);
    openSkills.add(key);
    save(); rerender();
  };
  const unused = cat.subs.filter((sub) => !parts.some((p) => p.subcategory === sub));
  const addCtl = hasSubs
    ? (unused.length ? selectEl([{ value: '', label: '+ Add part…' }, ...unused.map((x) => ({ value: x, label: x }))], '', (v) => { if (v) addPart(v); }, { class: 'add-part' }) : null)
    : (parts.length ? null : h('button', { type: 'button', class: 'btn sm', onclick: () => addPart('') }, '+ Add description'));

  // the skill's element: "Same as character" (primary) or any element; its strong / weak shows on the skill card
  const primary = elOf(c.element);
  const elementSel = selectEl(
    [{ value: '', label: `Same as character (${primary.icon} ${primary.name})` }, ...ELEMENTS.map((e) => ({ value: e.id, label: `${e.icon} ${e.name}` }))],
    c.skillElements[cat.id] || '',
    (v) => { if (v) c.skillElements[cat.id] = v; else delete c.skillElements[cat.id]; save(); rerender(); });

  d.append(h('div', { class: 'skill-edit-body' },
    h('div', { class: 'form-grid' },
      field('Skill name', h('input', {
        value: c.skillNames[cat.id] || '', placeholder: `Name of this character's ${cat.name}`,
        oninput: (e) => {
          const v = e.target.value;
          if (v) c.skillNames[cat.id] = v; else delete c.skillNames[cat.id];
          nameSpan.textContent = v || '— no skill yet —';
          save();
        },
      }), hasSubs ? `Shared by every part: ${cat.subs.join(', ')}.` : null),
      field('Element', elementSel, 'Strong / weak on the skill card follow this element.')),
    h('div', { class: 'stack' }, parts.map((s) => partEditor(c, s, cat))),
    addCtl));
  return d;
}

function partEditor(c, s, cat) {
  const head = h('div', { class: 'row part-head' },
    h('h4', { class: 'part-title' }, cat.subs.length ? s.subcategory : 'Details'),
    h('span', { class: 'spacer' }),
    delBtn(() => {
      if (!confirm(`Delete the ${cat.subs.length ? s.subcategory + ' part' : 'details'} of ${skillTitle(c, s)}?`)) return;
      c.skills = c.skills.filter((x) => x !== s);
      c.skillOrder.forEach((o) => { if (o.skillId === s.id) o.skillId = ''; });
      save(); rerender();
    }, 'Delete part'));

  // variables table
  const vars = h('div', { class: 'vars' },
    h('div', { class: 'vars-row head' }, h('span', {}, 'Key'), h('span', {}, 'Label'), h('span', {}, `Values per level (separate with ${LEVEL_SEP})`), h('span', {})),
    s.variables.map((v, vi) => {
      let oldKey = v.key;
      return h('div', { class: 'vars-row' },
        h('input', {
          class: 'mono', value: v.key, placeholder: 'key',
          oninput: (e) => { const k = e.target.value.replace(/[^A-Za-z0-9_]/g, ''); e.target.value = k; v.key = k; save(); },
          onchange: () => { if (oldKey && v.key && oldKey !== v.key) { renameVar(s, oldKey, v.key); oldKey = v.key; save(); rerender(); } },
        }),
        h('input', { value: v.label, placeholder: 'e.g. Skill DMG', oninput: (e) => { v.label = e.target.value; save(); } }),
        h('input', {
          value: v.values.join(` ${LEVEL_SEP} `), placeholder: `180% ${LEVEL_SEP} 198% ${LEVEL_SEP} 216%`,
          oninput: (e) => { v.values = e.target.value.split(LEVEL_SEP).map((x) => x.trim()).filter(Boolean); save(); },
        }),
        delBtn(() => { s.variables.splice(vi, 1); save(); rerender(); }, 'Delete variable'));
    }),
    h('button', {
      type: 'button', class: 'btn sm', onclick: () => {
        let n = s.variables.length + 1;
        while (s.variables.some((v) => v.key === 'm' + n)) n++;
        s.variables.push({ id: uid('v'), key: 'm' + n, label: '', values: [] });
        save(); rerender();
      },
    }, '+ Add variable'));

  const ctx = { charId: c.id, skill: s };
  const sealEls = [...ELEMENTS.filter((e) => e.id !== 'none'), ANY_SEAL].map((e) => ({ value: e.id, label: `${e.icon} ${e.name}` }));
  const skEl = skillElement(c, cat.id);
  const defaultEl = skEl === 'none' ? 'fire' : skEl; // new seal tags default to the skill's element

  const removeBtn = (fn, title) => h('button', { type: 'button', class: 'btn icon danger', title, onclick: () => { fn(); save(); rerender(); } }, '✕');
  // purpose tag: [Purpose ▾] [✕]
  const purposeTag = (line, k) => h('span', { class: `tag-edit p-${line.purposes[k]}` },
    selectEl(PURPOSES.map((p) => ({ value: p.id, label: p.name })), line.purposes[k], (v) => { line.purposes[k] = v; save(); rerender(); }, { class: 'tag-purpose' }),
    removeBtn(() => line.purposes.splice(k, 1), 'Remove this purpose'));
  // seal tag (separate): [Provide/Consume ▾] [Element ▾] [✕]
  const sealTag = (line, k) => {
    const s0 = line.seals[k];
    return h('span', { class: `tag-edit seal-edit seal-${s0.seal}`, style: { '--c': sealElOf(s0.element).color } },
      selectEl(SEALS.filter((x) => x.value !== 'none'), s0.seal, (v) => { s0.seal = v; save(); rerender(); }, { class: 'tag-seal' }),
      selectEl(sealEls, s0.element, (v) => { s0.element = v; save(); rerender(); }, { class: 'tag-el' }),
      removeBtn(() => line.seals.splice(k, 1), 'Remove this seal'));
  };

  const lines = h('div', { class: 'stack lines-edit' }, s.lines.map((line, j) => h('div', { class: 'line-edit' },
    h('div', { class: 'line-tools' },
      h('span', { class: 'line-num' }, `Line ${j + 1}`),
      h('span', { class: 'line-tag-list' },
        line.purposes.map((_, k) => purposeTag(line, k)),
        line.seals.map((_, k) => sealTag(line, k)),
        h('button', {
          type: 'button', class: 'btn sm', title: 'Tag what this line does: Damage, Amplify/Buff/Status, Debuff or Heal',
          onclick: () => { line.purposes.push(PURPOSES.find((p) => !line.purposes.includes(p.id))?.id || 'damage'); save(); rerender(); },
        }, '+ Purpose'),
        h('button', {
          type: 'button', class: 'btn sm', title: 'Tag a seal this line provides or consumes',
          onclick: () => { line.seals.push({ seal: 'provide', element: defaultEl }); save(); rerender(); },
        }, '+ Seal')),
      h('span', { class: 'spacer' }),
      selectEl([{ value: '', label: 'Always' }, ...c.statuses.map((st) => ({ value: st.id, label: `While ◆ ${st.name}` }))], line.statusId,
        (v) => { line.statusId = v; save(); }, { class: 'line-status', title: 'Only applies while this status is active' }),
      moveBtns(s.lines, j),
      delBtn(() => { s.lines.splice(j, 1); save(); rerender(); }, 'Delete line')),
    createEditor({ html: line.text, ctx, vars: true, onNewVariable: () => { save(); rerender(); }, placeholder: j ? 'Another sentence or effect — {x} inserts a multiplier' : 'Describe this part — {x} inserts a multiplier', onChange: (v) => { line.text = v; save(); } }))));

  return h('div', { class: 'sub-card part-edit' },
    head,
    h('h4', { class: 'sec' }, 'Variables (interpolation)'),
    h('p', { class: 'hint' }, 'Define multipliers once, then insert them into text with {x} Variable. Viewers pick the skill level and the numbers update.'),
    vars,
    h('h4', { class: 'sec' }, 'Description'),
    h('p', { class: 'hint' }, 'Write the description as lines. Tag a line with what it does (+ Purpose: Damage, Amplify/Buff/Status, Debuff, Heal) and any seals it provides or consumes (+ Seal), several of each allowed, and choose “While ◆ status” if it only applies then. Untagged lines are plain description.'),
    lines,
    h('button', {
      type: 'button', class: 'btn sm', onclick: () => {
        s.lines.push({ id: uid('ln'), text: '', statusId: '', purposes: [], seals: [] });
        save(); rerender();
      },
    }, '+ Add line'));
}

/* ================= teams ================= */
let teamFilter = 'active';

// Archive / Restore / Delete buttons for a team, shown only to people allowed to use them.
//  - admins: archive, restore, delete any time
//  - owner (contributor): archive, restore, and delete only once archived
function teamActions(t) {
  if (!canManageTeam(t)) return null;
  const run = (fn) => async () => {
    if (edit.session?.dirty) { alert('Save or cancel your changes first.'); return; }
    try { await fn(); } catch (err) { alert(err.message); return; }
    await reload();
  };
  const archiveBtn = t.archived
    ? h('button', { type: 'button', class: 'btn', title: 'Put it back in the Teams list', onclick: run(() => api('POST', `/api/teams/${encodeURIComponent(t.id)}/restore`)) }, '↩ Restore')
    : h('button', { type: 'button', class: 'btn', title: 'Hide it from lists. Anyone with the link can still open it.', onclick: run(() => api('POST', `/api/teams/${encodeURIComponent(t.id)}/archive`)) }, '🗄 Archive');
  const canDelete = isAdmin() || t.archived;
  const deleteBtn = h('button', {
    type: 'button',
    class: 'btn danger',
    disabled: !canDelete,
    title: canDelete ? 'Delete permanently' : 'Archive the team first, then you can delete it',
    onclick: async () => {
      if (!confirm(`Delete team "${t.name}" permanently? This cannot be undone.`)) return;
      try {
        await removeEntity('team', t.id);
      } catch (err) { alert('Delete failed: ' + err.message); return; }
      location.hash = '#/teams';
      await reload();
    },
  }, 'Delete');
  return [archiveBtn, deleteBtn];
}

function archivedBanner(t) {
  if (!t.archived) return null;
  const by = t.archivedByName ? ` by ${t.archivedByName}` : '';
  const when = t.archivedAt ? ` on ${new Date(t.archivedAt).toLocaleDateString()}` : '';
  return h('div', { class: 'banner archived-banner' },
    `🗄 Archived${by}${when}. This team is unlisted: it is hidden from the Teams list, but anyone with the link can still view it.`,
    t.pendingCreate ? ' It will go live as archived once an admin approves it.' : '');
}

function viewTeams() {
  const showFilter = canEdit() && store.db.teams.some((t) => t.archived);
  if (!showFilter) teamFilter = 'active';
  app.append(h('div', { class: 'page-head' },
    h('h1', {}, 'Teams & Rotations'),
    h('span', { class: 'spacer' }),
    showFilter ? h('div', { class: 'chip-row', style: { marginBottom: '0' } },
      [['active', 'Active'], ['archived', `Archived (${store.db.teams.filter((t) => t.archived).length})`]].map(([k, label]) =>
        h('button', { type: 'button', class: 'chip' + (teamFilter === k ? ' on' : ''), onclick: () => { teamFilter = k; rerender(); } }, label))) : null,
    canEdit() ? h('button', {
      type: 'button', class: 'btn primary', onclick: () => {
        const t = { id: uid('t'), name: 'New Team', members: [], notes: '', groups: [], createdBy: store.user.id, ownerName: store.user.username, archived: false };
        beginEdit('team', t.id, t); location.hash = `#/team/${t.id}/edit`;
      },
    }, '+ New team') : null));
  const list = store.db.teams.filter((t) => (teamFilter === 'archived' ? t.archived : !t.archived));
  const grid = h('div', { class: 'grid' });
  if (!list.length) grid.append(h('p', { class: 'muted' }, teamFilter === 'archived' ? 'No archived teams.' : 'No teams yet.'));
  for (const t of list) {
    const ms = t.members.map(getChar).filter(Boolean);
    const mine = store.user && Number(t.createdBy) === store.user.id;
    grid.append(h('a', { class: 'tile team-tile' + (t.archived ? ' is-archived' : ''), href: '#/team/' + t.id },
      h('div', { class: 'tile-body' },
        h('div', { class: 'tile-name' }, t.name,
          mine ? h('span', { class: 'mine-badge' }, 'Mine') : null,
          t.archived ? h('span', { class: 'archived-badge' }, 'Archived') : null),
        h('div', { class: 'member-icons' }, t.members.map((mid) => (isArchivedChar(mid)
          ? h('span', { class: 'mi archived-mi' }, '◌ ', archivedCharLabel(mid))
          : getChar(mid) ? h('span', { class: 'mi', style: { '--c': elOf(getChar(mid).element).color }, title: getChar(mid).name }, elOf(getChar(mid).element).icon, ' ', getChar(mid).name) : null))),
        h('div', { class: 'tile-meta' }, `${t.groups.length} switches · ${t.groups.reduce((n, g) => n + g.steps.length, 0)} steps`, t.ownerName ? ` · by ${t.ownerName}` : ''))));
  }
  app.append(grid);
}

// "Any" seals: an Any provider feeds every element's consumers; an Any consumer accepts any provider.
function sealSynergy(members) {
  const find = (seal, el) => members.flatMap((m) => m.skills
    .filter((s) => partSeals(s).some((t) => t.seal === seal && t.element === el))
    .map((s) => ({ m, s })));
  const chips = (list) => list.map(({ m, s }) => makeRefChip(m.id, s.id));
  const anyProv = find('provide', ANY_SEAL.id);
  const anyCons = find('consume', ANY_SEAL.id);
  const dash = () => h('span', { class: 'muted' }, '—');
  const rows = [];
  let anyElementProvided = anyProv.length > 0;
  for (const e of ELEMENTS) {
    if (e.id === 'none') continue;
    const prov = find('provide', e.id);
    const cons = find('consume', e.id);
    if (prov.length) anyElementProvided = true;
    if (!prov.length && !cons.length) continue;
    const fedByAny = cons.length && anyProv.length;
    const state = cons.length && (prov.length || fedByAny) ? ['ok', '✔ Combo'] : cons.length ? ['bad', '⚠ No provider'] : ['muted', 'Unused'];
    rows.push(h('tr', {},
      h('td', {}, elBadge(e.id)),
      h('td', {}, prov.length || fedByAny ? [chips(prov), fedByAny ? chips(anyProv).map((c) => h('span', { class: 'any-src', title: 'Provides a seal of any element' }, c, ' ✦any')) : null] : dash()),
      h('td', {}, cons.length ? chips(cons) : dash()),
      h('td', { class: state[0] }, state[1])));
  }
  if (anyProv.length || anyCons.length) {
    const state = anyCons.length ? (anyElementProvided ? ['ok', '✔ Combo'] : ['bad', '⚠ No provider']) : ['muted', 'Feeds every element'];
    rows.push(h('tr', {},
      h('td', {}, h('span', { class: 'badge el', style: { '--c': ANY_SEAL.color } }, `${ANY_SEAL.icon} Any`)),
      h('td', {}, anyProv.length ? chips(anyProv) : dash()),
      h('td', {}, anyCons.length ? chips(anyCons) : dash()),
      h('td', { class: state[0] }, state[1])));
  }
  if (!rows.length) return h('p', { class: 'muted' }, 'No team skills provide or consume seals.');
  return h('table', { class: 'table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Seal'), h('th', {}, 'Provided by'), h('th', {}, 'Consumed by'), h('th', {}, ''))), h('tbody', {}, rows));
}

async function viewTeam(id) {
  let t = getTeam(id);
  if (!t) {
    // not in the list: it may be archived (unlisted) — open it by link
    const here = location.hash;
    app.append(h('p', { class: 'muted' }, 'Loading…'));
    t = await fetchTeam(id).catch(() => null);
    if (location.hash !== here) return; // navigated away meanwhile
    app.replaceChildren();
    if (!t) return notFound('Team');
  }
  // archived members are left out of the team calculations (their kit is hidden)
  const members = t.members.filter((mid) => !isArchivedChar(mid)).map(getChar).filter(Boolean);
  const archivedMembers = t.members.filter(isArchivedChar);
  // strong vs comes from the members' SKILL elements (each category's skill that exists)
  const strong = [...new Set(members.flatMap((m) =>
    CATEGORIES.filter((cat) => partsOf(m, cat.id).length).flatMap((cat) => STRONG[skillElement(m, cat.id)] || [])))];
  if (canEdit()) app.append(pendingBanner('team', t.id) || '');
  app.append(archivedBanner(t) || '');
  app.append(h('div', { class: 'page-head' },
    h('div', {}, h('div', { class: 'crumbs' }, h('a', { href: '#/teams' }, 'Teams'), ' /', t.ownerName ? ` created by ${t.ownerName}` : ''), h('h1', {}, t.name)),
    h('span', { class: 'spacer' }),
    teamActions(t),
    canManageTeam(t) ? h('a', { class: 'btn primary', href: `#/team/${t.id}/edit` }, '✎ Edit') : null));
  app.append(card('Members',
    h('div', { class: 'grid' }, members.map(charTile), archivedMembers.map(archivedTile)),
    h('div', { class: 'matchup' }, h('span', { class: 'mu-label good' }, '▲ Team skills hit super-effectively'), strong.length ? strong.map(elBadge) : h('span', { class: 'muted' }, '—'))));
  app.append(card('Seal Synergy', sealSynergy(members)));
  if (!isEmptyHtml(t.notes)) app.append(card('Notes', renderRich(t.notes, {})));
  const rot = h('div', { class: 'rot' });
  t.groups.forEach((g, gi) => {
    if (gi) rot.append(h('div', { class: 'step-divider' }, h('span', {}, '⇄ switch')));
    // makeRefChip shows "Unknown (Archived)" for an archived character
    rot.append(h('div', { class: 'sub-card rot-group' },
      h('div', { class: 'row wrap' }, h('strong', {}, gi ? '⇄ Switch to' : '▶ Start with'), g.characterId ? makeRefChip(g.characterId) : h('span', { class: 'muted' }, '—')),
      isEmptyHtml(g.note) ? null : renderRich(g.note, {}),
      g.steps.length ? stepsView(g.steps, () => g.characterId, 'then') : null));
  });
  app.append(card('Rotation / Switch Order', t.groups.length ? rot : h('p', { class: 'muted' }, 'No rotation yet.')));
}

function editTeam(id) {
  const t = getTeam(id);
  if (!t) return notFound('Team');
  const title = h('h1', {}, t.name);
  app.append(editBar('team', t.id, title, edit.session?.isNew ? null : teamActions(t)));
  app.append(archivedBanner(t) || '');
  if (!isAdmin()) app.append(h('div', { class: 'banner' }, '✎ Your edits are saved as a submission. An admin must approve them before other visitors see them. Archiving, restoring and deleting happen immediately.'));

  const others = activeCharacters().filter((c) => !t.members.includes(c.id)); // archived characters can't be added
  app.append(card('Team',
    field('Team name', h('input', { value: t.name, oninput: (e) => { t.name = e.target.value; title.textContent = t.name; save(); } })),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Members'),
      h('div', { class: 'row wrap' },
        t.members.map((mid, i) => {
          const m = getChar(mid);
          const archived = isArchivedChar(mid);
          return h('span', { class: 'member-pill' + (archived ? ' archived-mi' : ''), style: archived ? null : { '--c': elOf(m?.element).color } },
            archived ? `◌ ${archivedCharLabel(mid)}` : `${elOf(m?.element).icon} ${m?.name ?? '(removed)'}`, moveBtns(t.members, i),
            delBtn(() => { t.members.splice(i, 1); save(); rerender(); }, 'Remove member'));
        }),
        others.length ? selectEl([{ value: '', label: '+ Add member…' }, ...others.map((c) => ({ value: c.id, label: `${elOf(c.element).icon} ${c.name}` }))], '',
          (v) => { if (v) { t.members.push(v); save(); rerender(); } }) : null)),
    field('Notes', createEditor({ html: t.notes, ctx: {}, placeholder: 'Team concept, requirements, alternatives…', onChange: (v) => { t.notes = v; save(); } }))));

  const pool = t.members.length ? t.members.filter((mid) => !isArchivedChar(mid)).map(getChar).filter(Boolean) : activeCharacters();
  // a switch group already on an archived character keeps it as an "Unknown (Archived)" choice
  const groupChoices = (g) => [
    { value: '', label: '— choose character —' },
    ...pool.map((c) => ({ value: c.id, label: `${elOf(c.element).icon} ${c.name}` })),
    ...(g.characterId && isArchivedChar(g.characterId) ? [{ value: g.characterId, label: `◌ ${archivedCharLabel(g.characterId)}` }] : []),
  ];
  const groupsWrap = h('div', { class: 'rot edit' });
  t.groups.forEach((g, gi) => {
    if (gi) groupsWrap.append(h('div', { class: 'step-divider' }, h('span', {}, '⇄ switch')));
    groupsWrap.append(h('div', { class: 'sub-card rot-group' },
      h('div', { class: 'row wrap' },
        h('strong', {}, gi ? '⇄ Switch to' : '▶ Start with'),
        selectEl(groupChoices(g), g.characterId,
          (v) => {
            g.characterId = v;
            // skills of the previous character no longer apply (Kibo Skill stays)
            g.steps.forEach((s) => s.branches.forEach((b) => b.skills.forEach((x) => {
              if (x.skillId !== KIBO_SKILL_ID && !getSkill(v, x.skillId)) { x.skillId = ''; x.lineIds = []; }
            })));
            save(); rerender();
          }),
        h('span', { class: 'spacer' }), moveBtns(t.groups, gi),
        delBtn(() => { if (g.steps.length && !confirm('Remove this switch group and its steps?')) return; t.groups.splice(gi, 1); save(); rerender(); }, 'Remove switch group')),
      field('Note (optional)', createEditor({ html: g.note, ctx: { charId: g.characterId }, placeholder: 'Why you switch here…', onChange: (v) => { g.note = v; save(); } })),
      stepsEditor(g.steps, getChar(g.characterId), { charId: g.characterId }, 'then', 'r')));
  });
  groupsWrap.append(h('button', {
    type: 'button', class: 'btn', onclick: () => { t.groups.push({ id: uid('g'), characterId: '', note: '', steps: [] }); save(); rerender(); },
  }, t.groups.length ? '+ Add switch' : '+ Add starting character'));
  app.append(card('Rotation / Switch Order',
    h('p', { class: 'hint' }, 'Group steps under the character you start with or switch to. In a step, “+ AND” uses skills together (shared tags) and “+ OR” adds an alternative option with its own description.'),
    groupsWrap));
}

/* ================= elements ================= */
function viewElements() {
  app.append(h('div', { class: 'page-head' }, h('h1', {}, 'Element Chart')));
  const table = h('table', { class: 'matrix' },
    h('thead', {}, h('tr', {}, h('th', { class: 'corner' }, 'ATK ↓  DEF →'), ELEMENTS.map((e) => h('th', { title: e.name, style: { '--c': e.color } }, e.icon, h('small', {}, e.name))))),
    h('tbody', {}, ELEMENTS.map((a) => h('tr', {},
      h('th', { style: { '--c': a.color } }, `${a.icon} ${a.name}`),
      ELEMENTS.map((d) => {
        const s = STRONG[a.id].includes(d.id), w = STRONG[d.id].includes(a.id);
        return h('td', { class: s ? 'strong' : w ? 'weak' : '' , title: `${a.name} → ${d.name}: ${s ? 'Strong' : w ? 'Weak' : 'Neutral'}` }, s ? '▲' : w ? '▼' : '·');
      })))));
  app.append(card(null, h('div', { class: 'matrix-wrap' }, table),
    h('p', { class: 'hint' }, '▲ attacker is strong against the defender · ▼ attacker is weak against the defender · Non-Elemental has no strengths or weaknesses.')));
  app.append(h('div', { class: 'grid' }, ELEMENTS.map((e) =>
    h('div', { class: 'card el-card', style: { '--c': e.color } }, h('h3', {}, `${e.icon} ${e.name}`), matchup(e.id),
      h('div', { class: 'tile-meta' }, `${activeCharacters().filter((c) => c.element === e.id || c.element2 === e.id).length} characters`)))));
}

/* ================= boot ================= */
document.addEventListener('click', (e) => {
  // an element link opens the Elements page (not while editing text)
  const el = e.target.closest('.element-chip');
  if (el && !el.closest('[contenteditable="true"]')) { location.hash = '#/elements'; return; }
  const c = e.target.closest('.ref-chip');
  // links to removed characters, or archived ones you can't see, go nowhere
  if (!c || c.closest('[contenteditable="true"]') || c.classList.contains('missing') || !getChar(c.dataset.char)) return;
  // a link to a skill slot goes to its part once it exists (so the page can scroll to it)
  const sk = c.dataset.skill ? getSkill(c.dataset.char, c.dataset.skill) : null;
  location.hash = c.dataset.skill
    ? `#/character/${c.dataset.char}?skill=${sk && !sk.empty ? sk.id : c.dataset.skill}${c.dataset.lines ? `&lines=${c.dataset.lines}` : ''}`
    : `#/character/${c.dataset.char}`;
});

window.addEventListener('hashchange', route);
initPopover();
load().then(route).catch((err) => { app.replaceChildren(card('Error', h('p', {}, err.message))); });
