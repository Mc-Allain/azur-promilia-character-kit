// Login (reached only by typing #/login), admin review queue, user management, contributor submissions.
import { h, field, selectEl, elBadge, openModal } from './util.js';
import { store, api, load, getChar, getTeam, skillTitle, normalizeTeam, lineLabel } from './store.js';
import { skillCard } from './cards.js';
import { renderRich, isEmptyHtml } from './richtext.js';
import { elOf, CATEGORIES, KIBO_SKILL_ID } from './constants.js';

const when = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

/* ================= login ================= */
export function viewLogin({ app, card }) {
  if (store.user) {
    app.append(card('Already logged in', h('p', {}, `You are logged in as ${store.user.username}. `, h('a', { href: '#/characters' }, 'Go to characters →'))));
    return;
  }
  const user = h('input', { autocomplete: 'username', required: true });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const msg = h('p', { class: 'form-error' });
  const btn = h('button', { type: 'submit', class: 'btn primary' }, 'Log in');
  const form = h('form', {
    class: 'card login-card',
    onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      msg.textContent = '';
      try {
        await api('POST', '/api/login', { username: user.value.trim(), password: pass.value });
        await load();
        location.hash = '#/characters';
      } catch (err) {
        msg.textContent = err.message;
        pass.value = '';
        pass.focus();
      } finally {
        btn.disabled = false;
      }
    },
  },
  h('h2', {}, 'Log in'),
  h('p', { class: 'hint' }, 'For editors only. Accounts are created by the admin.'),
  field('Username', user), field('Password', pass), msg, btn);
  app.append(form);
  user.focus();
}

/* ================= change summaries ================= */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function listDiff(label, cur = [], next = [], name = (x) => x.name || x.id) {
  const out = [];
  const byId = (l) => new Map(l.map((x) => [x.id, x]));
  const a = byId(cur), b = byId(next);
  for (const [id, x] of b) {
    if (!a.has(id)) out.push(['add', `${label} added: ${name(x)}`]);
    else if (!same(a.get(id), x)) out.push(['mod', `${label} changed: ${name(x)}`]);
  }
  for (const [id, x] of a) if (!b.has(id)) out.push(['del', `${label} removed: ${name(x)}`]);
  const order = (l) => l.map((x) => x.id).filter((id) => a.has(id) && b.has(id)).join();
  if (!out.length && order(cur) !== order(next)) out.push(['mod', `${label} order changed`]);
  return out;
}
function summarize(kind, cur, next) {
  if (!next) return [['del', `Delete this ${kind}`]];
  if (!cur) return [['add', `New ${kind}`]];
  const out = [];
  const fld = (k, label) => { if (!same(cur[k] ?? '', next[k] ?? '')) out.push(['mod', `${label} changed`]); };
  if (kind === 'character') {
    if (cur.name !== next.name) out.push(['mod', `Name: “${cur.name}” → “${next.name}”`]);
    if (cur.element !== next.element) out.push(['mod', `Element: ${elOf(cur.element).name} → ${elOf(next.element).name}`]);
    if (cur.type !== next.type) out.push(['mod', `Type: ${cur.type} → ${next.type}`]);
    fld('overview', 'Overview');
    out.push(...listDiff('Status', cur.statuses, next.statuses));
    for (const cat of CATEGORIES) {
      const a = cur.skillNames?.[cat.id] || '', b = next.skillNames?.[cat.id] || '';
      if (a !== b) out.push(['mod', `${cat.name} skill name: “${a || '—'}” → “${b || '—'}”`]);
    }
    out.push(...listDiff('Skill part', cur.skills, next.skills, (x) => skillTitle(next, x)));
    if (!same(cur.skillOrder, next.skillOrder)) out.push(['mod', 'Skill order changed']);
  } else {
    if (cur.name !== next.name) out.push(['mod', `Name: “${cur.name}” → “${next.name}”`]);
    fld('notes', 'Notes');
    const nm = (id) => getChar(id)?.name || id;
    next.members.filter((m) => !cur.members.includes(m)).forEach((m) => out.push(['add', `Member added: ${nm(m)}`]));
    cur.members.filter((m) => !next.members.includes(m)).forEach((m) => out.push(['del', `Member removed: ${nm(m)}`]));
    const a = normalizeTeam(JSON.parse(JSON.stringify(cur))).groups;
    const b = normalizeTeam(JSON.parse(JSON.stringify(next))).groups;
    if (a.length !== b.length) out.push(['mod', `Rotation: ${a.length} → ${b.length} switch groups`]);
    else if (!same(a, b)) out.push(['mod', 'Rotation changed']);
  }
  return out.length ? out : [['mod', 'No visible changes']];
}

