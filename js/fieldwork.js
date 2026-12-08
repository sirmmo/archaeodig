// Fieldwork beyond the trowel: the ground sensors (magnetometry, earth resistance, GPR, the metal
// detector, the auger and the core), the marks of interpretation, and the machines (a mini-digger
// and a crawler excavator, a toothless bucket, the spoil heap). The engine (OpenStrata's
// geophysics, fieldwork and machines) does the physics and the judging; this draws the maps on the
// ground and in the panel, the machines and their arm's work, and turns taps into commands.
import { app, $, t, h, toast, hex, download } from './app.js';
import { doCmd, renderToolsLater } from './main.js';

export const FIELD_TOOLS = ['auger', 'detector', 'mark', 'machine'];
export const FIELD_ICONS = {
  auger: '<path d="M16 3v6M11 9h10M16 9v18M13 14l6 2M13 18l6 2M13 22l6 2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  detector: '<path d="M7 26 19 10M19 10l4-2M5 27a5 3 0 1 0 8 0 5 3 0 1 0-8 0M24 6c2 1 3 3 3 5M26 3c3 2 4 5 4 8" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>',
  mark: '<path d="M9 28V5M9 6h14l-4 5 4 5H9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>',
  machine: '<path d="M3 25h17M4 25a3 3 0 0 0 0-5h14a3 3 0 0 1 0 5M7 20v-5h8v5M15 15l6-9 7 5-2 5M26 16l-3 4h4z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round"/>',
};
const KIND_COLOURS = { pit: '#c0392b', ditch: '#2e86c1', wall: '#f1c40f', hearth: '#e67e22', floor: '#9b59b6', void: '#1abc9c', metal: '#bdc3c7', modern: '#7f8c8d', natural: '#a0845c' };

/** The local view state (what is shown, not the dig: that is the engine's). */
export const fw = { show: null, opacity: 0.75, depth: 0.5, palette: null, line: null, a: null, preview: null, pending: null, running: false, machine: null, banter: [], lastStrip: null, markKind: 'pit', radar: null };

const T = () => app.st.toggles;
export const surveyOn = () => !!(T().magnetometry || T().resistance || T().gpr);
export const anyField = () => surveyOn() || T().metal_detector || T().auger || T().machines;

/** The tools on the bar beyond the hand tools: those the dig's toggles (and grant) allow. */
export function fieldTools() {
  const E = app.E; const st = app.st; const out = [];
  const inst = (k) => Object.values(E.G.instruments).filter((i) => i.kind === k && (!i.toggle || st.toggles[i.toggle]));
  if (st.toggles.auger && inst('auger').concat(inst('core')).length) out.push('auger');
  if (st.toggles.metal_detector && inst('metal').length) out.push('detector');
  if (surveyOn()) out.push('mark');
  if (st.toggles.machines && Object.keys(E.G.machines).length) out.push('machine');
  return out;
}
/** Whether the grant pays for a tool of the bar. */
export function fieldFunded(id) {
  const E = app.E; const st = app.st;
  if (id === 'auger') return Object.values(E.G.instruments).some((i) => ['auger', 'core'].includes(i.kind) && E.funded(st, 'instrument', i.id));
  if (id === 'detector') return Object.values(E.G.instruments).some((i) => i.kind === 'metal' && E.funded(st, 'instrument', i.id));
  if (id === 'machine') return Object.keys(E.G.machines).some((m) => E.funded(st, 'machine', m));
  if (id === 'mark') return true;
  return true;
}
const machineId = () => {
  const ids = Object.keys(app.E.G.machines).filter((m) => app.E.funded(app.st, 'machine', m));
  if (!ids.includes(fw.machine)) fw.machine = ids.includes('excavator') && !app.st.grant ? 'excavator' : ids[0] || null;
  return fw.machine;
};

