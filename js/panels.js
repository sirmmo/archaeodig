// The dig's panels, in a drawer: the US and their sheets (scheda US), the finds (the register, or
// the collection in the light mode), the Harris matrix, the phases and their dates, the drawings
// (plan and sections), the diary, the exports, and the team in a shared dig. Which panels there
// are follows the dig's toggles.
import * as THREE from 'three';
import { app, $, t, h, toast, years, named, hex, download } from './app.js';
import { doCmd, thumb } from './main.js';
import { renderThumb } from '../vendor/openstrata/src/models.js';
import { parseColour, colourHex, HUES } from '../vendor/openstrata/src/colour.js';
import { surveyPanel, machinePanel, surveyOn } from './fieldwork.js';
import { missionPanel } from './career.js';

const INTERPS = ['natural', 'topsoil', 'backfill', 'occupation', 'dump', 'aeolian', 'flood', 'slope', 'bank', 'floor', 'street', 'hearth', 'wall', 'enclosure-wall', 'pillar', 'mastaba',
  'collapse', 'burnt-layer', 'pit-fill', 'cesspit-fill', 'well-fill', 'shaft-fill', 'ditch-fill', 'foundation-fill', 'robber-fill', 'grave-fill', 'post-pipe', 'post-packing', 'portico-footing',
  'well-lining', 'cesspit-lining', 'inhumation', 'pit-cut', 'cesspit-cut', 'well-cut', 'shaft-cut', 'posthole-cut', 'ditch-cut', 'foundation-cut', 'robber-cut', 'grave-cut', 'destruction-interface', 'erosion-interface'];
const KINDS = ['deposit', 'cut', 'structure', 'natural', 'interface'];
const TEXTURES = ['clay', 'silty-clay', 'silt', 'sandy-silt', 'sand', 'gravel', 'rubble', 'organic', 'ash', 'masonry'];
const COMPACTIONS = ['loose', 'medium', 'compact', 'hard'];
const RELS = ['above', 'below', 'cuts', 'cut_by', 'fills', 'filled_by', 'abuts', 'abutted_by', 'same'];

export function panelList() {
  const T = app.st.toggles;
  const out = [];
  if (app.st.mission && T.missions) out.push({ id: 'mission', label: t('ui.panel_mission') });
  if (surveyOn() || T.auger || T.metal_detector) out.push({ id: 'survey', label: t('ui.panel_survey') });
  if (T.machines) out.push({ id: 'machines', label: t('ui.panel_machines') });
  if (T.recording) out.push({ id: 'us', label: t('ui.panel_us') });
  out.push({ id: 'finds', label: T.recording ? t('ui.panel_finds') : t('ui.panel_collection') });
  if (T.matrix) out.push({ id: 'matrix', label: t('ui.panel_matrix') });
  if (T.dating) out.push({ id: 'phases', label: t('ui.panel_phases') });
  if (T.plans) out.push({ id: 'drawings', label: t('ui.panel_drawings') });
  if (T.interpretation) out.push({ id: 'diary', label: t('ui.panel_diary') });
  if (app.st.shared) out.push({ id: 'players', label: t('ui.panel_players') });
  out.push({ id: 'export', label: t('ui.panel_export') });
  return out;
}

let focus = null;
export function openPanel(id, arg) {
  app.panel = id;
  focus = arg ?? null;
  $('#drawer').hidden = false;
  $('#drawer-close').onclick = closePanel;
  refreshPanel();
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-pressed', String(b.textContent === panelList().find((p) => p.id === id)?.label));
}
export function closePanel() {
  app.panel = null;
  $('#drawer').hidden = true;
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-pressed', 'false');
}
/** Redraws the open panel (`light`: only cheap parts, after a dig). */
export function refreshPanel(light = false) {
  if (!app.panel || !app.st) return;
  if (light && ['matrix', 'phases', 'export', 'diary', 'players', 'survey', 'mission'].includes(app.panel)) return;
  const def = panelList().find((p) => p.id === app.panel);
  if (!def) { closePanel(); return; }
  $('#drawer-title').textContent = def.label;
  const body = $('#drawer-body');
  const keep = body.scrollTop;
  const active = document.activeElement;
  if (active && body.contains(active) && /textarea|input/i.test(active.tagName) && active.type !== 'checkbox') return;   // do not wipe what is being typed
  body.replaceChildren(...[RENDER[app.panel]()].flat().filter(Boolean));
  body.scrollTop = keep;
}

