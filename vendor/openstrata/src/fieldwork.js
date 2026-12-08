// The survey commands (geophysics, the metal detector, the auger and the core, the marks of
// interpretation) and what a grant pays for. The physics is in src/geophysics.js.
//
//   survey {inst, box, spacing}     a survey with an instrument over a box [x0, y0, x1, y1] (metres;
//                                   the whole site by default), lines `spacing` metres apart
//   process {survey, steps, velocity}  how its data is processed (destripe, despike, clip,
//                                   highpass, interpolate; the radar's velocity in m/ns)
//   mark {kind, x, y, r} / unmark {n}  an interpretation of an anomaly (pit? wall? hearth?) on the
//                                   ground, metres; digging later confirms or refutes it
//   detect {box} / detect {heap}    a metal-detector sweep over a box (voxels): signals to record
//                                   and excavate, never to dig for treasure; or over a spoil heap,
//                                   whose metal finds are recovered (unstratified)
//   auger {x, y, inst}              a hand auger or a core through a column: its sequence, a thin
//                                   hole in the ground (minimally destructive, and recorded)
import { runSurvey, coreColumn, detectMetal, unitProps, surfaces, MARKS, DEFAULT_STEPS, STEPS } from './geophysics.js';
import { horizons } from './machines.js';

const err = (msg, extra = {}) => ({ ok: false, msg, ...extra });

/** The survey state of a dig (made when first needed). */
export function geoState(st) {
  st.geo ||= { surveys: [], marks: [], cores: [], signals: [], n: { survey: 0, mark: 0, core: 0, signal: 0 } };
  return st.geo;
}

/** Whether the dig's grant pays for something: a tool, an instrument, a machine, a sample, a specialist. */
export function funded(G, st, what, id) {
  const g = st.grant;
  if (!g || st.toggles.funding_limits === false) return true;
  if (what === 'tool') return !g.tools || g.tools.includes(id);
  if (what === 'instrument') return !g.instruments || g.instruments.includes(id);
  if (what === 'machine') return g.machines.includes(id);
  if (what === 'specialist') return g.specialists.includes(id);
  if (what === 'sample') {
    if (!g.samples) return true;
    const n = st.samples.filter((s) => s.kind === id).length;
    return n < (g.samples[id] ?? 0);
  }
  return true;
}
/** The field season is over (a mission's days spent): no more fieldwork, only the paperwork. */
export const seasonOver = (st) => !!(st.grant && st.toggles.funding_limits !== false && st.minutes >= st.grant.days * 480);
/** Hand work's minutes with the grant's team: more hands, more done in a day (a team of 2 is the base). */
export const labour = (st, m) => (st.grant && st.toggles.funding_limits !== false ? m * 2 / Math.max(1, st.grant.team) : m);

const instOn = (G, st, inst) => inst && (!inst.toggle || st.toggles[inst.toggle]);