// ---------------------------------------------------------------------------------------------
// Taps with a fieldwork tool.
export function fieldTap(sx, sy) {
  const st = app.st; const E = app.E; const view = app.view;
  const S = E.site(st); const v = S.voxel;
  if (fw.pending === 'heap' || fw.pending === 'drive') {
    const g = view.pickGround(sx, sy);
    if (!g) return;
    const what = fw.pending; fw.pending = null;
    if (what === 'heap') doCmd({ t: 'heap', x: +g[0].toFixed(2), y: +g[1].toFixed(2) });
    else doCmd({ t: 'drive', machine: machineId(), x: +g[0].toFixed(2), y: +g[1].toFixed(2) });
    renderBar();
    return;
  }
  const p = view.pick(sx, sy);
  if (app.tool === 'auger') {
    if (!p) return;
    const inst = fw.corer && E.funded(st, 'instrument', 'corer') && st.toggles.auger ? 'corer' : 'auger';
    doCmd({ t: 'auger', inst, x: p.x, y: p.y });
  } else if (app.tool === 'detector') {
    if (!p) return;
    const r = Math.round(1 / v);
    doCmd({ t: 'detect', box: [Math.max(0, p.x - r), Math.max(0, p.y - r), Math.min(S.nx - 1, p.x + r), Math.min(S.ny - 1, p.y + r)] });
  } else if (app.tool === 'mark') {
    if (!p) return;
    const xm = +((p.x + 0.5) * v).toFixed(2); const ym = +((p.y + 0.5) * v).toFixed(2);
    doCmd({ t: 'mark', kind: fw.markKind, x: xm, y: ym, r: fw.markR || 0.75, survey: fw.show ?? null });
  } else if (app.tool === 'machine') {
    if (!p) return;
    if (!fw.a) { fw.a = [p.x, p.y]; fw.line = null; drawPreview(); renderBar(); toast(t('ui.machine_pick_end')); return; }
    fw.line = { a: fw.a, b: [p.x, p.y] }; fw.a = null;
    drawPreview(); renderBar();
    // Light: the assist strips the lane to the horizon at once.
    if (st.preset === 'light' && st.toggles.machine_assist) stripRun(true);
  }
}

/** Strokes along the chosen line: one spit, or (with the assist) spit after spit until it says stop. */
export function stripRun(assist, one = false) {
  if (!fw.line || fw.running) return;
  const id = machineId();
  if (!id) { toast(t('ui.machine_none'), true); return; }
  fw.running = { assist, one, n: 0 };
  renderBar();
  spit();
}
function spit() {
  const run = fw.running;
  if (!run) return;
  run.n++;
  const c = { t: 'strip', machine: machineId(), a: fw.line.a, b: fw.line.b, ...(run.assist ? { assist: 1 } : {}) };
  doCmd(c);
}
export function stopRun() { fw.running = false; renderBar(); }

function banter(key, args) {
  if (!app.st.toggles.banter) return;
  const line = app.tr(`banter.${key}`, args || {}, app.st.cmds.length);
  fw.banter.push(line); if (fw.banter.length > 6) fw.banter.shift();
  const b = $('#banter');
  if (b) { b.textContent = `🚜 ${line}`; b.hidden = false; clearTimeout(banter.tm); banter.tm = setTimeout(() => { b.hidden = true; }, 4200); }
}

