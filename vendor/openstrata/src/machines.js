// Machines on the site: a tracked mini-excavator or a larger crawler excavator with a toothless
// ditching bucket, as archaeologists use them (stripping the ploughsoil and the modern overburden,
// cutting evaluation trenches, moving spoil), always under an archaeologist's eye.
//
//   operate {machine, on}      who drives it (in a shared dig, the room's claim `machine:<id>`)
//   drive {machine, x, y}      (manual control) drive on its tracks to a point, metres
//   strip {machine, a, b, assist}  one spit of the bucket along the line a -> b (voxels): a strip
//                              the bucket's width, a level cut a spit (5-15 cm) below the strip's
//                              surface; with the assist, stopping at the predicted first
//                              archaeological horizon
//   heap {x, y}                where the spoil goes from now on (metres; on the site it buries)
//
// What the machine takes is judged a voxel at a time against the truth: overburden (the topsoil and
// modern deposits: what it is for), sterile deposits and the natural (harmless), and archaeology:
// the first voxel of the horizon grazed, deeper ones truncated, with their finds destroyed. That is
// the classic sin, and the score and the report say so. The tracks must stay off open trenches and
// their baulks (refused) and away from their edges (which collapse). Nobody stands within the arm's
// swing: in a shared dig a stroke is refused while someone is digging within its reach, and hand
// digging within a working machine's reach is refused too.
import { unitProps, surfaces, CLASS } from './geophysics.js';
import { seedFrom } from './rng.js';

const err = (msg, extra = {}) => ({ ok: false, msg, ...extra });
const HORIZONS = new WeakMap();

/** The machines' state in a dig (made when first needed, so a dig without machines is as it was). */
export function machState(st) {
  st.mach ||= { units: {}, heaps: [], heap: null, strips: 0, area: [], stats: { overburden: 0, sterile: 0, natural: 0, graze: 0, trunc: 0, collapse: 0, minutes: 0 }, trunc: {}, destroyed: [], collapses: [], tracked: 0 };
  return st.mach;
}
/** A machine's place: parked off the site's south-west corner until it moves. */
function unitOf(G, st, S, id) {
  const ms = machState(st);
  if (!ms.units[id]) {
    const k = Object.keys(G.machines).indexOf(id);
    ms.units[id] = { x: -2.5 - 3 * k, y: -2.5, h: Math.PI / 2, by: null, last: -1000, minutes: 0, area: 0, spits: 0 };
  }
  return ms.units[id];
}

/**
 * Each column's first archaeological horizon in the ground as the history left it: the voxel above
 * the highest voxel of archaeology or natural (overburden and sterile deposits above it are what a
 * machine may take). Int16Array by column.
 */
export function horizons(G, S) {
  let h = HORIZONS.get(S);
  if (h) return h;
  const P = unitProps(G, S); const nxy = S.nx * S.ny;
  h = new Int16Array(nxy);
  for (let c = 0; c < nxy; c++) {
    let z = S.top[c] - 1;
    while (z >= 0) { const u = S.unit[c + nxy * z]; if (u && (P.cls[u] === CLASS.archaeology || P.cls[u] === CLASS.natural)) break; z--; }
    h[c] = z + 1;
  }
  HORIZONS.set(S, h);
  return h;
}

/** The columns under a strip from a to b (voxels) the bucket's width wide (voxels). */
export function stripColumns(S, a, b, w) {
  const dx = b[0] - a[0]; const dy = b[1] - a[1]; const L = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / L; const uy = dy / L;
  const half = w / 2;
  const out = [];
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - half - 1)); const x1 = Math.min(S.nx - 1, Math.ceil(Math.max(a[0], b[0]) + half + 1));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - half - 1)); const y1 = Math.min(S.ny - 1, Math.ceil(Math.max(a[1], b[1]) + half + 1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x - a[0]; const py = y - a[1];
    const t = px * ux + py * uy; const d = Math.abs(-px * uy + py * ux);
    if (t >= -0.5 && t <= L + 0.5 && d <= half - 0.01 + 0.5 * (w % 2 ? 1 : 0) && d < half + 0.5) out.push(x + S.nx * y);
  }
  return out;
}

