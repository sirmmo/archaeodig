// The site formation simulator: a site is made by running its history forward, oldest first.
//
// A `site` block (src/script.js) is a list of statements: natural deposits at the bottom, then
// phases of deposition (layers, floods, wind-blown sand, middens, banks), cuts (pits, ditches,
// postholes, wells, graves, foundation and robber trenches) and their fills, structures (walls on
// footings, floors, hearths, enclosures with pillars, mudbrick mastabas), destruction (collapse,
// burning, robbing), erosion, and the topsoil. Occupation deposits come from GlassBox: the
// buildings, hearths and middens of a phase are GlassBox units on a grid of the site's cells,
// whose rules spread a map of debris (Debris) for some steps; the deposit's thickness and its finds
// follow that map.
//
// The result is a block of voxels, each holding the id of a stratigraphic unit (US: unità
// stratigrafica), and the units themselves: what kind they are (deposit, cut, structure, natural,
// interface), their soil, phase, year, interpretation, and the true relations between them as the
// simulation made them: a deposit lies above (copre) what it was laid on and abuts (si appoggia a)
// the structures it was laid against; a cut cuts (taglia) every unit it removes; a fill fills
// (riempie) its cut. Units are numbered in the order they were made, so every true relation runs
// from a higher id to a lower one and the true Harris matrix is a DAG by construction. Finds carry
// their unit, coordinates, a type with a date range, whether they are residual (older material
// redeposited by a cut) or intrusive (moved down by roots and burrows), and how they lie (the dip
// and direction of the surface they lay on).
//
// Scale. The scripts' lengths (site sizes, radii, depths, thicknesses, widths) are in the game's
// length unit (`[game] unit`, in metres); the voxel's edge is `[game] voxel` (or a dig's own, for
// a save made on another grid). Every length is turned into voxels here, so the same script makes
// the same site in real units on any grid, and the shapes are drawn at the grid's resolution:
// round postholes with their post-pipe and packing, pits with sloping sides and rounded bases and
// tip lines in their fills, walls with faces and courses on wider footings, floors with their
// edges and patches, hearths with a rim and a burnt base, graves with a body outline, lined wells,
// T-shaped pillars with a shaped head, mudbrick in courses with mortar lines, a ploughsoil with
// its furrows, layer boundaries that undulate a little. Besides the unit, each voxel has a tone
// (S.tone, a shade from -100 to 100): courses, joints, tip lines, burning and patches are tones
// of a unit, not units of their own, so the record and the matrix are what they were.
//
// Everything random comes from the site's seed: the same seed gives the same site, voxel for voxel.
import { seedFrom, rand, randInt, weighted } from './rng.js';
import { newState as gbNewState, addUnit as gbAddUnit, step as gbStep } from './glassbox.js';

/** Relations a unit may have to an earlier one, strongest first (a later unit `a`, an earlier `b`). */
export const RELATIONS = ['cuts', 'fills', 'above', 'abuts', 'same'];
const STRENGTH = { cuts: 4, fills: 3, above: 2, abuts: 1, same: 0 };

/**
 * The version of the simulator's shapes. A save or a shared room records it: a dig made by
 * another version would not replay to the same site, so it is refused rather than misread.
 * 1: the first grid (25 cm voxels, shapes a voxel at a time); 2: shapes in real units, any voxel.
 */
export const GRID = 2;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;

/** A value from a script: a number, a range drawn now, or a default. */
function num(r, v, dflt) {
  if (v === undefined || v === null) return dflt;
  if (typeof v === 'number') return v;
  if (v.range) {
    const [a, b] = v.range;
    if (Number.isInteger(a) && Number.isInteger(b)) return a + randInt(r, b - a + 1);
    return a + rand(r) * (b - a);
  }
  return dflt;
}
const pair = (r, v, d) => (Array.isArray(v) ? [num(r, v[0], d[0]), num(r, v[1] ?? v[0], d[1])] : v === undefined ? d.slice() : [num(r, v, d[0]), num(r, v, d[1])]);
const soils = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const yes = (v) => v === true || v === 'yes' || v === 1 || v === 'true';