/** After a command of this module was applied (ours or, in a shared dig, someone's). */
export function fieldAfter(r, c, mine) {
  const st = app.st; const view = app.view;
  if (!c) return;
  if (c.t === 'strip' || c.t === 'drive') {
    if (r.ok && r.removed?.length) view.update(r.removed);
    if (r.ok && c.t === 'strip') {
      const S = app.E.site(st); const v = S.voxel;
      const hp = st.mach.heaps.find((x) => x.n === st.mach.heap);
      syncMachines();
      view.animateMachine(c.machine, { a: [(c.a[0] + 0.5) * v, (c.a[1] + 0.5) * v], b: [(c.b[0] + 0.5) * v, (c.b[1] + 0.5) * v], heap: hp ? [hp.x, hp.y] : null, drop: 0.25, ms: 1500 });
      if (mine) fw.lastStrip = r;
    } else syncMachines();
    syncHeaps();
    if (mine) {
      if (!r.ok) {
        if (r.msg === 'drive-first' && r.at && st.toggles.machine_manual) { doCmd({ t: 'drive', machine: c.machine, x: +r.at[0].toFixed(2), y: +r.at[1].toFixed(2) }); setTimeout(() => doCmd(c), 300); return; }
        if (r.msg === 'horizon' || r.stop) { banter('horizon'); fw.running = false; toast(t('ui.machine_assist_stop'), false, 4000); renderBar(); return; }
        fw.running = false;
        const key = { 'trench-in-way': 'ui.machine_trench', 'machine-blocked': 'ui.machine_blocked', 'swing-radius': 'ui.machine_swing', 'not-operator': 'ui.machine_not_operator', 'heap-in-way': 'ui.machine_heap', 'under-spoil': 'ui.machine_under_spoil', 'hire-over': 'ui.machine_hire_over', 'not-funded': 'ui.not_funded', 'season-over': 'ui.season_over', 'outside-trench': 'ui.warn_outside', nothing: 'ui.machine_nothing' }[r.msg];
        toast(key ? t(key) : r.msg, true, 4000);
        renderBar();
        return;
      }
      if (c.t === 'drive') { if (r.collapse) { banter('collapse'); toast(t('ui.machine_collapse'), true, 5000); } return; }
      const cats = r.cats || {};
      if (r.warnings.includes('burial')) { banter('burial'); toast(t('ui.warn_burial'), false, 6000); fw.running = false; }
      else if (cats.trunc > 0) { banter('deep'); toast(t('ui.machine_deep', { n: cats.trunc }), true, 4500); }
      else if (cats.natural > 0 && !cats.graze) banter('natural');
      else if (cats.graze > 0) banter('graze');
      else banter('spit', { n: fw.running?.n || 1 });
      if (r.warnings.includes('collapse')) toast(t('ui.machine_collapse'), true, 5000);
      const run = fw.running;
      if (run && !run.one && run.assist && !r.stop && run.n < 14) setTimeout(spit, app.coop ? 200 : 900);
      else { if (run?.assist && r.stop) { banter('horizon'); toast(t('ui.machine_assist_stop'), false, 4000); } fw.running = false; renderBar(); }
    }
    return;
  }
  if (c.t === 'heap' || c.t === 'operate') { syncHeaps(); syncMachines(); if (mine && c.t === 'heap' && !r.ok) toast(t(r.msg === 'trench-in-way' ? 'ui.machine_trench' : 'ui.machine_nothing'), true); renderBar(); return; }
  if (c.t === 'auger') {
    if (r.ok) view.update(r.removed);
    syncPins();
    if (mine) { if (r.ok) showCore(st.geo.cores[st.geo.cores.length - 1]); else toast(t({ nothing: 'ui.auger_nothing', 'not-funded': 'ui.not_funded', 'season-over': 'ui.season_over', 'under-spoil': 'ui.machine_under_spoil' }[r.msg] || 'ui.auger_nothing'), true); }
    return;
  }
  if (c.t === 'detect') {
    syncPins();
    if (mine) {
      if (!r.ok) { toast(t(r.msg === 'not-funded' ? 'ui.not_funded' : 'ui.season_over'), true); return; }
      if (c.heap !== undefined) toast(r.found.length ? t('ui.detect_heap', { n: r.found.length }) : t('ui.detect_nothing'));
      else toast(r.signals ? t('ui.detect_signals', { n: r.signals }) : t('ui.detect_nothing'));
    }
    return;
  }
  if (c.t === 'mark' || c.t === 'unmark') { syncPins(); return; }
  if (c.t === 'survey') {
    if (mine) { if (r.ok) { fw.show = r.survey; toast(t('ui.survey_done', { m: r.minutes })); } else toast(t(r.msg === 'not-funded' ? 'ui.not_funded' : r.msg === 'season-over' ? 'ui.season_over' : 'ui.survey_off'), true); }
    syncOverlay();
    return;
  }
  if (c.t === 'process') syncOverlay();
  if (c.t === 'dig' && r.ok) syncPins();
}

// ---------------------------------------------------------------------------------------------
// What the view shows.
export function syncAll() {
  const st = app.st;
  app.view.setApron(!!st.toggles.machines);
  if (fw.show && !st.geo?.surveys.some((s) => s.n === fw.show)) fw.show = null;
  if (!fw.show && st.geo?.surveys.length) fw.show = st.geo.surveys[st.geo.surveys.length - 1].n;
  syncOverlay(); syncPins(); syncMachines(); syncHeaps(); drawPreview(); renderBar();
}

/** The processed grid of a survey as a canvas (north up) for the ground and the panel. */
export function surveyCanvas(n, o = {}) {
  const st = app.st; const E = app.E;
  const s = st.geo?.surveys.find((x) => x.n === n);
  if (!s) return null;
  const p = E.geo.processed(st, n, { depth: s.kind === 'gpr' ? (o.depth ?? fw.depth) : undefined, velocity: o.velocity });
  if (!p) return null;
  const img = E.geo.gridImage(p, o.palette || palette());
  const cv = document.createElement('canvas');
  cv.width = img.w; cv.height = img.h;
  cv.getContext('2d').putImageData(new ImageData(img.rgba, img.w, img.h), 0, 0);
  return { canvas: cv, box: s.box, p, s };
}
const palette = () => fw.palette || (app.st.preset === 'light' || !app.st.toggles.recording ? 'heat' : 'grey');

export function syncOverlay() {
  const view = app.view;
  if (!fw.show) { view.setOverlay(null); view.setGuides('survey', []); return; }
  const c = surveyCanvas(fw.show);
  if (!c) { view.setOverlay(null); return; }
  view.setOverlay({ canvas: c.canvas, box: c.box, opacity: fw.opacity, smooth: c.s.steps.includes('interpolate') });
  // The grid on the ground: its edge and a peg line every metre along the traverses.
  const [x0, y0, x1, y1] = c.box;
  const lines = [{ pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], closed: true, color: 0xfff6d8, opacity: 0.95 }];
  for (let x = Math.ceil(x0) + 1; x < x1; x += 2) lines.push({ pts: [[x, y0], [x, y1]], color: 0xfff6d8, opacity: 0.35, dashed: true });
  view.setGuides('survey', lines);
}