/** The columns the tracks cover with the machine at (x, y) metres heading h (radians), `body` [width, length] m. */
export function trackColumns(S, x, y, h, body, grow = 0) {
  const v = S.voxel; const [bw, bl] = body;
  const ux = Math.cos(h); const uy = Math.sin(h);
  const r = Math.hypot(bw, bl) / 2 + grow;
  const out = [];
  for (let Y = Math.floor((y - r) / v); Y <= Math.ceil((y + r) / v); Y++) for (let X = Math.floor((x - r) / v); X <= Math.ceil((x + r) / v); X++) {
    if (X < 0 || Y < 0 || X >= S.nx || Y >= S.ny) continue;
    const px = (X + 0.5) * v - x; const py = (Y + 0.5) * v - y;
    const along = px * ux + py * uy; const across = -px * uy + py * ux;
    if (Math.abs(along) <= bl / 2 + grow && Math.abs(across) <= bw / 2 + grow) out.push(X + S.nx * Y);
  }
  return out;
}

/** A spoil heap's radius (m) for its volume (m³): a cone at the angle of repose (about 33°). */
export const heapRadius = (m3) => Math.max(0.4, Math.cbrt(Math.max(0, m3) / 0.68));
/** The columns a heap covers on the site. */
function heapColumns(S, hp) {
  const v = S.voxel; const r = heapRadius(hp.m3); const out = [];
  for (let Y = Math.floor((hp.y - r) / v); Y <= Math.ceil((hp.y + r) / v); Y++) for (let X = Math.floor((hp.x - r) / v); X <= Math.ceil((hp.x + r) / v); X++) {
    if (X < 0 || Y < 0 || X >= S.nx || Y >= S.ny) continue;
    if (Math.hypot((X + 0.5) * v - hp.x, (Y + 0.5) * v - hp.y) <= r) out.push(X + S.nx * Y);
  }
  return out;
}
/** Marks the columns under spoil (rt.spoil) after a heap grew. */
export function layHeaps(st, rt) {
  const S = rt.S;
  if (!st.mach?.heaps.length) return;
  rt.spoil ||= new Uint8Array(S.nx * S.ny);
  for (const hp of st.mach.heaps) for (const c of heapColumns(S, hp)) if (!rt.spoil[c]) { rt.spoil[c] = 1; rt.ver++; }
}

/** Open trenches: columns dug by hand deeper than `open` metres. */
function openAt(G, rt, c, surf) {
  return rt.hand && rt.hand[c] && (rt.S.top[c] - surf[c]) * rt.S.voxel > G.fieldwork.open;
}

/**
 * The tracks' way from p to q (metres): { blocked (columns over an open trench), edges (columns of
 * the tracks within `edge` of one: they collapse), heap (a heap in the way) }.
 */
function trackPath(G, st, rt, M, p, q, h) {
  const S = rt.S; const surf = surfaces(rt);
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const n = Math.max(1, Math.ceil(len / 0.4));
  const cols = new Set();
  for (let k = 0; k <= n; k++) for (const c of trackColumns(S, p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n, h, M.body)) cols.add(c);
  const blocked = []; const edges = [];
  const e = Math.max(1, Math.round(G.fieldwork.edge / S.voxel));
  for (const c of cols) {
    if (openAt(G, rt, c, surf)) { blocked.push(c); continue; }
    const x = c % S.nx; const y = Math.floor(c / S.nx);
    let near = false;
    for (let dy = -e; dy <= e && !near; dy++) for (let dx = -e; dx <= e && !near; dx++) {
      const X = x + dx; const Y = y + dy;
      if (X < 0 || Y < 0 || X >= S.nx || Y >= S.ny) continue;
      if (openAt(G, rt, X + S.nx * Y, surf)) near = true;
    }
    if (near) edges.push(c);
  }
  let heap = false;
  for (const hp of st.mach?.heaps || []) {
    const r = heapRadius(hp.m3) + Math.max(...M.body) / 2;
    for (let k = 0; k <= n; k++) if (Math.hypot(p[0] + ((q[0] - p[0]) * k) / n - hp.x, p[1] + ((q[1] - p[1]) * k) / n - hp.y) < r * 0.8 && hp.m3 > 0.05) heap = true;
  }
  return { blocked, edges, heap, length: len };
}