/** Smooth value noise in [0, 1) from integer lattice hashes. */
function noise(seed, x, y, scale) {
  const h = (ix, iy) => {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const fx = x / scale; const fy = y / scale;
  const ix = Math.floor(fx); const iy = Math.floor(fy);
  const tx = fx - ix; const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx); const sy = ty * ty * (3 - 2 * ty);
  const a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * sx;
  const b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * sx;
  return a + (b - a) * sy;
}
/** A hash of integers in [0, 1). */
function hashN(a, b = 0, c = 0, d = 0) {
  let h = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1274126177) + Math.imul(d, 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The voxel edge and the script unit of a site (metres), and k, voxels per script unit. */
export function siteScale(G, opts = {}) {
  const voxel = Number(opts.voxel ?? G.game.voxel);
  const unit = Number(G.game.unit ?? G.game.voxel);
  return { voxel, unit, k: unit / voxel };
}

/**
 * Runs a site's history. `opts`: { human: true (graves with human remains, or none), residual,
 * intrusive (override the game's shares), voxel (metres; the game's by default), size (in the
 * script's units) }. Returns the site (see the top of this file).
 */
export function generateSite(G, siteId, seed, opts = {}) {
  const def = G.sites[siteId];
  if (!def) throw new Error(`no site ${siteId}`);
  const { voxel, unit: lenUnit, k } = siteScale(G, opts);
  if (!(voxel > 0) || !(k > 0)) throw new Error(`bad voxel size ${voxel}`);
  /** A length of the scripts in voxels (not rounded). */
  const L = (v) => v * k;
  /** A length in voxels, rounded, at least `min`. */
  const Li = (v, min = 1) => Math.max(min, Math.round(v * k));
  const [nx, ny, nz] = (opts.size || def.size).map((n) => Math.max(4, Math.round(n * k)));
  const N = nx * ny * nz;
  if (N > 24e6) throw new Error(`site too big: ${nx}×${ny}×${nz} voxels`);
  const r = { rng: seedFrom(`${seed}|${siteId}`) };
  const nseed = seedFrom(`noise|${seed}|${siteId}`) | 0;
  const S = {
    id: siteId, seed: String(seed), nx, ny, nz, voxel, lenUnit, k, grid: GRID,
    unit: new Uint16Array(N), incl: new Uint8Array(N), tone: new Int8Array(N),
    top: new Int16Array(nx * ny), surf: new Uint16Array(nx * ny),
    units: [null], rels: new Map(), finds: [], findAt: new Map(), phases: [],
    human: opts.human !== false,
  };
  const F = { ...G.formation, ...(opts.residual !== undefined ? { residual: opts.residual } : {}), ...(opts.intrusive !== undefined ? { intrusive: opts.intrusive } : {}) };
  const inclIds = Object.keys(G.inclusions);
  const inclOf = new Map();
  for (const [id, sd] of Object.entries(G.soils)) inclOf.set(id, sd.inclusions.map((inc) => [inc.share, inclIds.indexOf(inc.id) + 1]));
  const nxy = nx * ny;
  const idx = (x, y, z) => x + nx * (y + ny * z);
  const col = (x, y) => x + nx * y;
  const inside = (x, y) => x >= 0 && y >= 0 && x < nx && y < ny;
  // Densities of finds are per cubic unit of the scripts; a voxel holds 1/k³ of one.
  const perVoxel = 1 / (k * k * k);

  const heads = [];             // pillar heads waiting for a fill under them
  let placeOverride = null;
  const ctx = { phase: null, year: 0, phaseStructures: [], allStructures: [], openCuts: [], buildings: [], walls: [] };

  function newUnit(kind, soil, extra = {}) {
    const id = S.units.length;
    if (id >= 65535) throw new Error('too many units');
    const sd = soil ? G.soils[soil] : null;
    const u = {
      id, kind, soil: soil || null, phase: ctx.phase ? ctx.phase.id : null, year: Math.round(ctx.year),
      verb: extra.verb || null, interp: extra.interp || sd?.interp || null, parent: extra.parent || null,
      material: extra.material || sd?.material || null, label: extra.label || null, volume: 0, top: -1, bottom: nz, cells: 0,
      bbox: [nx, ny, 0, 0],
    };
    // A statement's own physical properties (magnetic=, resistivity=, permittivity=), for the
    // geophysics (src/geophysics.js): they override its soil's.
    if (ctx.geo) u.geo = ctx.geo;
    S.units.push(u);
    return u;
  }
  function rel(a, b, kind) {
    if (!a || !b || a === b) return;
    if (a < b) throw new Error(`relation from an earlier unit ${a} to a later ${b}`);
    const key = `${a}>${b}`;
    const old = S.rels.get(key);
    if (!old || STRENGTH[kind] > STRENGTH[old]) S.rels.set(key, kind);
  }
  function setVox(x, y, z, u, soil, tone = 0) {
    const i = idx(x, y, z);
    if (S.findAt.size && S.findAt.has(i)) { S.finds[S.findAt.get(i)].lost = true; S.findAt.delete(i); }   // overbuilt: the find is gone
    S.unit[i] = u;
    S.incl[i] = 0;
    S.tone[i] = tone;
    const inc = soil && inclOf.get(soil);
    if (inc && inc.length) {
      const roll = rand(r);
      let acc = 0;
      for (const [share, id] of inc) {
        acc += share;
        if (roll < acc) { S.incl[i] = id; break; }
      }
    }
  }
  const unitAt = (x, y, z) => (inside(x, y) && z >= 0 && z < nz ? S.unit[idx(x, y, z)] : 0);
  const isStructure = (u) => u && S.units[u].kind === 'structure';
  /** A soft undulation of a boundary, in voxels: real soils are never ruled flat. */
  const undulation = (u, x, y, amp) => (amp ? Math.round((noise(nseed + u * 31 + 7, x, y, L(3)) - 0.5) * 2 * amp) : 0);

  // ---------------------------------------------------------------------------------------------
  // Finds.
  function pickFind(set, year, residualShare) {
    const items = G.findsets[set].items;
    const ok = items.filter(([kk]) => G.finds[kk].from <= year);
    if (!ok.length) return null;
    const residual = rand(r) < residualShare;
    const w = ok.map(([kk, wt]) => {
      const f = G.finds[kk];
      const current = f.to >= year - 25;
      return residual ? (current ? wt * 0.15 : wt) : (current ? wt : wt * 0.05);
    });
    const kk = ok[weighted(r, w)][0];
    return { type: kk, residual: G.finds[kk].to < year - 25 };
  }
  function addFind(x, y, z, unit, type, flags = {}) {
    const i = idx(x, y, z);
    if (S.findAt.has(i) || !S.unit[i]) return null;
    const f = { id: S.finds.length + 1, type, unit, x, y, z, residual: !!flags.residual, intrusive: false, group: flags.group || null, human: !!flags.human };
    S.finds.push(f);
    S.findAt.set(i, S.finds.length - 1);
    return f;
  }
  function scatterFinds(unit, cells, spec, weightAt) {
    if (!spec || !spec.set || !G.findsets[spec.set]) return;
    const u = S.units[unit];
    const p0 = spec.density * perVoxel;
    for (const i of cells) {
      const x = i % nx; const y = Math.floor(i / nx) % ny; const z = Math.floor(i / nxy);
      const p = p0 * (weightAt ? weightAt(x, y) : 1);
      if (rand(r) >= p) continue;
      const pf = pickFind(spec.set, u.year, F.residual);
      if (pf) addFind(x, y, z, unit, pf.type, pf);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Deposits: thickness t(x, y) in voxels on each column of the mask (or up to a level), over what
  // is there. `o.und`: the undulation of the top, in voxels.
  function deposit(u, soil, thickAt, mask, o = {}) {
    const cells = [];
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        if (mask && !mask(x, y)) continue;
        const c = col(x, y);
        const h0 = S.top[c];
        const s = S.surf[c];
        if (!o.over && isStructure(s) && standing(x, y)) continue;
        const t = thickAt(x, y);
        if (t === undefined || Number.isNaN(t)) continue;
        let h1 = o.level ? Math.max(h0, Math.round(t)) : h0 + Math.max(0, Math.round(t));
        if (o.und && h1 > h0) h1 = Math.max(h0 + (o.level ? 0 : 1), h1 + undulation(u.id, x, y, o.und));
        if (o.cap !== undefined) h1 = Math.min(h1, o.cap(x, y));
        h1 = Math.min(h1, nz - 1);
        if (h1 <= h0) continue;
        const tone = o.tone ? o.tone(x, y) : 0;
        for (let z = h0; z < h1; z++) {
          const v = S.unit[idx(x, y, z)];
          if (v) { if (isStructure(v)) rel(u.id, v, 'abuts'); continue; }   // under a pillar's head
          setVox(x, y, z, u.id, soil, tone);
          cells.push(idx(x, y, z));
        }
        if (s) {
          const sk = S.units[s].kind;
          rel(u.id, s, sk === 'cut' ? 'fills' : 'above');
          if (sk === 'cut' && !u.parent) u.parent = s;
        }
        // Laid against a structure: abuts it.
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx; const yy = y + dy;
          if (!inside(xx, yy)) continue;
          const zt = Math.min(h1, S.top[col(xx, yy)]);
          for (let z = h0; z < zt; z++) {
            const v = S.unit[idx(xx, yy, z)];
            if (v && v !== u.id && isStructure(v)) { rel(u.id, v, 'abuts'); break; }
          }
        }
        S.top[c] = h1;
        S.surf[c] = u.id;
      }
    }
    return cells;
  }
  /** A column whose surface is a structure standing above its neighbours (a wall still up). */
  function standing(x, y) {
    const h = S.top[col(x, y)];
    const d = Li(2); const dh = Li(1);
    for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
      if (inside(x + dx, y + dy) && S.top[col(x + dx, y + dy)] < h - dh) return true;
    }
    return false;
  }

  // Cuts: lower each column of the mask by d(x, y) voxels; record what was cut; keep the finds taken out.
  function cut(u, depthAt, mask, box = null) {
    const removed = new Set();
    const taken = [];
    const cols = [];
    const [bx0, by0, bx1, by1] = box || [0, 0, nx - 1, ny - 1];
    for (let y = Math.max(0, by0); y <= Math.min(ny - 1, by1); y++) {
      for (let x = Math.max(0, bx0); x <= Math.min(nx - 1, bx1); x++) {
        if (!mask(x, y)) continue;
        const c = col(x, y);
        const t = S.top[c];
        const d = Math.round(depthAt(x, y));
        if (!(d > 0)) continue;
        const zb = clamp(t - d, 1, t);
        if (zb >= t) continue;
        for (let z = zb; z < t; z++) {
          const i = idx(x, y, z);
          const v = S.unit[i];
          if (v) removed.add(v);
          if (S.findAt.has(i)) {
            const fi = S.findAt.get(i);
            S.findAt.delete(i);
            taken.push(fi);
          }
          S.unit[i] = 0;
          S.incl[i] = 0;
          S.tone[i] = 0;
        }
        const below = S.unit[idx(x, y, zb - 1)];
        if (below && !removed.has(below)) rel(u.id, below, 'above');
        cols.push([c, zb, t]);
        S.top[c] = zb;
        S.surf[c] = u.id;
      }
    }
    for (const v of removed) rel(u.id, v, 'cuts');
    u.cols = cols;
    return { removed, taken };
  }
  /** Finds taken out by a cut: some go back into its fill (residual), the rest are lost. */
  function redeposit(fill, cells, taken) {
    for (const fi of taken) {
      const f = S.finds[fi];
      f.lost = true;
      if (!cells.length || rand(r) > 0.6) continue;
      for (let kk = 0; kk < 4; kk++) {
        const i = cells[randInt(r, cells.length)];
        if (S.findAt.has(i)) continue;
        const x = i % nx; const y = Math.floor(i / nx) % ny; const z = Math.floor(i / nxy);
        const nf = addFind(x, y, z, S.unit[i] || fill.id, f.type, { residual: true });
        if (nf) break;
      }
    }
  }
  /**
   * Tip lines: a fill thrown in from one side lies in sloping lenses. A tone, not units: the
   * lines show in a section of the fill, the fill is one context.
   */
  function tipLines(cells, strength = 22) {
    if (!cells.length) return;
    const a = rand(r) * TAU; const ca = Math.cos(a); const sa = Math.sin(a);
    const slope = 0.45 + rand(r) * 0.35;
    const period = Math.max(3, Math.round(L(1.4)));
    const off = rand(r) * period;
    for (const i of cells) {
      const x = i % nx; const y = Math.floor(i / nx) % ny; const z = Math.floor(i / nxy);
      const s = z + slope * (x * ca + y * sa) + off;
      const m = ((s % period) + period) % period;
      // A thin lens, lighter (or darker), and the darker silt it settled on below it.
      if (m < 1) S.tone[i] = strength;
      else if (m < 2) S.tone[i] = Math.round(-Math.abs(strength) * 0.6);
    }
  }
  /** Fills a cut, bottom to top, with one or more soils; each fills the cut, each later one lies above the one before. */
  function fillCut(cu, soilList, spec, taken, o = {}) {
    const cols = cu.cols || [];
    if (!cols.length) { for (const fi of taken || []) S.finds[fi].lost = true; return []; }
    const list = soilList.length ? soilList : ['backfill'];
    const fills = [];
    let allCells = [];
    const byCol = new Map(cols.map(([c, zb, t]) => [c, [zb, t]]));
    list.forEach((soil, kk) => {
      const f = newUnit('deposit', soil, { verb: o.verb || 'fill', parent: cu.id, interp: o.interps?.[kk] || G.soils[soil]?.interp || `${o.verb || 'pit'}-fill` });
      const frac = (kk + 1) / list.length;
      const last = kk === list.length - 1;
      const cells = deposit(f, soil, (x, y) => {
        const [zb, t] = byCol.get(col(x, y));
        // Each fill follows the hollow left by the one below (a lens, thicker in the middle).
        return last ? t : zb + Math.max(1, Math.round((t - zb) * frac));
      }, (x, y) => byCol.has(col(x, y)), { level: true, over: true, cap: (x, y) => byCol.get(col(x, y))[1], und: last ? 0 : L(0.4) });
      rel(f.id, cu.id, 'fills');
      if (o.tips) tipLines(cells);
      fills.push(f);
      allCells = allCells.concat(cells);
      scatterFinds(f.id, cells, spec);
    });
    if (taken && taken.length) redeposit(fills[fills.length - 1], allCells, taken);
    return fills;
  }

  // ---------------------------------------------------------------------------------------------
  // Shapes and places. Coordinates are voxels; a voxel (x, y) is the square x..x+1, y..y+1, so
  // shapes are measured from its centre.
  const disc = (cx, cy, rad) => (x, y) => (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= rad * rad;
  const rectMask = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  function ringMask(cx, cy, rad, w) { return (x, y) => { const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy); return d >= rad - w / 2 && d <= rad + w / 2; }; }
  /** A round shape with a slightly irregular outline: the distance from its centre, 1 at its edge. */
  function blob(cx, cy, rad, amp = 0.08) {
    const p1 = rand(r) * TAU; const p2 = rand(r) * TAU; const a1 = 0.6 + rand(r) * 0.4;
    return (x, y) => {
      const dx = x + 0.5 - cx; const dy = y + 0.5 - cy;
      const a = Math.atan2(dy, dx);
      const rr = rad * (1 + amp * (a1 * Math.sin(2 * a + p1) + (1 - a1) * Math.sin(3 * a + p2)));
      return Math.hypot(dx, dy) / Math.max(rr, 0.5);
    };
  }
  /** A rectangle with rounded corners: the distance inward from its edge (negative outside), in voxels. */
  function roundRect(x0, y0, x1, y1, cr) {
    const ax = (x0 + x1 + 1) / 2; const ay = (y0 + y1 + 1) / 2;
    const hx = (x1 - x0 + 1) / 2; const hy = (y1 - y0 + 1) / 2;
    cr = Math.min(cr, hx, hy);
    return (x, y) => {
      const qx = Math.abs(x + 0.5 - ax) - (hx - cr); const qy = Math.abs(y + 0.5 - ay) - (hy - cr);
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
      return cr - out;
    };
  }
  /** A pit's profile: sloping sides, a rounded base (d: 0 in the middle, 1 at the edge). */
  const bowlProfile = (d) => (d >= 1 ? 0 : (1 - d ** 2.2) ** 0.55);
  /** A posthole's profile: steep sides flaring a little at the top, a flat base. */
  const postProfile = (d) => (d >= 1 ? 0 : d < 0.62 ? 1 : 1 - 0.45 * ((d - 0.62) / 0.38) ** 1.6);
  function free(x0, y0, x1, y1, pad = Li(1)) {
    for (const b of ctx.phaseStructures) {
      if (!b.box) continue;
      const [a0, b0, a1, b1] = b.box;
      if (x0 - pad <= a1 && x1 + pad >= a0 && y0 - pad <= b1 && y1 + pad >= b0) return false;
    }
    return true;
  }
  function place(w, h, where, margin = Li(2)) {
    w = Math.round(w); h = Math.round(h);
    if (placeOverride) return placeOverride(w, h);
    for (let kk = 0; kk < 60; kk++) {
      let x0; let y0;
      if (where === 'inside' && ctx.buildings.length) {
        const bs = ctx.buildings.filter((b) => b.phase === ctx.phase?.id);
        const b = bs.length ? bs[randInt(r, bs.length)] : ctx.buildings[randInt(r, ctx.buildings.length)];
        const [a0, b0, a1, b1] = b.inner;
        if (a1 - a0 < w || b1 - b0 < h) continue;
        x0 = a0 + randInt(r, a1 - a0 - w + 2); y0 = b0 + randInt(r, b1 - b0 - h + 2);
        if (x0 + w - 1 > a1 || y0 + h - 1 > b1) continue;
        return [x0, y0];
      }
      x0 = margin + randInt(r, Math.max(1, nx - w - 2 * margin));
      y0 = margin + randInt(r, Math.max(1, ny - h - 2 * margin));
      if (where === 'outside' && ctx.buildings.some((b) => b.phase === ctx.phase?.id && x0 <= b.box[2] && x0 + w >= b.box[0] && y0 <= b.box[3] && y0 + h >= b.box[1])) continue;
      if (free(x0, y0, x0 + w - 1, y0 + h - 1, 0)) return [x0, y0];
    }
    return null;
  }
  const groundAround = (x0, y0, x1, y1) => {
    let s = 0; let n = 0;
    for (let y = Math.max(0, y0); y <= Math.min(ny - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(nx - 1, x1); x++) {
      if (isStructure(S.surf[col(x, y)])) continue;
      s += S.top[col(x, y)]; n++;
    }
    return n ? Math.round(s / n) : Math.round(nz / 3);
  };
  /** Distance (in voxels, 8-connected) from each column of a box to the nearest column of a mask; Infinity past `max`. */
  function distanceTo(mask, box, max) {
    const [x0, y0, x1, y1] = box;
    const w = x1 - x0 + 1; const h = y1 - y0 + 1;
    const d = new Float32Array(w * h).fill(Infinity);
    const q = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inside(x, y) && mask(x, y)) { d[(x - x0) + w * (y - y0)] = 0; q.push(x - x0, y - y0); }
    // A two-pass chamfer (1, √2) over the box.
    const D = Math.SQRT2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = x + w * y; let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) { v = Math.min(v, d[i - w] + 1); if (x > 0) v = Math.min(v, d[i - w - 1] + D); if (x < w - 1) v = Math.min(v, d[i - w + 1] + D); }
      d[i] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = x + w * y; let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < h - 1) { v = Math.min(v, d[i + w] + 1); if (x < w - 1) v = Math.min(v, d[i + w + 1] + D); if (x > 0) v = Math.min(v, d[i + w - 1] + D); }
      d[i] = v;
    }
    void q;
    return (x, y) => { if (x < x0 || y < y0 || x > x1 || y > y1) return Infinity; const v = d[(x - x0) + w * (y - y0)]; return v > max ? Infinity : v; };
  }

  // Masonry: the courses of a wall and its stones (or bricks), as tones. A face shows them; the
  // core of a wall of stone is rubble.
  const MASONRY = {
    stone: { course: 2, len: 3, joint: 0, shade: 14, core: -10 },
    brick: { course: 1, len: 2, joint: 0, shade: 9, core: 0 },
    mudbrick: { course: 2, len: 3, joint: 30, shade: 8, core: 0 },
    wood: { course: 0, len: 0, joint: 0, shade: 6, core: 0 },
  };
  function masonry(cells, mask, material, z0, salt) {
    const m = MASONRY[material] || MASONRY.stone;
    const ch = m.course ? Math.max(1, Math.round(m.course * Math.min(k, 2) / 2)) : 0;
    const bl = Math.max(2, Math.round(m.len * Math.min(k, 2) / 2));
    for (const i of cells) {
      const x = i % nx; const y = Math.floor(i / nx) % ny; const z = Math.floor(i / nxy);
      const face = !mask(x + 1, y) || !mask(x - 1, y) || !mask(x, y + 1) || !mask(x, y - 1);
      if (!face && m.core) { S.tone[i] = Math.round((hashN(x, y, z, salt) - 0.5) * 2 * Math.abs(m.core) + m.core * 0.5); continue; }
      if (!ch) { S.tone[i] = Math.round((hashN(Math.floor((x + y) / 3), z, salt) - 0.5) * 2 * m.shade); continue; }
      const dz = z - z0;
      const row = Math.floor(dz / ch);
      // A course of 2+ voxels in mudbrick: its top voxel is the mortar bed.
      if (m.joint && ch >= 2 && ((dz % ch) + ch) % ch === ch - 1) { S.tone[i] = m.joint; continue; }
      const along = x + y + (row % 2) * Math.floor(bl / 2);
      const stone = Math.floor(along / bl);
      if (m.joint && k >= 1.5 && ((along % bl) + bl) % bl === 0) { S.tone[i] = m.joint; continue; }
      S.tone[i] = Math.round((hashN(stone, row, salt) - 0.5) * 2 * m.shade);
    }
  }

  // A wall on a footprint: in a foundation trench (cut, a footing wider than the wall, the wall,
  // backfill) or on the surface. `o.batter`: the face steps in as it rises (a mastaba's).
  function wall(mask, box, mat, height, found, o = {}) {
    const [x0, y0, x1, y1] = box;
    const pad = Li(2);
    const ground = groundAround(x0 - pad, y0 - pad, x1 + pad, y1 + pad);
    let fc = null;
    let taken = [];
    const material = G.soils[mat]?.material;
    const tw = Li(o.trench ?? 1);   // the trench beyond the wall's faces
    let near = null;
    if (found > 0) {
      fc = newUnit('cut', null, { verb: 'foundation', interp: 'foundation-cut' });
      near = distanceTo(mask, [x0 - tw - 1, y0 - tw - 1, x1 + tw + 1, y1 + tw + 1], tw + 1);
      const fd = Math.round(L(found));
      // Sides a little sloping: the outer voxel of the trench is shallower.
      ({ taken } = cut(fc, (x, y) => { const d = near(x, y); return S.top[col(x, y)] - (ground - fd) - (d > tw - 0.5 && tw > 1 ? Math.round(fd * 0.2) : 0); }, (x, y) => near(x, y) <= tw, [x0 - tw - 1, y0 - tw - 1, x1 + tw + 1, y1 + tw + 1]));
    }
    const w = newUnit('structure', mat, { verb: o.verb || 'wall', interp: o.interp || G.soils[mat]?.interp || 'wall', material });
    const cells = [];
    const H = Math.round(L(height));
    let distOut = null;
    if (o.batter) distOut = distanceTo((x, y) => x < x0 || y < y0 || x > x1 || y > y1, [x0 - 1, y0 - 1, x1 + 1, y1 + 1], 64);
    for (let y = Math.max(0, y0); y <= Math.min(ny - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(nx - 1, x1); x++) {
      if (!mask(x, y)) continue;
      const c = col(x, y);
      const h0 = S.top[c];
      let top = ground + H;
      if (distOut) { const d = Math.round(distOut(x, y)) - 1; top = ground + Math.min(H, Math.round((d + 1) * H / 3)); }
      const h1 = Math.min(nz - 1, Math.max(h0 + 1, top));
      for (let z = h0; z < h1; z++) { setVox(x, y, z, w.id, mat); cells.push(idx(x, y, z)); }
      const s = S.surf[c];
      if (s) rel(w.id, s, fc && s === fc.id ? 'fills' : 'above');
      S.top[c] = h1; S.surf[c] = w.id;
    }
    // The footing: the lowest courses, in the trench, a voxel wider than the wall on each side.
    let foot = null;
    if (fc && tw >= 2) {
      foot = (x, y) => !mask(x, y) && near(x, y) <= 1.5;
      const footH = Li(0.5);
      for (const [c, zb] of fc.cols) {
        const x = c % nx; const y = Math.floor(c / nx);
        if (!foot(x, y) || S.surf[c] !== fc.id) continue;
        const h1 = Math.min(S.top[c] + footH, ground);
        if (h1 <= S.top[c]) continue;
        for (let z = S.top[c]; z < h1; z++) { setVox(x, y, z, w.id, mat); cells.push(idx(x, y, z)); }
        rel(w.id, fc.id, 'fills');
        S.top[c] = h1; S.surf[c] = w.id;
        void zb;
      }
    }
    masonry(cells, (x, y) => inside(x, y) && (mask(x, y) || (foot && foot(x, y))), material, ground, w.id);
    let bf = null;
    if (fc) {
      // The trench around the wall, filled back up to the old ground.
      bf = newUnit('deposit', o.backfill || 'backfill', { verb: 'fill', parent: fc.id, interp: 'foundation-fill' });
      const byCol = new Map(fc.cols.filter(([c]) => !mask(c % nx, Math.floor(c / nx))).map(([c, , t]) => [c, t]));
      const bcells = deposit(bf, o.backfill || 'backfill', (x, y) => byCol.get(col(x, y)), (x, y) => byCol.has(col(x, y)), { level: true, over: true });
      rel(bf.id, fc.id, 'fills');
      redeposit(bf, bcells, taken);
    } else for (const fi of taken) S.finds[fi].lost = true;
    w.cells = cells.length;
    const rec = { kind: 'wall', unit: w.id, cut: fc?.id || null, fill: bf?.id || null, mask, box, material, phase: ctx.phase?.id, ground };
    ctx.walls.push(rec);
    return rec;
  }

  /**
   * A floor: laid level inside a building (made up thicker over a hollow), lapping up at its
   * edges against the walls, worn thin in places, patched.
   */
  function floor(soil, thick, mask, box, interp = 'floor') {
    const fl = newUnit('deposit', soil, { verb: 'floor', interp: G.soils[soil]?.interp || interp });
    const t = Math.max(1, Math.round(L(thick)));
    const edge = distanceTo((x, y) => !mask(x, y), [box[0] - 1, box[1] - 1, box[2] + 1, box[3] + 1], 3);
    const salt = fl.id * 13;
    const lv = levelOf(mask, 0.5) + t;
    const cells = deposit(fl, soil, (x, y) => {
      const worn = noise(nseed + salt, x, y, L(2.5)) < 0.3 && t > 1 ? -1 : 0;
      return Math.max(S.top[col(x, y)] + 1, lv + worn + (edge(x, y) <= 1.5 && k >= 1.5 ? 1 : 0));
    }, mask, { level: true, tone: (x, y) => (noise(nseed + salt + 1, x, y, L(2)) > 0.72 ? 12 : noise(nseed + salt + 2, x, y, L(1.2)) < 0.18 ? -9 : 0) });
    return { fl, cells };
  }

  function building(o) {
    const [wu, hu] = pair(r, o.size, [10, 8]);
    const w = Math.round(L(wu)); const h = Math.round(L(hu));
    const pos = place(w, h, o.where || 'any');
    if (!pos) return null;
    const [x0, y0] = pos; const x1 = x0 + w - 1; const y1 = y0 + h - 1;
    const ww = Li(Math.max(1, num(r, o.width, 2)));
    const door = Math.round(L(num(r, o.door, 3)));
    const side = randInt(r, 4);
    const doorAt = side < 2 ? x0 + ww + randInt(r, Math.max(1, w - 2 * ww - door)) : y0 + ww + randInt(r, Math.max(1, h - 2 * ww - door));
    const ringM = (x, y) => {
      if (x < x0 || x > x1 || y < y0 || y > y1) return false;
      const edge = x < x0 + ww || x > x1 - ww || y < y0 + ww || y > y1 - ww;
      if (!edge || door <= 0) return edge;
      if (side === 0 && y < y0 + ww && x >= doorAt && x < doorAt + door) return false;
      if (side === 1 && y > y1 - ww && x >= doorAt && x < doorAt + door) return false;
      if (side === 2 && x < x0 + ww && y >= doorAt && y < doorAt + door) return false;
      if (side === 3 && x > x1 - ww && y >= doorAt && y < doorAt + door) return false;
      return edge;
    };
    const height = num(r, o.height, 4);
    const mat = typeof o.wall === 'string' ? o.wall : 'stone-wall';
    const wl = wall(ringM, [x0, y0, x1, y1], mat, height, num(r, o.foundation, 0), { interp: G.soils[mat]?.interp || 'wall' });
    const inner = [x0 + ww, y0 + ww, x1 - ww, y1 - ww];
    const b = { kind: 'building', box: [x0, y0, x1, y1], inner, wall: wl.unit, phase: ctx.phase?.id, unit: o.unit || 'house', material: wl.material, centre: [(x0 + x1 + 1) / 2, (y0 + y1 + 1) / 2] };
    ctx.phaseStructures.push(b);
    ctx.allStructures.push(b);
    ctx.buildings.push(b);
    if (o.floor) b.floor = floor(o.floor, num(r, o.floor_thick, 1), rectMask(...inner), inner).fl.id;
    if (o.hearth) hearths({ n: 1, soil: typeof o.hearth === 'string' && G.soils[o.hearth] ? o.hearth : 'hearth-clay' }, b);
    return b;
  }

  /** Hearths: a clay plate with a raised rim, its base burnt black in the middle. */
  function hearths(o, only) {
    const n = num(r, o.n, 1);
    const bs = only ? [only] : ctx.buildings.filter((b) => b.phase === ctx.phase?.id);
    for (let kk = 0; kk < n; kk++) {
      const b = bs.length ? bs[randInt(r, bs.length)] : null;
      const rad = L(num(r, o.r, 1.6));
      let cx; let cy;
      if (b) {
        const [a0, b0, a1, b1] = b.inner;
        cx = a0 + rad + rand(r) * Math.max(0, a1 + 1 - a0 - 2 * rad); cy = b0 + rad + rand(r) * Math.max(0, b1 + 1 - b0 - 2 * rad);
      } else { const p = place(L(4), L(4), 'any'); if (!p) continue; cx = p[0] + L(2); cy = p[1] + L(2); }
      const soil = o.soil || 'hearth-clay';
      const hu = newUnit('structure', soil, { verb: 'hearth', interp: 'hearth' });
      const d = blob(cx, cy, rad, 0.06);
      const plate = Math.max(1, Math.round(L(0.5)));
      const rim = Math.max(1, Math.round(L(0.5)));
      deposit(hu, soil, (x, y) => (d(x, y) > 1 ? 0 : plate + (d(x, y) > 0.7 ? rim : 0)), (x, y) => d(x, y) <= 1, {
        over: true,
        tone: (x, y) => { const q = d(x, y); return q < 0.55 ? -48 : q < 0.72 ? -26 : Math.round((hashN(x, y, hu.id) - 0.5) * 10); },
      });
      const rec = { kind: 'hearth', box: [Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(cx + rad), Math.ceil(cy + rad)], unit: 'hearth', phase: ctx.phase?.id, centre: [cx, cy] };
      ctx.phaseStructures.push(rec);
      ctx.allStructures.push(rec);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // GlassBox: the debris of a phase's life, spread over the site's cells.
  function debrisMap(steps) {
    const P = Math.max(2, Math.round(L(G.formation.places)));
    const px = Math.ceil(nx / P); const py = Math.ceil(ny / P);
    const graph = Array.from({ length: px * py }, (_, i) => {
      const x = i % px; const y = Math.floor(i / px);
      const out = [];
      if (x > 0) out.push(i - 1); if (x < px - 1) out.push(i + 1);
      if (y > 0) out.push(i - px); if (y < py - 1) out.push(i + px);
      return out;
    });
    const s = gbNewState(G.gb, px * py, 1);
    for (const st of ctx.phaseStructures) {
      const d = G.gb.unit(st.unit);
      if (d === null || !st.centre) continue;
      const p = clamp(Math.floor(st.centre[0] / P), 0, px - 1) + px * clamp(Math.floor(st.centre[1] / P), 0, py - 1);
      gbAddUnit(G.gb, s, d, p, 0);
    }
    for (let kk = 0; kk < steps; kk++) gbStep(G.gb, graph, s);
    const m = G.gb.map('Debris');
    const vals = s.maps[m];
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length || 1;
    const at = (x, y) => {
      // Bilinear between cell centres.
      const fx = clamp((x + 0.5) / P - 0.5, 0, px - 1); const fy = clamp((y + 0.5) / P - 0.5, 0, py - 1);
      const ix = Math.floor(fx); const iy = Math.floor(fy);
      const tx = fx - ix; const ty = fy - iy;
      const v = (a, b) => vals[clamp(a, 0, px - 1) + px * clamp(b, 0, py - 1)];
      const top = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * tx;
      const bot = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * tx;
      return top + (bot - top) * ty;
    };
    return { at, mean, units: s.units.length, total: vals.reduce((a, b) => a + b, 0) };
  }

  /**
   * A body at the bottom of a cut, from `a` (the head) to `b` (the feet): its outline only, one
   * voxel thick (a unit of its own, the inhumation, with the remains as one find spread over it),
   * and grave goods beside. Respectful: an outline, never bones.
   */
  function burial(cu, bottom, goods, a, b) {
    const skel = newUnit('deposit', 'grave-fill', { verb: 'burial', interp: 'inhumation', parent: cu.id });
    skel.human = true;
    const cells = [];
    const dx = b[0] - a[0]; const dy = b[1] - a[1];
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len; const uy = dy / len;
    // Half-widths along the body (0 the head, 1 the feet), in script units: head, shoulders, hips, legs.
    const half = (t) => {
      const q = t < 0.11 ? 0.42 * Math.sqrt(Math.max(0, 1 - ((t - 0.055) / 0.06) ** 2)) : t < 0.15 ? 0.22 : t < 0.2 ? 0.75 : t < 0.5 ? 0.72 - (t - 0.2) * 0.4 : t < 0.58 ? 0.62 : 0.55 - (t - 0.58) * 0.6;
      return Math.max(0.5, L(q));
    };
    const x0 = Math.floor(Math.min(a[0], b[0]) - L(1.5)); const x1 = Math.ceil(Math.max(a[0], b[0]) + L(1.5));
    const y0 = Math.floor(Math.min(a[1], b[1]) - L(1.5)); const y1 = Math.ceil(Math.max(a[1], b[1]) + L(1.5));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!inside(x, y)) continue;
      const c = col(x, y);
      if (S.surf[c] !== cu.id) continue;
      const px = x + 0.5 - (a[0] + 0.5); const py = y + 0.5 - (a[1] + 0.5);
      const along = (px * ux + py * uy) / len; const perp = Math.abs(-px * uy + py * ux);
      const t = len <= 1 ? 0.5 : along;
      if (t < -0.02 || t > 1.02 || perp > half(clamp(t, 0, 1))) continue;
      setVox(x, y, S.top[c], skel.id, 'grave-fill', 14);
      cells.push(idx(x, y, S.top[c]));
      S.top[c] += 1; S.surf[c] = skel.id;
    }
    rel(skel.id, cu.id, 'fills');
    const group = `burial-${skel.id}`;
    const hum = Object.keys(G.finds).find((kk) => G.finds[kk].category === 'human');
    if (hum && cells.length) {
      const i = cells[Math.floor(cells.length / 2)];
      const f = addFind(i % nx, Math.floor(i / nx) % ny, Math.floor(i / nxy), skel.id, hum, { group, human: true });
      if (f) f.cells = cells.slice();
    }
    if (goods && G.findsets[goods.set]) {
      const p = goods.density / Math.max(1, k * k);
      for (const i of cells) if (rand(r) < p && !S.findAt.has(i)) {
        const pf = pickFind(goods.set, skel.year, 0);
        if (pf) addFind(i % nx, Math.floor(i / nx) % ny, Math.floor(i / nxy), skel.id, pf.type, { group });
      }
    }
    // Cut columns not under the body keep their bottom for the fill.
    cu.cols = cu.cols.map(([c, zb, t]) => [c, S.top[c], t]).filter(([, zb, t]) => zb < t);
    void bottom;
  }
  /** Pillar heads whose column has been filled up to them: set now, in the fill. */
  function setHeads() {
    for (let kk = heads.length - 1; kk >= 0; kk--) {
      const hd = heads[kk];
      if (S.top[hd.c] < hd.z0) continue;
      for (let z = hd.z0; z < hd.z1; z++) {
        const v = S.unit[idx(hd.x, hd.y, z)];
        if (v && v !== hd.unit) rel(Math.max(v, hd.unit), Math.min(v, hd.unit), 'abuts');
        setVox(hd.x, hd.y, z, hd.unit, hd.mat, hd.tone);
      }
      if (S.top[hd.c] <= hd.z1) { S.top[hd.c] = hd.z1; S.surf[hd.c] = hd.unit; }
      heads.splice(kk, 1);
    }
  }
  function buildingAt(o, x0, y0, x1, y1) {
    if (!free(x0, y0, x1, y1, 0)) return null;
    placeOverride = () => [x0, y0];
    try { return building({ ...o, size: [(x1 - x0 + 1) / k, (y1 - y0 + 1) / k], n: 1 }); } finally { placeOverride = null; }
  }

  // ---------------------------------------------------------------------------------------------
  // The verbs. Every length a script gives is in its units: L() turns it into voxels.
  const V = {
    natural(o) {
      const soil = o.soil;
      const u = newUnit('natural', soil, { verb: 'natural', interp: 'natural' });
      const t = L(num(r, o.thick, 3)); const nv = L(num(r, o.noise, 1));
      deposit(u, soil, (x, y) => t + (noise(nseed + S.units.length, x, y, L(9)) - 0.5) * 2 * nv + (noise(nseed + S.units.length + 5, x, y, L(2.5)) - 0.5) * nv * 0.5, null, { over: true });
    },
    layer(o) {
      const soil = o.soil;
      const u = newUnit('deposit', soil, { verb: 'layer', interp: o.interp });
      const t = L(num(r, o.thick, 1));
      const mask = areaMask(o.area);
      let cells;
      if (o.mode === 'level') {
        const lv = levelOf(mask) + t;
        cells = deposit(u, soil, () => lv, mask, { level: true, over: yes(o.over), und: L(0.3) });
      } else cells = deposit(u, soil, (x, y) => t * (0.6 + 0.8 * noise(nseed + u.id, x, y, L(7))), mask, { over: yes(o.over), und: L(0.45) });
      scatterFinds(u.id, cells, o.finds);
    },
    flood(o) {
      const u = newUnit('deposit', o.soil, { verb: 'flood', interp: o.interp || 'flood' });
      const lv = levelOf(null) + L(num(r, o.thick, 1));
      const cells = deposit(u, o.soil, () => lv, null, { level: true, over: true, und: L(0.25) });
      scatterFinds(u.id, cells, o.finds);
    },
    sand(o) {
      const u = newUnit('deposit', o.soil, { verb: 'sand', interp: o.interp || 'aeolian' });
      const t = L(num(r, o.thick, 1));
      const cells = deposit(u, o.soil, (x, y) => t * (0.5 + noise(nseed + u.id, x, y, L(11))), null, { over: true, und: L(0.4) });
      scatterFinds(u.id, cells, o.finds);
    },
    occupation(o) {
      const d = debrisMap(num(r, o.steps, 10));
      const scale = num(r, o.scale, 1); const max = num(r, o.max, 3);
      const u = newUnit('deposit', o.soil, { verb: 'occupation', interp: o.interp || 'occupation' });
      const thick = (x, y) => L(clamp(d.at(x, y) / d.mean * scale + (noise(nseed + u.id, x, y, L(5)) - 0.5), 0, max));
      const cells = deposit(u, o.soil, thick, areaMask(o.area), { und: L(0.4) });
      scatterFinds(u.id, cells, o.finds, (x, y) => clamp(d.at(x, y) / d.mean, 0.2, 3));
      u.glassbox = { units: d.units, debris: Math.round(d.total * 100) / 100 };
    },
    dump(o) {
      const n = num(r, o.n, 1);
      for (let kk = 0; kk < n; kk++) {
        const rad = L(num(r, o.r, 5)); const hgt = L(num(r, o.height, 2));
        const p = place(Math.ceil(rad * 2), Math.ceil(rad * 2), o.where || 'outside', 0) || [randInt(r, nx), randInt(r, ny)];
        const cx = p[0] + rad; const cy = p[1] + rad;
        const u = newUnit('deposit', o.soil, { verb: 'dump', interp: o.interp || 'dump' });
        const d = blob(cx, cy, rad, 0.15);
        const cells = deposit(u, o.soil, (x, y) => { const dd = d(x, y); return dd >= 1 ? 0 : hgt * (1 - dd * dd) * (0.8 + 0.4 * noise(nseed + u.id, x, y, L(4))); }, null, { over: true });
        tipLines(cells, 16);
        scatterFinds(u.id, cells, o.finds);
      }
    },
    bank(o) {
      const u = newUnit('deposit', o.soil, { verb: 'bank', interp: o.interp || 'bank' });
      const w = L(num(r, o.width, 5)); const hgt = L(num(r, o.height, 3));
      const prof = lineProfile(o, w);
      const cells = deposit(u, o.soil, (x, y) => { const d = prof(x, y); return d >= 1 ? 0 : hgt * Math.cos(d * Math.PI / 2); }, null, { over: true, und: L(0.3) });
      tipLines(cells, -10);
      scatterFinds(u.id, cells, o.finds);
    },
    ditch(o) {
      const u = newUnit('cut', null, { verb: 'ditch', interp: 'ditch-cut' });
      const w = L(num(r, o.width, 4)); const dep = L(num(r, o.depth, 4));
      const prof = lineProfile(o, w);
      const { taken } = cut(u, (x, y) => { const d = prof(x, y); return d >= 1 ? 0 : dep * bowlProfile(d); }, (x, y) => prof(x, y) < 1);
      if (yes(o.open)) { ctx.openCuts.push({ cut: u, taken, finds: o.finds }); return; }
      fillCut(u, soils(o.fill), o.finds, taken, { verb: 'ditch', tips: true });
    },
    pits(o) {
      const n = num(r, o.n, 1);
      const kind = o.kind || 'pit';
      for (let kk = 0; kk < n; kk++) {
        const rad = L(num(r, o.r, kind === 'posthole' ? 1.2 : 2.5));
        const p = place(Math.ceil(rad * 2) + Li(1), Math.ceil(rad * 2) + Li(1), o.where || 'any', Li(1));
        if (!p) continue;
        const cx = p[0] + rad + 0.5; const cy = p[1] + rad + 0.5;
        const square = kind === 'cesspit';
        const deep = kind === 'well' || kind === 'shaft';
        const u = newUnit('cut', null, { verb: kind, interp: `${kind}-cut` });
        const lw = o.lining ? Math.max(1, Math.round(L(num(r, o.lining_width, 1)))) : 0;
        let dist; let mask;
        if (square) {
          const half = Math.round(rad);
          const rr = roundRect(Math.round(cx - half), Math.round(cy - half), Math.round(cx + half) - 1, Math.round(cy + half) - 1, L(0.4));
          dist = (x, y) => 1 - clamp(rr(x, y) / Math.max(1, half), -1, 1);
          mask = (x, y) => rr(x, y) > 0;
        } else {
          dist = blob(cx, cy, rad, deep || lw ? 0.03 : 0.1);
          mask = (x, y) => dist(x, y) <= 1;
        }
        const dep = L(num(r, o.depth, deep ? nz / k : 4));
        const box = [Math.floor(cx - rad * 1.2) - 1, Math.floor(cy - rad * 1.2) - 1, Math.ceil(cx + rad * 1.2) + 1, Math.ceil(cy + rad * 1.2) + 1];
        // Wells, shafts and lined pits go straight down; a pit has sloping sides and a rounded base.
        const { taken } = cut(u, deep || square || lw ? () => dep : (x, y) => dep * bowlProfile(dist(x, y)), mask, box);
        if (!u.cols.length) continue;
        if (o.lining) {
          // A lined well or cesspit: masonry against the cut's sides, in courses; its fill inside.
          const lin = newUnit('structure', o.lining, { verb: 'lining', interp: `${kind}-lining`, parent: u.id });
          const edgeD = distanceTo((x, y) => !mask(x, y), box, lw + 1);
          const ring = (x, y) => mask(x, y) && edgeD(x, y) <= lw;
          const top0 = new Map(u.cols.map(([c, , t]) => [c, t]));
          const lcells = deposit(lin, o.lining, (x, y) => top0.get(col(x, y)), (x, y) => ring(x, y) && top0.has(col(x, y)), { level: true, over: true });
          let z0 = nz; for (const [, zb] of u.cols) z0 = Math.min(z0, zb);
          masonry(lcells, (x, y) => inside(x, y) && ring(x, y), G.soils[o.lining]?.material, z0, lin.id);
          rel(lin.id, u.id, 'fills');
          u.cols = u.cols.filter(([c]) => S.surf[c] === u.id);
        }
        fillCut(u, soils(o.fill), o.finds, taken, { verb: kind, tips: !deep && kind !== 'posthole' });
        const rec = { kind, box: [Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(cx + rad), Math.ceil(cy + rad)], unit: kind === 'cesspit' || kind === 'pit' ? 'midden' : kind, phase: ctx.phase?.id, centre: [cx, cy] };
        ctx.phaseStructures.push(rec);
        ctx.allStructures.push(rec);
      }
    },
    postholes(o) {
      const pts = [];
      const m3 = Li(3);
      if (o.grid) {
        const [dxu, dyu] = pair(r, o.grid, [4, 4]);
        const dx = Math.max(1, L(dxu)); const dy = Math.max(1, L(dyu));
        const mask = areaMask(o.area);
        for (let y = m3; y < ny - m3; y += dy) for (let x = m3; x < nx - m3; x += dx) {
          const px = x + (rand(r) - 0.5) * k; const py = y + (rand(r) - 0.5) * k;
          if (!mask || mask(Math.floor(px), Math.floor(py))) pts.push([px + 0.5, py + 0.5]);
        }
      } else {
        const n = num(r, o.n, 4);
        const mask = areaMask(o.area);
        for (let kk = 0; kk < n * 4 && pts.length < n; kk++) {
          const p = place(L(3), L(3), o.where || 'any', Li(1));
          if (p && (!mask || mask(Math.round(p[0] + L(1.5)), Math.round(p[1] + L(1.5))))) pts.push([p[0] + L(1.5), p[1] + L(1.5)]);
        }
      }
      for (const [cx, cy] of pts) {
        const ru = num(r, o.r, 1.5);
        const rad = L(ru);
        const dep = L(num(r, o.depth, 3));
        const u = newUnit('cut', null, { verb: 'posthole', interp: 'posthole-cut' });
        const d = blob(cx, cy, rad, 0.06);
        const box = [Math.floor(cx - rad) - 2, Math.floor(cy - rad) - 2, Math.ceil(cx + rad) + 2, Math.ceil(cy + rad) + 2];
        const { taken } = cut(u, (x, y) => dep * postProfile(d(x, y)), (x, y) => d(x, y) <= 1, box);
        if (!u.cols.length) continue;
        // The post stood a little off the middle of its hole; it rotted (or was pulled) where it
        // stood: the pipe, straight down to the base, the packing rammed round it.
        const pr = Math.max(0.6, L(Math.max(0.6, ru * 0.45)));
        const off = (rad - pr) * 0.3; const a = rand(r) * TAU;
        const pcx = cx + Math.cos(a) * off; const pcy = cy + Math.sin(a) * off;
        const pipeMask = (x, y) => (x + 0.5 - pcx) ** 2 + (y + 0.5 - pcy) ** 2 <= pr * pr;
        const hasPipe = u.cols.some(([c]) => pipeMask(c % nx, Math.floor(c / nx)));
        const top0 = new Map(u.cols.map(([c, , t]) => [c, t]));
        const pk = newUnit('deposit', o.packing || 'packing', { verb: 'fill', parent: u.id, interp: 'post-packing' });
        deposit(pk, o.packing || 'packing', (x, y) => top0.get(col(x, y)), (x, y) => top0.has(col(x, y)) && (!hasPipe || !pipeMask(x, y)), {
          level: true, over: true, tone: (x, y) => Math.round((hashN(x >> 1, y >> 1, pk.id) - 0.5) * 22),
        });
        rel(pk.id, u.id, 'fills');
        if (hasPipe) {
          const pp = newUnit('deposit', o.pipe || 'post-pipe', { verb: 'fill', parent: u.id, interp: typeof o.interp === 'string' ? o.interp : 'post-pipe' });
          deposit(pp, o.pipe || 'post-pipe', (x, y) => top0.get(col(x, y)), (x, y) => top0.has(col(x, y)) && pipeMask(x, y), { level: true, over: true });
          rel(pp.id, u.id, 'fills');
          rel(pp.id, pk.id, 'abuts');
        }
        redeposit(pk, [], taken);
        const rec = { kind: 'posthole', box: [Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(cx + rad), Math.ceil(cy + rad)], unit: 'house', phase: ctx.phase?.id, centre: [cx, cy] };
        ctx.allStructures.push(rec);
        if (o.unit) ctx.phaseStructures.push({ ...rec, unit: o.unit });
      }
    },
    building(o) {
      const n = num(r, o.n, 1);
      for (let kk = 0; kk < n; kk++) building(o);
    },
    town(o) {
      const [bwu, bhu] = pair(r, o.block, [16, 12]);
      const bw = Math.round(L(bwu)); const bh = Math.round(L(bhu));
      const st = Math.round(L(num(r, o.street, 3)));
      const ox = Math.round((randInt(r, 4) - 2) * k); const oy = Math.round((randInt(r, 4) - 2) * k);
      // The streets first: a gravel surface in a grid, then the houses in the blocks between.
      const onStreet = (x, y) => (((x - ox) % (bw + st)) + (bw + st)) % (bw + st) >= bw || (((y - oy) % (bh + st)) + (bh + st)) % (bh + st) >= bh;
      const su = newUnit('deposit', o.street_soil || 'street-gravel', { verb: 'street', interp: 'street' });
      deposit(su, o.street_soil || 'street-gravel', () => Li(1), onStreet, { over: true, tone: (x, y) => (noise(nseed + su.id, x, y, L(1.5)) > 0.7 ? -10 : 0) });
      ctx.phaseStructures.push({ kind: 'street', unit: 'street', centre: [nx / 2, ny / 2], phase: ctx.phase?.id });
      for (let by = oy; by < ny; by += bh + st) {
        for (let bx = ox; bx < nx; bx += bw + st) {
          const x0 = Math.max(Li(1), bx); const y0 = Math.max(Li(1), by);
          const x1 = Math.min(nx - 1 - Li(1), bx + bw - 1); const y1 = Math.min(ny - 1 - Li(1), by + bh - 1);
          if (x1 - x0 < L(6) || y1 - y0 < L(6)) continue;
          const b = buildingAt(o, x0, y0, x1, y1);
          if (b && o.well && rand(r) < num(r, o.well_chance, 0.5)) {
            V.pits({ n: 1, kind: 'well', r: num(r, o.well_r, 1.5), depth: nz / k, lining: o.well_lining || o.wall, fill: o.well_fill, finds: o.finds, where: 'inside' });
          }
        }
      }
    },
    enclosure(o) {
      const rad = L(num(r, o.r, 9)); const ww = L(num(r, o.width, 2)); const hgt = num(r, o.height, 8);
      const cx = nx / 2 + (randInt(r, 5) - 2) * k; const cy = ny / 2 + (randInt(r, 5) - 2) * k;
      const mat = o.wall || 'limestone-wall';
      const wl = wall(ringMask(cx, cy, rad, ww), [Math.floor(cx - rad - ww), Math.floor(cy - rad - ww), Math.ceil(cx + rad + ww), Math.ceil(cy + rad + ww)], mat, hgt, num(r, o.foundation, 0), { interp: 'enclosure-wall' });
      const b = { kind: 'enclosure', box: [Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(cx + rad), Math.ceil(cy + rad)], inner: [Math.ceil(cx - rad + ww), Math.ceil(cy - rad + ww), Math.floor(cx + rad - ww), Math.floor(cy + rad - ww)], wall: wl.unit, phase: ctx.phase?.id, unit: o.unit || 'enclosure', material: wl.material, centre: [cx, cy], round: [cx, cy, rad - ww / 2] };
      ctx.phaseStructures.push(b); ctx.allStructures.push(b); ctx.buildings.push(b);
      const inner = (x, y) => Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < rad - ww / 2;
      if (o.floor) floor(o.floor, 1, inner, b.box);
      // T-shaped pillars: a slab of a shaft standing on the floor, its broad faces along its long
      // axis, and a head as thick as the shaft that juts out at both ends (the T, seen from the
      // narrow side), its top edges dressed. The ring's pillars stand against the wall, pointing to
      // the middle; two bigger ones face each other in the middle.
      const np = num(r, o.pillars, 8);
      const pmat = o.pillar || mat;
      const pillar = (px, py, ang, h, interp, dim) => {
        const u = newUnit('structure', pmat, { verb: 'pillar', interp });
        const ax = Math.cos(ang); const ay = Math.sin(ang);
        const W = L(dim.w) / 2; const T = Math.max(0.5, L(dim.t) / 2); const HL = L(dim.head) / 2; const HH = Math.max(1, Math.round(L(dim.hh)));
        const ground = S.top[col(clamp(Math.floor(px), 0, nx - 1), clamp(Math.floor(py), 0, ny - 1))];
        const top = Math.min(nz - 1, ground + Math.round(L(h)));
        const R = Math.ceil(Math.max(W, HL, T)) + 1;
        const dress = Math.max(1, Math.round(L(0.4)));
        for (let y = Math.floor(py - R); y <= Math.ceil(py + R); y++) for (let x = Math.floor(px - R); x <= Math.ceil(px + R); x++) {
          if (!inside(x, y)) continue;
          const qx = x + 0.5 - px; const qy = y + 0.5 - py;
          const s = qx * ax + qy * ay; const t = -qx * ay + qy * ax;
          if (Math.abs(t) > T) continue;
          const c = col(x, y);
          const inShaft = Math.abs(s) <= W;
          const inHead = Math.abs(s) <= HL;
          if (!inHead) continue;
          // The head's outer ends are dressed: their top course steps in.
          const z1 = Math.abs(s) > HL - dress ? top - 1 : top;
          const tone = (z) => (z >= top - HH ? 8 : 0) + Math.round((hashN(x, y, z >> 1, u.id) - 0.5) * 8);
          if (inShaft) {
            // The shaft stands on the floor, up to the head.
            if (S.top[c] >= z1) continue;
            for (let z = S.top[c]; z < z1; z++) setVox(x, y, z, u.id, pmat, tone(z));
            if (S.surf[c]) rel(u.id, S.surf[c], 'above');
            S.top[c] = Math.max(S.top[c], z1); S.surf[c] = u.id;
          } else if (S.top[c] < top - HH) {
            // The head's arms stand out over empty space; they are set when a fill comes up under
            // them (the voxel world keeps no overhangs over air), or left off if none ever does.
            heads.push({ c, x, y, z0: top - HH, z1, unit: u.id, mat: pmat, tone: 8 });
          }
        }
        return u;
      };
      const ring = { w: 3.6, t: 1.4, head: 5.6, hh: 2 };
      for (let kk = 0; kk < np; kk++) {
        const a = (kk / np) * TAU + rand(r) * 0.2;
        const rr = rad - ww / 2 - L(ring.w) / 2 - 0.5;
        pillar(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, a, num(r, o.pillar_height, hgt * 0.8), 'pillar', ring);
      }
      const big = { w: 4.8, t: 1.6, head: 7.2, hh: 2.4 };
      const ch = num(r, o.central_height, Math.max(hgt + 1, num(r, o.pillar_height, 0) + 2));
      pillar(cx - L(3), cy, Math.PI / 2, ch, 'central-pillar', big);
      pillar(cx + L(3), cy, Math.PI / 2, ch, 'central-pillar', big);
    },
    mastaba(o) {
      const [wu, hu] = pair(r, o.size, [12, 9]);
      const w = Math.round(L(wu)); const h = Math.round(L(hu));
      const p = place(w, h, 'any', Li(2));
      if (!p) return;
      const [x0, y0] = p; const x1 = x0 + w - 1; const y1 = y0 + h - 1;
      const mat = o.wall || 'mudbrick';
      const hgt = num(r, o.height, 5);
      // The burial shaft, cut first through the ground, then the superstructure over it.
      const sr = L(num(r, o.shaft_r, 1.5));
      const cx = (x0 + x1 + 1) / 2; const cy = (y0 + y1 + 1) / 2;
      const shaftCut = newUnit('cut', null, { verb: 'shaft', interp: 'shaft-cut' });
      const sm = rectMask(Math.round(cx - sr), Math.round(cy - sr), Math.round(cx + sr) - 1, Math.round(cy + sr) - 1);
      const { taken } = cut(shaftCut, () => L(num(r, o.shaft, 8)), sm);
      const bottom = shaftCut.cols.length ? Math.min(...shaftCut.cols.map(([, zb]) => zb)) : 1;
      // A body in a narrow shaft lies contracted: its outline as long as the shaft allows.
      if (S.human && shaftCut.cols.length) burial(shaftCut, bottom, o.goods, [Math.round(cx - sr) + 0.2, Math.floor(cy)], [Math.round(cx + sr) - 1.2, Math.floor(cy)]);
      fillCut(shaftCut, soils(o.fill || 'shaft-fill'), o.goods ? { set: o.goods.set, density: o.goods.density * 0.3 } : null, taken, { verb: 'shaft' });
      // The superstructure: a casing of mudbrick in courses, its faces battered (stepping in as
      // they rise), round a core of rubble.
      const ww = Li(num(r, o.width, 2));
      const ringM = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x < x0 + ww || x > x1 - ww || y < y0 + ww || y > y1 - ww);
      const wl = wall(ringM, [x0, y0, x1, y1], mat, hgt, 0, { interp: 'mastaba', batter: true });
      const coreSoil = o.core && G.soils[o.core] ? o.core : G.soils.rubble ? 'rubble' : mat;
      const core = newUnit('deposit', coreSoil, { verb: 'fill', interp: 'mastaba-fill' });
      const ground = wl.ground;
      const inner = [x0 + ww, y0 + ww, x1 - ww, y1 - ww];
      deposit(core, coreSoil, () => ground + Math.round(L(hgt)) - 1, rectMask(...inner), { level: true, over: true });
      wl.core = core.id; wl.coreBox = inner;
      const b = { kind: 'mastaba', box: [x0, y0, x1, y1], inner, wall: wl.unit, phase: ctx.phase?.id, unit: o.unit || 'tomb', material: wl.material, centre: [cx, cy] };
      ctx.phaseStructures.push(b); ctx.allStructures.push(b); ctx.buildings.push(b);
    },
    graves(o) {
      if (!S.human) return;
      const n = num(r, o.n, 1);
      for (let kk = 0; kk < n; kk++) {
        const [lu, wu] = pair(r, o.size, [7, 3]);
        const flip = rand(r) < 0.5;
        const l = Math.round(L(lu)); const w = Math.round(L(wu));
        const gw = flip ? w : l; const gh = flip ? l : w;
        const p = place(gw, gh, o.where || 'outside', Li(2));
        if (!p) continue;
        const [x0, y0] = p;
        const u = newUnit('cut', null, { verb: 'grave', interp: 'grave-cut' });
        // A grave cut: a long rectangle with rounded corners, its sides a little sloping, a flat base.
        const rr = roundRect(x0, y0, x0 + gw - 1, y0 + gh - 1, Math.min(gw, gh) * 0.35);
        const dep = L(num(r, o.depth, 4));
        const { taken } = cut(u, (x, y) => { const e = rr(x, y); return e <= 0 ? 0 : e < 1.2 && k >= 1.5 ? dep * 0.82 : dep; }, (x, y) => rr(x, y) > 0, [x0, y0, x0 + gw - 1, y0 + gh - 1]);
        if (!u.cols.length) continue;
        const bottom = Math.min(...u.cols.map(([, zb]) => zb));
        const m = L(0.4);
        const head = rand(r) < 0.5;
        let a = flip ? [x0 + gw / 2 - 0.5, y0 + m] : [x0 + m, y0 + gh / 2 - 0.5];
        let b = flip ? [x0 + gw / 2 - 0.5, y0 + gh - 1 - m] : [x0 + gw - 1 - m, y0 + gh / 2 - 0.5];
        if (head) [a, b] = [b, a];
        burial(u, bottom, o.goods, a, b);
        fillCut(u, soils(o.fill || 'grave-fill'), null, taken, { verb: 'grave' });
      }
    },
    hearth(o) { hearths(o); },
    collapse(o) {
      const of = o.of || 'all';
      const reach = L(num(r, o.reach, 4)); const t = L(num(r, o.thick, 2)); const keep = L(num(r, o.keep, 2));
      const walls = ctx.walls.filter((w) => !w.robbed && (of === 'all' || w.material === of));
      for (const w of walls) {
        const iface = newUnit('interface', null, { verb: 'collapse', interp: 'destruction-interface' });
        const [x0, y0, x1, y1] = w.box;
        const pad = Math.ceil(L(3));
        const ground = groundAround(x0 - pad, y0 - pad, x1 + pad, y1 + pad);
        const removedSome = [];
        const cut1 = new Set();
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          if (!inside(x, y)) continue;
          const c = col(x, y);
          const own = S.surf[c] === w.unit;
          const core = w.core && S.surf[c] === w.core;
          if (!own && !core) continue;
          // What is left of a wall stands ragged: a course or two more here than there.
          const lim = ground + Math.round(keep + noise(nseed + iface.id, x, y, L(2)) * L(1)) + (core ? Li(0.5) : 0);
          if (S.top[c] <= lim) continue;
          for (let z = lim; z < S.top[c]; z++) {
            const i = idx(x, y, z);
            if (S.findAt.has(i)) { S.finds[S.findAt.get(i)].lost = true; S.findAt.delete(i); }
            if (S.unit[i]) cut1.add(S.unit[i]);
            S.unit[i] = 0; S.incl[i] = 0; S.tone[i] = 0;
          }
          S.top[c] = lim; S.surf[c] = iface.id; removedSome.push(c);
        }
        // Nothing left standing above the ground to truncate (a low footing whose upper walls were
        // of earth or timber, never voxels here): no interface, but the fallen walls still lie around.
        if (!removedSome.length) iface.empty = true; else for (const v of cut1) rel(iface.id, v, 'cuts');
        const soil = o.soil || (w.material === 'mudbrick' ? 'mudbrick-melt' : 'rubble');
        const rb = newUnit('deposit', soil, { verb: 'collapse', interp: 'collapse' });
        const R = Math.ceil(reach) + 1;
        const near = distanceTo(w.mask, [x0 - R, y0 - R, x1 + R, y1 + R], reach + 1);
        const cells = deposit(rb, soil, (x, y) => { const d = near(x, y); return d > reach ? 0 : t * (1 - d / (reach + 1)) + L(0.6); }, (x, y) => x >= x0 - R && x <= x1 + R && y >= y0 - R && y <= y1 + R, {
          over: true, tone: (x, y) => Math.round((hashN(x >> 1, y >> 1, rb.id) - 0.5) * 18),
        });
        tipLines(cells, -10);
        scatterFinds(rb.id, cells, o.finds);
        w.collapsed = true;
      }
    },
    burn(o) {
      const bs = ctx.buildings.filter((b) => b.phase === ctx.phase?.id || o.all);
      for (const b of bs) {
        const u = newUnit('deposit', o.soil || 'burnt', { verb: 'burn', interp: 'burnt-layer' });
        const cells = deposit(u, o.soil || 'burnt', () => L(num(r, o.thick, 1)), b.round ? disc(b.round[0], b.round[1], b.round[2]) : rectMask(...b.inner), { und: L(0.3), tone: (x, y) => (noise(nseed + u.id, x, y, L(1.5)) > 0.65 ? -20 : 0) });
        scatterFinds(u.id, cells, o.finds);
      }
    },
    robbing(o) {
      const of = o.of || 'stone';
      const share = num(r, o.share, 0.7);
      for (const w of ctx.walls) {
        if (w.robbed || (of !== 'all' && w.material !== of) || rand(r) > share) continue;
        const u = newUnit('cut', null, { verb: 'robbing', interp: 'robber-cut' });
        // The trench follows the wall, a little wider here and there, its sides sloping.
        const R = Li(1) + 1;
        const near = distanceTo(w.mask, [w.box[0] - R - 1, w.box[1] - R - 1, w.box[2] + R + 1, w.box[3] + R + 1], R + 1);
        const reachAt = (x, y) => (noise(nseed + u.id, x, y, L(3)) > 0.5 ? L(1) : L(0.5));
        const wide = (x, y) => inside(x, y) && near(x, y) <= reachAt(x, y);
        let base = Infinity;
        for (let y = Math.max(0, w.box[1]); y <= Math.min(ny - 1, w.box[3]); y++) for (let x = Math.max(0, w.box[0]); x <= Math.min(nx - 1, w.box[2]); x++) {
          if (!w.mask(x, y)) continue;
          for (let z = 0; z < nz; z++) if (S.unit[idx(x, y, z)] === w.unit) { base = Math.min(base, z); break; }
        }
        if (!Number.isFinite(base)) continue;
        const keepCourse = Math.round(L(1 + randInt(r, 2)));   // the lowest courses are left in the ground
        const { taken } = cut(u, (x, y) => {
          const d = S.top[col(x, y)] - (base + keepCourse);
          const e = near(x, y);
          return e < 0.5 ? d : d * (1 - 0.45 * Math.min(1, e / Math.max(1, reachAt(x, y))));
        }, wide, [w.box[0] - R - 1, w.box[1] - R - 1, w.box[2] + R + 1, w.box[3] + R + 1]);
        if (!u.cols.length) continue;
        fillCut(u, soils(o.fill || 'robber-fill'), o.finds, taken, { verb: 'robbing', tips: true });
        w.robbed = true;
      }
    },
    backfill(o) {
      const open = ctx.openCuts.splice(0);
      for (const oc of open) {
        oc.cut.cols = oc.cut.cols.filter(([c]) => S.surf[c] === oc.cut.id);
        fillCut(oc.cut, soils(o.soil || 'backfill'), o.finds || oc.finds, oc.taken, { verb: 'ditch', tips: true });
      }
      // Inside enclosures: the deliberate backfill (or the slope's, the debate is open) up to their tops.
      for (const b of ctx.buildings.filter((x) => x.kind === 'enclosure' && x.phase === ctx.phase?.id)) {
        const u = newUnit('deposit', o.soil || 'backfill', { verb: 'backfill', interp: 'backfill' });
        let topW = 0;
        for (let y = Math.max(0, b.box[1]); y <= Math.min(ny - 1, b.box[3]); y++) for (let x = Math.max(0, b.box[0]); x <= Math.min(nx - 1, b.box[2]); x++) topW = Math.max(topW, S.top[col(x, y)]);
        const cells = deposit(u, o.soil || 'backfill', () => topW - Li(1), disc(b.round[0], b.round[1], b.round[2] + L(0.5)), { level: true });
        tipLines(cells, -12);
        scatterFinds(u.id, cells, o.finds);
        setHeads();
      }
    },
    erode(o) {
      const u = newUnit('interface', null, { verb: 'erode', interp: 'erosion-interface' });
      const dep = L(num(r, o.depth, 2));
      const lv = levelOf(null);
      const above = L(num(r, o.above, 0));
      const { taken } = cut(u, (x, y) => { const h = S.top[col(x, y)]; return h > lv + above ? Math.min(dep, h - lv - above) * (0.5 + noise(nseed + u.id, x, y, L(8))) : 0; }, () => true);
      for (const fi of taken) S.finds[fi].lost = true;
      if (!u.cols.length) u.empty = true;
    },
    topsoil(o) {
      const u = newUnit('deposit', o.soil || 'topsoil', { verb: 'topsoil', interp: 'topsoil' });
      // A ploughed field is about level: the ploughsoil fills to a level, at least a unit thick
      // everywhere, and the plough leaves its furrows, a ridge every metre or so.
      const t = L(num(r, o.thick, 2));
      const lv = levelOf(null, 0.85) + t;
      const a = rand(r) * Math.PI; const ca = Math.cos(a); const sa = Math.sin(a);
      const per = L(num(r, o.furrow, 3.6));
      const ridge = Math.max(1, Math.round(L(0.3)));
      const furrow = (x, y) => (k >= 1.5 && Math.sin(((x * ca + y * sa) / per) * TAU) > 0.25 ? ridge : 0);
      const cells = deposit(u, o.soil || 'topsoil', (x, y) => Math.max(S.top[col(x, y)] + Li(1), Math.round(lv)) + furrow(x, y), null, { over: true, level: true });
      u.topsoil = true;
      scatterFinds(u.id, cells, o.finds);
    },
  };

  function lineProfile(o, w) {
    const shape = o.shape || 'line';
    if (shape === 'ring') {
      const rad = L(num(r, o.r, Math.min(nx, ny) / k * 0.4));
      const cx = o.cx !== undefined ? L(num(r, o.cx, 0)) : nx / 2; const cy = o.cy !== undefined ? L(num(r, o.cy, 0)) : ny / 2;
      return (x, y) => Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - rad) / (w / 2);
    }
    const along = o.axis === 'y' || (o.axis !== 'x' && rand(r) < 0.5);
    const at = o.at !== undefined ? L(num(r, o.at, 0)) : (along ? nx : ny) * (0.25 + rand(r) * 0.5);
    return (x, y) => Math.abs((along ? x : y) + 0.5 - at + (noise(nseed, along ? y : x, 0, L(12)) - 0.5) * L(3)) / (w / 2);
  }
  function areaMask(area) {
    if (!area || area === 'all') return null;
    if (area === 'inside') return (x, y) => ctx.buildings.some((b) => b.phase === ctx.phase?.id && (b.round ? Math.hypot(x + 0.5 - b.round[0], y + 0.5 - b.round[1]) < b.round[2] : x >= b.inner[0] && x <= b.inner[2] && y >= b.inner[1] && y <= b.inner[3]));
    if (area === 'outside') return (x, y) => !ctx.buildings.some((b) => b.phase === ctx.phase?.id && x >= b.box[0] && x <= b.box[2] && y >= b.box[1] && y <= b.box[3]);
    if (area === 'centre') return (x, y) => Math.hypot(x - nx / 2, y - ny / 2) < Math.min(nx, ny) * 0.35;
    if (area === 'ring') return (x, y) => Math.hypot(x - nx / 2, y - ny / 2) >= Math.min(nx, ny) * 0.35;
    if (area === 'north') return (x, y) => y >= ny * 0.45;
    if (area === 'south') return (x, y) => y < ny * 0.45;
    if (area === 'east') return (x, y) => x >= nx * 0.5;
    if (area === 'west') return (x, y) => x < nx * 0.5;
    return null;
  }
  function levelOf(mask, q = 0.35) {
    const hs = [];
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      if (mask && !mask(x, y)) continue;
      if (isStructure(S.surf[col(x, y)])) continue;
      hs.push(S.top[col(x, y)]);
    }
    hs.sort((a, b) => a - b);
    return hs.length ? hs[Math.min(hs.length - 1, Math.floor(hs.length * q))] : 0;
  }

  // ---------------------------------------------------------------------------------------------
  // Running the site's statements, phase by phase.
  const body = expand(G, def.body);
  const phaseCount = new Map();
  let cur = null;
  for (const s of body) {
    if (s.verb === 'phase') { cur = s; phaseCount.set(s, 0); } else if (cur) phaseCount.set(cur, phaseCount.get(cur) + 1);
  }
  let kk = 0; let n = 1;
  ctx.year = def.body.find((s) => s.verb === 'phase')?.opts.from ?? 0;
  for (const s of body) {
    if (s.verb === 'phase') {
      ctx.phase = { id: String(s.pos[0]), from: s.opts.from, to: s.opts.to };
      S.phases.push(ctx.phase);
      ctx.phaseStructures = [];
      kk = 0; n = Math.max(1, phaseCount.get(s));
      ctx.year = s.opts.from;
      continue;
    }
    if (ctx.phase) { ctx.year = ctx.phase.from + ((ctx.phase.to - ctx.phase.from) * (kk + 0.5)) / n; kk++; }
    const reps = num(r, s.opts.repeat, 1);
    const geo = {};
    for (const k of ['magnetic', 'resistivity', 'permittivity', 'density']) if (typeof s.opts[k] === 'number') geo[k] = s.opts[k];
    ctx.geo = Object.keys(geo).length ? geo : null;
    for (let i = 0; i < reps; i++) {
      if (s.opts.chance !== undefined && rand(r) >= s.opts.chance) continue;
      if (s.verb === 'natural') ctx.year = (def.body.find((x) => x.verb === 'phase')?.opts.from ?? 0) - 5000;
      V[s.verb]({ ...s.opts, interp: s.opts.interp });
    }
  }
  ctx.geo = null;
  // Open cuts never filled are filled by the topsoil's own soil, so no column ends in a hole.
  for (const oc of ctx.openCuts) { oc.cut.cols = oc.cut.cols.filter(([c]) => S.surf[c] === oc.cut.id); fillCut(oc.cut, ['backfill'], null, oc.taken, { verb: 'ditch' }); }

  bioturbation(S, r, F.intrusive, idx, k);
  finish(S);
  orient(G, S, r);
  return S;
}