export function surveyCommands({ inTrenchOf, collect }) {
  return {
    survey(G, st, rt, c, p) {
      const inst = G.instruments[c.inst];
      if (!inst || !['mag', 'res', 'gpr'].includes(inst.kind)) return err('no-instrument');
      if (!instOn(G, st, inst)) return err('instrument-off');
      if (!funded(G, st, 'instrument', inst.id)) return err('not-funded');
      if (seasonOver(st)) return err('season-over');
      const S = rt.S; const W = S.nx * S.voxel; const H = S.ny * S.voxel;
      const box = (Array.isArray(c.box) ? c.box : [0, 0, W, H]).map((x) => Math.round(Number(x) * 4) / 4);
      box[0] = Math.max(0, box[0]); box[1] = Math.max(0, box[1]); box[2] = Math.min(W, box[2]); box[3] = Math.min(H, box[3]);
      if (!(box[2] - box[0] >= 1 && box[3] - box[1] >= 1)) return err('bad-box');
      const spacing = inst.spacing.includes(c.spacing) ? c.spacing : inst.spacing[0];
      const interval = inst.kind === 'res' ? spacing : Math.max(S.voxel, inst.interval);
      const g = geoState(st);
      const n = g.n.survey + 1;
      const data = runSurvey(G, rt, { kind: inst.kind, box, spacing, interval, probe: inst.probe, noise: inst.noise }, `${st.seed}|survey|${n}`);
      g.n.survey = n;
      const area = (box[2] - box[0]) * (box[3] - box[1]);
      const minutes = Math.round(inst.setup + area * inst.minutes / spacing);
      g.surveys.push({ n, inst: inst.id, kind: inst.kind, box, spacing, interval, by: p.i, minutes, steps: (DEFAULT_STEPS[inst.kind] || []).slice(), velocity: 0.1, stats: data.stats });
      rt.surveys.set(n, data);
      p.minutes += minutes; st.minutes += minutes;
      return { ok: true, survey: n, minutes };
    },

    process(G, st, rt, c) {
      const s = st.geo?.surveys.find((x) => x.n === c.survey);
      if (!s) return err('no-survey');
      if (Array.isArray(c.steps)) s.steps = c.steps.filter((k) => (STEPS[s.kind] || []).includes(k));
      if (c.velocity !== undefined) { const vv = Number(c.velocity); if (!(vv >= 0.04 && vv <= 0.2)) return err('bad-velocity'); s.velocity = +vv.toFixed(3); }
      return { ok: true };
    },

    mark(G, st, rt, c, p) {
      if (!MARKS.includes(c.kind)) return err('bad-kind');
      const S = rt.S; const W = S.nx * S.voxel; const H = S.ny * S.voxel;
      const x = +Number(c.x).toFixed(2); const y = +Number(c.y).toFixed(2); const r = Math.max(0.25, Math.min(4, +Number(c.r ?? 0.75).toFixed(2)));
      if (!(x >= 0 && y >= 0 && x <= W && y <= H)) return err('bad-place');
      const g = geoState(st);
      g.n.mark += 1;
      g.marks.push({ n: g.n.mark, kind: c.kind, x, y, r, by: p.i, survey: c.survey ?? null });
      return { ok: true, mark: g.n.mark };
    },
    unmark(G, st, rt, c) {
      const g = st.geo; const k = g ? g.marks.findIndex((m) => m.n === c.n) : -1;
      if (k < 0) return err('no-mark');
      g.marks.splice(k, 1);
      return { ok: true };
    },

    detect(G, st, rt, c, p) {
      const inst = Object.values(G.instruments).find((x) => x.kind === 'metal' && instOn(G, st, x));
      if (!inst) return err('instrument-off');
      if (!funded(G, st, 'instrument', inst.id)) return err('not-funded');
      const g = geoState(st);
      if (c.heap !== undefined) {
        // The spoil heap swept: metal the machine took with the overburden, recovered unstratified.
        const hp = st.mach?.heaps.find((x) => x.n === c.heap);
        if (!hp) return err('no-heap');
        const found = [];
        for (const fi of hp.finds.slice()) {
          if (!G.finds[rt.S.finds[fi - 1].type]?.metal) continue;
          found.push(collect(G, st, rt, fi - 1, p, null, 'spoil', false).n);
          hp.finds.splice(hp.finds.indexOf(fi), 1);
        }
        const m = Math.round(10 + hp.m3 * 2);
        p.minutes += m; st.minutes += m;
        return { ok: true, found };
      }
      if (seasonOver(st)) return err('season-over');
      const S = rt.S;
      const box = Array.isArray(c.box) ? c.box.map((x) => Math.round(x)) : [0, 0, S.nx - 1, S.ny - 1];
      const taken = new Set([...st.finds.map((f) => f.find), ...g.signals.map((s) => s.find)]);
      const hits = detectMetal(G, rt, box, taken);
      for (const h of hits) { g.n.signal += 1; g.signals.push({ n: g.n.signal, ...h, by: p.i }); }
      const area = (box[2] - box[0] + 1) * (box[3] - box[1] + 1) * S.voxel ** 2;
      const m = Math.round(inst.setup + area * inst.minutes);
      p.minutes += m; st.minutes += m;
      return { ok: true, signals: hits.length };
    },

    auger(G, st, rt, c, p) {
      const inst = G.instruments[c.inst] || Object.values(G.instruments).find((x) => x.kind === 'auger');
      if (!inst || !['auger', 'core'].includes(inst.kind)) return err('no-instrument');
      if (!instOn(G, st, inst)) return err('instrument-off');
      if (!funded(G, st, 'instrument', inst.id)) return err('not-funded');
      if (seasonOver(st)) return err('season-over');
      const S = rt.S;
      const x = Math.round(c.x); const y = Math.round(c.y);
      if (!(x >= 0 && y >= 0 && x < S.nx && y < S.ny)) return err('bad-place');
      if (rt.spoil?.[x + S.nx * y]) return err('under-spoil');
      const owner = inTrenchOf(st, x, y);
      if (st.shared && owner !== null && owner !== p.i) return err('outside-trench');
      const col = coreColumn(G, rt, x, y, inst.kind, inst.depth);
      if (!col.cells.length) return err('nothing');
      for (const i of col.cells) { rt.dug[i] = 1; rt.cored.push(i); }
      rt.ver++;
      const g = geoState(st);
      g.n.core += 1;
      const surf = surfaces(rt);
      const v = S.voxel;
      // The log as the field sees it (no unit numbers: those are the truth's).
      const log = col.log.map((l) => ({ top: l.top, bottom: l.bottom, soil: l.soil, colour: l.colour, texture: l.texture, compaction: l.compaction, inclusions: l.inclusions, finds: l.finds }));
      const minutes = Math.round(inst.setup + col.depth * inst.minutes);
      g.cores.push({ n: g.n.core, inst: inst.id, kind: inst.kind, x, y, xm: +((x + 0.5) * v).toFixed(2), ym: +((y + 0.5) * v).toFixed(2), depth: col.depth, refusal: col.refusal || null, log, by: p.i, top: surf[x + S.nx * y] + col.cells.length });
      p.minutes += minutes; st.minutes += minutes;
      return { ok: true, core: g.n.core, removed: col.cells, log, refusal: col.refusal, units: col.log.map((l) => l.unit) };
    },
  };
}

