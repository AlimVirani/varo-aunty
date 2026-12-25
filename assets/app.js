// Shared browser helpers. No framework. h() builds DOM safely (no innerHTML with user data).

export async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error || `Error ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return data;
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = Boolean(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function mount(target, ...nodes) {
  const el = typeof target === 'string' ? $(target) : target;
  el.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
}

let toastTimer;
export function toast(msg, err = false) {
  let t = $('#toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, err ? 5000 : 2600);
}

// Run an async action from a button: disables it, reports errors.
export async function act(btn, fn, ok) {
  if (btn) btn.disabled = true;
  try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); return r; }
  catch (e) { if (e.status === 401) location.href = '/login/'; else toast(e.message, true); }
  finally { if (btn) btn.disabled = false; }
}

export function formatPhone(p) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(p || '');
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : p;
}

export function testBanner(mode) {
  if (mode !== 'stub') return null;
  return h('div', { class: 'test-banner' }, 'Test mode: no texts are sent. Messages are logged so you can see them.');
}

export function topbar(...navItems) {
  return h('header', { class: 'topbar' }, h('div', { class: 'wrap' },
    h('a', { class: 'brand', href: '/' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, '✦'),
      h('span', {}, 'Varo Aunty', h('small', {}, 'Volunteer Coordination by Savja Holdings LLC'))),
    h('nav', {}, ...navItems)));
}

export const SUPPORT = 'faheem.savja@gmail.com';
export const NUMBER = '(737) 263-1065';
