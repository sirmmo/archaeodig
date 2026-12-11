// ArchaeoDig: the page. The title, the choice of a site (curated, of chance, or from
// OpenStreetMap) and of a way of digging (a preset, then every toggle on its own), the dig itself
// in three.js, its panels (js/panels.js), the report at the end (js/paper.js), shared digs
// (js/net.js). The engine is OpenStrata (vendor/openstrata), the game its folder game/.
import * as THREE from 'three';
import { engineFromUrl } from '../vendor/openstrata/src/browser.js';
import { createView } from '../vendor/openstrata/src/render.js';
import { trackAchievements } from './achievements.js';
import { sound } from './sound.js';
import { app, $, $$, t, h, store, toast, ask, years, named, hex } from './app.js';
import { openPanel, refreshPanel, closePanel, panelList } from './panels.js';
import { showPaper } from './paper.js';
import { setupOsm } from './osmui.js';
import { setupOnline } from './net.js';
import { FIELD_TOOLS, FIELD_ICONS, fieldTools, fieldFunded, fieldTap, fieldAfter, syncAll, renderBar, drawPreview, syncMachines, stripRun, fw } from './fieldwork.js';
import { showCareer } from './career.js';
import { parseLink, metaOf, sameDig, safeBack, writeDig, hash as odHash, saveDig, loadDigSave, listDigs, dropDig, migrateOwnSave } from './opendorf.js';

const HAND = ['mattock', 'shovel', 'trowel', 'brush'];
/** The tools on the bar: the hand tools, then the fieldwork the dig's toggles allow. */
const toolsNow = () => [...HAND, ...(app.st ? fieldTools() : [])];
const funded = (id) => (HAND.includes(id) ? app.E.funded(app.st, 'tool', id) : fieldFunded(id));
export const SLOTS = ['soil', 'sand', 'gravel', 'stone', 'brick', 'mudbrick', 'wood', 'ash', 'clay', 'rubble', 'turf'];
const ICONS = {
  mattock: '<path d="M6 25 19 12M14 7c4-3 10-3 13 1-4-1-8 0-11 3" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
  shovel: '<path d="M8 26 20 14M18 8l6 6-5 5c-2 2-5 2-7 0s-2-5 0-7z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>',
  trowel: '<path d="M5 27 13 19M13 19l3-9 10-5-5 10z" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>',
  brush: '<path d="M7 27 17 17M17 17l3-3 5 5-3 3zM20 14l5-5M23 17l4-4M18 12l4-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
};

// ---------------------------------------------------------------------------------------------
// Boot.
async function boot() {
  window.WavedashHook?.progress(0.1);
  app.lang = store.get('lang', (navigator.language || 'it').startsWith('it') ? 'it' : 'en');
  app.E = await engineFromUrl(new URL('game/', location.href));
  window.WavedashHook?.progress(0.6);
  // An OpenDorf dig left in the player's own slot by an older version goes to its own slot.
  try { migrateOwnSave(localStorage); } catch (e) { console.warn(e); }
  setLang(app.lang);
  app.ach = trackAchievements(() => window.openachievements);
  window.achText = (v) => (app.tr?.has(`ach.${v.id}.title`) ? { title: t(`ach.${v.id}.title`), description: t(`ach.${v.id}.desc`) } : null);
  wireTitle();
  wireSetup();
  setupOsm();
  setupOnline({ startShared, onSharedChange });
  titleScene();
  const params = new URLSearchParams(location.search);
  if (params.get('room')) { showScreen('online'); $('#on-code').value = params.get('room'); }
  window.WavedashHook?.ready();
  // A hook for tests and scripts: the engine, the dig, the view.
  window.__archaeodig = { app, act: (c) => doCmd(c), start: startDig, showScreen, tap: digAt, openPanel, endSeason, fw, setTool: (id) => { app.tool = id; renderTools(); drawPreview(); syncMachines(); }, career: showCareer, fieldTap, stripLine: (a, b, assist, one) => { fw.line = { a, b }; fw.running = false; drawPreview(); stripRun(assist, one); }, handoff: () => handoffNow() };
  // From OpenDorf: straight into the dig of the ruins on the player's tile (js/opendorf.js).
  const od = params.get('room') ? null : parseLink(params);
  if (od) await startOpenDorf(od);
}

function setLang(lang) {
  app.lang = lang;
  app.tr = app.E.texts(lang);
  document.documentElement.lang = lang;
  store.set('lang', lang);
  for (const e of $$('[data-t]')) e.textContent = t(e.dataset.t);
  if ($('#sites')) renderSites();
  if ($('#presets')) renderPresets();
  if ($('#od-digs')) renderOpenDorfDigs();
  if (app.st) { renderTools(); renderTabs(); updateHud(); refreshPanel(); }
}

