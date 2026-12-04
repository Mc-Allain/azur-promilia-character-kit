// PostgreSQL storage (node-postgres "pg").
// Connection: DATABASE_URL, e.g. postgresql://user:pass@localhost:5432/azur_promilia_db
// (on Vercel use the pooled connection string from Neon or another Postgres host).
// The front end works with JSON objects (a character or a team); this module maps them to tables.
const { Pool } = require('pg');

// Steps inside a rotation switch group (also used when converting the old flat rotation table).
const ROTATION_STEPS_DDL = `CREATE TABLE IF NOT EXISTS rotation_steps (
  team_id  TEXT NOT NULL,
  group_id TEXT NOT NULL,
  id       TEXT NOT NULL,
  branches JSONB NOT NULL DEFAULT '[]',   -- OR branches of AND skills (same shape as skill_order_steps.branches)
  text     TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, id),
  FOREIGN KEY (team_id, group_id) REFERENCES rotation_groups(team_id, id) ON DELETE CASCADE
);`;

/* ---------- elements and subcategory names ---------- */
// "Just Guard" was renamed (2026-12-03); older data is accepted and stored under the new name.
const JUST_GUARD_NEW = 'Just Parry/Just Guard';
const renameSub = (sub) => (sub === 'Just Guard' ? JUST_GUARD_NEW : sub);
// optional secondary element: '' when unset, 'none', or the same as the primary
function element2Of(c) {
  const e2 = c.element2 == null ? '' : String(c.element2);
  return !e2 || e2 === 'none' || e2 === String(c.element || 'none') ? '' : e2;
}