/** Statements with `use` expanded (processes may call processes, not themselves). */
function expand(G, body, depth = 0) {
  if (depth > 8) throw new Error('processes call each other too deep');
  const out = [];
  for (const s of body) {
    if (s.verb !== 'use') { out.push(s); continue; }
    const p = G.processes[s.pos[0]];
    const inner = expand(G, p.body, depth + 1).map((x) => ({ ...x, opts: { ...x.opts, ...(s.opts.chance !== undefined && x.opts.chance === undefined ? { chance: s.opts.chance } : {}) } }));
    // A `use` with repeat runs the whole process that many times: one statement per copy.
    const reps = typeof s.opts.repeat === 'number' ? s.opts.repeat : 1;
    for (let i = 0; i < reps; i++) out.push(...inner);
  }
  return out;
}

/** Roots and burrows: a few finds moved down into the unit below (intrusive), by a quarter to three quarters of a metre. */
function bioturbation(S, r, share, idx, k) {
  if (!share) return;
  for (const f of S.finds) {
    if (f.lost || f.human || f.cells) continue;
    if (rand(r) >= share) continue;
    const drop = Math.max(1, Math.round((1 + rand(r) * 2) * k));
    const z = f.z - drop;
    if (z < 1) continue;
    const i = idx(f.x, f.y, z);
    const u = S.unit[i];
    if (!u || u === f.unit || S.findAt.has(i) || S.units[u].kind === 'structure') continue;
    S.findAt.delete(idx(f.x, f.y, f.z));
    f.z = z; f.unit = u; f.intrusive = true;
    S.findAt.set(i, S.finds.indexOf(f));
  }
}