export function showScreen(id) {
  for (const s of $$('.screen')) s.hidden = s.id !== id;
  if (id !== 'dig') app.view?.stop(); else app.view?.start();
  if (id === 'title') { titleLoop.start(); renderOpenDorfDigs(); } else titleLoop.stop();
}

function wireTitle() {
  $('#btn-new').onclick = () => { app.choice.mission = null; showScreen('setup'); if (!$('#seed').value) $('#seed').value = randomSeed(); };
  $('#btn-career').onclick = () => showCareer();
  $('#btn-online').onclick = () => showScreen('online');
  $('#btn-lang').onclick = () => setLang(app.lang === 'it' ? 'en' : 'it');
  $('#btn-ach').onclick = () => window.openachievements?.showList?.() ?? window.openachievements?.toggleList?.();
  $('#btn-help').onclick = () => ask(`<h3>${t('ui.help')}</h3><p>${t('ui.help_text')}</p>`);
  const saved = store.get('save');
  $('#btn-resume').hidden = !saved;
  $('#btn-resume').onclick = () => resume();
  for (const b of $$('[data-back]')) b.onclick = () => showScreen('title');
}

// ---------------------------------------------------------------------------------------------
// The title's little scene: a block of the terramara, turning.
const titleLoop = { raf: 0, start() {}, stop() {} };
function titleScene() {
  const canvas = $('#title-scene');
  loadAtlas().then((img) => {
    try {
      const v = createView(THREE, canvas, { atlas: img, slots: SLOTS, sky: '#2b2118', particles: false, maxPixelRatio: 1.5 });
      const st = app.E.newDig({ place: 'marzabotto', seed: 'title', preset: 'light' });
      // A cut-away block: a quarter taken away, so the layers show in section.
      const rt = app.E.runtime(st);
      const S = rt.S;
      for (let z = 0; z < S.nz; z++) for (let y = 0; y < S.ny / 2; y++) for (let x = S.nx / 2; x < S.nx; x++) rt.dug[x + S.nx * (y + S.ny * z)] = 1;
      v.setDig(app.E, st);
      let yaw = 0.9;
      v.view({ pitch: 0.42, dist: 20.5, yaw });
      const spin = () => { yaw += 0.0012; v.view({ yaw }); titleLoop.raf = requestAnimationFrame(spin); };
      titleLoop.start = () => { v.resize(); v.start(); cancelAnimationFrame(titleLoop.raf); spin(); };
      titleLoop.stop = () => { v.stop(); cancelAnimationFrame(titleLoop.raf); };
      addEventListener('resize', () => v.resize());
      if (!$('#title').hidden) titleLoop.start();
    } catch (e) { console.warn('title scene:', e); }
  });
}
let atlasP = null;
export function loadAtlas() {
  atlasP ||= new Promise((res) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => res(null); img.src = 'textures/atlas.png'; });
  return atlasP;
}

