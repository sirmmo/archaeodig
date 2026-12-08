// Scoring a dig against the truth, and the paper's author order.
//
// What is measured, each from 0 to 1 (and only what the dig's toggles ask for):
//   boundary   the soil each context received came from the unit it stands for (no mixing), and
//              nothing was dug out of sequence (an earlier unit taken while a later one beside it
//              still stood)
//   recording  every unit dug has a US; each sheet is complete (kind, colour, texture, compaction,
//              inclusions, interpretation, description; a photograph when photographs are on) and
//              right (the colour within a step or two, the texture, the kind...)
//   matrix     the recorded relations against the true matrix: precision (relations the truth
//              confirms) and recall (edges of the true, reduced matrix among the recorded units
//              that the record implies), and the relation types
//   dating     phases: their date ranges against the true phases of their units
//   finds      finds recovered of those in the soil dug, in place rather than from the sieve,
//              whole rather than broken by a coarse tool (those a machine destroyed count against)
//   survey     (survey_scoring) the interpretations marked on the surveys that digging tested and
//              found right, and how well the trenches were placed: features hit for each square
//              metre opened against the site's density of features
//   machining  (machines, once used) the overburden stripped without cutting into the archaeology:
//              truncation (machining too deep) costs heavily, and the total too; grazing the
//              horizon a little; topsoil left to dig by hand; collapsed trench edges; spoil
//              dumped on the site
//
// The paper: authors in order of how well each person documented (sheets, correct relations,
// dated phases, finds recorded in place, clean digging), not how much they dug. Someone who dug a
// lot and wrote little is thanked in the acknowledgements; someone who did neither is "et al.".
import { runtime, trueUnitOf } from './engine.js';
import { unitProps as unitPropsOf } from './geophysics.js';
import { compare, graph } from './matrix.js';
import { colourDistance, parseColour } from './colour.js';
import { rangeScore } from './dating.js';
import { judgeMarks, targeting } from './fieldwork.js';

const ratio = (a, b) => (b > 0 ? a / b : null);
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** The true matrix as a graph and a lookup of direct relations. */
export function truthGraph(S) {
  const succ = new Map();
  const rel = new Map();
  for (const u of S.units.slice(1)) succ.set(u.id, new Set());
  for (const e of S.relations) { if (e.rel !== 'same') succ.get(e.a).add(e.b); rel.set(`${e.a}>${e.b}`, e.rel); }
  return { succ, rel: (a, b) => rel.get(`${a}>${b}`) || null };
}

/** How good one sheet is: { complete, right, quality } from 0 to 1. */
export function sheetQuality(G, st, rt, u) {
  const S = rt.S;
  const t = trueUnitOf(st, u);
  const unit = S.units[t];
  const soil = unit && G.soils[unit.soil];
  const s = u.sheet || {};
  const fields = ['kind', 'colour', 'texture', 'compaction', 'inclusions', 'interp', 'description'];
  const negative = s.kind === 'cut' || s.kind === 'interface';
  const need = negative ? ['kind', 'interp', 'description'] : fields;
  let filled = 0;
  for (const k of need) if (Array.isArray(s[k]) ? s[k].length || k === 'inclusions' && s[k] : s[k]) filled++;
  let complete = filled / need.length;
  if (st.toggles.photo) complete = complete * 0.85 + (u.photo ? 0.15 : 0);
  if (!unit) return { complete, right: 0, quality: complete * 0.3, unit: 0 };
  const checks = [];
  const tkind = unit.kind === 'natural' ? 'natural' : unit.kind;
  if (s.kind) checks.push(s.kind === tkind || (s.kind === 'deposit' && tkind === 'natural') ? 1 : 0);
  if (!negative && soil) {
    if (s.colour) { const d = colourDistance(parseColour(s.colour), soil.colour, G.hues); checks.push(d <= 1.5 ? 1 : d <= 3 ? 0.5 : 0); }
    if (s.texture) checks.push(s.texture === soil.texture ? 1 : 0.2);
    if (s.compaction) checks.push(s.compaction === soil.compaction ? 1 : 0.4);
    if (Array.isArray(s.inclusions)) {
      const want = new Set(soil.inclusions.map((x) => x.id));
      const got = new Set(s.inclusions);
      const inter = [...got].filter((x) => want.has(x)).length;
      const uni = new Set([...want, ...got]).size;
      checks.push(uni ? inter / uni : 1);
    }
  }
  if (s.interp) checks.push(s.interp === unit.interp ? 1 : family(s.interp) === family(unit.interp) ? 0.6 : 0);
  const right = checks.length ? checks.reduce((a, b) => a + b, 0) / checks.length : 0;
  return { complete, right, quality: complete * 0.45 + right * 0.55 * Math.min(1, checks.length / 3), unit: t };
}
/** Interpretations in families: a pit's fill read as a well's fill is half right. */
export function family(interp) {
  if (!interp) return '';
  if (/cut|interface/.test(interp)) return 'negative';
  if (/fill|pipe|packing|backfill/.test(interp)) return 'fill';
  if (/wall|lining|pillar|mastaba|hearth/.test(interp)) return 'structure';
  if (/floor|street/.test(interp)) return 'surface';
  if (/collapse|burnt|destruction|rubble/.test(interp)) return 'destruction';
  return interp;
}