const usLabel = (n) => `US ${n}`;
const truthOf = (u) => app.E.trueUnitOf(app.st, u);

// ---------------------------------------------------------------------------------------------
const RENDER = {
  survey() { return surveyPanel(() => refreshPanel()); },
  machines() { return machinePanel(); },
  mission() { return missionPanel(); },
  us() {
    const st = app.st;
    const me = st.players[app.seat];
    if (focus === null && me.active) focus = me.active;
    const u = st.us.find((x) => x.n === focus);
    const list = h('div', { class: 'list' }, st.us.slice().reverse().map((x) => {
      const q = app.E.sheetQuality(st, x);
      const rgb = sampleRgb(x);
      return h('button', { class: 'item', onclick: () => { focus = x.n; refreshPanel(); } },
        h('i', { class: 'swatch', style: { background: rgb ? hex(rgb) : 'transparent' } }),
        h('span', { class: 'txt' }, h('b', {}, usLabel(x.n)), ' ', x.sheet.interp ? t(`interp.${x.sheet.interp}`) : '', h('small', {}, `${Math.round(q.complete * 100)}% · ${(x.vol * app.E.G.game.voxel ** 3).toFixed(3)} m³${x.n === me.active ? ' · ◉' : ''}`)));
    }));
    return [u ? sheet(u) : null, h('h4', {}, `US (${st.us.length})`), list];
  },

  finds() {
    const st = app.st;
    const G = app.E.G;
    const items = st.finds.slice().reverse();
    const list = h('div', { class: 'list' });
    for (const f of items.slice(0, 200)) {
      const d = G.finds[f.type];
      const img = h('img', { alt: '' });
      if (!f.human) thumb(f.type).then((src) => { img.src = src; });
      list.append(h('div', { class: 'item' }, f.human ? h('i', { class: 'swatch', style: { background: '#ddd3c0' } }) : img,
        h('span', { class: 'txt' }, h('b', {}, named(d.name)), h('small', {}, years(d.from, d.to)),
          h('small', {}, [f.us ? usLabel(f.us) : '', f.how === 'sieve' ? t('ui.from_sieve') : f.how === 'documented' ? t('ui.documented') : t('ui.in_situ'), f.damaged ? t('ui.damaged') : '', f.coords ? `${f.coords.join(' / ')} m` : ''].filter(Boolean).join(' · ')))));
    }
    const exposed = st.exposed.length ? h('p', { class: 'okline' }, `${t('ui.find_seen')} ×${st.exposed.length} — ${t('ui.lift')}`) : null;
    return [exposed, h('p', { class: 'small' }, `${st.finds.length} · ${t('ui.volume', { v: (st.players.reduce((a, p) => a + p.dug, 0) * G.game.voxel ** 3).toFixed(2) })}`), list];
  },

  matrix() {
    const st = app.st;
    const a = h('select', {}, st.us.map((u) => h('option', { value: u.n }, usLabel(u.n))));
    const rel = h('select', {}, RELS.map((r) => h('option', { value: r }, t(`rel.${r}`))));
    const b = h('select', {}, st.us.map((u) => h('option', { value: u.n }, usLabel(u.n))));
    if (st.us.length > 1) b.value = st.us[st.us.length - 2].n;
    const add = h('button', { class: 'primary', onclick: () => doCmd({ t: 'rel', a: Number(a.value), rel: rel.value, b: Number(b.value) }) }, '+');
    const edges = h('div', { class: 'list' }, st.edges.map((e) => h('div', { class: 'item' },
      h('span', { class: 'txt' }, `${usLabel(e.wa ?? e.a)} `, h('i', {}, t(`rel.${e.word || e.rel}`)), ` ${usLabel(e.wb ?? e.b)}`, h('small', {}, st.players[e.by]?.name || '')),
      h('button', { class: 'ghost icon', onclick: () => doCmd({ t: 'unrel', a: e.a, b: e.b }) }, '✕'))));
    const rec = app.E.record(st, { lang: app.lang });
    const cyc = app.E.M.cycles(st.us.map((u) => u.n), st.edges);
    const sc = st.ended ? app.E.score(st) : null;
    const svg = h('div', { class: 'svgbox', html: st.edges.length ? app.E.D.matrixSvg(rec, { judged: sc?.matrix?.judged }) : '' });
    return [
      h('div', { class: 'matrix-form' }, a, rel, b, add),
      cyc.length ? h('p', { class: 'warnline' }, t('ui.matrix_cycle', { c: cyc.map((c) => c.join('→')).join('; ') })) : null,
      st.edges.length ? svg : h('p', { class: 'note' }, t('ui.matrix_empty')),
      sc?.matrix ? h('p', { class: 'okline' }, `precision ${Math.round(sc.matrix.precision * 100)}% · recall ${Math.round(sc.matrix.recall * 100)}%`) : null,
      edges,
      h('p', { class: 'note' }, t('ui.matrix_strata_note')),
    ];
  },

  phases() {
    const st = app.st;
    const E = app.E;
    const G = E.G;
    // The brackets from the recorded matrix: TPQ from each US's finds, TAQ from radiocarbon above.
    const g = E.M.graph(st.us.map((u) => u.n), st.edges);
    const low = new Map(); const high = new Map();
    for (const u of st.us) {
      const fs = st.finds.filter((f) => f.us === u.n && !f.human).map((f) => G.finds[f.type]);
      const best = E.dating.tpqOf(fs);
      if (best) low.set(g.rep(u.n), Math.max(low.get(g.rep(u.n)) ?? -Infinity, best.from));
      for (const s of st.samples.filter((x) => x.us === u.n && x.kind === 'radiocarbon')) high.set(g.rep(u.n), Math.min(high.get(g.rep(u.n)) ?? Infinity, s.result.to));
    }
    const br = E.dating.brackets(g.succ, low, high);
    const out = [];
    for (const ph of st.phases) {
      const name = h('input', { value: ph.name, placeholder: t('ui.phase_name'), onchange: (e) => doCmd({ t: 'phase', id: ph.id, name: e.target.value }) });
      const from = h('input', { type: 'number', value: ph.from ?? '', style: { width: '6em' }, onchange: (e) => doCmd({ t: 'phase', id: ph.id, from: e.target.value === '' ? null : Number(e.target.value) }) });
      const to = h('input', { type: 'number', value: ph.to ?? '', style: { width: '6em' }, onchange: (e) => doCmd({ t: 'phase', id: ph.id, to: e.target.value === '' ? null : Number(e.target.value) }) });
      const checks = h('div', { class: 'incl' }, st.us.map((u) => h('label', {}, h('input', { type: 'checkbox', checked: ph.us.includes(u.n), onchange: (e) => doCmd({ t: 'phase', id: ph.id, us: e.target.checked ? [...ph.us, u.n] : ph.us.filter((x) => x !== u.n) }) }), u.n)));
      let tpq = null; let taq = null; let conflict = false;
      for (const n of ph.us) { const b = br.get(g.rep(n)); if (!b) continue; if (b.tpq !== null && (tpq === null || b.tpq > tpq)) tpq = b.tpq; if (b.taq !== null && (taq === null || b.taq < taq)) taq = b.taq; conflict ||= b.conflict; }
      out.push(h('div', { class: 'sheet' }, h('h4', {}, ph.id, h('button', { class: 'ghost icon', onclick: () => doCmd({ t: 'unphase', id: ph.id }) }, '✕')),
        h('label', {}, t('ui.phase_name'), name), h('label', {}, `${t('ui.phase_from')} / ${t('ui.phase_to')}`, h('span', {}, from, ' – ', to)),
        h('div', {}, t('ui.phase_us')), checks,
        h('p', { class: conflict ? 'warnline' : 'stats' }, conflict ? t('ui.phase_conflict') : t('ui.phase_bracket', { a: tpq === null ? '—' : years(tpq, tpq), b: taq === null ? '—' : years(taq, taq) }))));
    }
    return [h('button', { class: 'primary', onclick: () => doCmd({ t: 'phase', name: '' }) }, t('ui.phase_add')), ...out];
  },

  drawings() {
    const st = app.st;
    const S = app.E.site(st);
    const rec = app.E.record(st, { lang: app.lang });
    const axis = focus?.axis || 'x';
    const len = axis === 'x' ? S.ny : S.nx;
    const at = focus?.at ?? app.E.D.bestSection(app.E.G, st, axis);
    const slider = h('input', { type: 'range', min: 0, max: len - 1, value: at, oninput: (e) => { focus = { axis, at: Number(e.target.value) }; sec.innerHTML = app.E.D.sectionSvg(app.E.G, st, rec, { axis, at: Number(e.target.value), pxm: 32 }); } });
    const sec = h('div', { class: 'svgbox', html: app.E.D.sectionSvg(app.E.G, st, rec, { axis, at, pxm: 32 }) });
    return [
      h('h4', {}, t('ui.drawings_plan')), h('div', { class: 'svgbox', html: app.E.D.planSvg(app.E.G, st, rec, { pxm: 32 }) }),
      h('h4', {}, t('ui.drawings_section')),
      h('div', { class: 'toggle-line' }, h('button', { 'aria-pressed': String(axis === 'x'), onclick: () => { focus = { axis: 'x', at: app.E.D.bestSection(app.E.G, st, 'x') }; refreshPanel(); } }, t('ui.drawings_we')), h('button', { 'aria-pressed': String(axis === 'y'), onclick: () => { focus = { axis: 'y', at: app.E.D.bestSection(app.E.G, st, 'y') }; refreshPanel(); } }, t('ui.drawings_sn')), slider),
      sec,
    ];
  },

  diary() {
    const st = app.st;
    const ta = h('textarea', { placeholder: t('ui.diary_placeholder') });
    return [ta, h('button', { class: 'primary', onclick: () => { if (ta.value.trim()) { doCmd({ t: 'note', text: ta.value.trim() }); ta.value = ''; } } }, t('ui.diary_add')),
      h('div', { class: 'list' }, st.notes.slice().reverse().map((n) => h('div', { class: 'item' }, h('span', { class: 'txt' }, n.text, h('small', {}, st.players[n.by]?.name || '')))))];
  },

  players() {
    const st = app.st;
    const sc = app.E.score(st);
    return [h('div', { class: 'players' }, st.players.map((p) => {
      const s = sc.players[p.i];
      const tr = st.trenches.filter((q) => q.by === p.i).map((q) => `T${q.slot + 1}`).join(', ');
      return h('div', { class: 'p' }, h('i', { class: 'dot', style: { background: p.color || '#ccc' } }), h('b', {}, p.name), h('span', { class: 'small' }, `${tr || '—'} · ${(p.dug * app.E.site(st).voxel ** 3).toFixed(2)} m³ · doc ${s.doc}`));
    })), app.coop ? h('p', { class: 'small' }, t('ui.online_code_share', { c: app.coop.rt.room })) : null];
  },

  export() {
    const st = app.st;
    const E = app.E;
    const files = () => E.exports(st, { lang: app.lang });
    const base = () => Object.keys(files())[0].replace(/-matrix\.csv$/, '');
    const one = (suffix, type) => () => { const f = files(); const k = Object.keys(f).find((x) => x.endsWith(suffix)); download(k.split('/').pop(), f[k], type); if (suffix.includes('strata')) app.ach.check(st, app.seat, { exported: true }); };
    const zipOf = (fs, name) => download(name, new Blob([E.X.zip(fs)], { type: 'application/zip' }));
    const btn = (k, fn) => h('button', { onclick: fn }, t(k));
    const canTruth = st.ended && st.toggles.truth_reveal !== false;
    return [h('div', { class: 'exports' },
      btn('ui.export_all', () => zipOf(files(), `${base()}.zip`)),
      canTruth ? btn('ui.export_truth', () => zipOf(E.exports(st, { lang: app.lang, truth: true }), `${base()}-truth.zip`)) : null,
      btn('ui.export_report_md', one('-report.md', 'text/markdown')),
      btn('ui.export_report_html', one('-report.html', 'text/html')),
      btn('ui.export_matrix_csv', one('-matrix.csv', 'text/csv')),
      btn('ui.export_matrix_graphml', one('-matrix.graphml', 'application/xml')),
      btn('ui.export_matrix_lst', one('-matrix.lst', 'text/plain')),
      btn('ui.export_strata', one('.strata.json', 'application/json')),
      btn('ui.export_strata_src', () => { const f = files(); const src = Object.fromEntries(Object.entries(f).filter(([k]) => k.includes('-strata/')).map(([k, v]) => [k.split('/').pop(), v])); zipOf(src, `${base()}-strata-source.zip`); app.ach.check(st, app.seat, { exported: true }); }),
      btn('ui.export_finds', one('-finds.csv', 'text/csv')),
      btn('ui.export_plans', one('-plans.geojson', 'application/geo+json')),
      btn('ui.export_svg', () => { const f = files(); zipOf(Object.fromEntries(Object.entries(f).filter(([k]) => k.endsWith('.svg'))), `${base()}-drawings.zip`); }),
      btn('ui.export_wk', () => exportCollection())),
    h('p', { class: 'note' }, t('ui.matrix_strata_note'), ' ', h('a', { href: 'https://www.openhistorymap.org/strata/', target: '_blank', rel: 'noopener' }, 'openhistorymap.org/strata')),
    h('p', { class: 'note' }, t('ui.export_wk_note'), ' ', h('a', { href: 'https://ingmmo.com/wunderkammer/', target: '_blank', rel: 'noopener' }, 'Wunderkammer'))];
  },
};