// ---------------------------------------------------------------------------------------------
// The setup screen.
function randomSeed() {
  const a = ['cazzuola', 'secchio', 'pala', 'setaccio', 'livella', 'picchetto', 'quota', 'sezione', 'matrice', 'coccio', 'fossa', 'buca'];
  return `${a[Math.floor(Math.random() * a.length)]}-${Math.floor(Math.random() * 900 + 100)}`;
}
function wireSetup() {
  $('#reseed').onclick = () => { $('#seed').value = randomSeed(); };
  $('#btn-start').onclick = () => {
    const c = app.choice;
    c.seed = $('#seed').value.trim() || randomSeed();
    startDig({ place: c.osm ? null : c.place, site: c.osm?.site, meta: c.osm?.meta, seed: c.osm ? `${c.osm.meta.id}|${c.seed}` : c.seed, preset: c.preset === 'custom' ? null : c.preset, toggles: c.toggles, mission: c.mission || undefined });
  };
  renderSites();
  renderPresets();
}
function siteStrip(placeId) {
  // A strip of the site's soils, top to bottom, as a section drawn on the card.
  const G = app.E.G;
  const site = G.sites[G.places[placeId]?.site];
  if (!site) return h('div', { class: 'strip' });
  const soils = [];
  for (const s of site.body) { const so = s.opts.soil || (Array.isArray(s.opts.fill) ? s.opts.fill[0] : s.opts.fill) || s.opts.wall; if (typeof so === 'string' && G.soils[so] && !soils.includes(so)) soils.push(so); }
  return h('div', { class: 'strip' }, soils.reverse().slice(0, 9).map((so) => h('i', { style: { background: hex(G.soils[so].rgb) } })));
}
function renderSites() {
  const box = $('#sites');
  box.replaceChildren();
  for (const p of Object.values(app.E.G.places)) {
    if (p.kind === 'example') continue;
    const tag = p.kind === 'osm' ? 'OpenStreetMap' : p.kind === 'chance' ? t('ui.chance_title') : t('ui.fictional');
    const b = h('button', { class: 'card', 'aria-pressed': String(app.choice.place === p.id && !app.choice.osm), onclick: () => { app.choice.place = p.id; app.choice.osm = null; renderSites(); } },
      siteStrip(p.id), h('div', { class: 'body' }, h('b', {}, t(`place.${p.id}.name`)), h('span', { class: 'short' }, t(`place.${p.id}.short`)), h('span', { class: 'tag' }, tag)));
    box.append(b);
  }
  if (app.choice.osm) {
    box.append(h('button', { class: 'card', 'aria-pressed': 'true' }, h('div', { class: 'strip' }, h('i', { style: { background: '#7aa0b8' } })), h('div', { class: 'body' }, h('b', {}, app.choice.osm.meta.name), h('span', { class: 'short' }, t('ui.osm_profile', { p: t(`osm.profile.${app.choice.osm.profile}`) })), h('span', { class: 'tag' }, 'OpenStreetMap'))));
  }
}
function renderPresets() {
  const box = $('#presets');
  box.replaceChildren();
  for (const id of ['light', 'recording', 'stratigraphy']) {
    box.append(h('button', { class: 'preset', 'aria-pressed': String(app.choice.preset === id), onclick: () => { app.choice.preset = id; app.choice.toggles = {}; renderPresets(); } }, h('b', {}, t(`ui.mode_${id}`)), h('span', {}, t(`ui.mode_${id}_note`))));
  }
  const tg = $('#toggles');
  tg.replaceChildren();
  const T = app.E.toggles(app.choice.preset === 'custom' ? null : app.choice.preset, app.choice.toggles);
  const groups = {};
  for (const x of Object.values(app.E.G.toggles)) (groups[x.group] ||= []).push(x);
  for (const [g, xs] of Object.entries(groups)) {
    tg.append(h('h4', {}, t(`group.${g}`)));
    for (const x of xs) {
      const blocked = x.needs.some((n) => !T[n]);
      tg.append(h('label', {}, h('input', { type: 'checkbox', checked: T[x.id], disabled: blocked, onchange: (e) => { app.choice.toggles = { ...T, [x.id]: e.target.checked }; renderPresets(); } }), t(`toggle.${x.id}`)));
    }
  }
}
export function chooseOsm(o) { app.choice.osm = o; renderSites(); $('#sites').scrollIntoView({ behavior: 'smooth', block: 'start' }); }

// ---------------------------------------------------------------------------------------------
// Starting and resuming.
async function startDig(opts) {
  $('#loading').hidden = false;
  await new Promise((r) => setTimeout(r, 30));
  try {
    const st = app.E.newDig(opts);
    app.coop = null;
    app.seat = 0;
    await enterDig(st);
    save();
  } catch (e) { console.error(e); toast(String(e.message || e), true, 5000); }
  $('#loading').hidden = true;
}
async function resume() {
  const s = store.get('save');
  if (!s) return;
  $('#loading').hidden = false;
  await new Promise((r) => setTimeout(r, 30));
  // A dig saved on the first grid (25 cm voxels) cannot be replayed on this one: say so, and let it go.
  const why = app.E.canLoad(s);
  if (why) { $('#loading').hidden = true; toast(t(why === 'old-grid' ? 'ui.save_old_grid' : 'ui.save_unreadable'), true, 8000); store.del('save'); $('#btn-resume').hidden = true; return; }
  try { app.coop = null; app.seat = 0; await enterDig(app.E.load(s)); } catch (e) { console.error(e); toast(String(e.message || e), true, 5000); store.del('save'); }
  $('#loading').hidden = true;
}
let saveTimer = 0;
function save() {
  if (app.coop || !app.st) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const st = app.st;
    if (!st) return;
    // An OpenDorf dig keeps its own slot; the player's own dig, the player's slot (never touched by OpenDorf's).
    if (st.meta?.from === 'opendorf') { const r = saveDig(localStorage, app.E.save(st)); if (!r.ok) console.warn('opendorf dig not saved:', r.error); return; }
    store.set('save', app.E.save(st)); $('#btn-resume').hidden = false;
  }, 400);
  handoffSoon();
}