/** Everything measured, overall and per player. */
export function score(G, st) {
  const rt = runtime(G, st);
  const S = rt.S;
  const T = st.toggles;
  const W = G.score;
  // Volumes are judged in cubic metres, so a finer grid (more, smaller voxels) scores alike.
  const v3 = S.voxel ** 3;
  const players = st.players.map((p) => ({ i: p.i, name: p.name, dug: p.dug, m3: p.dug * v3, seqM3: p.seq * v3, mixed: p.mixed, seq: p.seq, sheets: [], edgesRight: 0, edgesWrong: 0, phases: [], lifted: 0, sieved: 0, finds: 0 }));

  // The units dug, and how much of each.
  const dugOf = new Map();
  for (const i of rt.dugList) { const u = S.unit[i]; dugOf.set(u, (dugOf.get(u) || 0) + 1); }
  // A unit substantially dug: 0.19 m³ of it (twelve voxels of 25 cm), or 30% of it.
  const substantial = [...dugOf].filter(([u, n]) => n >= Math.min(0.1875 / v3, S.units[u].volume * 0.3) && !S.units[u].lost).map(([u]) => u);

  // Recording: sheets, and every substantially dug unit (and the cuts of the fills emptied) covered.
  const sheets = st.us.map((u) => ({ u, q: sheetQuality(G, st, rt, u) }));
  for (const s of sheets) players[s.u.sheetBy ?? s.u.by]?.sheets.push(s.q.quality);
  const mapped = new Set(st.us.map((u) => trueUnitOf(st, u)));
  const negatives = new Set();
  for (const u of substantial) {
    const p = S.units[u].parent;
    if (p && ['cut', 'interface'].includes(S.units[p]?.kind) && dugOf.get(u) >= S.units[u].volume * 0.6) negatives.add(p);
  }
  const shouldHave = [...substantial, ...negatives];
  const coverage = shouldHave.length ? shouldHave.filter((u) => mapped.has(u)).length / shouldHave.length : null;
  const sheetMean = sheets.length ? sheets.reduce((a, s) => a + s.q.quality, 0) / sheets.length : null;
  const recording = T.recording ? (sheetMean === null ? 0 : clamp01(sheetMean * 0.6 + (coverage ?? 0) * 0.4)) : null;

  // Boundaries: clean contexts, digging in sequence.
  const totalDug = st.players.reduce((a, p) => a + p.dug, 0);
  const totalMixed = st.players.reduce((a, p) => a + p.mixed, 0);
  const totalSeq = st.players.reduce((a, p) => a + p.seq, 0);
  const purity = T.recording ? (totalDug ? 1 - totalMixed / totalDug : 1) : null;
  const boundary = purity === null ? null : clamp01(purity - (totalSeq / Math.max(1, totalDug)) * W.sequence_penalty);

  // The matrix.
  let matrix = null; let cmp = null;
  if (T.matrix) {
    const tg = truthGraph(S);
    const map = (n) => { const u = st.us.find((x) => x.n === n); const t = u ? trueUnitOf(st, u) : 0; return t || null; };
    cmp = compare(st.us.map((u) => u.n), st.edges, map, tg.succ, tg.rel);
    matrix = st.us.length < 2 ? 0 : clamp01(cmp.f * 0.85 + cmp.typeAccuracy * 0.15 - cmp.cycles * 0.1);
    cmp.judged.forEach((e) => { const pl = players[e.by]; if (!pl) return; if (e.ok) pl.edgesRight++; else if (e.ok === false) pl.edgesWrong++; });
  }

  // Dating: each phase against the true phases of its units.
  let dating = null;
  const phaseScores = [];
  if (T.dating) {
    for (const ph of st.phases) {
      const truePhases = ph.us.map((n) => { const u = st.us.find((x) => x.n === n); return u ? S.units[trueUnitOf(st, u)]?.phase : null; }).filter(Boolean);
      const counts = {};
      for (const t of truePhases) counts[t] = (counts[t] || 0) + 1;
      const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      const tp = best ? S.phases.find((x) => x.id === best[0]) : null;
      const purityP = best ? best[1] / truePhases.length : 0;
      const sc = tp && ph.from !== null && ph.to !== null ? rangeScore({ from: ph.from, to: ph.to }, tp) * (0.5 + 0.5 * purityP) : 0;
      phaseScores.push({ id: ph.id, score: sc, truth: tp ? tp.id : null });
      players[ph.by]?.phases.push(sc);
    }
    dating = phaseScores.length ? phaseScores.reduce((a, b) => a + b.score, 0) / phaseScores.length : 0;
  }

  // Finds: of those in the soil dug (human remains apart), how many were recovered, how.
  let inDug = 0;
  const seen = new Set();
  for (const list of [rt.dugList, rt.machined]) for (const i of list) {
    const fi = S.findAt.get(i);
    if (fi === undefined || seen.has(fi) || S.finds[fi].human) continue;
    // What a machine took with the overburden lies in the spoil: not counted against the diggers.
    if (list === rt.machined && !st.mach?.destroyed.includes(fi + 1)) continue;
    seen.add(fi); inDug++;
  }
  const reg = st.finds.filter((f) => !f.human);
  const insitu = reg.filter((f) => f.how === 'in-situ').length;
  const damaged = reg.filter((f) => f.damaged).length;
  for (const f of reg) { const pl = players[f.by]; if (pl) { pl.finds++; if (f.how === 'in-situ') pl.lifted++; else pl.sieved++; } }
  const finds = inDug ? clamp01((reg.length / inDug) * 0.6 + ratio(insitu, Math.max(1, reg.length)) * 0.3 + (1 - ratio(damaged, Math.max(1, reg.length))) * 0.1) : (reg.length ? 1 : 0);

  // The survey: interpretations tested by digging, and the trenches' placing.
  let survey = null; let marks = null; let aim = null;
  if (T.survey_scoring && st.geo && (st.geo.surveys.length || st.geo.marks.length)) {
    marks = judgeMarks(G, st, rt);
    aim = targeting(G, st, rt);
    const tested = marks.filter((m) => m.tested);
    const acc = tested.length ? tested.filter((m) => m.right).length / tested.length : 0.4;
    const place = aim.area ? clamp01((aim.efficiency - 0.5) / 1.5) : 0;
    survey = clamp01(acc * 0.55 + place * 0.45);
  }

  // Machining: the overburden off, the archaeology left whole.
  let machining = null; let mach = null;
  if (T.machines && st.mach && st.mach.area.length) {
    const ms = st.mach; const area = ms.area.length * S.voxel ** 2;
    const truncD = ((ms.stats.trunc + ms.stats.collapse * 0) * v3) / area; const grazeD = (ms.stats.graze * v3) / area;
    let left = 0;
    { const nxy = S.nx * S.ny; const P = unitPropsOf(G, S);
      for (const c of ms.area) { let z = S.top[c] - 1; while (z >= 0 && (!S.unit[c + nxy * z] || rt.dug[c + nxy * z])) z--; if (z >= 0 && P.cls[S.unit[c + nxy * z]] === 1) left++; } }
    const leftShare = left / ms.area.length;
    let buried = 0;
    if (rt.spoil) for (let c = 0; c < rt.spoil.length; c++) if (rt.spoil[c]) buried++;
    const buriedShare = buried / (S.nx * S.ny);
    machining = clamp01(1 - Math.min(1, truncD / 0.03) * 0.8 - Math.min(0.2, (grazeD / 0.08) * 0.2) - leftShare * 0.25 - Math.min(0.4, ms.collapses.length * 0.2) - Math.min(0.3, buriedShare * 3));
    mach = { area: +area.toFixed(2), truncation: +(ms.stats.trunc * v3).toFixed(3), truncDepth: +truncD.toFixed(3), graze: +(ms.stats.graze * v3).toFixed(3), overburden: +(ms.stats.overburden * v3).toFixed(2), left: +leftShare.toFixed(2), collapses: ms.collapses.length, buried: +(buried * S.voxel ** 2).toFixed(2), destroyed: ms.destroyed.length, contexts: Object.keys(ms.trunc).length };
  }

  const parts = { boundary, recording, matrix, dating, finds, survey, machining };
  const weights = { boundary: W.boundary, recording: W.recording, matrix: W.matrix, dating: W.dating, finds: W.finds, survey: W.survey ?? 10, machining: W.machining ?? 15 };
  let sum = 0; let wsum = 0;
  for (const [k, v] of Object.entries(parts)) if (v !== null) { sum += v * weights[k]; wsum += weights[k]; }
  // Machining too deep is the classic sin: it costs the whole season's score, not only its part.
  const sin = mach ? 1 - 0.4 * Math.min(1, mach.truncDepth / 0.05) : 1;
  const total = wsum ? Math.round((sum / wsum) * 100 * sin) : 0;

  return {
    total, parts, weights, coverage, marks, targeting: aim, machining: mach, purity, sequenceErrors: totalSeq, matrix: cmp, phases: phaseScores,
    finds: { inDug, recovered: reg.length, insitu, damaged, sieve: reg.length - insitu },
    units: { dug: substantial.length, recorded: mapped.size, shouldHave: shouldHave.length },
    players: players.map((pl) => ({ ...pl, doc: documentation(pl, T) })),
    volume: +(totalDug * S.voxel ** 3).toFixed(2),
  };
}

