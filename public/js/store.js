import { LEVEL_SEP, CAT, OPTION_TAGS } from './constants.js';

export const store = {
  db: { version: 1, characters: [], teams: [] },
  user: null,          // { id, username, role } when logged in
  pending: [],         // contributor: own pending submissions [{ id, kind, entityId, action }]
  pendingCount: 0,     // admin: submissions waiting for review
};

export const isAdmin = () => store.user?.role === 'admin';
export const canEdit = () => !!store.user;
// Characters: admins only. Teams: admins any team, contributors only teams they created.
export const canManageCharacters = () => isAdmin();
export const canManageTeam = (t) => isAdmin() || (!!store.user && !!t && Number(t.createdBy) === store.user.id);

export function setStatus(text, cls = '') {
  const e = document.getElementById('save-status');
  if (e) { e.textContent = text; e.className = 'save-status ' + cls; }
}

export async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { 'X-Requested-With': 'fetch', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data.error || r.statusText);
    err.status = r.status;
    throw err;
  }
  return data;
}

/* ---------- steps: optional note + OR branches; a branch = AND skills sharing tags + its own description ----------
 * step = { id, text (note), branches: [{ id, skills: [{ skillId, lineIds }], tags, text }] } */
const TAG_IDS = new Set(OPTION_TAGS.map((t) => t.id));
const cleanTags = (tags) => [...new Set((Array.isArray(tags) ? tags : []).filter((t) => TAG_IDS.has(t)))];
const cleanLineIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean).map(String))]; // [] = whole part
export function cleanBranches(branches) {
  return (Array.isArray(branches) ? branches : []).filter((b) => b && typeof b === 'object').map((b, i) => ({
    id: b.id || `b${i}`,
    skills: (Array.isArray(b.skills) ? b.skills : []).filter((s) => s && s.skillId).map((s) => ({ skillId: String(s.skillId), lineIds: cleanLineIds(s.lineIds) })),
    tags: cleanTags(b.tags),
    text: b.text ?? '',
  }));
}
// older shapes: { options } (one OR option per skill) or { skillId }
function branchesFromOld(s, id) {
  if (Array.isArray(s.options)) {
    return s.options.filter(Boolean).map((o, k) => ({
      id: `${id}_b${k}`, skills: o.skillId ? [{ skillId: o.skillId, lineIds: cleanLineIds(o.lineIds) }] : [], tags: cleanTags(o.tags), text: '',
    }));
  }
  return s.skillId ? [{ id: `${id}_b0`, skills: [{ skillId: s.skillId, lineIds: [] }], tags: [], text: '' }] : [];
}
const upgradeStep = (s, i, prefix) => {
  const id = s.id || `${prefix}${i}`;
  return { id, text: s.text ?? '', branches: Array.isArray(s.branches) ? cleanBranches(s.branches) : branchesFromOld(s, id) };
};
// accepts team.groups or the old flat team.rotation (consecutive steps on one character = one group)
function upgradeGroups(t) {
  if (Array.isArray(t.groups)) {
    return t.groups.map((g, i) => ({
      id: g.id || `g${i}`, characterId: g.characterId ?? '', note: g.note ?? '',
      steps: (Array.isArray(g.steps) ? g.steps : []).map((s, j) => upgradeStep(s, j, `s${i}_`)),
    }));
  }
  const groups = [];
  (Array.isArray(t.rotation) ? t.rotation : []).forEach((r, i) => {
    let g = groups[groups.length - 1];
    if (!g || g.characterId !== (r.characterId ?? '')) { g = { id: `g_${r.id || i}`, characterId: r.characterId ?? '', note: '', steps: [] }; groups.push(g); }
    g.steps.push(upgradeStep(r, i, 'r'));
  });
  return groups;
}

/* ---------- a skill part's description: tagged lines ----------
 * line = { id, text, statusId, purposes: ['damage', ...], seals: [{ seal: 'provide'|'consume', element }] }
 * Purpose tags and seal tags are separate. */