// ---------------------------------------------------------------------------------------------
// OpenDorf: a link from a tile of the player's realm opens its ruins' dig (resumed if it is the
// dig in the save), with the way back to the realm; its finds are handed on to Wunderkammer, on the
// same origin, through localStorage (js/opendorf.js has the rules and the store's shape).
async function startOpenDorf(link) {
  const meta = metaOf(link, { name: t(`opendorf.${link.kind}`), note: `${t(`opendorf.${link.kind}_note`)} ${t('ui.opendorf_note')}` });
  const s = loadDigSave(localStorage, link.site, link.seed);
  if (sameDig(s, link) && !app.E.canLoad(s)) {
    $('#loading').hidden = false;
    await new Promise((r) => setTimeout(r, 30));
    try {
      app.coop = null; app.seat = 0;
      const st = app.E.load(s);
      st.meta = { ...st.meta, ...meta };   // the same dig (the same id); the names and the way back as the link has them now
      await enterDig(st);
      save();
      $('#loading').hidden = true;
      return;
    } catch (e) { console.error(e); $('#loading').hidden = true; }
  }
  await startDig({ site: link.site, meta, seed: link.seed, preset: 'light' });
}

/** The title's list of OpenDorf's digs, each resumed from its own slot. */
function renderOpenDorfDigs() {
  const box = $('#od-digs');
  if (!box || !app.E) return;
  let digs = [];
  try { digs = listDigs(localStorage); } catch { digs = []; }
  box.hidden = !digs.length;
  const list = $('#od-digs-list');
  list.replaceChildren(...digs.map((d) => {
    const when = new Date(d.updated);
    const date = Number.isNaN(when.getTime()) ? '' : when.toLocaleDateString(app.lang === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    return h('button', { class: 'od-dig', onclick: () => resumeOpenDorf(d) },
      h('b', {}, d.name || t(`opendorf.${d.kind}`)), h('small', {}, [d.realmName || d.realm, date].filter(Boolean).join(' · ')));
  }));
}
async function resumeOpenDorf(d) {
  const s = loadDigSave(localStorage, d.site, d.seed);
  const why = s ? app.E.canLoad(s) : 'bad-save';
  if (why) { toast(t(why === 'old-grid' ? 'ui.save_old_grid' : 'ui.save_unreadable'), true, 8000); dropDig(localStorage, d.site, d.seed); renderOpenDorfDigs(); return; }
  $('#loading').hidden = false;
  await new Promise((r) => setTimeout(r, 30));
  try { app.coop = null; app.seat = 0; await enterDig(app.E.load(s)); } catch (e) { console.error(e); toast(String(e.message || e), true, 5000); }
  $('#loading').hidden = true;
}

/** The dig's finds, as the Wunderkammer collection the export makes, into the hand-off (a few seconds after the last change). */
let handoffTimer = 0;
let handoffSig = '';
const fromOpenDorf = (st) => !!(st && st.meta?.from === 'opendorf' && st.meta.realm && !st.shared && !app.coop);
function handoffSoon() {
  if (!fromOpenDorf(app.st)) return;
  clearTimeout(handoffTimer);
  handoffTimer = setTimeout(() => { handoffNow().catch((e) => console.warn('opendorf hand-off:', e)); }, 3000);
}
async function handoffNow() {
  const st = app.st;
  if (!fromOpenDorf(st)) return null;
  const kept = st.finds.filter((f) => !f.human);
  if (!kept.length) return null;
  const images = {};
  for (const f of kept) images[f.n] = await thumb(f.type);
  if (st !== app.st) return null;
  const col = app.E.collection(st, { images, lang: app.lang, generator: 'ArchaeoDig 0.1.0' });
  const sig = odHash(JSON.stringify(col.works.map(({ image, ...w }) => w)) + col.title);
  if (sig === handoffSig) return null;
  const m = st.meta;
  let r = { ok: false, error: 'no-storage' };
  try { r = writeDig(localStorage, { realm: m.realm, realmName: m.realmName, back: m.back, dig: st.seed, kind: m.site, name: m.name, collection: col }); } catch (e) { console.warn(e); }
  if (r.ok) {
    if (!handoffSig) toast(t('ui.realm_kept'), false, 4200);
    handoffSig = sig;
  } else console.warn('opendorf hand-off not kept:', r.error);
  return r;
}

async function enterDig(st) {
  app.st = st;
  handoffSig = '';
  clearTimeout(handoffTimer);
  const img = await loadAtlas();
  if (!app.view) {
    app.view = createView(THREE, $('#scene'), { atlas: img, slots: SLOTS, sky: '#cfe0e8', particles: st.toggles.particles !== false, outline: st.toggles.outlines !== false });
    app.view.onTap(onTap);
    app.view.onHover(onHover);
    addEventListener('resize', () => app.view.resize());
    addEventListener('keydown', onKey);
  }
  app.view.setOutline(st.toggles.outlines !== false);
  app.view.setDig(app.E, st);
  sound.set(st.toggles.sound !== false);
  app.tool = st.toggles.recording ? 'trowel' : 'shovel';
  if (!funded(app.tool)) app.tool = HAND.find(funded) || app.tool;
  fw.show = null; fw.line = null; fw.a = null; fw.running = false; fw.banter = [];
  $('#toast').hidden = true;
  syncAll();
  showScreen('dig');
  app.view.resize();
  renderTools();
  renderTabs();
  syncFinds();
  syncSlots();
  updateHud();
  closePanel();
  if (app.coop && !st.trenches.some((x) => x.by === app.seat)) toast(t('ui.online_pick_trench'), false, 6000);
  const sites = store.get('sites', []);
  if (st.place && !sites.includes(st.place)) { sites.push(st.place); store.set('sites', sites); }
}

// ---------------------------------------------------------------------------------------------
// The HUD.
export function renderToolsLater() { renderTools(); }
function renderTools() {
  const box = $('#tools');
  box.replaceChildren();
  toolsNow().forEach((id, k) => {
    const ok = funded(id);
    box.append(h('button', { class: `tool${ok ? '' : ' locked'}`, 'aria-pressed': String(app.tool === id), title: ok ? t(`ui.tool_${id}_tip`) : t('ui.not_funded'), onclick: () => { if (!ok) { toast(t('ui.not_funded'), true); return; } app.tool = id; fw.pending = null; renderTools(); drawPreview(); syncMachines(); } },
      h('span', { html: `<svg viewBox="0 0 32 32">${ICONS[id] || FIELD_ICONS[id]}</svg>` }), ok ? t(`ui.tool_${id}`) : `🔒 ${t(`ui.tool_${id}`)}`, h('kbd', {}, k < 9 ? String(k + 1) : '')));
  });
  renderBar();
  const T = app.st.toggles;
  $('#us-chip-row').hidden = !T.recording;
  $('#btn-new-us').onclick = () => { pendingNew = true; toast(t('ui.new_us')); };
  const sel = $('#active-us');
  sel.replaceChildren(h('option', { value: '' }, t('ui.no_us')), ...app.st.us.map((u) => h('option', { value: u.n }, `US ${u.n}`)));
  sel.value = app.st.players[app.seat]?.active ?? '';
  sel.onchange = () => doCmd({ t: 'active', us: sel.value ? Number(sel.value) : null });
  const sv = $('#btn-sieve');
  const act = app.st.players[app.seat]?.active;
  const bucket = T.recording ? app.st.buckets[String(act)] : null;
  sv.hidden = !T.sieve || !T.recording || !bucket || bucket.sieved || !bucket.voxels;
  sv.textContent = `⛆ ${t('ui.sieve_bucket', { n: act })}`;
  sv.onclick = () => doCmd({ t: 'sieve', us: act });
}
function renderTabs() {
  const box = $('#tabs');
  box.replaceChildren();
  for (const p of panelList()) box.append(h('button', { 'aria-pressed': String(app.panel === p.id), onclick: () => (app.panel === p.id ? closePanel() : openPanel(p.id)) }, p.label));
  if (!app.st.ended) box.append(h('button', { class: 'end', onclick: endSeason }, t('ui.end')));
  else box.append(h('button', { class: 'end', onclick: () => showPaper() }, t('ui.paper')));
}
export function updateHud() {
  const st = app.st;
  if (!st) return;
  const rec = app.E.record(st, { lang: app.lang });
  $('#site-name').textContent = rec.site.name;
  const realm = st.meta?.from === 'opendorf' && st.meta.realmName ? `<p><b>${esc(t('ui.realm_from', { realm: st.meta.realmName }))}</b></p>` : '';
  $('#site-chip').onclick = () => ask(`<h3>${esc(rec.site.name)}</h3>${realm}<p>${esc(rec.site.note || '')}</p><p><i>${rec.site.kind === 'osm' ? t('ui.osm_note') : t('ui.fictional_note')}</i></p>${linksOf(rec.site)}`);
  syncRealmLinks();
  const m = Math.round(st.minutes);
  const day = Math.floor(m / 480) + 1; const mins = (m % 480) + 8 * 60;
  $('#clock').textContent = `${t('ui.time', { d: day, h: `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}` })}${st.grant ? ` / ${st.grant.days}` : ''}`;
  $('#clock').classList.toggle('warn', !!(st.grant && app.E.seasonOver(st)));
  const ls = $('#live-score');
  ls.hidden = !st.toggles.live_score;
  if (!ls.hidden) { const sc = app.E.score(st); ls.textContent = `${t('ui.score')} ${sc.total}`; }
  $('#btn-menu').onclick = () => { if (app.coop) app.coop.leave(); app.coop = null; showScreen('title'); $('#btn-resume').hidden = !store.get('save'); };
  renderTools();
}
/** The way back to the OpenDorf realm, in the HUD and on the report, when the dig came from one. */
export function syncRealmLinks() {
  const m = app.st?.meta;
  const back = m?.from === 'opendorf' ? safeBack(m.back) : '';
  for (const a of $$('[data-realm-link]')) {
    a.hidden = !back;
    if (!back) { a.removeAttribute('href'); continue; }
    a.href = back;
    a.textContent = t('ui.realm_back');
    a.title = t('ui.realm_back_tip', { realm: m.realmName || 'OpenDorf' });
  }
}
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function linksOf(site) {
  const place = app.st.place ? app.E.G.places[app.st.place] : null;
  const wp = place?.wikipedia ? named(place.wikipedia) : app.st.meta?.wikipedia;
  const out = [];
  if (wp) out.push(`<a href="${wp}" target="_blank" rel="noopener">Wikipedia</a>`);
  if (site.wikidata) out.push(`<a href="https://www.wikidata.org/wiki/${site.wikidata}" target="_blank" rel="noopener">Wikidata ${site.wikidata}</a>`);
  if (site.osm) out.push(`<a href="https://www.openstreetmap.org/${site.osm}" target="_blank" rel="noopener">OpenStreetMap</a> (${t('ui.osm_attr')})`);
  return out.length ? `<p>${out.join(' · ')}</p>` : '';
}