/* ---------- tagged description lines of a skill part ---------- */
// line = { id, text, statusId, purposes: ['damage' | 'buff' | 'debuff' | 'heal', ...],
//          seals: [{ seal: 'provide' | 'consume', element: 'fire' | ... | 'any' }, ...] }
// Purposes and seals are separate tags; a line can have either, both, or none.
const PURPOSE_IDS = new Set(['damage', 'buff', 'debuff', 'heal']);
// the short-lived "status" purpose (2026-12-04) was merged into Amplify/Buff/Status (id "buff")
const PURPOSE_ALIAS = { status: 'buff' };
function cleanPurposes(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(String).map((p) => PURPOSE_ALIAS[p] || p).filter((p) => PURPOSE_IDS.has(p)))];
}
function cleanSeals(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && (s.seal === 'provide' || s.seal === 'consume') && s.element)
    .map((s) => ({ seal: s.seal, element: String(s.element) }))
    .filter((s) => { const k = `${s.seal}|${s.element}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
// old combined tags [{ purpose, seal, sealElement }] -> separate purposes + seals
function splitTags(tags) {
  const list = Array.isArray(tags) ? tags : [];
  return {
    purposes: cleanPurposes(list.map((t) => t && t.purpose)),
    seals: cleanSeals(list.filter((t) => t && t.seal && t.seal !== 'none').map((t) => ({ seal: t.seal, element: t.sealElement }))),
  };
}
function cleanLine(l, i) {
  const base = {
    id: String(l.id || `l${i}`),
    text: l.text == null ? '' : String(l.text),
    statusId: l.statusId == null ? '' : String(l.statusId),
  };
  if (l.purposes !== undefined || l.seals !== undefined) return { ...base, purposes: cleanPurposes(l.purposes), seals: cleanSeals(l.seals) };
  return { ...base, ...splitTags(l.tags) }; // older shape
}
// Accepts part.lines (current or older tag shape), or the old { description, effects[] } shape:
//  - the description becomes the first line;
//  - an effect WITH text becomes its own tagged line;
//  - an effect WITHOUT text (and no status) adds its purpose/seal to the description line.
function upgradeLines(part) {
  if (Array.isArray(part.lines)) return part.lines.map(cleanLine);
  const tagOf = (e) => ({ purpose: e.purpose || 'damage', seal: e.seal || 'none', sealElement: e.sealElement || '' });
  const first = { id: `${part.id || 'p'}_d`, text: part.description == null ? '' : String(part.description), statusId: '', tags: [] };
  const lines = [first];
  (Array.isArray(part.effects) ? part.effects : []).forEach((e, i) => {
    const text = e.text == null ? '' : String(e.text);
    if (!text.replace(/<[^>]*>|&nbsp;|\s/g, '') && !e.statusId) first.tags.push(tagOf(e));
    else lines.push({ id: String(e.id || `e${i}`), text, statusId: e.statusId ? String(e.statusId) : '', tags: [tagOf(e)] });
  });
  if (!first.text.replace(/<[^>]*>|&nbsp;|\s/g, '') && !first.tags.length) lines.shift();
  return lines.map(cleanLine);
}

/* ---------- steps (shared by Skill Order and rotation steps) ----------
 * step   = { id, text (optional step note), branches: [branch, ...] }      branches are joined by OR
 * branch = { id, skills: [{ skillId, lineIds }], tags: [...], text }       skills are joined by AND and share the tags
 *          skillId '__kibo' = Kibo Skill; lineIds = specific description lines ([] = whole part) */
const OPTION_TAGS = new Set(['important', 'optional', 'if_available']);
const cleanTags = (tags) => [...new Set((Array.isArray(tags) ? tags : []).map(String).filter((t) => OPTION_TAGS.has(t)))];
const cleanLineIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter((x) => x != null && x !== '').map(String))];
function cleanBranches(branches) {
  return (Array.isArray(branches) ? branches : []).filter((b) => b && typeof b === 'object').map((b, i) => ({
    id: String(b.id || `b${i}`),
    skills: (Array.isArray(b.skills) ? b.skills : []).filter((s) => s && s.skillId)
      .map((s) => ({ skillId: String(s.skillId), lineIds: cleanLineIds(s.lineIds) })),
    tags: cleanTags(b.tags),
    text: b.text == null ? '' : String(b.text),
  }));
}
// older shapes: { options: [{ skillId, tags, lineIds }] } (OR options) or { skillId } (one skill)
function branchesFromOld(step, idPrefix) {
  if (Array.isArray(step.options)) {
    return step.options.filter((o) => o && typeof o === 'object').map((o, k) => ({
      id: `${idPrefix}_b${k}`,
      skills: o.skillId ? [{ skillId: String(o.skillId), lineIds: cleanLineIds(o.lineIds) }] : [],
      tags: cleanTags(o.tags),
      text: '',
    }));
  }
  return step.skillId ? [{ id: `${idPrefix}_b0`, skills: [{ skillId: String(step.skillId), lineIds: [] }], tags: [], text: '' }] : [];
}
function upgradeStep(s, i, prefix) {
  const id = String(s.id || `${prefix}${i}`);
  return {
    id,
    text: s.text == null ? '' : String(s.text), // the step note
    branches: Array.isArray(s.branches) ? cleanBranches(s.branches) : branchesFromOld(s, id),
  };
}
const upgradeSkillOrder = (list) => (Array.isArray(list) ? list : []).map((s, i) => upgradeStep(s, i, 'o'));
// Accepts team.groups, or the old flat team.rotation: consecutive steps on the same character
// become one switch group.
function upgradeGroups(t) {
  if (Array.isArray(t.groups)) {
    return t.groups.map((g, i) => ({
      id: String(g.id || `g${i}`),
      characterId: g.characterId == null ? '' : String(g.characterId),
      note: g.note == null ? '' : String(g.note),
      steps: (Array.isArray(g.steps) ? g.steps : []).map((s, j) => upgradeStep(s, j, `s${i}_`)),
    }));
  }
  const groups = [];
  (Array.isArray(t.rotation) ? t.rotation : []).forEach((r, i) => {
    const ch = r.characterId == null ? '' : String(r.characterId);
    const sid = String(r.id || `r${i}`);
    let g = groups[groups.length - 1];
    if (!g || g.characterId !== ch) { g = { id: `g_${sid}`, characterId: ch, note: '', steps: [] }; groups.push(g); }
    g.steps.push(upgradeStep({ id: sid, skillId: r.skillId, text: r.text }, i, 'r'));
  });
  return groups;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS characters (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  element    TEXT NOT NULL DEFAULT 'none',
  type       TEXT NOT NULL DEFAULT 'Explosion',
  overview   TEXT NOT NULL DEFAULT '',
  position   INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT '',
  archived_at      TEXT,  -- set = archived: hidden from everyone except admins ("Unknown (Archived)" in teams)
  archived_by_name TEXT
);
ALTER TABLE characters ADD COLUMN IF NOT EXISTS archived_at TEXT;
ALTER TABLE characters ADD COLUMN IF NOT EXISTS archived_by_name TEXT;
-- optional secondary element ('' = none)
ALTER TABLE characters ADD COLUMN IF NOT EXISTS element2 TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS statuses (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  id           TEXT NOT NULL,
  name         TEXT NOT NULL DEFAULT '',
  description  TEXT NOT NULL DEFAULT '',
  element      TEXT NOT NULL DEFAULT '',   -- optional element of the status ('' = none)
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, id)
);
ALTER TABLE statuses ADD COLUMN IF NOT EXISTS element TEXT NOT NULL DEFAULT '';
-- One named skill per category per character (e.g. Normal Attack = "Blazing Strikes").
CREATE TABLE IF NOT EXISTS skill_names (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  category     TEXT NOT NULL,
  name         TEXT NOT NULL DEFAULT '',
  element      TEXT NOT NULL DEFAULT '',   -- the skill's element ('' = same as the character's primary element)
  PRIMARY KEY (character_id, category)
);
ALTER TABLE skill_names ADD COLUMN IF NOT EXISTS element TEXT NOT NULL DEFAULT '';
-- The parts of a category's skill, one per subcategory (e.g. Normal Attack › Charge Attack).
-- Parts have no name of their own: they share the category's skill name.
CREATE TABLE IF NOT EXISTS skills (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  id           TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'normal',
  subcategory  TEXT NOT NULL DEFAULT '',
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, id)
);
CREATE TABLE IF NOT EXISTS skill_variables (
  character_id TEXT NOT NULL,
  skill_id     TEXT NOT NULL,
  id           TEXT NOT NULL,
  key          TEXT NOT NULL DEFAULT '',
  label        TEXT NOT NULL DEFAULT '',
  level_values JSONB NOT NULL DEFAULT '[]',   -- one entry per skill level
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, skill_id, id),
  FOREIGN KEY (character_id, skill_id) REFERENCES skills(character_id, id) ON DELETE CASCADE
);
-- A part's description: an ordered list of lines, each with separate purpose tags and seal tags.
-- purposes = ["damage" | "buff" | "debuff" | "heal", ...]
-- seals    = [{ "seal": "provide" | "consume", "element": "fire" | ... | "any" }, ...]
-- status_id set = the line only applies "While <status>". A line with no tags is plain description.
CREATE TABLE IF NOT EXISTS skill_lines (
  character_id TEXT NOT NULL,
  skill_id     TEXT NOT NULL,
  id           TEXT NOT NULL,
  text         TEXT NOT NULL DEFAULT '',
  status_id    TEXT NOT NULL DEFAULT '',
  purposes     JSONB NOT NULL DEFAULT '[]',
  seals        JSONB NOT NULL DEFAULT '[]',
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, skill_id, id),
  FOREIGN KEY (character_id, skill_id) REFERENCES skills(character_id, id) ON DELETE CASCADE
);
-- A Skill Order step: optional note + OR branches; each branch = AND skills sharing tags, plus its own description.
-- branches = [{ "id", "skills": [{ "skillId", "lineIds": [...] }], "tags": ["important" | "optional" | "if_available"], "text" }]
CREATE TABLE IF NOT EXISTS skill_order_steps (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  id           TEXT NOT NULL,
  branches     JSONB NOT NULL DEFAULT '[]',   -- OR branches, each: AND skills + shared tags + description
  text         TEXT NOT NULL DEFAULT '',      -- optional step note (shown above the branches)
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (character_id, id)
);

CREATE TABLE IF NOT EXISTS teams (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL DEFAULT '',
  notes            TEXT NOT NULL DEFAULT '',
  position         INTEGER NOT NULL DEFAULT 0,
  updated_at       TEXT NOT NULL DEFAULT '',
  created_by       INTEGER,     -- user who created it (contributors may only manage their own)
  created_by_name  TEXT,        -- kept even if that account is deleted
  archived_at      TEXT,        -- set = archived (unlisted: hidden from lists, still open by link)
  archived_by      INTEGER,
  archived_by_name TEXT
);
CREATE TABLE IF NOT EXISTS team_members (
  team_id      TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, character_id)
);
-- Rotation: switch groups ("Start with" / "Switch to" a character), each with its own steps.
CREATE TABLE IF NOT EXISTS rotation_groups (
  team_id      TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  id           TEXT NOT NULL,
  character_id TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',     -- why you switch here (optional)
  position     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, id)
);
${ROTATION_STEPS_DDL}

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  username      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'contributor',  -- admin | contributor
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  is_master     BOOLEAN NOT NULL DEFAULT FALSE,       -- fixed owner account
  token_version INTEGER NOT NULL DEFAULT 0,           -- bump to log out every session of this user
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users (lower(username));

CREATE TABLE IF NOT EXISTS submissions (
  id               INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  user_id          INTEGER NOT NULL,
  kind             TEXT NOT NULL,              -- character | team
  entity_id        TEXT NOT NULL,
  entity_name      TEXT NOT NULL DEFAULT '',
  action           TEXT NOT NULL,              -- create | update | delete
  data             JSONB,                      -- proposed version (null for delete)
  base_updated_at  TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected | withdrawn
  note             TEXT NOT NULL DEFAULT '',
  archived_at      TEXT,                       -- a not-yet-approved team archived by its owner
  archived_by      INTEGER,
  archived_by_name TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  reviewed_by      INTEGER,
  reviewed_at      TEXT
);
CREATE INDEX IF NOT EXISTS submissions_status ON submissions (status);
CREATE INDEX IF NOT EXISTS submissions_owner ON submissions (user_id, kind, entity_id, status);
`;

const str = (v, d = '') => (v == null ? d : String(v));
const arr = (v) => (Array.isArray(v) ? v : []);
const now = () => new Date().toISOString();
const num = (v) => (v == null ? null : Number(v));

/* ================= connection ================= */
let pool = null;
function getPool() {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not set (see .env.example)');
  pool = new Pool({ connectionString, max: process.env.VERCEL ? 3 : 10, idleTimeoutMillis: 10000 });
  pool.on('error', (e) => console.error('PostgreSQL pool error:', e.message));
  return pool;
}
const q = (sql, params = []) => getPool().query(sql, params);

// Run fn(run) inside one transaction on one connection.
async function tx(fn) {
  const c = await getPool().connect();
  try {
    await c.query('BEGIN');
    const r = await fn((sql, params = []) => c.query(sql, params));
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// Multi-row INSERT (one round trip per table instead of one per row).
async function insertRows(run, table, cols, rows) {
  if (!rows.length) return;
  const per = Math.floor(60000 / cols.length);
  for (let i = 0; i < rows.length; i += per) {
    const params = [];
    const values = rows.slice(i, i + per).map((r) => '(' + r.map((v) => { params.push(v); return '$' + params.length; }).join(', ') + ')');
    await run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${values.join(', ')}`, params);
  }
}

/* ================= init / bootstrap ================= */
const LOCK_ID = 7_274_001; // advisory lock so concurrent serverless cold starts don't race
let ready = null;

async function initSchema(client) {
  const c = client || getPool();
  await c.query(SCHEMA);
  await convertSkillNames(c);
  await convertSteps(c);
  await convertLines(c);
  await convertLineTags(c);
  await convertBranches(c);
  // 2026-12-03: Star Flash "Just Guard" was renamed to "Just Parry/Just Guard"
  await c.query("UPDATE skills SET subcategory = $1 WHERE category = 'flash' AND subcategory = 'Just Guard'", [JUST_GUARD_NEW]);
  await mergeStatusPurpose(c);
}

// One-time upgrade (2026-12-04): the "Status" purpose tag was merged into Amplify/Buff/Status. Lines that
// still have it get "buff" in its place (once, if they already had it). Safe to re-run.
async function mergeStatusPurpose(c) {
  const rows = (await c.query("SELECT character_id, skill_id, id, purposes FROM skill_lines WHERE purposes ? 'status'")).rows;
  if (!rows.length) return;
  await tx(async (run) => {
    for (const r of rows) {
      await run('UPDATE skill_lines SET purposes = $4 WHERE character_id = $1 AND skill_id = $2 AND id = $3',
        [r.character_id, r.skill_id, r.id, JSON.stringify(cleanPurposes(r.purposes))]);
    }
  });
  console.log(`Merged the Status purpose into Amplify/Buff/Status on ${rows.length} line(s)`);
}

// One-time upgrade (2026-12-01): a line's combined tags [{ purpose, seal, sealElement }] become
// separate purpose tags and seal tags (two columns).
async function convertLineTags(c) {
  if (!(await hasColumn(c, 'skill_lines', 'tags'))) return;
  const rows = (await c.query('SELECT character_id, skill_id, id, tags FROM skill_lines')).rows;
  await tx(async (run) => {
    await run("ALTER TABLE skill_lines ADD COLUMN IF NOT EXISTS purposes JSONB NOT NULL DEFAULT '[]'");
    await run("ALTER TABLE skill_lines ADD COLUMN IF NOT EXISTS seals JSONB NOT NULL DEFAULT '[]'");
    for (const r of rows) {
      const { purposes, seals } = splitTags(r.tags);
      await run('UPDATE skill_lines SET purposes = $4, seals = $5 WHERE character_id = $1 AND skill_id = $2 AND id = $3',
        [r.character_id, r.skill_id, r.id, JSON.stringify(purposes), JSON.stringify(seals)]);
    }
    await run('ALTER TABLE skill_lines DROP COLUMN tags');
  });
  console.log('Split line tags into separate purpose and seal tags');
}

// One-time upgrade (2026-12-01): step "options" (OR options) become "branches". Each old option becomes
// a branch with that one skill, its tags and chosen lines, and an empty description. The step's
// existing text stays as the step note.
async function convertBranches(c) {
  for (const table of ['skill_order_steps', 'rotation_steps']) {
    if (!(await hasColumn(c, table, 'options'))) continue;
    const keyCols = table === 'skill_order_steps' ? ['character_id', 'id'] : ['team_id', 'id'];
    const rows = (await c.query(`SELECT ${keyCols.join(', ')}, options FROM ${table}`)).rows;
    await tx(async (run) => {
      await run(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS branches JSONB NOT NULL DEFAULT '[]'`);
      for (const r of rows) {
        const branches = branchesFromOld({ options: r.options }, r.id);
        await run(`UPDATE ${table} SET branches = $3 WHERE ${keyCols[0]} = $1 AND id = $2`, [r[keyCols[0]], r.id, JSON.stringify(branches)]);
      }
      await run(`ALTER TABLE ${table} DROP COLUMN options`);
    });
    console.log(`Converted ${table} options into OR branches`);
  }
}

// One-time upgrade (2026-12-01): a part's Description + separate Effects list become ONE list of
// tagged description lines (see upgradeLines).
async function convertLines(c) {
  const hasEffects = (await c.query("SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'skill_effects'")).rowCount > 0;
  const hasDesc = await hasColumn(c, 'skills', 'description');
  if (!hasEffects && !hasDesc) return;
  const parts = hasDesc ? (await c.query('SELECT character_id, id, description FROM skills')).rows : [];
  const effects = hasEffects ? (await c.query('SELECT * FROM skill_effects ORDER BY character_id, skill_id, position')).rows : [];
  const lines = [];
  for (const p of parts) {
    const own = effects.filter((e) => e.character_id === p.character_id && e.skill_id === p.id)
      .map((e) => ({ id: e.id, purpose: e.purpose, seal: e.seal, sealElement: e.seal_element, statusId: e.status_id, text: e.text }));
    upgradeLines({ id: p.id, description: p.description, effects: own })
      .forEach((l, i) => lines.push([p.character_id, p.id, l.id, l.text, l.statusId, JSON.stringify(l.purposes), JSON.stringify(l.seals), i]));
  }
  await tx(async (run) => {
    await run('DELETE FROM skill_lines');
    await insertRows(run, 'skill_lines', ['character_id', 'skill_id', 'id', 'text', 'status_id', 'purposes', 'seals', 'position'], lines);
    if (hasEffects) await run('DROP TABLE skill_effects');
    if (hasDesc) await run('ALTER TABLE skills DROP COLUMN description');
  });
  console.log('Converted descriptions and effects into tagged description lines');
}

const hasColumn = async (c, table, column) => (await c.query(
  'SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2', [table, column])).rowCount > 0;

// One-time upgrade (2026-11-30):
//  - Skill Order steps: a single skill_id becomes options [{ skillId, tags: [] }] (OR + tags).
//  - Rotation: flat steps each with a character become switch groups; consecutive steps on the
//    same character share one group, and each step's skill becomes its first option.
async function convertSteps(c) {
  if (await hasColumn(c, 'skill_order_steps', 'skill_id')) {
    await tx(async (run) => {
      await run("ALTER TABLE skill_order_steps ADD COLUMN IF NOT EXISTS options JSONB NOT NULL DEFAULT '[]'");
      await run(`UPDATE skill_order_steps SET options = CASE WHEN skill_id <> ''
        THEN jsonb_build_array(jsonb_build_object('skillId', skill_id, 'tags', '[]'::jsonb)) ELSE '[]'::jsonb END`);
      await run('ALTER TABLE skill_order_steps DROP COLUMN skill_id');
    });
    console.log('Converted Skill Order steps to options with tags');
  }
  if (await hasColumn(c, 'rotation_steps', 'skill_id')) {
    const old = (await c.query('SELECT team_id, id, character_id, skill_id, text FROM rotation_steps ORDER BY team_id, position')).rows;
    const byTeam = new Map();
    for (const r of old) {
      if (!byTeam.has(r.team_id)) byTeam.set(r.team_id, []);
      byTeam.get(r.team_id).push({ id: r.id, characterId: r.character_id, skillId: r.skill_id, text: r.text });
    }
    await tx(async (run) => {
      await run('DROP TABLE rotation_steps');
      await run(ROTATION_STEPS_DDL);
      for (const [teamId, rotation] of byTeam) await writeGroups(run, teamId, upgradeGroups({ rotation }));
    });
    console.log('Converted rotations to switch groups');
  }
}

// One-time upgrade (2026-11-30): skills used to have their own name. Now each category has ONE name,
// shared by its parts. Keep the name of the first part of each category; drop the per-part names.
async function convertSkillNames(c) {
  const hasOld = (await c.query(
    "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'skills' AND column_name = 'name'")).rowCount > 0;
  if (!hasOld) return;
  await tx(async (run) => {
    await run(`INSERT INTO skill_names (character_id, category, name)
      SELECT DISTINCT ON (character_id, category) character_id, category, name
      FROM skills ORDER BY character_id, category, position
      ON CONFLICT (character_id, category) DO NOTHING`);
    await run('ALTER TABLE skills DROP COLUMN name');
  });
  console.log('Converted skills to one name per category');
}

function init() {
  ready ??= (async () => {
    const c = await getPool().connect();
    try {
      await c.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
      await initSchema(c);
      const initialized = (await c.query("SELECT 1 FROM meta WHERE key = 'initialized'")).rowCount > 0;
      if (!initialized) {
        await writeAll(require('../seed')());
        await markInitialized();
        console.log('Created the tables and added the sample data');
      }
      await bootstrapAdmin();
    } finally {
      await c.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
      c.release();
    }
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

async function markInitialized() {
  await q("INSERT INTO meta (key, value) VALUES ('initialized', $1) ON CONFLICT (key) DO NOTHING", [now()]);
}

async function bootstrapAdmin() {
  const admins = Number((await q("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")).rows[0].n);
  if (admins === 0) {
    const { ADMIN_USERNAME: u, ADMIN_PASSWORD: p } = process.env;
    if (!u || !p) {
      console.warn('No admin account exists. Set ADMIN_USERNAME and ADMIN_PASSWORD to create one.');
      return;
    }
    const { hashPassword } = require('./auth');
    await createUser({ username: u, passwordHash: hashPassword(p), role: 'admin', isMaster: true });
    console.log(`Created master admin "${u}" from ADMIN_USERNAME / ADMIN_PASSWORD`);
    return;
  }
  const hasMaster = (await q('SELECT 1 FROM users WHERE is_master')).rowCount > 0;
  if (!hasMaster) {
    const byName = process.env.ADMIN_USERNAME
      ? (await q("SELECT id FROM users WHERE lower(username) = lower($1) AND role = 'admin'", [process.env.ADMIN_USERNAME])).rows[0]
      : null;
    const target = byName || (await q("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")).rows[0];
    await q('UPDATE users SET is_master = TRUE, active = TRUE WHERE id = $1', [target.id]);
    console.log('Marked the master admin account');
  }
}

/* ================= characters ================= */
async function writeCharacterChildren(run, c) {
  const cid = str(c.id);
  await run('DELETE FROM statuses WHERE character_id = $1', [cid]);
  await run('DELETE FROM skills WHERE character_id = $1', [cid]); // cascades to variables & effects
  await run('DELETE FROM skill_names WHERE character_id = $1', [cid]);
  await run('DELETE FROM skill_order_steps WHERE character_id = $1', [cid]);
  const skills = arr(c.skills);
  await insertRows(run, 'statuses', ['character_id', 'id', 'name', 'description', 'element', 'position'],
    arr(c.statuses).map((s, i) => [cid, str(s.id), str(s.name), str(s.description), s.element && s.element !== 'none' ? String(s.element) : '', i]));
  const names = c.skillNames && typeof c.skillNames === 'object' ? c.skillNames : {};
  const els = c.skillElements && typeof c.skillElements === 'object' ? c.skillElements : {};
  const cats = [...new Set([...Object.keys(names), ...Object.keys(els)])].filter(Boolean);
  await insertRows(run, 'skill_names', ['character_id', 'category', 'name', 'element'],
    cats.map((cat) => [cid, String(cat), str(names[cat]), str(els[cat])]));
  await insertRows(run, 'skills', ['character_id', 'id', 'category', 'subcategory', 'position'],
    skills.map((s, i) => [cid, str(s.id), str(s.category, 'normal'), renameSub(str(s.subcategory)), i]));
  await insertRows(run, 'skill_variables', ['character_id', 'skill_id', 'id', 'key', 'label', 'level_values', 'position'],
    skills.flatMap((s) => arr(s.variables).map((v, i) => [cid, str(s.id), str(v.id || `v${i}`), str(v.key), str(v.label), JSON.stringify(arr(v.values).map((x) => str(x))), i])));
  await insertRows(run, 'skill_lines', ['character_id', 'skill_id', 'id', 'text', 'status_id', 'purposes', 'seals', 'position'],
    skills.flatMap((s) => upgradeLines(s).map((l, i) => [cid, str(s.id), l.id, l.text, l.statusId, JSON.stringify(l.purposes), JSON.stringify(l.seals), i])));
  await insertRows(run, 'skill_order_steps', ['character_id', 'id', 'branches', 'text', 'position'],
    upgradeSkillOrder(c.skillOrder).map((o, i) => [cid, o.id, JSON.stringify(o.branches), o.text, i]));
}

async function saveCharacter(c) {
  validateCharacter(c);
  const ts = now();
  await tx(async (run) => {
    await run(`INSERT INTO characters (id, name, element, element2, type, overview, position, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, (SELECT COALESCE(MAX(position) + 1, 0) FROM characters), $7)
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, element = EXCLUDED.element, element2 = EXCLUDED.element2, type = EXCLUDED.type,
        overview = EXCLUDED.overview, updated_at = EXCLUDED.updated_at`,
    [str(c.id), str(c.name), str(c.element, 'none'), element2Of(c), str(c.type, 'Explosion'), str(c.overview), ts]);
    await writeCharacterChildren(run, c);
  });
  return ts;
}

// Archive / restore a character (admins only; enforced in the API).
async function archiveCharacter(id, userName) {
  await q('UPDATE characters SET archived_at = $2, archived_by_name = $3 WHERE id = $1', [id, now(), userName]);
}
async function restoreCharacter(id) {
  await q('UPDATE characters SET archived_at = NULL, archived_by_name = NULL WHERE id = $1', [id]);
}

async function deleteCharacter(id) {
  await tx(async (run) => {
    await run('DELETE FROM rotation_groups WHERE character_id = $1', [id]); // its switch groups (and their steps)
    await run('DELETE FROM characters WHERE id = $1', [id]); // cascades to its kit and team memberships
  });
}

/* ================= teams ================= */
async function writeTeamChildren(run, t) {
  const tid = str(t.id);
  await run('DELETE FROM team_members WHERE team_id = $1', [tid]);
  const wanted = [...new Set(arr(t.members).map(String))];
  const existing = new Set((await run('SELECT id FROM characters WHERE id = ANY($1)', [wanted])).rows.map((r) => r.id));
  await insertRows(run, 'team_members', ['team_id', 'character_id', 'position'],
    wanted.filter((m) => existing.has(m)).map((m, i) => [tid, m, i]));
  await writeGroups(run, tid, upgradeGroups(t));
}

// Replace a team's rotation: switch groups and the steps inside them.
async function writeGroups(run, teamId, groups) {
  await run('DELETE FROM rotation_groups WHERE team_id = $1', [teamId]); // cascades to steps
  await insertRows(run, 'rotation_groups', ['team_id', 'id', 'character_id', 'note', 'position'],
    groups.map((g, i) => [teamId, g.id, g.characterId, g.note, i]));
  await insertRows(run, 'rotation_steps', ['team_id', 'group_id', 'id', 'branches', 'text', 'position'],
    groups.flatMap((g) => g.steps.map((s, j) => [teamId, g.id, s.id, JSON.stringify(s.branches), s.text, j])));
}

// The owner is only set when the team is new; an existing team keeps its creator and archive state.
async function saveTeam(t, ownerId = null, ownerName = null) {
  validateTeam(t);
  const ts = now();
  await tx(async (run) => {
    await run(`INSERT INTO teams (id, name, notes, position, updated_at, created_by, created_by_name)
      VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position) + 1, 0) FROM teams), $4, $5, $6)
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, notes = EXCLUDED.notes, updated_at = EXCLUDED.updated_at`,
    [str(t.id), str(t.name), str(t.notes), ts, ownerId, ownerName]);
    await writeTeamChildren(run, t);
  });
  return ts;
}
async function deleteTeam(id) {
  await q('DELETE FROM teams WHERE id = $1', [id]); // cascades to members and rotation
}
async function archiveTeam(id, userId, userName) {
  await q('UPDATE teams SET archived_at = $2, archived_by = $3, archived_by_name = $4 WHERE id = $1', [id, now(), userId, userName]);
}
async function restoreTeam(id) {
  await q('UPDATE teams SET archived_at = NULL, archived_by = NULL, archived_by_name = NULL WHERE id = $1', [id]);
}

async function entityInfo(kind, id) {
  const sql = kind === 'team'
    ? 'SELECT name, updated_at, created_by, archived_at FROM teams WHERE id = $1'
    : 'SELECT name, updated_at, NULL AS created_by, archived_at FROM characters WHERE id = $1';
  const row = (await q(sql, [id])).rows[0];
  return row ? { name: row.name, updatedAt: row.updated_at, createdBy: num(row.created_by), archived: !!row.archived_at } : null;
}

// Replace all characters and teams (used to add the sample data on first run).
async function writeAll(doc) {
  if (!doc || !Array.isArray(doc.characters) || !Array.isArray(doc.teams)) throw new ValidationError('Data must have "characters" and "teams" arrays');
  doc.characters.forEach(validateCharacter);
  doc.teams.forEach(validateTeam);
  const ts = now();
  await tx(async (run) => {
    await run('DELETE FROM teams');
    await run('DELETE FROM characters');
    for (const [i, c] of doc.characters.entries()) {
      await run('INSERT INTO characters (id, name, element, element2, type, overview, position, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [str(c.id), str(c.name), str(c.element, 'none'), element2Of(c), str(c.type, 'Explosion'), str(c.overview), i, ts]);
      await writeCharacterChildren(run, c);
    }
    for (const [i, t] of doc.teams.entries()) {
      await run('INSERT INTO teams (id, name, notes, position, updated_at, created_by_name) VALUES ($1, $2, $3, $4, $5, $6)',
        [str(t.id), str(t.name), str(t.notes), i, ts, t.createdByName ? String(t.createdByName) : null]);
      await writeTeamChildren(run, t);
    }
  });
}

async function readAll() {
  const [chars, statuses, skills, vars, effects, order, teams, members, rot, names, rgroups] = (await Promise.all([
    q('SELECT * FROM characters ORDER BY position, id'),
    q('SELECT * FROM statuses ORDER BY character_id, position'),
    q('SELECT * FROM skills ORDER BY character_id, position'),
    q('SELECT * FROM skill_variables ORDER BY character_id, skill_id, position'),
    q('SELECT * FROM skill_lines ORDER BY character_id, skill_id, position'),
    q('SELECT * FROM skill_order_steps ORDER BY character_id, position'),
    q(`SELECT t.*, u.username AS owner_name, u.role AS owner_role
       FROM teams t LEFT JOIN users u ON u.id = t.created_by ORDER BY t.position, t.id`),
    q('SELECT * FROM team_members ORDER BY team_id, position'),
    q('SELECT * FROM rotation_steps ORDER BY team_id, group_id, position'),
    q('SELECT * FROM skill_names'),
    q('SELECT * FROM rotation_groups ORDER BY team_id, position'),
  ])).map((r) => r.rows);
  const group = (rows, keyFn) => {
    const m = new Map();
    for (const r of rows) { const k = keyFn(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
  };
  const gName = group(names, (r) => r.character_id);
  const gSt = group(statuses, (r) => r.character_id);
  const gSk = group(skills, (r) => r.character_id);
  const gVar = group(vars, (r) => r.character_id + '\u0000' + r.skill_id);
  const gEf = group(effects, (r) => r.character_id + '\u0000' + r.skill_id);
  const gOrd = group(order, (r) => r.character_id);
  const gMem = group(members, (r) => r.team_id);
  const gRot = group(rot, (r) => r.team_id + '\u0000' + r.group_id);
  const gGrp = group(rgroups, (r) => r.team_id);
  return {
    version: 1,
    characters: chars.map((c) => ({
      id: c.id, name: c.name, element: c.element, element2: c.element2 || '', type: c.type, overview: c.overview, updatedAt: c.updated_at,
      archived: !!c.archived_at, archivedAt: c.archived_at || null, archivedByName: c.archived_by_name || null,
      statuses: (gSt.get(c.id) || []).map((s) => ({ id: s.id, name: s.name, description: s.description, element: s.element || '' })),
      skillNames: Object.fromEntries((gName.get(c.id) || []).filter((n) => n.name).map((n) => [n.category, n.name])),
      // the element of each category's skill ('' / missing = same as the character's primary element)
      skillElements: Object.fromEntries((gName.get(c.id) || []).filter((n) => n.element).map((n) => [n.category, n.element])),
      // parts of each category's skill (one per subcategory); the name comes from skillNames
      skills: (gSk.get(c.id) || []).map((s) => {
        const k = c.id + '\u0000' + s.id;
        return {
          id: s.id, category: s.category, subcategory: s.subcategory,
          variables: (gVar.get(k) || []).map((v) => ({ id: v.id, key: v.key, label: v.label, values: arr(v.level_values) })),
          // the description: tagged lines (purposes / seals / "While status")
          lines: (gEf.get(k) || []).map((l) => ({ id: l.id, text: l.text, statusId: l.status_id, purposes: cleanPurposes(l.purposes), seals: cleanSeals(l.seals) })),
        };
      }),
      skillOrder: (gOrd.get(c.id) || []).map((o) => ({ id: o.id, text: o.text, branches: cleanBranches(o.branches) })),
    })),
    teams: teams.map((t) => ({
      id: t.id, name: t.name, notes: t.notes, updatedAt: t.updated_at,
      createdBy: num(t.created_by),
      ownerName: t.owner_name || t.created_by_name || null, // falls back to the saved name if the account was deleted
      ownerRole: t.owner_role || null,                      // null = account deleted (or sample owner)
      archived: !!t.archived_at,
      archivedAt: t.archived_at || null,
      archivedByName: t.archived_by_name || null,
      members: (gMem.get(t.id) || []).map((m) => m.character_id),
      // rotation: switch groups ("Start with" / "Switch to" a character), each with its own steps
      groups: (gGrp.get(t.id) || []).map((g) => ({
        id: g.id, characterId: g.character_id, note: g.note,
        steps: (gRot.get(t.id + '\u0000' + g.id) || []).map((s) => ({ id: s.id, text: s.text, branches: cleanBranches(s.branches) })),
      })),
    })),
  };
}

/* ================= users ================= */
const USER_COLS = 'id, username, role, active, is_master, token_version, created_at, last_login_at';
const userOut = (u) => (u ? { ...u, id: Number(u.id), token_version: Number(u.token_version) } : null);

async function getUserById(id) {
  return userOut((await q(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [id])).rows[0]);
}
async function getUserForLogin(username) {
  return userOut((await q('SELECT * FROM users WHERE lower(username) = lower($1)', [username])).rows[0]);
}
async function listUsers() {
  return (await q(`SELECT ${USER_COLS} FROM users ORDER BY is_master DESC, role, lower(username)`)).rows.map(userOut);
}
async function createUser({ username, passwordHash, role, isMaster = false }) {
  const r = await q('INSERT INTO users (username, password_hash, role, is_master, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [username, passwordHash, role, !!isMaster, now()]);
  return Number(r.rows[0].id);
}
async function updateUser(id, { passwordHash, role, active }) {
  await tx(async (run) => {
    if (passwordHash) await run('UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2', [passwordHash, id]);
    if (role) await run('UPDATE users SET role = $1 WHERE id = $2', [role, id]);
    if (active != null) await run('UPDATE users SET active = $1, token_version = token_version + 1 WHERE id = $2', [!!active, id]);
  });
}
async function deleteUser(id) {
  await tx(async (run) => {
    await run("UPDATE submissions SET status = 'withdrawn' WHERE user_id = $1 AND status = 'pending'", [id]);
    await run('DELETE FROM users WHERE id = $1', [id]);
  });
}
async function countActiveAdmins() {
  return Number((await q("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active")).rows[0].n);
}
async function touchLogin(id) {
  await q('UPDATE users SET last_login_at = $1 WHERE id = $2', [now(), id]);
}

/* ================= submissions ================= */
const SUB_SELECT = `SELECT s.*, u.username AS username, r.username AS reviewer
  FROM submissions s LEFT JOIN users u ON u.id = s.user_id LEFT JOIN users r ON r.id = s.reviewed_by`;
const subOut = (s) => ({ ...s, id: Number(s.id), user_id: Number(s.user_id), reviewed_by: num(s.reviewed_by), archived_by: num(s.archived_by) });

// One open submission per contributor per entity: later edits update it in place.
async function upsertSubmission({ userId, kind, entityId, entityName, action, data, baseUpdatedAt }) {
  const existing = (await q("SELECT id, action FROM submissions WHERE user_id = $1 AND kind = $2 AND entity_id = $3 AND status = 'pending'",
    [userId, kind, entityId])).rows[0];
  const ts = now();
  const json = data ? JSON.stringify(data) : null;
  if (existing) {
    const act = existing.action === 'create' && action === 'update' ? 'create' : action; // a new entity stays a "create"
    if (existing.action === 'create' && action === 'delete') {
      await q("UPDATE submissions SET status = 'withdrawn', updated_at = $1 WHERE id = $2", [ts, existing.id]);
      return { id: Number(existing.id), withdrawn: true };
    }
    await q('UPDATE submissions SET action = $1, data = $2, entity_name = $3, updated_at = $4 WHERE id = $5', [act, json, entityName, ts, existing.id]);
    return { id: Number(existing.id) };
  }
  const r = await q(`INSERT INTO submissions (user_id, kind, entity_id, entity_name, action, data, base_updated_at, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
  [userId, kind, entityId, entityName, action, json, baseUpdatedAt || '', ts, ts]);
  return { id: Number(r.rows[0].id) };
}
async function listSubmissions({ userId, status, limit = 200 } = {}) {
  const where = [], args = [];
  if (userId != null) { args.push(userId); where.push(`s.user_id = $${args.length}`); }
  if (status) { args.push(status); where.push(`s.status = $${args.length}`); }
  args.push(limit);
  const sql = `${SUB_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY (s.status = 'pending') DESC, s.updated_at DESC LIMIT $${args.length}`;
  return (await q(sql, args)).rows.map(subOut);
}
async function getSubmission(id) {
  const r = (await q(`${SUB_SELECT} WHERE s.id = $1`, [id])).rows[0];
  return r ? subOut(r) : null;
}
async function getOwnPending(userId, kind, entityId) {
  const r = (await q("SELECT * FROM submissions WHERE user_id = $1 AND kind = $2 AND entity_id = $3 AND status = 'pending'", [userId, kind, entityId])).rows[0];
  return r ? subOut(r) : null;
}
async function setSubmissionArchived(id, archived, userId, userName) {
  await q('UPDATE submissions SET archived_at = $2, archived_by = $3, archived_by_name = $4, updated_at = $5 WHERE id = $1',
    [id, archived ? now() : null, archived ? userId : null, archived ? userName : null, now()]);
}
async function hasOtherPending(kind, entityId, userId) {
  return (await q("SELECT 1 FROM submissions WHERE kind = $1 AND entity_id = $2 AND status = 'pending' AND user_id <> $3 LIMIT 1",
    [kind, entityId, userId])).rowCount > 0;
}
async function withdrawPendingFor(kind, entityId) {
  await q("UPDATE submissions SET status = 'withdrawn', updated_at = $3 WHERE kind = $1 AND entity_id = $2 AND status = 'pending'", [kind, entityId, now()]);
}
async function countPending() {
  return Number((await q("SELECT COUNT(*) AS n FROM submissions WHERE status = 'pending'")).rows[0].n);
}
async function reviewSubmission(id, status, reviewerId, note = '') {
  await q('UPDATE submissions SET status = $1, note = $2, reviewed_by = $3, reviewed_at = $4, updated_at = $4 WHERE id = $5',
    [status, note, reviewerId, now(), id]);
}
async function withdrawSubmission(id) {
  await q("UPDATE submissions SET status = 'withdrawn', updated_at = $1 WHERE id = $2 AND status = 'pending'", [now(), id]);
}

/* ================= validation ================= */
class ValidationError extends Error {}
function uniqueIds(list, what, owner) {
  const seen = new Set();
  for (const x of arr(list)) {
    if (!x || !x.id) throw new ValidationError(`A ${what} of "${owner}" has no id`);
    if (seen.has(x.id)) throw new ValidationError(`Duplicate ${what} id "${x.id}" in "${owner}"`);
    seen.add(x.id);
  }
}
function validateCharacter(c) {
  if (!c || typeof c !== 'object' || !c.id) throw new ValidationError('Character needs an id');
  uniqueIds(c.skills, 'skill part', c.name);
  uniqueIds(c.statuses, 'status', c.name);
  // each subcategory (or a category without subcategories) appears at most once
  const parts = new Set();
  for (const s of arr(c.skills)) {
    const key = `${s.category}|${renameSub(s.subcategory || '')}`;
    if (parts.has(key)) throw new ValidationError(`"${c.name}" has more than one ${s.subcategory || s.category} part`);
    parts.add(key);
    uniqueIds(s.variables, 'variable', `${s.category} ${s.subcategory || ''}`.trim());
    uniqueIds(upgradeLines(s), 'description line', `${s.category} ${s.subcategory || ''}`.trim());
  }
}
function validateTeam(t) {
  if (!t || typeof t !== 'object' || !t.id) throw new ValidationError('Team needs an id');
  const groups = upgradeGroups(t);
  uniqueIds(groups, 'switch group', t.name);
  uniqueIds(groups.flatMap((g) => g.steps), 'rotation step', t.name);
}

async function close() {
  if (pool) { await pool.end(); pool = null; ready = null; }
}

module.exports = {
  init, initSchema, getPool, tx, close, readAll, writeAll,
  saveCharacter, deleteCharacter, archiveCharacter, restoreCharacter, saveTeam, deleteTeam, archiveTeam, restoreTeam, entityInfo,
  getUserById, getUserForLogin, listUsers, createUser, updateUser, deleteUser, countActiveAdmins, touchLogin,
  upsertSubmission, listSubmissions, getSubmission, getOwnPending, setSubmissionArchived, hasOtherPending,
  withdrawPendingFor, countPending, reviewSubmission, withdrawSubmission,
  ValidationError,
};