/**
 * Each mark against the ground: whether digging has tested it (a quarter of its footprint opened
 * down to the horizon, or a core within it) and whether what is there is what it says.
 * [{ n, kind, tested, right, truth: [classes there] }].
 */
export function judgeMarks(G, st, rt) {
  const S = rt.S; const v = S.voxel; const P = unitProps(G, S); const nxy = S.nx * S.ny;
  const surf = surfaces(rt); const hz = horizons(G, S);
  const out = [];
  for (const mk of st.geo?.marks || []) {
    const classes = new Map(); let cols = 0; let opened = 0;
    const r = mk.r / v;
    const cx = mk.x / v; const cy = mk.y / v;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= S.nx || y >= S.ny || Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue;
      const c = x + S.nx * y; cols++;
      if (surf[c] <= hz[c] || (S.top[c] - surf[c]) * v >= 0.4) opened++;
      for (let z = S.top[c] - 1, k = 0; z >= 0 && k * v < 1.6; z--, k++) {
        const u = S.unit[c + nxy * z];
        const f = u ? P.feature[u] : null;
        if (f) classes.set(f, (classes.get(f) || 0) + 1);
      }
    }
    const metal = S.finds.some((f) => G.finds[f.type]?.metal && Math.hypot(f.x + 0.5 - cx, f.y + 0.5 - cy) <= r && (S.top[f.x + S.nx * f.y] - f.z) * v < 0.6);
    const cored = (st.geo?.cores || []).some((k) => Math.hypot(k.xm - mk.x, k.ym - mk.y) <= mk.r);
    const tested = cols > 0 && (opened / cols >= 0.25 || cored);
    const truth = [...classes].filter(([, n]) => n * v ** 3 >= 0.008).map(([k]) => k);
    if (metal) truth.push('metal');
    const right = mk.kind === 'natural' ? truth.length === 0 : mk.kind === 'modern' ? false : truth.includes(mk.kind) || (mk.kind === 'pit' && truth.includes('void'));
    out.push({ n: mk.n, kind: mk.kind, tested, right, truth });
  }
  return out;
}

/**
 * How well the trenches were placed: features (a cut with its fills, a structure) hit (dug into or
 * exposed) for each square metre opened, against the site's own density of features.
 */
export function targeting(G, st, rt) {
  const S = rt.S; const v = S.voxel; const P = unitProps(G, S); const nxy = S.nx * S.ny;
  const surf = surfaces(rt);
  const all = new Set();
  for (let k = 1; k < S.units.length; k++) if (P.feature[k] && !S.units[k].lost && S.units[k].volume) all.add(P.group[k]);
  const hit = new Set(); let opened = 0;
  for (let c = 0; c < nxy; c++) {
    if (surf[c] >= S.top[c]) continue;
    opened++;
    const z = surf[c] - 1;
    const u = z >= 0 ? S.unit[c + nxy * z] : 0;
    if (u && P.feature[u]) hit.add(P.group[u]);
  }
  for (const list of [rt.dugList, rt.machined]) for (const i of list) { const u = S.unit[i]; if (P.feature[u]) hit.add(P.group[u]); }
  const area = opened * v * v; const site = nxy * v * v;
  const density = all.size / site;
  const rate = area ? hit.size / area : 0;
  return { features: all.size, hit: hit.size, area: +area.toFixed(2), rate: +rate.toFixed(3), density: +density.toFixed(3), efficiency: density ? +(rate / density).toFixed(2) : 0 };
}

/**
 * The survey's files: each survey's processed map as a PNG with its world file (.pgw: the site's
 * real location when it has one, the local grid in metres otherwise) and its readings as CSV; the
 * interpretations, cores, detector signals and survey grids as GeoJSON; the machines' work (the
 * areas stripped, the spoil heaps) as GeoJSON. `site` is the record's site.
 */