// ---------------------------------------------------------------------------------------------
// Digging.
let pendingNew = false;
let pendingDig = null;
function onKey(e) {
  if ($('#dig').hidden || /input|textarea|select/i.test(e.target.tagName)) return;
  const k = Number(e.key);
  const list = toolsNow();
  if (k >= 1 && k <= list.length && funded(list[k - 1])) { app.tool = list[k - 1]; renderTools(); drawPreview(); syncMachines(); }
  if (e.key === 'n' && app.st.toggles.recording) { pendingNew = true; toast(t('ui.new_us')); }
  if (e.key === 'Escape') closePanel();
}
function onTap(x, y, button) {
  if (button === 2 || !app.st || app.st.ended) return;
  if (FIELD_TOOLS.includes(app.tool) || fw.pending) { fieldTap(x, y); return; }
  const fk = app.view.pickFind(x, y);
  if (fk) { liftFind(fk); return; }
  const p = app.view.pick(x, y);
  if (!p) return;
  digAt(p.x, p.y, p.z);
}
function liftFind(key) {
  if (String(key).startsWith('b')) return;
  doCmd({ t: 'lift', find: Number(key) });
}
export function digAt(x, y, z) {
  const st = app.st;
  const E = app.E;
  const rt = E.runtime(st);
  const me = st.players[app.seat];
  if (app.coop && !st.trenches.some((q) => q.by === app.seat)) { claimAt(x, y); return; }
  let us;
  if (st.toggles.recording) {
    if (pendingNew || !me.active) { us = 'new'; pendingNew = false; } else {
      us = me.active;
      // The hint: the soil here is not what this US has been.
      const u = st.us.find((q) => q.n === me.active);
      const here = rt.S.unit[x + rt.S.nx * (y + rt.S.ny * z)];
      if (st.toggles.hints && u && u.vol > 0 && E.trueUnitOf(st, u) !== here && E.exposed(st, x, y, z)) {
        pendingDig = { x, y, z };
        const box = $('#hint');
        box.replaceChildren(h('span', {}, t('ui.hint_new_us', { n: u.n })),
          h('button', { class: 'primary', onclick: () => { box.hidden = true; doCmd({ t: 'dig', tool: app.tool, ...pendingDig, us: 'new' }); } }, t('ui.hint_yes')),
          h('button', { onclick: () => { box.hidden = true; doCmd({ t: 'dig', tool: app.tool, ...pendingDig, us: u.n }); } }, t('ui.hint_no', { n: u.n })));
        box.hidden = false;
        return;
      }
    }
  }
  doCmd({ t: 'dig', tool: app.tool, x, y, z, ...(us !== undefined ? { us } : {}) });
}
function claimAt(x, y) {
  const slot = app.E.slots(app.st).find((s) => x >= s.box[0] && x <= s.box[2] && y >= s.box[1] && y <= s.box[3]);
  if (!slot) return;
  const owner = app.st.trenches.find((q) => q.slot === slot.slot);
  if (owner) { toast(t('ui.online_trench_taken', { who: app.st.players[owner.by]?.name || '?' }), true); return; }
  app.coop.claimTrench(slot.slot).then((r) => { if (!r.ok) toast(t('ui.online_trench_taken', { who: app.st.players.find((p) => p.peer === r.owner)?.name || '?' }), true); });
  toast(t('ui.online_waiting'));
}