function preview(kind, cur, next) {
  if (!next) return null;
  if (kind === 'character') {
    const changed = next.skills.filter((s) => !same(s, cur?.skills.find((x) => x.id === s.id)));
    return h('div', { class: 'preview' },
      h('div', { class: 'badges' }, elBadge(next.element), h('span', { class: 'badge' }, next.type)),
      !isEmptyHtml(next.overview) && !same(cur?.overview, next.overview) ? h('div', {}, h('div', { class: 'kicker' }, 'Overview'), renderRich(next.overview, { charId: next.id })) : null,
      changed.length ? h('div', {}, h('div', { class: 'kicker' }, 'New / changed skill parts'), h('div', { class: 'skill-grid' }, changed.map((s) => skillCard(next, s.category, [s], { compact: true })))) : null);
  }
  return h('div', { class: 'preview' },
    h('div', { class: 'kicker' }, 'Proposed rotation'),
    h('ol', {}, normalizeTeam(JSON.parse(JSON.stringify(next))).groups.map((g, gi) =>
      h('li', {}, h('strong', {}, `${gi ? 'Switch to' : 'Start with'} ${getChar(g.characterId)?.name || '—'}`),
        h('ol', {}, g.steps.map((s) => {
          const ch = getChar(g.characterId);
          const name = (x) => {
            const sk = ch?.skills.find((p) => p.id === x.skillId);
            const lines = sk && x.lineIds?.length ? lineLabel(sk, x.lineIds) : '';
            return x.skillId === KIBO_SKILL_ID ? '🐾 Kibo Skill' : sk ? skillTitle(ch, sk) + (lines ? ` › ${lines}` : '') : x.skillId;
          };
          // "A AND B [IMPORTANT] OR C"
          const summary = s.branches.map((b) => b.skills.map(name).join(' AND ') + (b.tags.length ? ` [${b.tags.join(', ').toUpperCase().replace(/_/g, ' ')}]` : ''))
            .filter(Boolean).join(' OR ');
          return h('li', {}, summary || '—', s.text ? [' — ', renderRich(s.text, {})] : null);
        }))))));
}

const statusBadge = (s) => h('span', { class: `sub-status st-${s}` }, s);

/* ================= admin review queue ================= */
export async function viewReview({ app, card, reload }) {
  const filter = new URLSearchParams(location.hash.split('?')[1] || '').get('show') || 'pending';
  app.append(h('div', { class: 'page-head' }, h('h1', {}, 'Review submissions'), h('span', { class: 'spacer' }),
    h('div', { class: 'chip-row', style: { marginBottom: '0' } },
      ['pending', 'approved', 'rejected', 'all'].map((f) => h('a', { class: 'chip' + (f === filter ? ' on' : ''), href: `#/review?show=${f}` }, f[0].toUpperCase() + f.slice(1))))));
  const list = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Loading…'));
  app.append(list);
  let subs;
  try {
    ({ submissions: subs } = await api('GET', '/api/submissions' + (filter === 'all' ? '' : `?status=${filter}`)));
  } catch (e) {
    list.replaceChildren(h('p', { class: 'form-error' }, e.message));
    return;
  }
  if (!subs.length) {
    list.replaceChildren(card(null, h('p', { class: 'muted' }, filter === 'pending' ? 'Nothing waiting for review. 🎉' : 'No submissions.')));
    return;
  }
  list.replaceChildren(...subs.map((s) => {
    const cur = s.kind === 'team' ? getTeam(s.entity_id) : getChar(s.entity_id);
    const name = s.data?.name || s.entity_name || cur?.name || s.entity_id;
    const items = summarize(s.kind, s.action === 'create' ? null : cur, s.data);
    const actions = s.status === 'pending' ? h('div', { class: 'row' },
      h('button', {
        type: 'button', class: 'btn danger', onclick: async () => {
          const note = prompt('Reason for rejecting (shown to the contributor):', '');
          if (note === null) return;
          await api('POST', `/api/submissions/${s.id}/reject`, { note });
          await reload();
        },
      }, 'Reject'),
      h('button', {
        type: 'button', class: 'btn primary', onclick: async () => {
          if (s.stale && !confirm('This was changed after the contributor started editing. Approving replaces it with their version. Continue?')) return;
          if (s.action === 'delete' && !confirm(`Approve deleting "${name}"?`)) return;
          await api('POST', `/api/submissions/${s.id}/approve`, {});
          await reload();
        },
      }, s.action === 'delete' ? 'Approve delete' : 'Approve')) : null;
    return h('div', { class: 'card sub-card-review' },
      h('div', { class: 'row wrap', style: { alignItems: 'center' } },
        h('span', { class: `act act-${s.action}` }, s.action),
        h('span', { class: 'muted' }, s.kind),
        h('strong', {}, name),
        statusBadge(s.status),
        s.stale ? h('span', { class: 'warn-badge', title: 'The live version changed after this was submitted' }, '⚠ changed since') : null,
        h('span', { class: 'spacer' }),
        h('span', { class: 'muted small' }, `by ${s.username || '(deleted user)'} · ${when(s.updated_at)}`)),
      h('ul', { class: 'diff' }, items.map(([k, t]) => h('li', { class: 'd-' + k }, t))),
      s.status === 'pending' && s.data ? h('details', {}, h('summary', {}, 'Preview proposed version'), preview(s.kind, cur, s.data)) : null,
      s.note ? h('p', { class: 'hint' }, `Note: ${s.note}`) : null,
      s.reviewer ? h('p', { class: 'hint' }, `Reviewed by ${s.reviewer} · ${when(s.reviewed_at)}`) : null,
      actions);
  }));
}

