// Dating: what the finds and the samples say about when a unit was formed, and how the matrix
// carries it up and down.
//
// - terminus post quem (TPQ): a unit was formed no earlier than the latest date its finds can
//   have been made: the most recent "from" among them. A unit lies above everything below it, so
//   it is also no earlier than any TPQ below it: the TPQ climbs the matrix.
// - terminus ante quem (TAQ): a unit was formed before anything above it; a unit above with an
//   upper bound (a radiocarbon range on short-lived seeds, say) gives one to every unit below it.
//
// A bracket whose TPQ is later than its TAQ is a contradiction: a find intrusive from above, a
// residual sample, or a wrong relation in the matrix.
import { closure } from './matrix.js';
import { seedFrom, rand } from './rng.js';

/** The latest `from` among finds ({ from, to, ... }); null without finds. */
export function tpqOf(finds) {
  let best = null;
  for (const f of finds) if (best === null || f.from > best.from) best = f;
  return best;
}

/**
 * Brackets for every node of a matrix. `succ`: Map(node -> Set of earlier nodes). `low`:
 * Map(node -> year) of each node's own TPQ; `high`: Map(node -> year) of its own upper bound.
 * Returns Map(node -> { tpq, tpqFrom, taq, taqFrom, conflict }).
 */
export function brackets(succ, low, high) {
  const down = closure(succ);                 // node -> all earlier
  const up = new Map([...succ.keys()].map((n) => [n, new Set()]));
  for (const [n, ms] of down) for (const m of ms) { if (!up.has(m)) up.set(m, new Set()); up.get(m).add(n); }
  const out = new Map();
  for (const n of succ.keys()) {
    let tpq = low.get(n) ?? null; let tpqFrom = tpq === null ? null : n;
    for (const m of down.get(n) || []) { const v = low.get(m); if (v !== undefined && v !== null && (tpq === null || v > tpq)) { tpq = v; tpqFrom = m; } }
    let taq = high.get(n) ?? null; let taqFrom = taq === null ? null : n;
    for (const m of up.get(n) || []) { const v = high.get(m); if (v !== undefined && v !== null && (taq === null || v < taq)) { taq = v; taqFrom = m; } }
    out.set(n, { tpq, tpqFrom, taq, taqFrom, conflict: tpq !== null && taq !== null && tpq > taq });
  }
  return out;
}

/** A normal draw (Box-Muller) from a generator held in `r`. */
function gauss(r) {
  const u = Math.max(1e-9, rand(r)); const v = rand(r);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * A radiocarbon date for a unit formed in `year`, on `material` (charcoal may be centuries older
 * than the deposit: the "old wood" effect; seeds and bone died about when they were buried),
 * reported as a calibrated range at about 95% (two sigma), rounded to tens of years. Deterministic
 * from `key`.
 */
export function radiocarbon(year, material, key, { sigma = 35, oldwood = 120 } = {}) {
  const r = { rng: seedFrom(`c14|${key}`) };
  const age = material === 'charcoal' ? Math.round(rand(r) * oldwood) : 0;
  const centre = year - age + gauss(r) * sigma * 0.6;
  const s = sigma * (1 + rand(r) * 0.6);
  const round = (x) => Math.round(x / 10) * 10;
  return { from: round(centre - 2 * s), to: round(centre + 2 * s), material, sigma: Math.round(s), oldwood: age };
}

/** How well a recorded date range matches a true one: 1 for the same, 0 for no overlap. */
export function rangeScore(a, b) {
  if (!a || !b || a.from === undefined || b.from === undefined) return 0;
  const lo = Math.max(a.from, b.from); const hi = Math.min(a.to, b.to);
  if (hi < lo) return 0;
  const span = Math.max(a.to, b.to) - Math.min(a.from, b.from);
  return span <= 0 ? 1 : Math.max(0.15, (hi - lo + 1) / (span + 1));
}

/** A year as people write it: 1450, 350 a.C. / 350 BC. */
export function year(y, lang = 'it') {
  if (y === null || y === undefined) return '—';
  if (y < 0) return lang === 'it' ? `${-y} a.C.` : `${-y} BC`;
  return lang === 'it' && y < 1000 ? `${y} d.C.` : lang === 'en' && y < 1000 ? `AD ${y}` : String(y);
}
export const range = (a, b, lang = 'it') => (a === b ? year(a, lang) : `${year(a, lang)} – ${year(b, lang)}`);