/** Every command goes through here: applied now alone, or sent to the room and applied when it comes back. */
export function doCmd(c) {
  if (app.coop) { app.coop.send(c); return null; }
  const r = app.E.act(app.st, c, app.seat);
  afterCmd(r, c, app.seat);
  return r;
}
const FIELD_CMDS = ['survey', 'process', 'mark', 'unmark', 'detect', 'auger', 'strip', 'drive', 'heap', 'operate'];
export function afterCmd(r, c, seat) {
  const mine = seat === app.seat;
  const st = app.st;
  if (!r) return;
  if (c && FIELD_CMDS.includes(c.t)) {
    fieldAfter(r, c, mine);
    if (r.ok) { if (c.t === 'detect' && c.heap !== undefined) syncFinds(); updateHud(); if (app.panel) refreshPanel(); if (mine) save(); }
    return;
  }
  if (!r.ok) {
    if (!mine) return;
    const msg = { 'human-remains': 'ui.warn_human', 'find-on-top': 'ui.warn_find_on_top', 'outside-trench': 'ui.warn_outside', 'not-exposed': 'ui.warn_not_exposed', 'record-first': 'ui.warn_record_first', 'nothing-to-date': 'ui.sample_nothing', 'not-funded': 'ui.not_funded', 'season-over': 'ui.season_over', 'under-spoil': 'ui.machine_under_spoil', 'swing-radius': 'ui.machine_swing_dig' }[r.msg];
    if (msg) { toast(t(msg), true); sound.warn(); }
    return;
  }
  if (c?.t === 'dig') {
    app.view.update(r.removed);
    fieldAfter(r, c, mine);
    if (st.toggles.particles !== false) app.view.burst(r.removed);
    if (mine) {
      sound.dig(c.tool);
      if (r.warnings.includes('burial')) toast(t('ui.warn_burial'), false, 6000);
      else if (r.warnings.includes('mixed') && st.toggles.contamination) toast(t('ui.warn_mixed'), true);
      else if (r.warnings.includes('sequence') && st.toggles.sequence_warnings) toast(t('ui.warn_sequence'), true);
      if (r.exposed.length) {
        sound.find();
        if (st.toggles.recording) toast(t('ui.find_seen'));
        else showFind(st.finds.find((f) => f.n === r.exposed[r.exposed.length - 1]));
      }
    }
  }
  if (c?.t === 'lift' && r.entry && mine) { sound.find(); showFind(r.entry); }
  if (c?.t === 'lift' && r.burial !== undefined) { app.view.refresh(); if (mine) toast(t('ui.burial_done'), false, 4000); }
  if (c?.t === 'sieve' && mine) { sound.sieve(); toast(r.found.length ? t('ui.sieve_found', { n: r.found.length }) : t('ui.sieve_nothing')); if (r.found.length) showFind(st.finds.find((f) => f.n === r.found[r.found.length - 1])); }
  if (c?.t === 'us' && mine && r.us) toast(`US ${r.us}`);
  if (c?.t === 'trench' || c?.t === 'join') syncSlots();
  if (c?.t === 'end') { setTimeout(() => showPaper(), 200); }
  syncFinds();
  syncBurials();
  updateHud();
  if (app.panel) refreshPanel(c?.t === 'dig' && !['us', 'finds', 'drawings'].includes(app.panel));
  if (mine) {
    save();
    if (st.toggles.achievements !== false) app.ach.check(st, app.seat, { sitesDug: store.get('sites', []) });
  }
}