export function syncPins() {
  const st = app.st; const E = app.E; const view = app.view;
  const S = E.site(st); const v = S.voxel;
  const judged = new Map((st.geo?.marks.length ? E.geo.marks(st) : []).map((m) => [m.n, m]));
  const pins = [];
  const rings = [];
  for (const m of st.geo?.marks || []) {
    const j = judged.get(m.n);
    const col = j?.tested ? (j.right ? '#2ecc71' : '#e74c3c') : KIND_COLOURS[m.kind] || '#ffffff';
    pins.push({ x: m.x, y: m.y, color: col, shape: 'flag', h: 0.55 });
    const ring = []; for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; ring.push([m.x + m.r * Math.cos(a), m.y + m.r * Math.sin(a)]); }
    rings.push({ pts: ring, closed: true, color: col, opacity: 0.95 });
  }
  for (const k of st.geo?.cores || []) pins.push({ x: k.xm, y: k.ym, color: '#3b2b1e', h: 0.35, r: 0.04 });
  for (const s of st.geo?.signals || []) { if (st.finds.some((f) => f.find === s.find)) continue; pins.push({ x: (s.x + 0.5) * v, y: (s.y + 0.5) * v, color: s.tone === 'iron' ? '#8e8e8e' : '#f5d76e', h: 0.3, r: 0.035 }); }
  view.setPins('field', pins);
  view.setGuides('marks', rings);
}

export function syncMachines() {
  const st = app.st; const E = app.E;
  if (!st.toggles.machines) { app.view.setMachines([]); return; }
  const list = [];
  const id = machineId();
  for (const [mid, M] of Object.entries(E.G.machines)) {
    const m = st.mach?.units[mid];
    if (!m && mid !== id) continue;
    if (!E.funded(st, 'machine', mid)) continue;
    const x = m ? m.x : -2.5 - 3 * Object.keys(E.G.machines).indexOf(mid); const y = m ? m.y : -2.5; const hh = m ? m.h : Math.PI / 2;
    const working = m && (m.by !== null || (!st.shared && st.cmds.length - m.last < 6));
    list.push({ id: mid, model: M.model, x, y, h: hh, color: '#e8b21c', ring: (working || (mid === id && app.tool === 'machine')) ? M.reach : null });
  }
  app.view.setMachines(list);
}

export function syncHeaps() {
  const st = app.st; const E = app.E;
  const S = E.site(st);
  const top = S.units.find((u) => u?.topsoil);
  const rgb = top ? E.G.soils[top.soil]?.rgb : [0.36, 0.28, 0.2];
  app.view.setHeaps((st.mach?.heaps || []).filter((x) => x.m3 > 0.02).map((x) => { const r = E.machines.heapRadius(x.m3); return { x: x.x, y: x.y, r, h: r * 0.62, color: hex(rgb.map((c) => c * 0.85)) }; }));
}

/** The strip's band on the ground while choosing it, or the chosen one. */
export function drawPreview() {
  const st = app.st; const E = app.E; const view = app.view;
  if (!st || app.tool !== 'machine') { view.setGuides('strip', []); return; }
  const S = E.site(st); const v = S.voxel;
  const id = machineId();
  const W = id ? E.G.machines[id].bucket : 1;
  const L = fw.line;
  if (!L && !fw.a) { view.setGuides('strip', []); return; }
  if (!L) { const [x, y] = fw.a; view.setGuides('strip', [{ pts: [[(x + 0.1) * v, (y + 0.1) * v], [(x + 0.9) * v, (y + 0.1) * v], [(x + 0.9) * v, (y + 0.9) * v], [(x + 0.1) * v, (y + 0.9) * v]], closed: true, color: 0xffb347 }]); return; }
  const ax = (L.a[0] + 0.5) * v; const ay = (L.a[1] + 0.5) * v; const bx = (L.b[0] + 0.5) * v; const by = (L.b[1] + 0.5) * v;
  const len = Math.hypot(bx - ax, by - ay) || 1; const nx = (-(by - ay) / len) * W / 2; const ny = ((bx - ax) / len) * W / 2;
  view.setGuides('strip', [{ pts: [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]], closed: true, color: 0xffb347, fill: 0xffb347, fillOpacity: 0.22 }]);
}

