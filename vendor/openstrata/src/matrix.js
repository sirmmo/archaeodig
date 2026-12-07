// The Harris matrix as a graph, and the tools that work on it: checking it (a matrix must be a
// directed acyclic graph: no unit is both earlier and later than another), its transitive closure
// (every "later than" the edges imply) and reduction (only the edges a drawing needs: those no
// longer path implies), its layout (rows from the top, ordered to cross few lines), and comparing
// a player's matrix with the true one.
//
// Edges are { a, b, rel }: `a` is later (upper) than `b` for above, cuts, fills, abuts; `same`
// ties two numbers recorded for one unit (merged before anything else).

export const ORDERING = new Set(['above', 'cuts', 'fills', 'abuts']);

/** Normalises a relation as recorded ("below", "cut_by", "filled_by"...) to { a later, b earlier, rel }. */
export function normalise(a, rel, b) {
  switch (rel) {
    case 'above': case 'covers': case 'cuts': case 'fills': case 'abuts': return { a, b, rel: rel === 'covers' ? 'above' : rel };
    case 'below': case 'covered_by': return { a: b, b: a, rel: 'above' };
    case 'cut_by': return { a: b, b: a, rel: 'cuts' };
    case 'filled_by': return { a: b, b: a, rel: 'fills' };
    case 'abutted_by': return { a: b, b: a, rel: 'abuts' };
    case 'same': case 'same_as': case 'equals': return { a: Math.max(a, b), b: Math.min(a, b), rel: 'same' };
    default: return null;
  }
}