/* ================= users ================= */
// Random password without look-alike characters (0/O, 1/l/I).
function generatePassword(len = 16) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_!@#';
  const bytes = crypto.getRandomValues(new Uint32Array(len));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

// Password input with show/hide toggle and optional "Generate" button.
function passwordField({ placeholder = 'At least 8 characters', autocomplete = 'new-password', generate = false, onGenerate } = {}) {
  const input = h('input', { type: 'password', placeholder, autocomplete, spellcheck: 'false' });
  const toggle = h('button', {
    type: 'button', class: 'pw-toggle', title: 'Show password', 'aria-label': 'Show password',
    onclick: () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      toggle.textContent = show ? '🙈' : '👁';
      toggle.title = show ? 'Hide password' : 'Show password';
    },
  }, '👁');
  const gen = generate ? h('button', {
    type: 'button', class: 'btn sm', title: 'Generate a strong password',
    onclick: () => {
      input.value = generatePassword();
      if (input.type === 'password') toggle.click();
      onGenerate?.(input.value);
      input.dispatchEvent(new Event('input'));
    },
  }, 'Generate') : null;
  const wrap = h('div', { class: 'pw-row' }, h('div', { class: 'pw-field' }, input, toggle), gen);
  return { wrap, input, reveal: () => { if (input.type === 'password') toggle.click(); } };
}

function copyButton(getText) {
  const b = h('button', {
    type: 'button', class: 'btn sm ghost', onclick: async () => {
      try { await navigator.clipboard.writeText(getText()); b.textContent = 'Copied ✓'; setTimeout(() => (b.textContent = 'Copy'), 1500); } catch { b.textContent = 'Copy failed'; }
    },
  }, 'Copy');
  return b;
}