/** The finds lying in place, waiting to be recorded and lifted. */
function syncFinds() {
  const st = app.st;
  const S = app.E.runtime(st).S;
  const list = st.exposed.map((e) => { const f = S.finds[e.find - 1]; const d = app.E.G.finds[f.type]; return { key: e.find, x: f.x, y: f.y, z: f.z, dip: f.dip, az: f.az, spin: f.spin, model: d.model, color: d.color }; });
  app.view.setFinds(list);
}
function syncSlots() {
  const st = app.st;
  if (!st.shared) { app.view.setSlots([]); return; }
  const colors = ['#ffd166', '#06d6a0', '#ef476f', '#118ab2', '#f78c6b', '#8338ec', '#3a86ff', '#ff006e'];
  app.view.setSlots(app.E.slots(st).map((s) => {
    const tr = st.trenches.find((q) => q.slot === s.slot);
    return { box: s.box, color: tr ? (st.players[tr.by]?.color || colors[tr.by % colors.length]) : '#fffaf0' };
  }));
}
function syncBurials() {
  const st = app.st;
  const box = $('#burial-box');
  const b = st.burials.find((x) => !x.lifted);
  if (!b) { box.hidden = true; return; }
  box.replaceChildren(h('b', {}, `⚘ ${t('ui.burial')}`), h('div', {}, t('ui.warn_burial')),
    h('div', { class: 'row' },
      st.toggles.photo ? h('button', { disabled: b.photo, onclick: () => doCmd({ t: 'photo', burial: b.unit }) }, b.photo ? t('ui.sheet_photo_done') : t('ui.burial_photo')) : null,
      st.toggles.recording ? h('button', { onclick: () => { const us = st.us.find((u) => u.anchor === b.unit); if (us) openPanel('us', us.n); else { const r = doCmd({ t: 'us', ...firstCell(b.unit), activate: false }); if (r?.us) openPanel('us', r.us); } } }, t('ui.sheet', { n: '' })) : null,
      h('button', { class: 'primary', onclick: () => doCmd({ t: 'lift', burial: b.unit }) }, t('ui.burial_lift'))));
  box.hidden = false;
}
function firstCell(unit) {
  const rt = app.E.runtime(app.st);
  const S = rt.S;
  for (let i = 0; i < S.unit.length; i++) if (S.unit[i] === unit && !rt.dug[i]) { const x = i % S.nx; const y = Math.floor(i / S.nx) % S.ny; const z = Math.floor(i / (S.nx * S.ny)); if (app.E.exposed(app.st, x, y, z)) return { x, y, z }; }
  return {};
}