/** An edge of a trench falls in under the tracks: the columns' soil down to the trench's floor beside them. */
function collapse(G, st, rt, cols, p, ctx) {
  const S = rt.S; const nxy = S.nx * S.ny; const surf = surfaces(rt);
  const removed = [];
  const e = Math.max(1, Math.round(G.fieldwork.edge / S.voxel));
  for (const c of cols) {
    const x = c % S.nx; const y = Math.floor(c / S.nx);
    let floor = Infinity;
    for (let dy = -e; dy <= e; dy++) for (let dx = -e; dx <= e; dx++) {
      const X = x + dx; const Y = y + dy;
      if (X < 0 || Y < 0 || X >= S.nx || Y >= S.ny) continue;
      const cc = X + S.nx * Y;
      if (openAt(G, rt, cc, surf)) floor = Math.min(floor, surf[cc]);
    }
    if (!Number.isFinite(floor)) continue;
    for (let z = surf[c] - 1; z >= floor; z--) {
      const i = c + nxy * z;
      if (!S.unit[i] || rt.dug[i] || S.units[S.unit[i]].human) continue;
      take(G, st, rt, i, c, 'collapse', p, ctx);
      removed.push(i);
    }
  }
  if (removed.length) { st.mach.collapses.push({ n: st.mach.collapses.length + 1, voxels: removed.length, by: p.i }); st.mach.stats.collapse += removed.length; }
  return removed;
}

/** One voxel taken by the machine: judged against the truth; its find to the spoil or destroyed. */
function take(G, st, rt, i, c, how, p, ctx) {
  const S = rt.S; const P = unitProps(G, S); const hz = horizons(G, S); const ms = st.mach;
  const u = S.unit[i];
  rt.dug[i] = 1;
  rt.machined.push(i);
  const z = Math.floor(i / (S.nx * S.ny));
  const cls = P.cls[u];
  let cat = cls === CLASS.overburden ? 'overburden' : cls === CLASS.sterile ? 'sterile' : cls === CLASS.natural ? 'natural' : z >= hz[c] - 1 ? 'graze' : 'trunc';
  if (how === 'collapse' && cat === 'graze') cat = 'trunc';
  ms.stats[cat] += 1;
  ctx.cats[cat] = (ctx.cats[cat] || 0) + 1;
  if (cat === 'graze' || cat === 'trunc') ms.trunc[u] = (ms.trunc[u] || 0) + 1;
  const fi = S.findAt.get(i);
  if (fi !== undefined && !S.finds[fi].human && !st.finds.some((r) => r.find === fi + 1)) {
    const k = st.exposed.findIndex((e) => e.find === fi + 1);
    if (k >= 0) st.exposed.splice(k, 1);
    if (cat === 'graze' || cat === 'trunc' || how === 'collapse') { ms.destroyed.push(fi + 1); p.destroyed += 1; ctx.destroyed++; } else { ctx.spoil.push(fi + 1); }
  }
}

/** The stripping assist's confidence at a point (metres): better with a survey over it, best near a core. */
export function assistConfidence(st, x, y) {
  let c = 0.35;
  for (const s of st.geo?.surveys || []) {
    const [x0, y0, x1, y1] = s.box;
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) c = Math.max(c, 0.35 + ({ gpr: 0.35, res: 0.22, mag: 0.15 }[s.kind] || 0));
  }
  for (const k of st.geo?.cores || []) {
    const d = Math.hypot(k.xm - x, k.ym - y);
    if (d < 4) c = Math.max(c, Math.min(0.95, c + 0.45 * (1 - d / 4)));
  }
  return Math.min(0.95, c);
}
function smooth(seed, x, y, scale) {
  const h = (ix, iy) => { let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const fx = x / scale; const fy = y / scale; const ix = Math.floor(fx); const iy = Math.floor(fy); const tx = fx - ix; const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx); const sy = ty * ty * (3 - 2 * ty);
  const a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * sx; const b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * sx;
  return a + (b - a) * sy;
}

/** Whether a voxel column is within the reach of a machine someone else is working (shared digs). */
export function inSwing(G, st, x, y, by, v) {
  if (!st.shared || !st.mach) return false;
  for (const [id, m] of Object.entries(st.mach.units)) {
    if (m.by === null || m.by === by || st.cmds.length - m.last > 60) continue;
    if (Math.hypot((x + 0.5) * v - m.x, (y + 0.5) * v - m.y) < G.machines[id].reach + 0.5) return true;
  }
  return false;
}