export function surveyFiles(G, st, rt, site, base, { processSurvey, gridImage, png, georef, worldFile, outline, polygons }) {
  const files = {};
  const S = rt.S; const g = georef(S, site);
  for (const s of st.geo?.surveys || []) {
    const data = rt.surveys.get(s.n);
    if (!data) continue;
    const p = processSurvey(data, s.steps, { depth: 0.5, velocity: s.velocity });
    const img = gridImage(p, 'grey');
    const name = `${base}-survey-${s.n}-${s.inst}`;
    files[`${name}.png`] = png(img.w, img.h, img.rgba);
    files[`${name}.pgw`] = worldFile(S, site, s.box, img.w, img.h);
    const rows = ['x_m,y_m,value'];
    for (let j = 0; j < data.ny; j++) for (let i = 0; i < data.nx; i++) { const val = data.values[j * data.nx + i]; rows.push(`${(s.box[0] + (i + 0.5) * s.spacing).toFixed(2)},${(s.box[1] + (j + 0.5) * s.interval).toFixed(2)},${Number.isNaN(val) ? '' : val.toFixed(2)}`); }
    files[`${name}.csv`] = `${rows.join('\n')}\n`;
  }
  const circle = (x, y, r) => { const ring = []; for (let k = 0; k <= 24; k++) { const a = (k / 24) * Math.PI * 2; ring.push(g.pt([x + r * Math.cos(a), y + r * Math.sin(a)])); } return ring; };
  const judged = new Map(judgeMarks(G, st, rt).map((m) => [m.n, m]));
  const features = [];
  for (const s of st.geo?.surveys || []) { const [x0, y0, x1, y1] = s.box; features.push({ type: 'Feature', id: `survey-${s.n}`, properties: { layer: 'survey', instrument: s.inst, kind: s.kind, line_spacing_m: s.spacing, sample_interval_m: s.interval, processing: s.steps.join(' '), velocity_m_ns: s.kind === 'gpr' ? s.velocity : null }, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(g.pt)] } }); }
  for (const m of st.geo?.marks || []) { const j = judged.get(m.n); features.push({ type: 'Feature', id: `anomaly-${m.n}`, properties: { layer: 'interpretation', interpretation: m.kind, radius_m: m.r, by: st.players[m.by]?.name || '', tested: !!j?.tested, confirmed: j?.tested ? j.right : null }, geometry: { type: 'Polygon', coordinates: [circle(m.x, m.y, m.r)] } }); }
  for (const k of st.geo?.cores || []) features.push({ type: 'Feature', id: `core-${k.n}`, properties: { layer: 'core', instrument: k.inst, depth_m: k.depth, refusal: k.refusal, log: k.log.map((l) => `${l.top}-${l.bottom} m ${l.colour} ${l.texture}`).join('; ') }, geometry: { type: 'Point', coordinates: g.pt([k.xm, k.ym]) } });
  for (const sg of st.geo?.signals || []) features.push({ type: 'Feature', id: `signal-${sg.n}`, properties: { layer: 'detector', tone: sg.tone, strength: sg.strength, recovered: st.finds.some((f) => f.find === sg.find) }, geometry: { type: 'Point', coordinates: g.pt([(sg.x + 0.5) * S.voxel, (sg.y + 0.5) * S.voxel]) } });
  const note = 'ArchaeoDig: a fictional reconstruction; the georeferencing only places the game site at the location of its inspiration.';
  if (features.length) files[`${base}-anomalies.geojson`] = JSON.stringify({ type: 'FeatureCollection', name: `${site.name} — geophysics`, ...(g.geo ? {} : { crs_note: 'Local site grid in metres from the south-west corner.' }), note, features }, null, 1);
  if (st.mach?.area.length) {
    const mf = [];
    const polys = polygons(outline(st.mach.area.slice(), S.nx)).map((pp) => pp.map((ring) => { const r = ring.map(([x, y]) => g.pt([x * S.voxel, y * S.voxel])); r.push(r[0]); return r; }));
    if (polys.length) mf.push({ type: 'Feature', id: 'stripped', properties: { layer: 'machine-stripped', area_m2: +(st.mach.area.length * S.voxel ** 2).toFixed(2), truncated_m3: +(st.mach.stats.trunc * S.voxel ** 3).toFixed(3) }, geometry: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys } });
    for (const hp of st.mach.heaps) if (hp.m3 > 0) mf.push({ type: 'Feature', id: `heap-${hp.n}`, properties: { layer: 'spoil', volume_m3: hp.m3 }, geometry: { type: 'Polygon', coordinates: [circle(hp.x, hp.y, Math.max(0.4, Math.cbrt(hp.m3 / 0.68)))] } });
    files[`${base}-machine.geojson`] = JSON.stringify({ type: 'FeatureCollection', name: `${site.name} — machine stripping`, note, features: mf }, null, 1);
  }
  return files;
}