// ---------------------------------------------------------------------------------------------
// The bar under the tools: the scan, the overlay, the machine's controls.
export function renderBar() {
  const box = $('#field-row');
  if (!box || !app.st) return;
  const st = app.st; const E = app.E;
  box.replaceChildren();
  box.hidden = !anyField();
  if (box.hidden) return;
  const light = st.preset === 'light';
  if (st.toggles.magnetometry && light && E.funded(st, 'instrument', 'gradiometer')) box.append(h('button', { class: 'pill', onclick: () => doCmd({ t: 'survey', inst: 'gradiometer', spacing: 0.5 }) }, `📡 ${t('ui.scan')}`));
  if (st.geo?.surveys.length) {
    box.append(h('label', { class: 'pill' }, h('input', { type: 'checkbox', checked: !!fw.show, onchange: (e) => { fw.show = e.target.checked ? st.geo.surveys[st.geo.surveys.length - 1].n : null; syncOverlay(); } }), t('ui.overlay')));
    box.append(h('label', { class: 'pill' }, t('ui.opacity'), h('input', { type: 'range', min: 0, max: 100, value: Math.round(fw.opacity * 100), style: { width: '5rem' }, oninput: (e) => { fw.opacity = Number(e.target.value) / 100; app.view.setOverlayOpacity(fw.opacity); } })));
  }
  if (app.tool === 'mark') {
    box.append(h('label', { class: 'pill' }, t('ui.mark_kind'), h('select', { onchange: (e) => { fw.markKind = e.target.value; } }, E.geo.MARKS.map((k) => h('option', { value: k, selected: k === fw.markKind }, t(`mark.${k}`))))));
  }
  if (app.tool === 'auger' && E.funded(st, 'instrument', 'corer')) box.append(h('label', { class: 'pill' }, h('input', { type: 'checkbox', checked: !!fw.corer, onchange: (e) => { fw.corer = e.target.checked; } }), t('ui.use_corer')));
  if (app.tool === 'machine') {
    const ids = Object.keys(E.G.machines).filter((m) => E.funded(st, 'machine', m));
    if (ids.length > 1) box.append(h('label', { class: 'pill' }, h('select', { onchange: (e) => { fw.machine = e.target.value; syncMachines(); drawPreview(); } }, ids.map((m) => h('option', { value: m, selected: m === machineId() }, t(`machine.${m}`))))));
    const m = st.mach?.units[machineId()];
    if (app.coop) {
      const mine = m?.by === app.seat;
      box.append(h('button', { class: 'pill', onclick: () => { if (mine) app.coop.releaseMachine(machineId()); else app.coop.claimMachine(machineId()).then((r) => { if (!r.ok) toast(t('ui.machine_taken', { who: st.players.find((p) => p.peer === r.owner)?.name || '?' }), true); }); } }, mine ? `🔑 ${t('ui.machine_release')}` : `🔑 ${t('ui.machine_claim')}`));
      if (m?.by !== null && m?.by !== undefined && !mine) box.append(h('span', { class: 'pill warn' }, t('ui.machine_by', { who: st.players[m.by]?.name || '?' })));
    }
    if (fw.line && !fw.running) {
      box.append(h('button', { class: 'pill', onclick: () => stripRun(false, true) }, `▭ ${t('ui.machine_spit')}`));
      if (st.toggles.machine_assist) box.append(h('button', { class: 'pill primary', onclick: () => stripRun(true) }, `⤓ ${t('ui.machine_to_horizon')}`));
      box.append(h('button', { class: 'pill', onclick: () => { fw.line = null; fw.a = null; drawPreview(); renderBar(); } }, '✕'));
    } else if (fw.running) box.append(h('button', { class: 'pill warn', onclick: stopRun }, `■ ${t('ui.machine_stop')}`));
    else box.append(h('span', { class: 'pill note' }, t(fw.a ? 'ui.machine_pick_end' : 'ui.machine_pick_start')));
    box.append(h('button', { class: 'pill', 'aria-pressed': String(fw.pending === 'heap'), onclick: () => { fw.pending = fw.pending === 'heap' ? null : 'heap'; toast(t('ui.machine_heap_where')); renderBar(); } }, `⛰ ${t('ui.machine_heap')}`));
    if (st.toggles.machine_manual) box.append(h('button', { class: 'pill', 'aria-pressed': String(fw.pending === 'drive'), onclick: () => { fw.pending = fw.pending === 'drive' ? null : 'drive'; toast(t('ui.machine_drive_where')); renderBar(); } }, `➜ ${t('ui.machine_drive')}`));
  }
}

