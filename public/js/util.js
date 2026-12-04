import { elOf } from './constants.js';

export function h(tag, props, ...kids) {
  const n = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') {
        for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? n.style.setProperty(sk, sv) : (n.style[sk] = sv);
      } else if (k === 'html') n.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled') n[k] = v;
      else n.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    n.append(kid instanceof Node ? kid : String(kid));
  }
  return n;
}

export const uid = (p = 'id') => `${p}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;

export function selectEl(options, value, onChange, attrs = {}) {
  const s = h('select', { ...attrs, onchange: (e) => onChange(e.target.value) },
    options.map((o) => h('option', { value: o.value }, o.label)));
  s.value = value ?? '';
  return s;
}

// Only a plain input/select/textarea goes in a <label>: a label passes every click inside it
// on to its first button, which in a rich-text editor is Bold (double-click bolded the word).
export const field = (label, control, hint) =>
  h(/^(INPUT|SELECT|TEXTAREA)$/.test(control?.tagName) ? 'label' : 'div', { class: 'field' },h('span', { class: 'field-label' }, label), control, hint ? h('small', { class: 'hint' }, hint) : null);

export const elBadge = (id) => {
  const e = elOf(id);
  return h('span', { class: 'badge el', style: { '--c': e.color } }, `${e.icon} ${e.name}`);
};
export const typeBadge = (t) => h('span', { class: `badge type type-${String(t).toLowerCase()}` }, t);

/* ---------- floating menu ---------- */
let menuEl = null;
export function closeMenu() {
  menuEl?.remove();
  menuEl = null;
}
export function showMenu(anchor, items, emptyText = 'Nothing here') {
  closeMenu();
  menuEl = h('div', { class: 'menu' },
    items.length
      ? items.map((it) =>
          it.header
            ? h('div', { class: 'menu-h' }, it.header)
            : h('button', {
                type: 'button',
                class: 'menu-item',
                onmousedown: (e) => e.preventDefault(),
                onclick: () => { closeMenu(); it.onPick(); },
              }, h('span', {}, it.label), it.sub ? h('small', {}, it.sub) : null))
      : h('div', { class: 'menu-empty' }, emptyText));
  document.body.append(menuEl);
  const r = anchor.getBoundingClientRect();
  menuEl.style.left = Math.max(8, Math.min(r.left, innerWidth - menuEl.offsetWidth - 8)) + 'px';
  let top = r.bottom + 4;
  if (top + menuEl.offsetHeight > innerHeight - 8) top = Math.max(8, r.top - menuEl.offsetHeight - 4);
  menuEl.style.top = top + 'px';
  const outside = (e) => {
    if (menuEl && !menuEl.contains(e.target) && e.target !== anchor) closeMenu();
    document.removeEventListener('mousedown', outside);
  };
  setTimeout(() => document.addEventListener('mousedown', outside), 0);
}

/* ---------- modal ---------- */
export function openModal({ title, body, okText = 'OK', onOk }) {
  const close = () => ov.remove();
  const ov = h('div', { class: 'modal-overlay', onmousedown: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'modal' },
      h('h3', {}, title),
      body,
      h('div', { class: 'modal-actions' },
        h('button', { type: 'button', class: 'btn ghost', onclick: close }, 'Cancel'),
        h('button', { type: 'button', class: 'btn primary', onclick: () => { if (onOk() !== false) close(); } }, okText))));
  document.body.append(ov);
  ov.querySelector('select, input')?.focus();
  return close;
}