const distToSeg = (px, py, a, b) => { const dx = b[0] - a[0]; const dy = b[1] - a[1]; const L2 = dx * dx + dy * dy || 1e-9; const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L2)); return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy); };

export function machineCommands({ funded, seasonOver, inTrenchOf }) {
  const check = (G, st, c, p) => {
    if (!st.toggles.machines) return err('machines-off');
    const M = G.machines[c.machine];
    if (!M) return err('no-machine');
    if (M.toggle && !st.toggles[M.toggle]) return err('machine-off');
    if (!funded(G, st, 'machine', c.machine)) return err('not-funded');
    if (seasonOver(st)) return err('season-over');
    return null;
  };
  return {
    operate(G, st, rt, c, p) {
      const M = G.machines[c.machine];
      if (!M || !st.toggles.machines) return err('no-machine');
      const m = unitOf(G, st, rt.S, c.machine);
      if (c.on) { if (m.by !== null && m.by !== p.i) return err('taken'); m.by = p.i; } else { if (m.by === null) return err('nothing'); m.by = null; }
      return { ok: true };
    },

    heap(G, st, rt, c, p) {
      if (!st.toggles.machines) return err('machines-off');
      const S = rt.S; const v = S.voxel;
      const x = +Number(c.x).toFixed(2); const y = +Number(c.y).toFixed(2);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < -12 || y < -12 || x > S.nx * v + 12 || y > S.ny * v + 12) return err('bad-place');
      const surf = surfaces(rt);
      for (const cc of heapColumns(S, { x, y, m3: 0.3 })) if (openAt(G, rt, cc, surf)) return err('trench-in-way');
      const ms = machState(st);
      const hp = { n: ms.heaps.length + 1, x, y, m3: 0, finds: [], by: p.i };
      ms.heaps.push(hp); ms.heap = hp.n;
      return { ok: true, heap: hp.n };
    },

    drive(G, st, rt, c, p) {
      const bad = check(G, st, c, p); if (bad) return bad;
      if (!st.toggles.machine_manual) return err('manual-off');
      const M = G.machines[c.machine]; const S = rt.S;
      const m = unitOf(G, st, S, c.machine);
      if (st.shared && m.by !== p.i) return err('not-operator');
      const q = [+Number(c.x).toFixed(2), +Number(c.y).toFixed(2)];
      if (!q.every(Number.isFinite) || q[0] < -12 || q[1] < -12 || q[0] > S.nx * S.voxel + 12 || q[1] > S.ny * S.voxel + 12) return err('bad-place');
      const h = Math.atan2(q[1] - m.y, q[0] - m.x);
      const path = trackPath(G, st, rt, M, [m.x, m.y], q, Number.isFinite(h) ? h : m.h);
      if (path.blocked.length) return err('trench-in-way');
      if (path.heap) return err('heap-in-way');
      const ctx = { cats: {}, spoil: [], destroyed: 0 };
      const removed = path.edges.length ? collapse(G, st, rt, path.edges, p, ctx) : [];
      if (removed.length) rt.ver++;
      if (ctx.spoil.length) toHeap(st, rt, q, removed.length * S.voxel ** 3, ctx.spoil);
      m.x = q[0]; m.y = q[1]; if (path.length > 0.05) m.h = +h.toFixed(3);
      const mins = Math.ceil(path.length / 8) + 1;
      m.minutes += mins; p.minutes += mins; st.minutes += mins; st.mach.stats.minutes += mins;
      return { ok: true, removed, collapse: removed.length > 0, cats: ctx.cats, destroyed: ctx.destroyed };
    },

    strip(G, st, rt, c, p) {
      const bad = check(G, st, c, p); if (bad) return bad;
      const M = G.machines[c.machine]; const S = rt.S; const v = S.voxel; const nxy = S.nx * S.ny;
      const ms = machState(st);
      const m = unitOf(G, st, S, c.machine);
      if (st.shared && m.by !== p.i) return err('not-operator');
      const hire = st.grant && st.toggles.funding_limits !== false ? (st.grant.machine_days || 0) * 480 : Infinity;
      if (m.minutes >= hire) return err('hire-over');
      const assist = !!c.assist;
      if (assist && !st.toggles.machine_assist) return err('assist-off');
      const clampV = (q) => [Math.max(0, Math.min(S.nx - 1, Math.round(q[0]))), Math.max(0, Math.min(S.ny - 1, Math.round(q[1])))];
      if (!Array.isArray(c.a) || !Array.isArray(c.b)) return err('bad-line');
      const a = clampV(c.a); const b = clampV(c.b);
      const Lv = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (Lv * v > 40) return err('too-long');
      const w = Math.max(1, Math.round(M.bucket / v));
      const cols = stripColumns(S, a, b, w);
      if (!cols.length) return err('nothing');
      for (const cc of cols) {
        if (rt.spoil?.[cc]) return err('under-spoil');
        if (st.shared && inTrenchOf(st, cc % S.nx, Math.floor(cc / S.nx)) !== null && inTrenchOf(st, cc % S.nx, Math.floor(cc / S.nx)) !== p.i) return err('outside-trench');
      }
      // Where it stands: on the unstripped ground beyond the line's end, facing back along it; it
      // works backwards along the line, so its tracks run from within reach of the start to there.
      const am = [(a[0] + 0.5) * v, (a[1] + 0.5) * v]; const bm = [(b[0] + 0.5) * v, (b[1] + 0.5) * v];
      const Lm = Math.hypot(bm[0] - am[0], bm[1] - am[1]);
      const ux = Lm ? (bm[0] - am[0]) / Lm : Math.cos(m.h); const uy = Lm ? (bm[1] - am[1]) / Lm : Math.sin(m.h);
      const stand = M.body[1] / 2 + 0.6;
      const P1 = [bm[0] + ux * stand, bm[1] + uy * stand];
      const r0 = Math.min(M.reach * 0.85, Lm + stand);
      const P0 = [am[0] + ux * r0, am[1] + uy * r0];
      const h = Math.atan2(-uy, -ux);
      // Under manual control it must already stand on its way (it then walks the line again for the next spit).
      if (st.toggles.machine_manual && distToSeg(m.x, m.y, P0, P1) > 1.5) return err('drive-first', { at: P0 });
      // Nobody within the arm's swing.
      if (st.shared) for (const q of st.players) if (q.i !== p.i && q.last && st.cmds.length - q.last[2] < 60 && distToSeg((q.last[0] + 0.5) * v, (q.last[1] + 0.5) * v, P0, P1) < M.reach + 0.5) return err('swing-radius', { who: q.i });
      const own = new Set(cols);
      const path = trackPath(G, st, rt, M, P0, P1, h + Math.PI);
      const blocked = path.blocked.filter((cc) => !own.has(cc));
      if (blocked.length) return err('trench-in-way');
      if (path.heap) return err('heap-in-way');
      if (path.edges.length && !st.toggles.machine_manual) return err('machine-blocked');
      const ctx = { cats: {}, spoil: [], destroyed: 0 };
      const removed = path.edges.length ? collapse(G, st, rt, path.edges, p, ctx) : [];
      // The spit: a level cut a spit below the strip's median surface (with the assist, not below the predicted horizon).
      const surf = surfaces(rt);
      const tops = cols.map((cc) => surf[cc]).sort((x, y) => x - y);
      const spit = Math.max(1, Math.round(M.spit / v));
      const level = tops[tops.length >> 1] - spit;
      const hz = horizons(G, S);
      const mid = [(am[0] + bm[0]) / 2, (am[1] + bm[1]) / 2];
      const conf = assistConfidence(st, mid[0], mid[1]);
      const sigma = (1 - conf) * 0.35;
      const seed = seedFrom(`${st.seed}|assist`) | 0;
      const pred = (cc) => hz[cc] + Math.round(((smooth(seed, cc % S.nx, Math.floor(cc / S.nx), 2 / v) - 0.5) * 3.4 * sigma) / v);
      let burial = false;
      for (const cc of cols) {
        const floor = assist ? Math.max(level, pred(cc)) : level;
        for (let z = surf[cc] - 1; z >= floor && z >= 0; z--) {
          const i = cc + nxy * z;
          if (!S.unit[i] || rt.dug[i]) continue;
          if (S.units[S.unit[i]].human) { burial = true; break; }
          take(G, st, rt, i, cc, 'strip', p, ctx);
          removed.push(i);
        }
      }
      if (!removed.length) return err(assist ? 'horizon' : 'nothing', { stop: true, confidence: conf });
      rt.ver++;
      for (const cc of cols) if (!ms.area.includes(cc)) ms.area.push(cc);
      // The spoil to the heap.
      toHeap(st, rt, mid, removed.length * v ** 3, ctx.spoil, [ux, uy]);
      // Time: the bucket's work a square metre a spit, the tracks' travel, a dumper if the heap is out of reach.
      const surf2 = surfaces(rt);
      let atHorizon = 0;
      for (const cc of cols) if (surf2[cc] <= (assist ? pred(cc) : hz[cc])) atHorizon++;
      const share = atHorizon / cols.length;
      const hp = ms.heaps.find((x) => x.n === ms.heap);
      const haul = hp && Math.hypot(hp.x - P1[0], hp.y - P1[1]) > M.reach + 1 ? Math.ceil(removed.length * v ** 3 * G.fieldwork.bulking * 2) : 0;
      const mins = Math.max(1, Math.round(cols.length * v * v * M.minutes + Math.hypot(m.x - P1[0], m.y - P1[1]) / 10 + haul));
      m.x = +P1[0].toFixed(2); m.y = +P1[1].toFixed(2); m.h = +h.toFixed(3); m.last = st.cmds.length; m.minutes += mins; m.area += cols.length; m.spits += 1;
      p.minutes += mins; st.minutes += mins; ms.stats.minutes += mins; ms.strips += 1;
      const warnings = [];
      if (burial) warnings.push('burial');
      if (ctx.cats.trunc) warnings.push('truncation');
      if (removed.length && path.edges.length) warnings.push('collapse');
      return { ok: true, removed, cats: ctx.cats, stop: assist ? share >= 0.75 : share >= 0.9, horizon: +share.toFixed(2), confidence: +conf.toFixed(2), destroyed: ctx.destroyed, spoil: ctx.spoil.length, warnings, minutes: mins, hauled: haul > 0 };
    },
  };
}