/** Union-find over `same` edges: each node's representative. */
export function sameGroups(nodes, edges) {
  const parent = new Map(nodes.map((n) => [n, n]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  for (const e of edges) {
    if (e.rel !== 'same') continue;
    if (!parent.has(e.a)) parent.set(e.a, e.a);
    if (!parent.has(e.b)) parent.set(e.b, e.b);
    const ra = find(e.a); const rb = find(e.b);
    if (ra !== rb) parent.set(Math.max(ra, rb), Math.min(ra, rb));
  }
  return find;
}

/** The graph of ordering edges after merging `same`: { nodes, succ: Map(node -> Set of earlier) }. */
export function graph(nodes, edges) {
  const rep = sameGroups(nodes, edges);
  const ns = [...new Set(nodes.map(rep))];
  const succ = new Map(ns.map((n) => [n, new Set()]));
  for (const e of edges) {
    if (!ORDERING.has(e.rel)) continue;
    const a = rep(e.a); const b = rep(e.b);
    if (!succ.has(a)) succ.set(a, new Set());
    if (!succ.has(b)) succ.set(b, new Set());
    if (a !== b) succ.get(a).add(b);
  }
  return { nodes: [...succ.keys()], succ, rep };
}

/** Cycles (as lists of nodes), self-loops from `same` merges included. Empty for a valid matrix. */
export function cycles(nodes, edges) {
  const rep = sameGroups(nodes, edges);
  const out = [];
  for (const e of edges) if (ORDERING.has(e.rel) && rep(e.a) === rep(e.b)) out.push([e.a, e.b]);
  const { succ } = graph(nodes, edges);
  const color = new Map();
  const stack = [];
  const visit = (n) => {
    color.set(n, 1);
    stack.push(n);
    for (const m of succ.get(n) || []) {
      if (color.get(m) === 1) out.push(stack.slice(stack.indexOf(m)).concat(m));
      else if (!color.get(m)) visit(m);
    }
    stack.pop();
    color.set(n, 2);
  };
  for (const n of succ.keys()) if (!color.get(n)) visit(n);
  return out;
}

/** Every pair (a later than b) the graph implies: Map(node -> Set of all earlier nodes). */
export function closure(succ) {
  const memo = new Map();
  const onStack = new Set();
  const down = (n) => {
    if (memo.has(n)) return memo.get(n);
    if (onStack.has(n)) return new Set();
    onStack.add(n);
    const s = new Set();
    for (const m of succ.get(n) || []) { s.add(m); for (const k of down(m)) s.add(k); }
    onStack.delete(n);
    memo.set(n, s);
    return s;
  };
  for (const n of succ.keys()) down(n);
  return memo;
}

/** The transitive reduction of a DAG: the edges no longer path implies. */
export function reduction(succ) {
  const cl = closure(succ);
  const out = new Map();
  for (const [n, ms] of succ) {
    const keep = new Set();
    for (const m of ms) {
      let implied = false;
      for (const k of ms) if (k !== m && cl.get(k)?.has(m)) { implied = true; break; }
      if (!implied) keep.add(m);
    }
    out.set(n, keep);
  }
  return out;
}

/** Rows for drawing: each node's row is the longest path from a top node; then barycentre ordering. */
export function layout(succ) {
  const nodes = [...succ.keys()];
  const pred = new Map(nodes.map((n) => [n, new Set()]));
  for (const [n, ms] of succ) for (const m of ms) { if (!pred.has(m)) pred.set(m, new Set()); pred.get(m).add(n); }
  const row = new Map();
  const depth = (n, seen = new Set()) => {
    if (row.has(n)) return row.get(n);
    if (seen.has(n)) return 0;
    seen.add(n);
    let d = 0;
    for (const p of pred.get(n) || []) d = Math.max(d, depth(p, seen) + 1);
    row.set(n, d);
    return d;
  };
  for (const n of nodes) depth(n);
  const rows = [];
  for (const n of nodes) { const r = row.get(n); (rows[r] ||= []).push(n); }
  for (const r of rows) r?.sort((a, b) => a - b);
  // A few sweeps of barycentre ordering, down and up.
  const pos = new Map();
  const index = () => rows.forEach((r) => r?.forEach((n, i) => pos.set(n, i)));
  index();
  for (let sweep = 0; sweep < 4; sweep++) {
    for (let i = 1; i < rows.length; i++) {
      if (!rows[i]) continue;
      const bc = (n) => { const ps = [...(pred.get(n) || [])].filter((p) => row.get(p) === i - 1 || true); return ps.length ? ps.reduce((s, p) => s + pos.get(p), 0) / ps.length : pos.get(n); };
      rows[i].sort((a, b) => bc(a) - bc(b) || a - b);
      index();
    }
    for (let i = rows.length - 2; i >= 0; i--) {
      if (!rows[i]) continue;
      const bc = (n) => { const ss = [...(succ.get(n) || [])]; return ss.length ? ss.reduce((s, m) => s + pos.get(m), 0) / ss.length : pos.get(n); };
      rows[i].sort((a, b) => bc(a) - bc(b) || a - b);
      index();
    }
  }
  return { rows: Array.from(rows, (r) => r || []), row, pos };
}

/**
 * Compares a recorded matrix with the truth. `map` sends a recorded node to its true unit (or
 * null). `truthSucc` is the true graph (Map unit -> Set of earlier units), `truthRel` gives the
 * true direct relation of a pair ("a>b" -> rel). Returns precision (recorded edges the truth
 * confirms), recall (edges of the true matrix, reduced, among the recorded units, that the record
 * implies), relation-type accuracy, wrong edges, missing edges, same-as checks, and an F-score.
 */
export function compare(recNodes, recEdges, map, truthSucc, truthRel) {
  const tcl = closure(truthSucc);
  const later = (a, b) => tcl.get(a)?.has(b);
  const judged = [];
  let right = 0; let wrong = 0; let typed = 0; let sameRight = 0; let sameWrong = 0;
  for (const e of recEdges) {
    const ta = map(e.a); const tb = map(e.b);
    if (e.rel === 'same') {
      const ok = ta !== null && ta === tb;
      if (ok) sameRight++; else sameWrong++;
      judged.push({ ...e, ok, why: ok ? 'same' : 'not-same' });
      continue;
    }
    if (ta === null || tb === null) { judged.push({ ...e, ok: null, why: 'unmapped' }); continue; }
    if (ta === tb) { wrong++; judged.push({ ...e, ok: false, why: 'one-unit' }); continue; }
    if (later(ta, tb)) {
      right++;
      const tr = truthRel(ta, tb);
      const typeOk = !tr || tr === e.rel || (tr === 'above' && e.rel === 'abuts') || (tr === 'abuts' && e.rel === 'above');
      if (typeOk) typed++;
      judged.push({ ...e, ok: true, why: typeOk ? 'right' : `right-order-${tr}` });
    } else { wrong++; judged.push({ ...e, ok: false, why: later(tb, ta) ? 'reversed' : 'unrelated' }); }
  }
  // The true matrix among the units the player recorded, reduced: what should have been found.
  const recorded = [...new Set(recNodes.map(map).filter((x) => x !== null))];
  const set = new Set(recorded);
  const sub = new Map(recorded.map((n) => [n, new Set([...(tcl.get(n) || [])].filter((m) => set.has(m)))]));
  const want = reduction(sub);
  const recG = graph(recNodes, recEdges);
  const rcl = closure(recG.succ);
  const missing = [];
  let found = 0; let total = 0;
  // Recorded nodes per true unit (for "is this true edge implied by the record?").
  const byTrue = new Map();
  for (const n of recNodes) { const t = map(n); if (t === null) continue; if (!byTrue.has(t)) byTrue.set(t, []); byTrue.get(t).push(recG.rep(n)); }
  for (const [a, bs] of want) {
    for (const b of bs) {
      total++;
      const ok = (byTrue.get(a) || []).some((x) => (byTrue.get(b) || []).some((y) => rcl.get(x)?.has(y)));
      if (ok) found++; else missing.push({ a, b, rel: truthRel(a, b) || 'above' });
    }
  }
  const ordered = right + wrong;
  const precision = ordered ? right / ordered : (total ? 0 : 1);
  const recall = total ? found / total : 1;
  const f = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    precision, recall, f, typeAccuracy: right ? typed / right : 1, right, wrong, found, total, missing, judged,
    same: { right: sameRight, wrong: sameWrong }, cycles: cycles(recNodes, recEdges).length,
  };
}
