// Choosing a site from OpenStreetMap: suggested sites (kept in game/osm/suggested.json, so most
// players never query anything), a search by name, or a tap on a world map (Natural Earth's
// countries, drawn here: no map tiles). Queries go to Overpass politely (src/osm.js: one at a time,
// backoff when busy) and are cached in localStorage. A site becomes a dig on the period profile its
// tags choose, always marked as an imaginary, generic reconstruction.
import { app, $, t, h, store } from './app.js';
import { chooseOsm } from './main.js';

const cache = {
  get(k) { const all = store.get('osmcache', {}); return all[k] || null; },
  set(k, v) {
    const all = store.get('osmcache', {});
    all[k] = v;
    const keys = Object.keys(all);
    while (keys.length > 30) delete all[keys.shift()];
    store.set('osmcache', all);
  },
};

export function setupOsm() {
  const status = $('#osm-status');
  const results = $('#osm-results');
  const show = (sites, label) => {
    results.replaceChildren();
    if (label) results.append(h('p', { class: 'small', style: { gridColumn: '1/-1', margin: 0 } }, label));
    if (!sites.length) { status.textContent = t('ui.osm_none'); return; }
    for (const s of sites.slice(0, 24)) {
      const ch = app.E.osm.chooseProfile(app.E.G, s);
      results.append(h('button', { onclick: () => pick(s, ch) }, h('b', {}, s.name), h('small', {}, [s.type, s.civilization, s.period].filter(Boolean).join(' · ') || '—'), h('small', {}, t('ui.osm_profile', { p: t(`osm.profile.${ch.profile}`) }))));
    }
  };
  const pick = (s, ch) => chooseOsm({ site: ch.site, profile: ch.profile, meta: { ...app.E.osm.siteMeta(s, ch), note: t('ui.osm_note') } });
  const run = async (query, label) => {
    status.textContent = '…';
    try {
      const json = await app.E.osm.overpass(query, { cache, log: () => { status.textContent = t('ui.osm_busy'); }, tries: 3 });
      status.textContent = '';
      show(app.E.osm.parseSites(json, app.lang), label);
    } catch (e) { console.warn(e); status.textContent = t('ui.osm_error'); }
  };
  $('#osm-form').onsubmit = (e) => { e.preventDefault(); const q = $('#osm-q').value.trim(); if (q.length >= 3) run(app.E.osm.searchQuery(q), `“${q}”`); };
  $('#osm-box').addEventListener('toggle', async () => {
    if (!$('#osm-box').open || results.childElementCount) return;
    const sug = await fetch('game/osm/suggested.json').then((r) => r.json()).catch(() => null);
    if (sug) show(app.E.osm.parseSites(sug, app.lang), t('ui.osm_suggested'));
    drawMap();
  });
  // The map: Natural Earth's countries, equirectangular; drag to pan, wheel or pinch to zoom, tap to look around there.
  const cv = $('#osm-map');
  const view = { lon: 20, lat: 30, span: 120 };
  let world = null; let europe = null;
  async function drawMap() {
    world ||= await fetch('data/world/world-110m.json').then((r) => r.json()).catch(() => ({ rings: [] }));
    if (view.span < 30 && !europe) europe = await fetch('data/world/europe-50m.json').then((r) => r.json()).catch(() => null);
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = cv.clientWidth || 640; const hh = Math.round(w / 2);
    cv.width = w * dpr; cv.height = hh * dpr;
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#d7e6ec'; c.fillRect(0, 0, w, hh);
    const k = w / view.span;
    const X = (lon) => (lon - view.lon) * k + w / 2; const Y = (lat) => (view.lat - lat) * k + hh / 2;
    c.fillStyle = '#efe3c8'; c.strokeStyle = '#9a8566'; c.lineWidth = 0.7;
    const rings = [...(world.rings || []), ...((view.span < 30 && europe?.rings) || [])];
    for (const r of rings) {
      c.beginPath();
      for (let i = 0; i < r.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, X(r[i]), Y(r[i + 1]));
      c.closePath(); c.fill(); c.stroke();
    }
    // The places the game knows, as dots.
    c.fillStyle = '#b5542c';
    for (const p of Object.values(app.E.G.places)) if (p.lat !== null) { c.beginPath(); c.arc(X(p.lon), Y(p.lat), 4, 0, 7); c.fill(); }
    view.toLonLat = (px, py) => [view.lon + (px - w / 2) / k, view.lat - (py - hh / 2) / k];
  }
  let drag = null; const pts = new Map(); let pinch = null;
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.offsetX, e.offsetY]); if (pts.size === 1) drag = { x: e.offsetX, y: e.offsetY, moved: false }; else { const [a, b] = [...pts.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); drag = null; } });
  cv.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); view.span = Math.max(2, Math.min(360, view.span * pinch / Math.max(1, d))); pinch = d; drawMap(); return; }
    if (!drag) return;
    const dx = e.offsetX - drag.x; const dy = e.offsetY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    const k = (cv.clientWidth || 640) / view.span;
    view.lon -= dx / k; view.lat = Math.max(-80, Math.min(80, view.lat + dy / k));
    drag.x = e.offsetX; drag.y = e.offsetY;
    drawMap();
  });
  cv.addEventListener('pointerup', (e) => {
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (drag && !drag.moved && view.toLonLat) {
      const [lon, lat] = view.toLonLat(e.offsetX, e.offsetY);
      if (view.span > 40) { view.lon = lon; view.lat = lat; view.span = 20; drawMap(); } else run(app.E.osm.aroundQuery(lat, lon, Math.min(40000, view.span * 1500)), `${lat.toFixed(2)}, ${lon.toFixed(2)}`);
    }
    drag = null;
  });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); view.span = Math.max(2, Math.min(360, view.span * Math.exp(e.deltaY * 0.0015))); drawMap(); }, { passive: false });
  addEventListener('resize', () => { if ($('#osm-box').open) drawMap(); });
}