const PURPOSE_IDS = new Set(['damage', 'buff', 'debuff', 'heal']);
// the short-lived "status" purpose (2026-12-04) was merged into Amplify/Buff/Status (id "buff")
const PURPOSE_ALIAS = { status: 'buff' };
export const cleanPurposes = (list) => [...new Set((Array.isArray(list) ? list : []).map((p) => PURPOSE_ALIAS[p] || p).filter((p) => PURPOSE_IDS.has(p)))];
export function cleanSeals(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && (s.seal === 'provide' || s.seal === 'consume') && s.element)
    .map((s) => ({ seal: s.seal, element: s.element }))
    .filter((s) => { const k = `${s.seal}|${s.element}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
// older combined tags [{ purpose, seal, sealElement }] -> separate purposes + seals
const splitTags = (tags = []) => ({
  purposes: cleanPurposes(tags.map((t) => t?.purpose)),
  seals: cleanSeals(tags.filter((t) => t?.seal && t.seal !== 'none').map((t) => ({ seal: t.seal, element: t.sealElement }))),
});
const cleanLine = (l, i) => ({
  id: l.id || `l${i}`, text: l.text ?? '', statusId: l.statusId ?? '',
  ...(l.purposes !== undefined || l.seals !== undefined ? { purposes: cleanPurposes(l.purposes), seals: cleanSeals(l.seals) } : splitTags(l.tags)),
});
const blank = (html) => !String(html || '').replace(/<[^>]*>|&nbsp;|\s/g, '');
// accepts part.lines (any tag shape), or the old { description, effects } shape (same rules as the server)
function upgradeLines(part) {
  if (Array.isArray(part.lines)) return part.lines.map(cleanLine);
  const first = { id: `${part.id}_d`, text: part.description ?? '', statusId: '', tags: [] };
  const lines = [first];
  for (const [i, e] of (part.effects || []).entries()) {
    const tag = { purpose: e.purpose, seal: e.seal, sealElement: e.sealElement };
    if (blank(e.text) && !e.statusId) first.tags.push(tag);
    else lines.push({ id: e.id || `e${i}`, text: e.text ?? '', statusId: e.statusId ?? '', tags: [tag] });
  }
  if (blank(first.text) && !first.tags.length) lines.shift();
  return lines.map(cleanLine);
}
// every { seal, element } a part provides/consumes
export const partSeals = (part) => (part.lines || []).flatMap((l) => l.seals);

export function normalizeTeam(t) {
  t.members ??= []; t.notes ??= '';
  t.groups = upgradeGroups(t);
  delete t.rotation;
  return t;
}

export function normalize(db) {
  db = db && typeof db === 'object' ? db : {};
  db.version = 1;
  db.characters = Array.isArray(db.characters) ? db.characters : [];
  db.teams = Array.isArray(db.teams) ? db.teams : [];
  // Non-admins get archived characters only as stubs { id, archived }: keep their ids, drop the stubs
  const stub = (c) => c && c.archived && c.name === undefined;
  db.archivedCharacterIds = db.characters.filter(stub).map((c) => c.id);
  db.characters = db.characters.filter((c) => !stub(c));
  db.characters.forEach(normalizeCharacter);
  db.teams.forEach(normalizeTeam);
  return db;
}

// fills in every field a character needs (also used for new, never-saved drafts)
function normalizeCharacter(c) {
  c.statuses ??= []; c.skills ??= [];
  c.statuses.forEach((st) => { st.element ??= ''; }); // optional status element
  c.overview ??= ''; c.element ??= 'none'; c.type ??= 'Explosion';
  c.skillNames = c.skillNames && typeof c.skillNames === 'object' ? c.skillNames : {};
  c.skillElements = c.skillElements && typeof c.skillElements === 'object' ? c.skillElements : {}; // per category; missing = primary
  c.element2 ??= ''; // optional secondary element
  c.skillOrder = (Array.isArray(c.skillOrder) ? c.skillOrder : []).map((s, i) => upgradeStep(s, i, 'o'));
  for (const s of c.skills) {
    s.variables ??= []; s.subcategory ??= '';
    if (s.category === 'flash' && s.subcategory === 'Just Guard') s.subcategory = 'Just Parry/Just Guard'; // renamed 2026-12-03
    s.lines = upgradeLines(s);
    delete s.description; delete s.effects;
    for (const v of s.variables) {
      v.values = Array.isArray(v.values) ? v.values : String(v.values ?? '').split(LEVEL_SEP).map((x) => x.trim()).filter(Boolean);
    }
  }
}

export async function load() {
  const [me, db] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/db')]);
  store.user = me.user;
  store.pending = db.pending || [];
  store.pendingCount = db.pendingCount || 0;
  delete db.pending;
  delete db.pendingCount;
  store.db = normalize(db);
  edit.session = null;
}

/* ---------- editing a character or team: a DRAFT copy with Save / Cancel ----------
 * beginEdit puts a copy of the entity into the store (so pickers, links and hover cards in the
 * editor see the edits). Nothing is sent to the server until commitEdit(). discardEdit() puts the
 * original back (or removes a new, never-saved entity). */
export const edit = { session: null }; // { kind, id, original, isNew, dirty }
const listOf = (kind) => (kind === 'team' ? store.db.teams : store.db.characters);
const clone = (o) => JSON.parse(JSON.stringify(o));

export function beginEdit(kind, id, newEntity = null) {
  const s = edit.session;
  if (s && s.kind === kind && s.id === id) return listOf(kind).find((x) => x.id === id);
  if (s) discardEdit();
  const list = listOf(kind);
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 && !newEntity) return null;
  const original = i >= 0 ? list[i] : null;
  const draft = clone(original || newEntity);
  // a new draft gets the same defaults as loaded ones (e.g. skillElements), or its editor tabs break
  if (!original) (kind === 'team' ? normalizeTeam : normalizeCharacter)(draft);
  if (i >= 0) list[i] = draft; else list.push(draft);
  edit.session = { kind, id, original, isNew: !original, dirty: false };
  setStatus(original ? '' : 'New — not saved yet', 'pending');
  return draft;
}

export function discardEdit() {
  const s = edit.session;
  if (!s) return;
  const list = listOf(s.kind);
  const i = list.findIndex((x) => x.id === s.id);
  if (s.original) { if (i >= 0) list[i] = s.original; } else if (i >= 0) list.splice(i, 1);
  edit.session = null;
  setStatus('');
}

// Mark the open draft as changed (called by every editor input). Nothing is sent yet.
export function save() {
  if (!edit.session) return;
  edit.session.dirty = true;
  setStatus('Unsaved changes', 'pending');
}
export const hasUnsaved = () => !!edit.session && (edit.session.dirty || edit.session.isNew);

export async function commitEdit() {
  const s = edit.session;
  if (!s) return null;
  const entity = listOf(s.kind).find((x) => x.id === s.id);
  setStatus('Saving…', 'pending');
  let r;
  try {
    r = await api('PUT', `/api/${s.kind}s/${encodeURIComponent(s.id)}`, entity);
  } catch (e) {
    setStatus('Save failed — ' + (e.status === 401 ? 'please log in again' : e.message), 'err');
    throw e;
  }
  edit.session = null; // the draft is now the saved version
  if (r.mode === 'submitted' && !store.pending.some((p) => p.kind === s.kind && p.entityId === s.id)) {
    store.pending.push({ id: r.submissionId, kind: s.kind, entityId: s.id, action: s.isNew ? 'create' : 'update' });
    document.dispatchEvent(new CustomEvent('pending-changed'));
  }
  setStatus(r.mode === 'submitted' ? 'Saved — waiting for admin approval' : 'Saved', 'ok');
  return r;
}

// kept for callers that used to wait for autosave
export async function flush() {}

export async function removeEntity(kind, id) {
  if (edit.session && edit.session.kind === kind && edit.session.id === id) edit.session = null;
  return api('DELETE', `/api/${kind}s/${encodeURIComponent(id)}`);
}

window.addEventListener('beforeunload', (e) => {
  if (edit.session?.dirty) { e.preventDefault(); e.returnValue = ''; }
});

export const getChar = (id) => store.db.characters.find((c) => c.id === id);
// Archived characters: admins see "<Name> (Archived)"; everyone else "Unknown (Archived)".
export const isArchivedChar = (id) => !!(store.db.archivedCharacterIds?.includes(id) || getChar(id)?.archived);
export const archivedCharLabel = (id) => { const c = getChar(id); return c ? `${c.name} (Archived)` : 'Unknown (Archived)'; };
// Characters that can be picked in teams, links and lists (archived ones are left out)
export const activeCharacters = () => store.db.characters.filter((c) => !c.archived);
/* A skill can be linked before it is filled in: "slot:<category>:<subcategory>" points at a category /
 * subcategory instead of a part. It resolves to the part once that is added, and until then to an
 * empty stand-in part ({ empty: true }: no name, no lines), so links, hover cards and pickers work. */
export const SLOT_PREFIX = 'slot:';
export const slotId = (category, sub = '') => `${SLOT_PREFIX}${category}:${sub}`;
const findPart = (char, category, sub) => char.skills.find((s) => s.category === category && (s.subcategory || '') === sub);
export function resolveSkill(char, sid) {
  if (!char || !sid) return undefined;
  if (!String(sid).startsWith(SLOT_PREFIX)) return char.skills.find((s) => s.id === sid);
  const rest = sid.slice(SLOT_PREFIX.length);
  const i = rest.indexOf(':');
  const category = i < 0 ? rest : rest.slice(0, i);
  const sub = i < 0 ? '' : rest.slice(i + 1);
  const cat = CAT[category];
  if (!cat || (cat.subs.length ? !cat.subs.includes(sub) : sub)) return undefined;
  return findPart(char, category, sub) || { id: sid, category, subcategory: sub, variables: [], lines: [], empty: true };
}
export const getSkill = (cid, sid) => resolveSkill(getChar(cid), sid);
// Every skill slot of a character, in kit order: its parts, and an empty stand-in for each one not added yet.
export function skillSlots(char) {
  if (!char) return [];
  return Object.values(CAT).flatMap((cat) => {
    const slots = (cat.subs.length ? cat.subs : ['']).map((sub) => findPart(char, cat.id, sub) || resolveSkill(char, slotId(cat.id, sub)));
    const extra = char.skills.filter((s) => s.category === cat.id && !slots.includes(s)); // parts outside the usual subcategories
    return [...slots, ...extra];
  });
}
export const getStatus = (cid, sid) => getChar(cid)?.statuses.find((s) => s.id === sid);

// The element of a category's skill: chosen per category, otherwise the character's primary element.
export const skillElement = (char, category) => char?.skillElements?.[category] || char?.element || 'none';
// A skill's name belongs to its category; parts (subcategories) share it.
export const skillName = (char, part) => char?.skillNames?.[part.category] || '';
// "Blazing Strikes · Charge Attack" (or just "Inferno Bloom" for categories without subcategories)
export function skillTitle(char, part) {
  const name = skillName(char, part) || 'Untitled skill';
  return CAT[part.category]?.subs.length && part.subcategory ? `${name} · ${part.subcategory}` : name;
}
// Chosen lines of a part that still exist, as "L2, L3" (line numbers in the part's description).
export function lineLabel(part, lineIds) {
  if (!part || !lineIds?.length) return '';
  const nums = part.lines.map((l, i) => (lineIds.includes(l.id) ? `L${i + 1}` : null)).filter(Boolean);
  return nums.join(', ');
}
// Parts of one category, in subcategory order.
export function partsOf(char, category) {
  const subs = CAT[category]?.subs || [];
  return (char?.skills || []).filter((s) => s.category === category)
    .sort((a, b) => subs.indexOf(a.subcategory) - subs.indexOf(b.subcategory));
}
export const getTeam = (id) => store.db.teams.find((t) => t.id === id);
// Load one team by link (works for archived / unlisted teams that are not in the list).
export async function fetchTeam(id) {
  const { team } = await api('GET', `/api/teams/${encodeURIComponent(id)}`);
  return normalizeTeam(team);
}
export const pendingFor = (kind, id) => store.pending.find((p) => p.kind === kind && p.entityId === id);