async function exportCollection() {
  toast(t('ui.export_making'));
  const st = app.st;
  const images = {};
  const byType = new Map();
  for (const f of st.finds) {
    if (f.human) continue;
    if (!byType.has(f.type)) { const d = app.E.G.finds[f.type]; let url = ''; try { url = renderThumb(THREE, app.view.renderer, d.model, d.color, 96); } catch { url = ''; } byType.set(f.type, url); }
    images[f.n] = byType.get(f.type);
  }
  const col = app.E.collection(st, { images, lang: app.lang, generator: 'ArchaeoDig 0.1.0' });
  download(`${col.id}.wunderkammer.json`, JSON.stringify(col), 'application/json');
}

/** The soil as seen in the trench: the colour of the US's majority unit, with its specks. */
function sampleRgb(u) {
  const S = app.E.site(app.st);
  const unit = S.units[truthOf(u)];
  return unit ? app.E.G.soils[unit.soil]?.rgb : null;
}

function sheet(u) {
  const st = app.st;
  const E = app.E;
  const G = E.G;
  const s = u.sheet;
  const set = (k, v) => doCmd({ t: 'sheet', us: u.n, fields: { [k]: v } });
  const sel = (k, opts, prefix) => h('select', { onchange: (e) => set(k, e.target.value) }, h('option', { value: '' }, '—'), opts.map((o) => h('option', { value: o, selected: s[k] === o }, t(`${prefix}.${o}`))));
  const neg = s.kind === 'cut' || s.kind === 'interface';
  const rgb = sampleRgb(u);
  const finds = st.finds.filter((f) => f.us === u.n);
  const tpq = E.dating.tpqOf(finds.filter((f) => !f.human).map((f) => G.finds[f.type]));
  const incl = h('div', { class: 'incl' }, Object.keys(G.inclusions).map((id) => h('label', {}, h('input', { type: 'checkbox', checked: (s.inclusions || []).includes(id), onchange: (e) => set('inclusions', e.target.checked ? [...(s.inclusions || []), id] : (s.inclusions || []).filter((x) => x !== id)) }), t(`inclusion.${id}`))));
  const samples = st.samples.filter((x) => x.us === u.n);
  const T = st.toggles;
  return h('div', { class: 'sheet' },
    h('h4', {}, t('ui.sheet', { n: u.n }), h('small', {}, st.shared && st.players[u.sheetBy ?? u.by]?.name ? t('ui.sheet_by', { who: st.players[u.sheetBy ?? u.by].name }) : '')),
    !neg && rgb ? h('div', { class: 'sample-swatch' }, h('i', { style: { background: hex(rgb) } }), t('ui.sheet_sample')) : null,
    h('label', {}, t('ui.sheet_kind'), sel('kind', KINDS, 'kind')),
    !neg ? h('label', {}, t('ui.sheet_colour'), colourPicker(s.colour, (v) => set('colour', v))) : null,
    !neg ? h('label', {}, t('ui.sheet_texture'), sel('texture', TEXTURES, 'texture')) : null,
    !neg ? h('label', {}, t('ui.sheet_compaction'), sel('compaction', COMPACTIONS, 'compaction')) : null,
    !neg ? h('div', {}, t('ui.sheet_inclusions'), incl) : null,
    h('label', {}, t('ui.sheet_interp'), sel('interp', INTERPS, 'interp')),
    h('div', {}, t('ui.sheet_description')),
    h('textarea', { onchange: (e) => set('description', e.target.value) }, s.description || ''),
    h('div', { class: 'stats' }, `${(u.vol * E.site(st).voxel ** 3).toFixed(3)} m³ · ${t('ui.sheet_finds', { n: finds.length })}${tpq ? ` · ${t('ui.sheet_tpq', { y: years(tpq.from, tpq.from) })}` : ''}${u.origin ? ` · ${E.coords(st, ...u.origin).join(' / ')} m` : ''}`),
    samples.map((x) => h('div', { class: 'stats' }, sampleText(x))),
    h('div', { class: 'actions' },
      h('button', { onclick: () => doCmd({ t: 'active', us: u.n }) }, t('ui.sheet_dig_into')),
      T.photo ? h('button', { disabled: u.photo, onclick: () => doCmd({ t: 'photo', us: u.n }) }, u.photo ? `✓ ${t('ui.sheet_photo_done')}` : `📷 ${t('ui.sheet_photo')}`) : null,
      !neg ? h('button', { onclick: () => { const r = doCmd({ t: 'us', neg: u.n, activate: false }); if (r && !r.found) toast(t('ui.sheet_neg_none'), true); if (r?.us) { focus = r.us; refreshPanel(); } } }, t('ui.sheet_neg')) : null,
      T.sieve && st.buckets[String(u.n)] && !st.buckets[String(u.n)].sieved && st.buckets[String(u.n)].voxels ? h('button', { onclick: () => doCmd({ t: 'sieve', us: u.n }) }, t('ui.sieve_bucket', { n: u.n })) : null,
      T.samples ? ['radiocarbon', 'soil', 'bone'].map((k) => h('button', { onclick: () => doCmd({ t: 'sample', us: u.n, kind: k }) }, `⚗ ${t(`ui.sample_${k}`)}`)) : null));
}