// ---------------------------------------------------------------------------------------------
// The core's log, drawn as the column it is.
export function coreSvg(k, px = 120) {
  const E = app.E;
  const H = Math.max(0.5, k.depth) * px;
  const rows = k.log.map((l) => { const so = E.G.soils[l.soil]; const fill = so ? hex(so.rgb) : '#999'; return `<rect x="34" y="${(l.top * px).toFixed(1)}" width="26" height="${Math.max(1, (l.bottom - l.top) * px).toFixed(1)}" fill="${fill}" stroke="#1d150f" stroke-width="0.6"/><text x="66" y="${((l.top + Math.min(0.1, (l.bottom - l.top) / 2)) * px + 4).toFixed(1)}" font-size="10" fill="#1d150f">${l.colour} ${t(`texture.${l.texture}`)}${l.inclusions.length ? ` · ${l.inclusions.map((i) => t(`inclusion.${i}`)).join(', ')}` : ''}${l.finds.length ? ` · ${l.finds.map((f) => t(`cat.${f}`)).join(', ')}` : ''}</text>`; });
  const ticks = []; for (let d = 0; d <= k.depth + 1e-6; d += 0.5) ticks.push(`<line x1="28" x2="34" y1="${d * px}" y2="${d * px}" stroke="#1d150f"/><text x="2" y="${d * px + 4}" font-size="9" fill="#1d150f">${d.toFixed(1)}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -6 330 ${H + 22}" width="330" height="${H + 22}" font-family="Courier Prime, monospace">${ticks.join('')}${rows.join('')}${k.refusal ? `<text x="34" y="${H + 14}" font-size="10" fill="#7a1f1f">${t(`ui.refusal_${k.refusal}`)}</text>` : ''}</svg>`;
}
function showCore(k) {
  if (!k) return;
  const box = $('#finds-pop');
  box.replaceChildren(h('span', { class: 'found' }, t(k.kind === 'core' ? 'ui.core_title' : 'ui.auger_title', { n: k.n, d: k.depth })), h('div', { class: 'svgbox', html: coreSvg(k, 90) }));
  box.hidden = false;
  clearTimeout(showCore.tm); showCore.tm = setTimeout(() => { box.hidden = true; }, 7000);
}

// ---------------------------------------------------------------------------------------------
// The panels: the survey and the machines.
export function surveyPanel(refresh) {
  const st = app.st; const E = app.E;
  const out = [];
  const strat = !!st.toggles.survey_processing;
  // Instruments: run a survey over the whole site.
  const insts = Object.values(E.G.instruments).filter((i) => ['mag', 'res', 'gpr'].includes(i.kind) && (!i.toggle || st.toggles[i.toggle]));
  const list = h('div', { class: 'inst-list' });
  for (const i of insts) {
    const funded = E.funded(st, 'instrument', i.id);
    fw.spacing ||= {};
    const sp = fw.spacing[i.id] ?? i.spacing[0];
    list.append(h('div', { class: `inst${funded ? '' : ' locked'}` }, h('b', {}, E.G.instruments[i.id].name ? (E.G.instruments[i.id].name[app.lang] || i.id) : i.id), h('small', {}, t(`ui.inst_${i.kind}_note`)),
      h('div', { class: 'row' },
        strat ? h('select', { onchange: (e) => { fw.spacing[i.id] = Number(e.target.value); } }, i.spacing.map((s) => h('option', { value: s, selected: s === sp }, t('ui.spacing', { s })))) : h('small', {}, t('ui.spacing', { s: sp })),
        h('button', { class: 'primary', disabled: !funded, title: funded ? '' : t('ui.not_funded'), onclick: () => doCmd({ t: 'survey', inst: i.id, spacing: strat ? sp : i.spacing[0] }) }, funded ? t('ui.survey_run') : `🔒 ${t('ui.not_funded_short')}`))));
  }
  if (insts.length) out.push(h('h4', {}, t('ui.instruments')), list);
  // The surveys done.
  const surveys = st.geo?.surveys || [];
  if (surveys.length) {
    out.push(h('h4', {}, t('ui.surveys')));
    out.push(h('div', { class: 'toggle-line' }, h('label', {}, t('ui.palette'), h('select', { onchange: (e) => { fw.palette = e.target.value; syncOverlay(); refresh(); } }, ['grey', 'heat'].map((p) => h('option', { value: p, selected: p === palette() }, t(`ui.palette_${p}`))))),
      h('label', {}, t('ui.opacity'), h('input', { type: 'range', min: 0, max: 100, value: Math.round(fw.opacity * 100), oninput: (e) => { fw.opacity = Number(e.target.value) / 100; app.view.setOverlayOpacity(fw.opacity); } }))));
    for (const s of surveys.slice().reverse()) {
      const c = surveyCanvas(s.n, { palette: palette() });
      const img = h('img', { class: 'survey-map', alt: '', src: c ? c.canvas.toDataURL() : '' });
      const steps = E.geo.STEPS[s.kind] || [];
      const proc = strat ? h('div', { class: 'incl' }, steps.map((k) => h('label', {}, h('input', { type: 'checkbox', checked: s.steps.includes(k), onchange: (e) => doCmd({ t: 'process', survey: s.n, steps: e.target.checked ? [...s.steps, k] : s.steps.filter((x) => x !== k) }) }), t(`proc.${k}`)))) : h('small', {}, `${t('ui.processing_auto')}: ${s.steps.map((k) => t(`proc.${k}`)).join(', ')}`);
      const gpr = s.kind === 'gpr' ? h('div', {},
        h('label', { class: 'slider' }, t('ui.gpr_depth', { d: fw.depth.toFixed(2) }), h('input', { type: 'range', min: 5, max: 250, value: Math.round(fw.depth * 100), oninput: (e) => { fw.depth = Number(e.target.value) / 100; e.target.previousSibling.textContent = t('ui.gpr_depth', { d: fw.depth.toFixed(2) }); const cc = surveyCanvas(s.n); img.src = cc.canvas.toDataURL(); if (fw.show === s.n) syncOverlay(); } })),
        strat ? h('label', { class: 'slider' }, t('ui.gpr_velocity', { v: s.velocity }), h('input', { type: 'range', min: 5, max: 15, step: 0.5, value: s.velocity * 100, onchange: (e) => doCmd({ t: 'process', survey: s.n, velocity: Number(e.target.value) / 100 }) })) : h('small', {}, t('ui.gpr_velocity_note', { v: s.velocity })),
        radargramBox(s)) : null;
      out.push(h('div', { class: 'survey' },
        h('div', { class: 'survey-head' }, h('b', {}, `${s.n}. ${E.G.instruments[s.inst]?.name?.[app.lang] || s.inst}`), h('small', {}, `${((s.box[2] - s.box[0]) * (s.box[3] - s.box[1])).toFixed(0)} m² · ${t('ui.spacing', { s: s.spacing })} · ${s.minutes} min`),
          h('label', {}, h('input', { type: 'radio', name: 'show', checked: fw.show === s.n, onchange: () => { fw.show = s.n; syncOverlay(); } }), t('ui.on_ground'))),
        img, proc, gpr));
    }
  }
  // Marks of interpretation.
  const marks = st.geo?.marks || [];
  if (surveyOn()) {
    out.push(h('h4', {}, t('ui.marks')));
    out.push(h('p', { class: 'note' }, t('ui.marks_note')));
    const judged = new Map(E.geo.marks(st).map((m) => [m.n, m]));
    out.push(h('div', { class: 'list' }, marks.map((m) => { const j = judged.get(m.n); return h('div', { class: 'item' }, h('i', { class: 'swatch', style: { background: KIND_COLOURS[m.kind] } }), h('span', { class: 'txt' }, h('b', {}, `${m.n}. ${t(`mark.${m.kind}`)}?`), h('small', {}, `${m.x} / ${m.y} m · r ${m.r} m · ${j?.tested ? (j.right ? `✓ ${t('ui.mark_right')}` : `✗ ${t('ui.mark_wrong')}`) : t('ui.mark_untested')}`)), h('button', { class: 'ghost icon', onclick: () => doCmd({ t: 'unmark', n: m.n }) }, '✕')); })));
    const aim = E.geo.targeting(st);
    if (aim.area) out.push(h('p', { class: 'stats' }, t('ui.targeting', { h: aim.hit, a: aim.area, r: aim.rate, d: aim.density })));
  }
  // Cores and signals.
  const cores = st.geo?.cores || [];
  if (cores.length) { out.push(h('h4', {}, t('ui.cores'))); for (const k of cores.slice().reverse()) out.push(h('div', { class: 'core' }, h('b', {}, t(k.kind === 'core' ? 'ui.core_title' : 'ui.auger_title', { n: k.n, d: k.depth })), h('div', { class: 'svgbox', html: coreSvg(k, 80) }))); }
  if (st.toggles.metal_detector) {
    const sig = st.geo?.signals || [];
    out.push(h('h4', {}, t('ui.detector')), h('p', { class: 'note' }, t('ui.detector_note')),
      h('div', { class: 'row' }, h('button', { onclick: () => doCmd({ t: 'detect' }) }, t('ui.detect_site')), ...(st.mach?.heaps || []).filter((x) => x.m3 > 0).map((x) => h('button', { onclick: () => doCmd({ t: 'detect', heap: x.n }) }, t('ui.detect_heap_btn', { n: x.n })))),
      h('p', { class: 'stats' }, t('ui.signals', { n: sig.length, r: sig.filter((g) => st.finds.some((f) => f.find === g.find)).length })));
  }
  // Exports of the survey.
  if (surveys.length || marks.length) {
    out.push(h('h4', {}, t('ui.export_survey')), h('div', { class: 'exports' },
      h('button', { onclick: () => { const f = E.exports(st, { lang: app.lang }); const sel = Object.fromEntries(Object.entries(f).filter(([k]) => /-survey-|anomalies|machine\.geojson/.test(k))); download(`${Object.keys(f)[0].replace(/-matrix\.csv$/, '')}-survey.zip`, new Blob([E.X.zip(sel)], { type: 'application/zip' })); } }, t('ui.export_survey_zip'))));
  }
  return out;
}

function radargramBox(s) {
  const E = app.E; const st = app.st;
  const d = E.geo.data(st, s.n);
  if (!d?.traces) return null;
  fw.radar ??= Math.floor(d.traces.lines / 2);
  const draw = () => {
    const rg = E.geo.radargramOf(st, s.n, fw.radar);
    let mx = 0; for (const x of rg.values) if (Number.isFinite(x)) mx = Math.max(mx, Math.abs(x));
    const img = E.geo.gridImage({ ...rg, lo: -mx * 0.35, hi: mx * 0.35 }, 'radar');
    const cv = document.createElement('canvas'); cv.width = img.w; cv.height = img.h;
    cv.getContext('2d').putImageData(new ImageData(img.rgba, img.w, img.h), 0, 0);
    return cv.toDataURL();
  };
  const im = h('img', { class: 'radargram', alt: '', src: draw() });
  const x = () => (s.box[0] + (fw.radar + 0.5) * s.spacing).toFixed(2);
  const lab = h('span', {}, t('ui.radargram', { x: x() }));
  return h('div', { class: 'radar' }, h('label', { class: 'slider' }, lab, h('input', { type: 'range', min: 0, max: d.traces.lines - 1, value: fw.radar, oninput: (e) => { fw.radar = Number(e.target.value); im.src = draw(); lab.textContent = t('ui.radargram', { x: x() }); app.view.setGuides('radar', [{ pts: [[Number(x()), s.box[1]], [Number(x()), s.box[3]]], color: 0x55ddff }]); } })), im, h('small', {}, t('ui.radargram_note', { v: s.velocity })));
}

export function machinePanel() {
  const st = app.st; const E = app.E;
  const out = [];
  const S = E.site(st);
  out.push(h('p', { class: 'note' }, t('ui.machine_note')));
  for (const [id, M] of Object.entries(E.G.machines)) {
    const funded = E.funded(st, 'machine', id);
    const m = st.mach?.units[id];
    out.push(h('div', { class: `inst${funded ? '' : ' locked'}` }, h('b', {}, M.name?.[app.lang] || id),
      h('small', {}, t('ui.machine_specs', { w: M.bucket, r: M.reach, s: Math.round(Math.max(M.spit, S.voxel) * 100) })),
      m ? h('small', {}, t('ui.machine_used', { n: m.spits, m: m.minutes })) : null,
      h('div', { class: 'row' }, funded ? h('button', { class: fw.machine === id ? 'primary' : '', onclick: () => { fw.machine = id; app.tool = 'machine'; renderToolsLater(); syncMachines(); drawPreview(); } }, t('ui.machine_use')) : h('span', { class: 'small' }, `🔒 ${t('ui.not_funded')}`))));
  }
  const ms = st.mach;
  if (ms) {
    const sc = E.score(st);
    const mc = sc.machining;
    out.push(h('h4', {}, t('ui.machine_record')));
    if (mc) {
      out.push(h('p', { class: 'stats' }, t('ui.machine_stats', { a: mc.area, o: mc.overburden, g: mc.graze, l: Math.round(mc.left * 100) })));
      out.push(h('p', { class: mc.truncation > 0.05 || mc.destroyed ? 'warnline' : 'okline' }, mc.truncation > 0.05 || mc.destroyed ? t('ui.machine_trunc', { v: mc.truncation, c: mc.contexts, f: mc.destroyed }) : t('ui.machine_clean')));
      if (mc.collapses) out.push(h('p', { class: 'warnline' }, t('ui.machine_collapses', { n: mc.collapses })));
      if (mc.buried) out.push(h('p', { class: 'warnline' }, t('ui.machine_buried', { a: mc.buried })));
    }
    if (fw.lastStrip?.confidence !== undefined && st.toggles.machine_assist) out.push(h('p', { class: 'small' }, t('ui.machine_confidence', { c: Math.round(fw.lastStrip.confidence * 100) })));
    if (ms.heaps.length) out.push(h('p', { class: 'small' }, t('ui.machine_heaps', { list: ms.heaps.map((x) => `${x.n}: ${x.m3.toFixed(1)} m³`).join(' · ') })));
  }
  if (fw.banter.length && st.toggles.banter) out.push(h('h4', {}, t('ui.banter')), h('div', { class: 'list' }, fw.banter.slice().reverse().map((b) => h('div', { class: 'item' }, h('span', { class: 'txt' }, b)))));
  out.push(h('p', { class: 'note' }, t('ui.machine_safety')));
  return out;
}