let popTimer = 0;
export async function showFind(entry) {
  if (!entry) return;
  const G = app.E.G;
  const d = G.finds[entry.type];
  const box = $('#finds-pop');
  const img = entry.human ? null : await thumb(entry.type);
  box.replaceChildren(...[
    h('span', { class: 'found' }, entry.human ? t('ui.burial_done') : t('ui.found')),
    img ? h('img', { src: img, alt: '' }) : null,
    h('b', {}, named(d.name)),
    h('div', {}, years(d.from, d.to)),
    h('div', { class: 'meta' }, [entry.us ? `US ${entry.us}` : '', entry.how === 'sieve' ? t('ui.from_sieve') : entry.how === 'documented' ? t('ui.documented') : t('ui.in_situ'), entry.damaged ? t('ui.damaged') : ''].filter(Boolean).join(' · ')),
    entry.coords ? h('div', { class: 'meta' }, t('ui.coords', { x: entry.coords[0], y: entry.coords[1], z: entry.coords[2] })) : null].filter(Boolean));
  box.hidden = false;
  box.style.animation = 'none'; void box.offsetWidth; box.style.animation = '';
  clearTimeout(popTimer);
  popTimer = setTimeout(() => { box.hidden = true; }, 4200);
}
/** A find type's thumbnail (rendered once, then kept). */
export async function thumb(type) {
  if (app.thumbs.has(type)) return app.thumbs.get(type);
  const { renderThumb } = await import('../vendor/openstrata/src/models.js');
  const d = app.E.G.finds[type];
  let url = '';
  try { url = renderThumb(THREE, app.view.renderer, d.model, d.color, 96); } catch (e) { console.warn(e); }
  app.thumbs.set(type, url);
  return url;
}

function onHover(x, y) {
  const st = app.st;
  if (!st || $('#dig').hidden) return;
  const p = app.view.pick(x, y);
  const box = $('#hover');
  if (!p) { app.view.highlight(null); box.hidden = true; return; }
  const tool = app.E.G.tools[app.tool];
  app.view.highlight({ ...p, box: app.E.footprint(st, app.tool), color: tool.follows ? 0xfff3c4 : 0xffb38a });
  const S = app.E.runtime(st).S;
  const u = S.units[S.unit[p.x + S.nx * (p.y + S.ny * p.z)]];
  const c = app.E.coords(st, p.x, p.y, p.z);
  const soil = st.toggles.hints && u ? ` · ${named(app.E.G.soils[u.soil]?.name)}` : '';
  box.textContent = `${t('ui.coords', { x: c[0], y: c[1], z: c[2] })}${soil}`;
  box.style.left = `${x}px`; box.style.top = `${y}px`;
  box.hidden = false;
}

async function endSeason() {
  if (app.st.ended) { showPaper(); return; }
  if (app.coop && app.coop.rt.host !== app.coop.rt.you) { toast(t('ui.online_host_only'), true); return; }
  if (!(await ask(`<p>${t('ui.end_confirm')}</p>`))) return;
  doCmd({ t: 'end' });
}

// ---------------------------------------------------------------------------------------------
// Shared digs: js/net.js calls these.
async function startShared(coop) {
  app.coop = coop;
  app.seat = coop.seat ?? 0;
  await enterDig(coop.st);
}
function onSharedChange(r, c, seat) {
  if (!app.st || app.st !== app.coop?.st) return;
  app.seat = app.coop.seat ?? app.seat;
  afterCmd(r, c, seat);
}

boot().catch((e) => { console.error(e); document.body.append(h('pre', { style: { color: '#fff', padding: '1rem' } }, String(e.stack || e))); window.WavedashHook?.ready(); });