/** One person's documentation: what the paper's author order follows. */
export function documentation(pl, T = {}) {
  const sheets = pl.sheets.reduce((a, q) => a + q, 0) * 3;
  const edges = pl.edgesRight * 1 - pl.edgesWrong * 0.6;
  const phases = pl.phases.reduce((a, q) => a + q, 0) * 3;
  const finds = pl.lifted * 0.35 + pl.sieved * 0.15;
  // Clean digging counts up to 6.25 m³; each 0.016 m³ (a 25 cm voxel) dug out of sequence costs 0.05.
  const m3 = pl.m3 ?? pl.dug * 0.015625; const seqM3 = pl.seqM3 ?? pl.seq * 0.015625;
  const clean = T.recording && pl.dug ? (1 - pl.mixed / pl.dug) * Math.min(m3, 6.25) / 1.5625 - seqM3 * 3.2 : 0;
  return Math.round((sheets + edges + phases + finds + clean) * 100) / 100;
}

/**
 * The excavation report's author list: { authors (best documentation first), acknowledged (dug
 * much, recorded little), etAl (neither) }. A threshold `min` of documentation makes an author.
 */
export function authorOrder(sc, { min = 2, digger = 0.625 } = {}) {
  const ps = sc.players.slice();
  const authors = ps.filter((p) => p.doc >= min).sort((a, b) => b.doc - a.doc || b.sheets.length - a.sheets.length || a.i - b.i);
  const rest = ps.filter((p) => p.doc < min);
  // Who dug at least `digger` cubic metres is thanked.
  const vol = (p) => p.m3 ?? p.dug * 0.015625;
  const acknowledged = rest.filter((p) => vol(p) >= digger).sort((a, b) => b.dug - a.dug || a.i - b.i);
  const etAl = rest.filter((p) => vol(p) < digger).sort((a, b) => a.i - b.i);
  return { authors, acknowledged, etAl };
}