/** Volumes, extents, the final relations as a list, lost units marked. */
function finish(S) {
  const { nx, ny, nz } = S;
  const nxy = nx * ny;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
    const row = nx * (y + ny * z);
    for (let x = 0; x < nx; x++) {
      const v = S.unit[row + x];
      if (!v) continue;
      const u = S.units[v];
      u.volume++;
      if (z > u.top) u.top = z;
      if (z < u.bottom) u.bottom = z;
      const b = u.bbox;
      if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
    }
  }
  // Cuts and interfaces are seen through what fills or seals them.
  const fills = new Map();
  for (const [key, kind] of S.rels) {
    const [a, b] = key.split('>').map(Number);
    if (kind === 'fills' || kind === 'above') {
      if (!fills.has(b)) fills.set(b, []);
      fills.get(b).push(a);
    }
  }
  for (const u of S.units.slice(1)) {
    if (u.kind === 'cut' || u.kind === 'interface') {
      u.lost = !!u.empty || !(fills.get(u.id) || []).some((a) => S.units[a].volume > 0);
      if (u.cols) {
        u.surface = u.cols.length;
        let top = -1; let bottom = nz;
        for (const [c, zb, t] of u.cols) {
          const x = c % nx; const y = Math.floor(c / nx);
          const b = u.bbox;
          if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
          if (t > top) top = t;
          if (zb < bottom) bottom = zb;
        }
        u.top = top; u.bottom = bottom;
        delete u.cols;
      }
    } else u.lost = u.volume === 0;
  }
  S.relations = [...S.rels].map(([key, rl]) => { const [a, b] = key.split('>').map(Number); return { a, b, rel: rl }; });
  S.relations.sort((p, q) => p.a - q.a || p.b - q.b);
  delete S.rels;
  delete S.surf;
  S.finds = S.finds.filter((f) => !f.lost);
  S.findAt = new Map();
  S.finds.forEach((f, i) => { f.id = i + 1; S.findAt.set(f.x + nx * (f.y + ny * f.z), i); });
  S.finds.forEach((f, i) => { if (f.cells) for (const c of f.cells) if (!S.findAt.has(c)) S.findAt.set(c, i); });
  // The surface: the first empty voxel of each column.
  S.top = new Int16Array(nxy);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    let z = nz - 1;
    while (z >= 0 && !S.unit[x + nx * (y + ny * z)]) z--;
    S.top[x + nx * y] = z + 1;
  }
}