/** Spoil (m³ in the ground) onto the active heap, or a new one just off the site's nearest edge. */
function toHeap(st, rt, near, m3, finds, dir = null) {
  const S = rt.S; const v = S.voxel; const W = S.nx * v; const H = S.ny * v;
  const ms = machState(st);
  let hp = ms.heaps.find((x) => x.n === ms.heap);
  if (!hp) {
    // The nearest edge to the side of the work (not where the tracks go next).
    const d = [near[0], W - near[0], near[1], H - near[1]];
    if (dir) { if (Math.abs(dir[0]) > Math.abs(dir[1])) { d[0] = Infinity; d[1] = Infinity; } else { d[2] = Infinity; d[3] = Infinity; } }
    const k = d.indexOf(Math.min(...d));
    const out = 1.2 + heapRadius(6);
    const x = k === 0 ? -out : k === 1 ? W + out : Math.max(0, Math.min(W, near[0]));
    const y = k === 2 ? -out : k === 3 ? H + out : Math.max(0, Math.min(H, near[1]));
    hp = { n: ms.heaps.length + 1, x: +x.toFixed(2), y: +y.toFixed(2), m3: 0, finds: [], by: null, auto: k };
    ms.heaps.push(hp); ms.heap = hp.n;
  }
  hp.m3 = +(hp.m3 + m3 * 1.25).toFixed(3);
  // A heap the operator placed off the site's edge keeps clear of it as it grows.
  if (hp.auto !== undefined && hp.auto !== false) {
    const out = 1 + heapRadius(hp.m3);
    if (hp.auto === 0) hp.x = -out; else if (hp.auto === 1) hp.x = +(W + out).toFixed(2); else if (hp.auto === 2) hp.y = -out; else hp.y = +(H + out).toFixed(2);
    hp.x = +hp.x.toFixed(2); hp.y = +hp.y.toFixed(2);
  }
  hp.finds.push(...finds);
  layHeaps(st, rt);
}
