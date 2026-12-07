// The page's shared state and small helpers: the engine, the dig, the view, the language, the
// choices on the setup screen; texts, elements, toasts, downloads, storage.

export const app = {
  E: null,              // the OpenStrata engine for game/
  lang: 'it',
  tr: null,             // texts for the language
  st: null,             // the dig
  view: null,           // the three.js view
  coop: null,           // a shared dig (js/net.js)
  seat: 0,              // our seat at the dig
  tool: 'trowel',
  panel: null,
  choice: { place: 'terramare', preset: 'light', toggles: {}, seed: '', osm: null },
  thumbs: new Map(),
  ach: null,
};

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const t = (k, a) => (app.tr ? app.tr(k, a) : k);
export const has = (k) => !!app.tr?.has(k);

/** An element: h('button', { class: 'x', onclick }, 'text', child...). */
export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}

export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(`archaeodig.${k}`); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`archaeodig.${k}`, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(`archaeodig.${k}`); } catch { /* nothing */ } },
};

let toastTimer = 0;
export function toast(msg, warn = false, ms = 2600) {
  const e = $('#toast');
  if (!e) return;
  e.textContent = msg;
  e.classList.toggle('warn', !!warn);
  e.hidden = false;
  e.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { e.style.opacity = '0'; setTimeout(() => { e.hidden = true; }, 300); }, ms);
}

export function download(name, data, type = 'text/plain') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

export function ask(html) {
  const d = $('#dialog');
  $('#dialog-body').innerHTML = html;
  d.showModal();
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
}

/** A year range as people write it, in the page's language. */
export function years(a, b) {
  const y = (v) => (v < 0 ? (app.lang === 'it' ? `${-v} a.C.` : `${-v} BC`) : v < 1000 ? (app.lang === 'it' ? `${v} d.C.` : `AD ${v}`) : String(v));
  return a === b ? y(a) : `${y(a)} – ${y(b)}`;
}
export const named = (x) => (!x ? '' : typeof x === 'string' ? x : x[app.lang] || x.en || x.it || '');
export const hex = (rgb) => `#${rgb.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, '0')).join('')}`;