function sampleText(x) {
  const r = x.result;
  if (x.kind === 'radiocarbon') return t('ui.sample_result_c14', { m: r.material, a: years(r.from, r.from), b: years(r.to, r.to) });
  if (x.kind === 'soil') return t('ui.sample_result_soil', { t: t(`texture.${r.texture}`), c: t(`compaction.${r.compaction}`), i: r.inclusions.map((i) => t(`inclusion.${i}`)).join(', ') || '—' });
  if (x.kind === 'bone') return t('ui.sample_result_bone', { list: r.taxa.map((k) => named(app.E.G.finds[k].name)).join(', ') || '—' });
  return '';
}

/** The colour chart: a family, then a grid of value (rows, light on top) by chroma (columns). */
let chartFam = null;
function colourPicker(current, onPick) {
  const cur = parseColour(current);
  chartFam = chartFam || cur?.hue || 'BR';
  const wrap = h('div', {});
  const draw = () => {
    wrap.replaceChildren();
    wrap.append(h('div', { class: 'chart-fams' }, HUES.map((f) => h('button', { type: 'button', 'aria-pressed': String(f.id === chartFam), title: named(f.name), onclick: () => { chartFam = f.id; draw(); } }, f.id))));
    const fam = HUES.find((f) => f.id === chartFam);
    const chromas = fam.neutral ? [0] : [1, 2, 3, 4, 5, 6, 8];
    const grid = h('div', { class: 'chart', style: { gridTemplateColumns: `repeat(${chromas.length}, minmax(0, 1fr))`, maxWidth: `${chromas.length * 30}px` } });
    for (let v = 8; v >= 2; v--) for (const c of chromas) {
      const code = `${fam.id} ${v}/${c}`;
      grid.append(h('button', { type: 'button', title: code, 'aria-pressed': String(current === code), style: { background: colourHex({ hue: fam.id, value: v, chroma: c }) }, onclick: () => onPick(code) }));
    }
    wrap.append(grid, h('div', { class: 'stats' }, current || '—'));
  };
  draw();
  return wrap;
}