/**
 * How each find lies: on the surface it was dropped on (the top of its unit around it, as it
 * slopes), flat things flat on it, a little askew. `dip` (radians from level) and `az` (radians,
 * the direction it dips towards, from east anticlockwise), for drawing; the record keeps its
 * coordinates only.
 */
function orient(G, S, r) {
  const { nx, ny, nz } = S;
  const R = Math.max(1, Math.round(S.k));
  const topOf = (x, y, u, z0) => {
    if (x < 0 || y < 0 || x >= nx || y >= ny) return null;
    // The highest voxel of the unit in this column, near the find.
    for (let z = Math.min(nz - 1, z0 + 3 * R); z >= Math.max(0, z0 - 3 * R); z--) if (S.unit[x + nx * (y + ny * z)] === u) return z;
    return null;
  };
  for (const f of S.finds) {
    if (f.cells) continue;
    const e = topOf(f.x + R, f.y, f.unit, f.z); const w = topOf(f.x - R, f.y, f.unit, f.z);
    const n = topOf(f.x, f.y + R, f.unit, f.z); const s = topOf(f.x, f.y - R, f.unit, f.z);
    const gx = e !== null && w !== null ? (e - w) / (2 * R) : 0;
    const gy = n !== null && s !== null ? (n - s) / (2 * R) : 0;
    const cat = G.finds[f.type]?.category;
    const flat = ['pottery', 'tile', 'coin', 'glass', 'shell', 'flint', 'bone', 'metal', 'stone'].includes(cat);
    const slope = Math.atan(Math.hypot(gx, gy));
    const jitter = (rand(r) - 0.5) * (flat ? 0.35 : 1.2);
    f.dip = +Math.max(0, Math.min(1.4, slope + jitter)).toFixed(2);
    f.az = +(slope > 0.05 ? Math.atan2(-gy, -gx) : rand(r) * TAU).toFixed(2);
    f.spin = +(rand(r) * TAU).toFixed(2);
  }
}