function resetPasswordDialog(u, onDone) {
  const self = u.id === store.user.id;
  const p1 = passwordField({ generate: true, onGenerate: (v) => { p2.input.value = v; p2.reveal(); } });
  const p2 = passwordField({ placeholder: 'Type it again' });
  const err = h('p', { class: 'form-error' });
  const strength = h('div', { class: 'pw-strength' });
  p1.input.addEventListener('input', () => {
    const v = p1.input.value;
    const score = (v.length >= 8) + (v.length >= 12) + (/[A-Z]/.test(v) && /[a-z]/.test(v)) + /\d/.test(v) + /[^A-Za-z0-9]/.test(v);
    strength.dataset.level = v ? Math.min(4, score) : '';
    strength.textContent = v ? ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'][Math.min(4, score)] : '';
  });
  let busy = false;
  const close = openModal({
    title: self ? 'Change your password' : `Reset password — ${u.username}`,
    body: h('div', { class: 'form' },
      h('p', { class: 'hint' }, self
        ? 'You will stay logged in here; other devices will be logged out.'
        : `${u.username} will be logged out everywhere and must use the new password. Share it with them privately.`),
      field('New password', p1.wrap), strength,
      field('Confirm password', p2.wrap),
      h('div', { class: 'row' }, h('span', { class: 'spacer' }), copyButton(() => p1.input.value)),
      err),
    okText: self ? 'Change password' : 'Reset password',
    onOk: () => {
      if (busy) return false;
      const pw = p1.input.value;
      if (pw.length < 8) { err.textContent = 'Password must be at least 8 characters.'; return false; }
      if (pw !== p2.input.value) { err.textContent = 'The two passwords do not match.'; return false; }
      busy = true;
      api('PATCH', `/api/users/${u.id}`, { password: pw })
        .then(async () => {
          close();
          // changing your own password invalidates your session cookie: log in again silently
          if (self) await api('POST', '/api/login', { username: u.username, password: pw }).catch(() => {});
          onDone();
        })
        .catch((e) => { err.textContent = e.message; busy = false; });
      return false;
    },
  });
  p1.input.focus();
}

function confirmDialog({ title, message, okText, onConfirm }) {
  const err = h('p', { class: 'form-error' });
  const close = openModal({
    title,
    body: h('div', {}, h('p', {}, message), err),
    okText,
    onOk: () => {
      onConfirm().then(close).catch((e) => { err.textContent = e.message; });
      return false;
    },
  });
}

export async function viewUsers({ app, card, rerender }) {
  const me = store.user;
  const isMaster = !!me.master;
  app.append(h('div', { class: 'page-head' }, h('h1', {}, 'Users'), h('span', { class: 'spacer' }),
    h('span', { class: 'hint', style: { margin: 0 } }, 'No public sign-up — only admins create accounts.')));

  // ---- add account
  const uname = h('input', { placeholder: 'e.g. kira_guides', autocomplete: 'off', spellcheck: 'false' });
  const pw = passwordField({ generate: true });
  let role = 'contributor';
  const msg = h('p', { class: 'form-error' });
  const ok = h('p', { class: 'form-ok' });
  const roleCtl = isMaster
    ? selectEl([{ value: 'contributor', label: 'Contributor — edits need approval' }, { value: 'admin', label: 'Admin — edits go live' }], role, (v) => { role = v; })
    : h('div', { class: 'static-field' }, 'Contributor', h('small', { class: 'hint' }, 'Only the Master Admin can add admins.'));
  app.append(h('form', {
    class: 'card',
    onsubmit: async (e) => {
      e.preventDefault();
      msg.textContent = ''; ok.textContent = '';
      if (pw.input.value.length < 8) { msg.textContent = 'Password must be at least 8 characters.'; return; }
      try {
        const name = uname.value.trim();
        await api('POST', '/api/users', { username: name, password: pw.input.value, role });
        rerender();
      } catch (err) { msg.textContent = err.message; }
    },
  }, h('h2', {}, 'Add account'),
  h('div', { class: 'add-user-grid' },
    field('Username', uname, '3–32 letters, numbers, _ . -'),
    field('Password', pw.wrap, 'Share it with the person privately.'),
    field('Role', roleCtl)),
  h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn primary' }, '+ Create account'), msg, ok)));

  // ---- accounts table
  const box = card('Accounts', h('p', { class: 'muted' }, 'Loading…'));
  app.append(box);
  let users;
  try { ({ users } = await api('GET', '/api/users')); } catch (e) { box.append(h('p', { class: 'form-error' }, e.message)); return; }

  const act = (fn) => async () => { try { await fn(); rerender(); } catch (e) { alert(e.message); } };
  const rows = users.map((u) => {
    const self = u.id === me.id;
    // what the current admin may do to this account
    const manageable = !u.master && (isMaster || u.role === 'contributor');
    const canReset = self || (manageable && !u.master);
    const roleCell = u.master
      ? h('span', { class: 'role-badge master' }, '★ Master Admin')
      : isMaster && !self
        ? selectEl([{ value: 'contributor', label: 'Contributor' }, { value: 'admin', label: 'Admin' }], u.role, (v) =>
            confirmDialog({
              title: 'Change role',
              message: v === 'admin'
                ? `Make ${u.username} an admin? Their edits will go live without approval and they can manage contributors.`
                : `Make ${u.username} a contributor? Their future edits will need approval.`,
              okText: 'Change role',
              onConfirm: () => api('PATCH', `/api/users/${u.id}`, { role: v }).then(rerender),
            }) || rerender(), { class: 'role-select' })
          : h('span', { class: `role-badge ${u.role}` }, u.role === 'admin' ? 'Admin' : 'Contributor');
    return h('tr', { class: u.active ? '' : 'inactive' },
      h('td', {}, h('strong', {}, u.username), self ? h('span', { class: 'you' }, 'you') : null),
      h('td', {}, roleCell),
      h('td', {}, h('span', { class: 'state ' + (u.active ? 'on' : 'off') }, u.active ? 'Active' : 'Disabled')),
      h('td', { class: 'muted small' }, when(u.last_login_at)),
      h('td', {}, h('div', { class: 'row actions' },
        canReset ? h('button', { type: 'button', class: 'btn sm', onclick: () => resetPasswordDialog(u, rerender) }, self ? 'Change password' : 'Reset password') : null,
        manageable && !self ? h('button', { type: 'button', class: 'btn sm', onclick: act(() => api('PATCH', `/api/users/${u.id}`, { active: !u.active })) }, u.active ? 'Disable' : 'Enable') : null,
        manageable && !self ? h('button', {
          type: 'button', class: 'btn sm danger', onclick: () => confirmDialog({
            title: 'Delete account',
            message: `Delete "${u.username}" permanently? Their pending submissions are withdrawn. This cannot be undone.`,
            okText: 'Delete account',
            onConfirm: () => api('DELETE', `/api/users/${u.id}`).then(rerender),
          }),
        }, 'Delete') : null,
        u.master && !self ? h('span', { class: 'muted small', title: 'The Master Admin account is fixed' }, '🔒 Protected') : null)));
  });
  box.replaceChildren(h('h2', {}, 'Accounts'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table users-table' },
      h('thead', {}, h('tr', {}, ['Username', 'Role', 'Status', 'Last login', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows))),
    h('p', { class: 'hint', style: { marginTop: '10px' } }, isMaster
      ? 'The Master Admin is fixed: it cannot be deleted, disabled or demoted. Only you can add admins or change roles.'
      : 'You can manage contributor accounts. Admin accounts are managed by the Master Admin.'));
}

/* ================= contributor: my submissions ================= */
export async function viewMySubmissions({ app, card, reload }) {
  app.append(h('div', { class: 'page-head' }, h('h1', {}, store.user.role === 'admin' ? 'All submissions' : 'My submissions')));
  const list = h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Loading…'));
  app.append(list);
  let subs;
  try { ({ submissions: subs } = await api('GET', '/api/submissions')); } catch (e) { list.replaceChildren(h('p', { class: 'form-error' }, e.message)); return; }
  if (!subs.length) {
    list.replaceChildren(card(null, h('p', { class: 'muted' }, 'You have not submitted anything yet. Open a character or team and click ✎ Edit.')));
    return;
  }
  list.replaceChildren(...subs.map((s) => {
    const name = s.data?.name || s.entity_name || s.entity_id;
    const href = s.action !== 'delete' && s.status === 'pending' ? `#/${s.kind}/${s.entity_id}` : null;
    return h('div', { class: 'card sub-card-review' },
      h('div', { class: 'row wrap', style: { alignItems: 'center' } },
        h('span', { class: `act act-${s.action}` }, s.action),
        h('span', { class: 'muted' }, s.kind),
        href ? h('a', { href }, h('strong', {}, name)) : h('strong', {}, name),
        statusBadge(s.status),
        h('span', { class: 'spacer' }),
        h('span', { class: 'muted small' }, when(s.updated_at)),
        s.status === 'pending' ? h('button', {
          type: 'button', class: 'btn sm danger', onclick: async () => {
            if (!confirm('Withdraw this submission? Your changes will be discarded.')) return;
            await api('DELETE', `/api/submissions/${s.id}`);
            await reload();
          },
        }, 'Withdraw') : null),
      s.note ? h('p', { class: 'hint' }, `Admin note: ${s.note}`) : null);
  }));
}
