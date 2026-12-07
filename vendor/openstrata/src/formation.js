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
// their unit, coordinates, a type with a date range, and whether they are residual (older material
// redeposited by a cut) or intrusive (moved down by roots and burrows).
//
// Everything random comes from the site's seed: the same seed gives the same site, voxel for voxel.
import { seedFrom, rand, randInt, weighted } from './rng.js';
import { newState as gbNewState, addUnit as gbAddUnit, step as gbStep } from './glassbox.js';

/** Relations a unit may have to an earlier one, strongest first (a later unit `a`, an earlier `b`). */
export const RELATIONS = ['cuts', 'fills', 'above', 'abuts', 'same'];
const STRENGTH = { cuts: 4, fills: 3, above: 2, abuts: 1, same: 0 };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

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

/**
 * Runs a site's history. `opts`: { human: true (graves with human remains, or none), residual,
 * intrusive (override the game's shares) }. Returns the site (see the top of this file).
 */
export function generateSite(G, siteId, seed, opts = {}) {
  const def = G.sites[siteId];
  if (!def) throw new Error(`no site ${siteId}`);
  const [nx, ny, nz] = (opts.size || def.size).map((n) => Math.round(n));
  const r = { rng: seedFrom(`${seed}|${siteId}`) };
  const nseed = seedFrom(`noise|${seed}|${siteId}`) | 0;
  const S = {
    id: siteId, seed: String(seed), nx, ny, nz, voxel: G.game.voxel,
    unit: new Uint16Array(nx * ny * nz), incl: new Uint8Array(nx * ny * nz),
    top: new Int16Array(nx * ny), surf: new Uint16Array(nx * ny),
    units: [null], rels: new Map(), finds: [], findAt: new Map(), phases: [],
    human: opts.human !== false,
  };
  const F = { ...G.formation, ...(opts.residual !== undefined ? { residual: opts.residual } : {}), ...(opts.intrusive !== undefined ? { intrusive: opts.intrusive } : {}) };
  const inclIds = Object.keys(G.inclusions);
  const idx = (x, y, z) => x + nx * (y + ny * z);
  const col = (x, y) => x + nx * y;
  const inside = (x, y) => x >= 0 && y >= 0 && x < nx && y < ny;

  const floating = new Map();   // column -> [bottom, top, unit] of a pillar's head over empty space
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
  function setVox(x, y, z, u, soil) {
    const i = idx(x, y, z);
    if (S.findAt.has(i)) { S.finds[S.findAt.get(i)].lost = true; S.findAt.delete(i); }   // overbuilt: the find is gone
    S.unit[i] = u;
    S.incl[i] = 0;
    const sd = soil && G.soils[soil];
    if (sd && sd.inclusions.length) {
      const roll = rand(r);
      let acc = 0;
      for (const inc of sd.inclusions) {
        acc += inc.share;
        if (roll < acc) { S.incl[i] = inclIds.indexOf(inc.id) + 1; break; }
      }
    }
  }
  const unitAt = (x, y, z) => (inside(x, y) && z >= 0 && z < nz ? S.unit[idx(x, y, z)] : 0);
  const isStructure = (u) => u && S.units[u].kind === 'structure';

  // ---------------------------------------------------------------------------------------------
  // Finds.
  function pickFind(set, year, residualShare) {
    const items = G.findsets[set].items;
    const ok = items.filter(([k]) => G.finds[k].from <= year);
    if (!ok.length) return null;
    const residual = rand(r) < residualShare;
    const w = ok.map(([k, wt]) => {
      const f = G.finds[k];
      const current = f.to >= year - 25;
      return residual ? (current ? wt * 0.15 : wt) : (current ? wt : wt * 0.05);
    });
    const k = ok[weighted(r, w)][0];
    return { type: k, residual: G.finds[k].to < year - 25 };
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
    for (const i of cells) {
      const x = i % nx; const y = Math.floor(i / nx) % ny; const z = Math.floor(i / (nx * ny));
      const p = spec.density * (weightAt ? weightAt(x, y) : 1);
      if (rand(r) >= p) continue;
      const pf = pickFind(spec.set, u.year, F.residual);
      if (pf) addFind(x, y, z, unit, pf.type, pf);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Deposits: thickness t(x, y) on each column of the mask (or up to a level), over what is there.
  function deposit(u, soil, thickAt, mask, o = {}) {
    const cells = [];
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        if (mask && !mask(x, y)) continue;
        const c = col(x, y);
        const h0 = S.top[c];
        const s = S.surf[c];
        if (!o.over && isStructure(s) && standing(x, y)) continue;
        let h1 = o.level ? Math.max(h0, Math.round(thickAt(x, y))) : h0 + Math.max(0, Math.round(thickAt(x, y)));
        if (o.cap !== undefined) h1 = Math.min(h1, o.cap(x, y));
        h1 = Math.min(h1, nz - 1);
        if (h1 <= h0) continue;
        for (let z = h0; z < h1; z++) {
          const v = S.unit[idx(x, y, z)];
          if (v) { if (isStructure(v)) rel(u.id, v, 'abuts'); continue; }   // under a pillar's head
          setVox(x, y, z, u.id, soil); cells.push(idx(x, y, z));
        }
        if (s) {
          const sk = S.units[s].kind;
          rel(u.id, s, sk === 'cut' ? 'fills' : 'above');
          if (sk === 'cut' && !u.parent) u.parent = s;
        }
        // Laid against a structure: abuts it.
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          for (let z = h0; z < h1; z++) {
            const v = unitAt(x + dx, y + dy, z);
            if (v && v !== u.id && isStructure(v)) rel(u.id, v, 'abuts');
          }
        }
        const fl = floating.get(c);
        if (fl && h1 > fl[0]) {
          floating.delete(c);
          S.top[c] = Math.max(h1, fl[1]);
          S.surf[c] = h1 <= fl[1] ? fl[2] : u.id;
        } else {
          S.top[c] = h1;
          S.surf[c] = u.id;
        }
      }
    }
    return cells;
  }
  /** A column whose surface is a structure standing above its neighbours (a wall still up). */
  function standing(x, y) {
    const h = S.top[col(x, y)];
    let lower = 0;
    for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
      if (inside(x + dx, y + dy) && S.top[col(x + dx, y + dy)] < h - 1) lower++;
    }
    return lower > 0;
  }

  // Cuts: lower each column of the mask by d(x, y); record what was cut; keep the finds taken out.
  function cut(u, depthAt, mask) {
    const removed = new Set();
    const taken = [];
    const cols = [];
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        if (!mask(x, y)) continue;
        const c = col(x, y);
        const t = S.top[c];
        const d = Math.round(depthAt(x, y));
        if (d <= 0) continue;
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
      for (let k = 0; k < 4; k++) {
        const i = cells[randInt(r, cells.length)];
        if (S.findAt.has(i)) continue;
        const x = i % nx; const y = Math.floor(i / nx) % ny; const z = Math.floor(i / (nx * ny));
        const nf = addFind(x, y, z, S.unit[i] || fill.id, f.type, { residual: true });
        if (nf) break;
      }
    }
  }
  /** Fills a cut, bottom to top, with one or more soils; each fills the cut, each later one lies above the one before. */
  function fillCut(cu, soilList, spec, taken, o = {}) {
    const cols = cu.cols || [];
    if (!cols.length) { for (const fi of taken || []) S.finds[fi].lost = true; return []; }
    const list = soilList.length ? soilList : ['backfill'];
    const fills = [];
    let allCells = [];
    list.forEach((soil, k) => {
      const f = newUnit('deposit', soil, { verb: o.verb || 'fill', parent: cu.id, interp: o.interps?.[k] || G.soils[soil]?.interp || `${o.verb || 'pit'}-fill` });
      const frac = (k + 1) / list.length;
      const byCol = new Map(cols.map(([c, zb, t]) => [c, [zb, t]]));
      const cells = deposit(f, soil, (x, y) => {
        const [zb, t] = byCol.get(col(x, y));
        return zb + Math.max(1, Math.round((t - zb) * frac));
      }, (x, y) => byCol.has(col(x, y)), { level: true, over: true, cap: (x, y) => byCol.get(col(x, y))[1] });
      rel(f.id, cu.id, 'fills');
      fills.push(f);
      allCells = allCells.concat(cells);
      scatterFinds(f.id, cells, spec);
    });
    if (taken && taken.length) redeposit(fills[fills.length - 1], allCells, taken);
    return fills;
  }

  // ---------------------------------------------------------------------------------------------
  // Shapes and places.
  const disc = (cx, cy, rad) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
  const rectMask = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  function ringMask(cx, cy, rad, w) { return (x, y) => { const d = Math.hypot(x - cx, y - cy); return d >= rad - w / 2 && d <= rad + w / 2; }; }
  function bowl(cx, cy, rad, depth) {
    return (x, y) => { const d = Math.hypot(x - cx, y - cy) / Math.max(rad, 0.5); return depth * Math.sqrt(Math.max(0, 1 - d * d * 0.7)); };
  }
  function free(x0, y0, x1, y1, pad = 1) {
    for (const b of ctx.phaseStructures) {
      if (!b.box) continue;
      const [a0, b0, a1, b1] = b.box;
      if (x0 - pad <= a1 && x1 + pad >= a0 && y0 - pad <= b1 && y1 + pad >= b0) return false;
    }
    return true;
  }
  function place(w, h, where, margin = 2) {
    if (placeOverride) return placeOverride(w, h);
    for (let k = 0; k < 60; k++) {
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

  // A wall on a footprint: in a foundation trench (cut, wall, backfill) or on the surface.
  function wall(mask, box, mat, height, found, o = {}) {
    const [x0, y0, x1, y1] = box;
    const ground = groundAround(x0 - 2, y0 - 2, x1 + 2, y1 + 2);
    let base = null;
    let fc = null;
    let taken = [];
    if (found > 0) {
      fc = newUnit('cut', null, { verb: 'foundation', interp: 'foundation-cut' });
      const wide = (x, y) => mask(x, y) || mask(x + 1, y) || mask(x - 1, y) || mask(x, y + 1) || mask(x, y - 1);
      ({ taken } = cut(fc, (x, y) => S.top[col(x, y)] - (ground - found), wide));
      base = new Map(fc.cols.map(([c, zb]) => [c, zb]));
    }
    const w = newUnit('structure', mat, { verb: o.verb || 'wall', interp: o.interp || G.soils[mat]?.interp || 'wall', material: G.soils[mat]?.material });
    const cells = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!inside(x, y) || !mask(x, y)) continue;
      const c = col(x, y);
      const h0 = S.top[c];
      const h1 = Math.min(nz - 1, Math.max(h0 + 1, ground + height));
      for (let z = h0; z < h1; z++) { setVox(x, y, z, w.id, mat); cells.push(idx(x, y, z)); }
      const s = S.surf[c];
      if (s) rel(w.id, s, fc && s === fc.id ? 'fills' : 'above');
      S.top[c] = h1; S.surf[c] = w.id;
    }
    let bf = null;
    if (fc) {
      // The trench around the wall, filled back up to the old ground.
      bf = newUnit('deposit', o.backfill || 'backfill', { verb: 'fill', parent: fc.id, interp: 'foundation-fill' });
      const rest = fc.cols.filter(([c]) => S.surf[c] === fc.id);
      const byCol = new Map(rest.map(([c, zb, t]) => [c, t]));
      const bcells = deposit(bf, o.backfill || 'backfill', (x, y) => byCol.get(col(x, y)), (x, y) => byCol.has(col(x, y)), { level: true, over: true });
      rel(bf.id, fc.id, 'fills');
      redeposit(bf, bcells, taken);
    } else for (const fi of taken) S.finds[fi].lost = true;
    w.cells = cells.length;
    const rec = { kind: 'wall', unit: w.id, cut: fc?.id || null, fill: bf?.id || null, mask, box, material: G.soils[mat]?.material, phase: ctx.phase?.id };
    ctx.walls.push(rec);
    return rec;
  }

  function building(o) {
    const [w, h] = pair(r, o.size, [10, 8]);
    const pos = place(w, h, o.where || 'any');
    if (!pos) return null;
    const [x0, y0] = pos; const x1 = x0 + w - 1; const y1 = y0 + h - 1;
    const ww = Math.max(1, num(r, o.width, 2));
    const door = num(r, o.door, 3);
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
    const b = { kind: 'building', box: [x0, y0, x1, y1], inner, wall: wl.unit, phase: ctx.phase?.id, unit: o.unit || 'house', material: wl.material, centre: [(x0 + x1) / 2, (y0 + y1) / 2] };
    ctx.phaseStructures.push(b);
    ctx.allStructures.push(b);
    ctx.buildings.push(b);
    if (o.floor) {
      const fl = newUnit('deposit', o.floor, { verb: 'floor', interp: G.soils[o.floor]?.interp || 'floor' });
      deposit(fl, o.floor, () => num(r, o.floor_thick, 1), rectMask(...inner));
      b.floor = fl.id;
    }
    if (o.hearth) hearths({ n: 1, soil: typeof o.hearth === 'string' && G.soils[o.hearth] ? o.hearth : 'hearth-clay' }, b);
    return b;
  }

  function hearths(o, only) {
    const n = num(r, o.n, 1);
    const bs = only ? [only] : ctx.buildings.filter((b) => b.phase === ctx.phase?.id);
    for (let k = 0; k < n; k++) {
      const b = bs.length ? bs[randInt(r, bs.length)] : null;
      const rad = num(r, o.r, 1.6);
      let cx; let cy;
      if (b) {
        const [a0, b0, a1, b1] = b.inner;
        cx = a0 + rad + rand(r) * Math.max(0, a1 - a0 - 2 * rad); cy = b0 + rad + rand(r) * Math.max(0, b1 - b0 - 2 * rad);
      } else { const p = place(4, 4, 'any'); if (!p) continue; cx = p[0] + 2; cy = p[1] + 2; }
      const soil = o.soil || 'hearth-clay';
      const hu = newUnit('structure', soil, { verb: 'hearth', interp: 'hearth' });
      deposit(hu, soil, () => 1, disc(cx, cy, rad), { over: true });
      const rec = { kind: 'hearth', box: [Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(cx + rad), Math.ceil(cy + rad)], unit: 'hearth', phase: ctx.phase?.id, centre: [cx, cy] };
      ctx.phaseStructures.push(rec);
      ctx.allStructures.push(rec);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // GlassBox: the debris of a phase's life, spread over the site's cells.
  function debrisMap(steps) {
    const P = Math.max(2, G.formation.places);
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
    for (let k = 0; k < steps; k++) gbStep(G.gb, graph, s);
    const m = G.gb.map('Debris');
    const vals = s.maps[m];
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length || 1;
    const at = (x, y) => {
      // Bilinear between cell centres.
      const fx = clamp(x / P - 0.5, 0, px - 1); const fy = clamp(y / P - 0.5, 0, py - 1);
      const ix = Math.floor(fx); const iy = Math.floor(fy);
      const tx = fx - ix; const ty = fy - iy;
      const v = (a, b) => vals[clamp(a, 0, px - 1) + px * clamp(b, 0, py - 1)];
      const top = v(ix, iy) + (v(ix + 1, iy) - v(ix, iy)) * tx;
      const bot = v(ix, iy + 1) + (v(ix + 1, iy + 1) - v(ix, iy + 1)) * tx;
      return top + (bot - top) * ty;
    };
    return { at, mean, units: s.units.length, total: vals.reduce((a, b) => a + b, 0) };
  }

  // ---------------------------------------------------------------------------------------------
  // The verbs.
  const V = {
    natural(o) {
      const soil = o.soil;
      const u = newUnit('natural', soil, { verb: 'natural', interp: 'natural' });
      const t = num(r, o.thick, 3); const nv = num(r, o.noise, 1);
      deposit(u, soil, (x, y) => t + (noise(nseed + S.units.length, x, y, 9) - 0.5) * 2 * nv, null, { over: true });
    },
    layer(o) {
      const soil = o.soil;
      const u = newUnit('deposit', soil, { verb: 'layer', interp: o.interp });
      const t = num(r, o.thick, 1);
      const mask = areaMask(o.area);
      let cells;
      if (o.mode === 'level') {
        const lv = levelOf(mask) + t;
        cells = deposit(u, soil, () => lv, mask, { level: true, over: yes(o.over) });
      } else cells = deposit(u, soil, (x, y) => t * (0.6 + 0.8 * noise(nseed + u.id, x, y, 7)), mask, { over: yes(o.over) });
      scatterFinds(u.id, cells, o.finds);
    },
    flood(o) {
      const u = newUnit('deposit', o.soil, { verb: 'flood', interp: o.interp || 'flood' });
      const lv = levelOf(null) + num(r, o.thick, 1);
      const cells = deposit(u, o.soil, () => lv, null, { level: true, over: true });
      scatterFinds(u.id, cells, o.finds);
    },
    sand(o) {
      const u = newUnit('deposit', o.soil, { verb: 'sand', interp: o.interp || 'aeolian' });
      const t = num(r, o.thick, 1);
      const cells = deposit(u, o.soil, (x, y) => t * (0.5 + noise(nseed + u.id, x, y, 11)), null, { over: true });
      scatterFinds(u.id, cells, o.finds);
    },
    occupation(o) {
      const d = debrisMap(num(r, o.steps, 10));
      const scale = num(r, o.scale, 1); const max = num(r, o.max, 3);
      const u = newUnit('deposit', o.soil, { verb: 'occupation', interp: o.interp || 'occupation' });
      const thick = (x, y) => clamp(d.at(x, y) / d.mean * scale + (noise(nseed + u.id, x, y, 5) - 0.5), 0, max);
      const cells = deposit(u, o.soil, thick, areaMask(o.area));
      scatterFinds(u.id, cells, o.finds, (x, y) => clamp(d.at(x, y) / d.mean, 0.2, 3));
      u.glassbox = { units: d.units, debris: Math.round(d.total * 100) / 100 };
    },
    dump(o) {
      const n = num(r, o.n, 1);
      for (let k = 0; k < n; k++) {
        const rad = num(r, o.r, 5); const hgt = num(r, o.height, 2);
        const p = place(Math.ceil(rad * 2), Math.ceil(rad * 2), o.where || 'outside', 0) || [randInt(r, nx), randInt(r, ny)];
        const cx = p[0] + rad; const cy = p[1] + rad;
        const u = newUnit('deposit', o.soil, { verb: 'dump', interp: o.interp || 'dump' });
        const cells = deposit(u, o.soil, (x, y) => { const dd = Math.hypot(x - cx, y - cy) / rad; return dd >= 1 ? 0 : hgt * (1 - dd * dd) * (0.8 + 0.4 * noise(nseed + u.id, x, y, 4)); }, null, { over: true });
        scatterFinds(u.id, cells, o.finds);
      }
    },
    bank(o) {
      const u = newUnit('deposit', o.soil, { verb: 'bank', interp: o.interp || 'bank' });
      const w = num(r, o.width, 5); const hgt = num(r, o.height, 3);
      const prof = lineProfile(o, w);
      const cells = deposit(u, o.soil, (x, y) => { const d = prof(x, y); return d >= 1 ? 0 : hgt * Math.cos(d * Math.PI / 2); }, null, { over: true });
      scatterFinds(u.id, cells, o.finds);
    },
    ditch(o) {
      const u = newUnit('cut', null, { verb: 'ditch', interp: 'ditch-cut' });
      const w = num(r, o.width, 4); const dep = num(r, o.depth, 4);
      const prof = lineProfile(o, w);
      const { taken } = cut(u, (x, y) => { const d = prof(x, y); return d >= 1 ? 0 : dep * Math.sqrt(1 - d * d); }, (x, y) => prof(x, y) < 1);
      if (yes(o.open)) { ctx.openCuts.push({ cut: u, taken, finds: o.finds }); return; }
      fillCut(u, soils(o.fill), o.finds, taken, { verb: 'ditch' });
    },
    pits(o) {
      const n = num(r, o.n, 1);
      const kind = o.kind || 'pit';
      for (let k = 0; k < n; k++) {
        const rad = num(r, o.r, kind === 'posthole' ? 1.2 : 2.5);
        const p = place(Math.ceil(rad * 2) + 1, Math.ceil(rad * 2) + 1, o.where || 'any', 1);
        if (!p) continue;
        const cx = p[0] + rad; const cy = p[1] + rad;
        const square = kind === 'cesspit';
        const mask = square ? rectMask(Math.round(cx - rad), Math.round(cy - rad), Math.round(cx + rad), Math.round(cy + rad)) : disc(cx, cy, rad);
        const deep = kind === 'well' || kind === 'shaft';
        const dep = num(r, o.depth, deep ? nz : 4);
        const u = newUnit('cut', null, { verb: kind, interp: `${kind}-cut` });
        const { taken } = cut(u, deep || square ? () => dep : bowl(cx, cy, rad, dep), mask);
        if (!u.cols.length) continue;
        const box = [Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(cx + rad), Math.ceil(cy + rad)];
        if (o.lining) {
          // A lined well or cesspit: a ring of masonry against the cut's sides, then its fill inside.
          const lin = newUnit('structure', o.lining, { verb: 'lining', interp: `${kind}-lining`, parent: u.id });
          const edge = (x, y) => mask(x, y) && (!mask(x + 1, y) || !mask(x - 1, y) || !mask(x, y + 1) || !mask(x, y - 1));
          const top0 = new Map(u.cols.map(([c, , t]) => [c, t]));
          deposit(lin, o.lining, (x, y) => top0.get(col(x, y)), (x, y) => edge(x, y) && top0.has(col(x, y)), { level: true, over: true });
          rel(lin.id, u.id, 'fills');
          u.cols = u.cols.filter(([c]) => S.surf[c] === u.id);
        }
        fillCut(u, soils(o.fill), o.finds, taken, { verb: kind });
        const rec = { kind, box, unit: kind === 'cesspit' || kind === 'pit' ? 'midden' : kind, phase: ctx.phase?.id, centre: [cx, cy] };
        ctx.phaseStructures.push(rec);
        ctx.allStructures.push(rec);
      }
    },
    postholes(o) {
      const pts = [];
      if (o.grid) {
        const [dx, dy] = pair(r, o.grid, [4, 4]);
        const mask = areaMask(o.area);
        for (let y = 3; y < ny - 3; y += dy) for (let x = 3; x < nx - 3; x += dx) if (!mask || mask(x, y)) pts.push([x + rand(r) - 0.5, y + rand(r) - 0.5]);
      } else {
        const n = num(r, o.n, 4);
        const mask = areaMask(o.area);
        for (let k = 0; k < n * 4 && pts.length < n; k++) { const p = place(3, 3, o.where || 'any', 1); if (p && (!mask || mask(p[0] + 1, p[1] + 1))) pts.push([p[0] + 1, p[1] + 1]); }
      }
      for (const [cx, cy] of pts) {
        const rad = num(r, o.r, 1.5);
        const dep = num(r, o.depth, 3);
        const u = newUnit('cut', null, { verb: 'posthole', interp: 'posthole-cut' });
        const { taken } = cut(u, () => dep, disc(cx, cy, rad));
        if (!u.cols.length) continue;
        const pipeMask = (x, y) => Math.hypot(x - cx, y - cy) <= Math.max(0.6, rad * 0.45);
        const hasPipe = u.cols.some(([c]) => pipeMask(c % nx, Math.floor(c / nx)));
        const top0 = new Map(u.cols.map(([c, , t]) => [c, t]));
        const pk = newUnit('deposit', o.packing || 'packing', { verb: 'fill', parent: u.id, interp: 'post-packing' });
        deposit(pk, o.packing || 'packing', (x, y) => top0.get(col(x, y)), (x, y) => top0.has(col(x, y)) && (!hasPipe || !pipeMask(x, y)), { level: true, over: true });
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
      for (let k = 0; k < n; k++) building(o);
    },
    town(o) {
      const [bw, bh] = pair(r, o.block, [16, 12]);
      const st = num(r, o.street, 3);
      const ox = randInt(r, 4) - 2; const oy = randInt(r, 4) - 2;
      // The streets first: a gravel surface in a grid, then the houses in the blocks between.
      const onStreet = (x, y) => (((x - ox) % (bw + st)) + (bw + st)) % (bw + st) >= bw || (((y - oy) % (bh + st)) + (bh + st)) % (bh + st) >= bh;
      const su = newUnit('deposit', o.street_soil || 'street-gravel', { verb: 'street', interp: 'street' });
      deposit(su, o.street_soil || 'street-gravel', () => 1, onStreet, { over: true });
      ctx.phaseStructures.push({ kind: 'street', unit: 'street', centre: [nx / 2, ny / 2], phase: ctx.phase?.id });
      for (let by = oy; by < ny; by += bh + st) {
        for (let bx = ox; bx < nx; bx += bw + st) {
          const x0 = Math.max(1, bx); const y0 = Math.max(1, by);
          const x1 = Math.min(nx - 2, bx + bw - 1); const y1 = Math.min(ny - 2, by + bh - 1);
          if (x1 - x0 < 6 || y1 - y0 < 6) continue;
          const b = buildingAt(o, x0, y0, x1, y1);
          if (b && o.well && rand(r) < num(r, o.well_chance, 0.5)) {
            V.pits({ n: 1, kind: 'well', r: 1.5, depth: nz, lining: o.well_lining || o.wall, fill: o.well_fill, finds: o.finds, where: 'inside' });
          }
        }
      }
    },
    enclosure(o) {
      const rad = num(r, o.r, 9); const ww = num(r, o.width, 2); const hgt = num(r, o.height, 8);
      const cx = nx / 2 + randInt(r, 5) - 2; const cy = ny / 2 + randInt(r, 5) - 2;
      const mat = o.wall || 'limestone-wall';
      const wl = wall(ringMask(cx, cy, rad, ww), [Math.floor(cx - rad - ww), Math.floor(cy - rad - ww), Math.ceil(cx + rad + ww), Math.ceil(cy + rad + ww)], mat, hgt, num(r, o.foundation, 0), { interp: 'enclosure-wall' });
      const b = { kind: 'enclosure', box: [Math.floor(cx - rad), Math.floor(cy - rad), Math.ceil(cx + rad), Math.ceil(cy + rad)], inner: [Math.ceil(cx - rad + ww), Math.ceil(cy - rad + ww), Math.floor(cx + rad - ww), Math.floor(cy + rad - ww)], wall: wl.unit, phase: ctx.phase?.id, unit: o.unit || 'enclosure', material: wl.material, centre: [cx, cy], round: [cx, cy, rad - ww / 2] };
      ctx.phaseStructures.push(b); ctx.allStructures.push(b); ctx.buildings.push(b);
      const inner = (x, y) => Math.hypot(x - cx, y - cy) < rad - ww / 2;
      if (o.floor) {
        const fl = newUnit('deposit', o.floor, { verb: 'floor', interp: 'floor' });
        deposit(fl, o.floor, () => 1, inner);
      }
      // T-shaped pillars: a shaft set in the floor, a wider head on top. Two big ones in the middle.
      const np = num(r, o.pillars, 8);
      const pmat = o.pillar || mat;
      const pillar = (px, py, ang, h, interp) => {
        const u = newUnit('structure', pmat, { verb: 'pillar', interp });
        const ca = Math.cos(ang); const sa = Math.sin(ang);
        const ground = S.top[col(Math.round(px), Math.round(py))];
        const done = new Set();
        for (let a = -2; a <= 2; a++) {
          const x = Math.round(px + a * ca * 0.6); const y = Math.round(py + a * sa * 0.6);
          if (!inside(x, y) || done.has(col(x, y))) continue;
          const c = col(x, y);
          done.add(c);
          const shaft = Math.abs(a) <= 1;
          const top = Math.min(nz - 1, ground + h);
          if (shaft) {
            // The shaft stands on the floor, up to the head.
            for (let z = S.top[c]; z < top; z++) setVox(x, y, z, u.id, pmat);
            if (S.surf[c]) rel(u.id, S.surf[c], 'above');
            S.top[c] = Math.max(S.top[c], top); S.surf[c] = u.id;
          } else if (S.top[c] < top - 2) {
            // The head's arms stand out over empty space; they are set when a fill comes up under
            // them (the voxel world keeps no overhangs over air), or left off if none ever does.
            heads.push({ c, x, y, z0: top - 2, z1: top, unit: u.id, mat: pmat });
          }
        }
        return u;
      };
      for (let k = 0; k < np; k++) {
        const a = (k / np) * Math.PI * 2 + rand(r) * 0.2;
        pillar(cx + Math.cos(a) * (rad - ww - 0.6), cy + Math.sin(a) * (rad - ww - 0.6), a + Math.PI / 2, Math.round(hgt * 0.8), 'pillar');
      }
      pillar(cx - 1.5, cy, Math.PI / 2, hgt + 1, 'central-pillar');
      pillar(cx + 1.5, cy, Math.PI / 2, hgt + 1, 'central-pillar');
    },
    mastaba(o) {
      const [w, h] = pair(r, o.size, [12, 9]);
      const p = place(w, h, 'any', 2);
      if (!p) return;
      const [x0, y0] = p; const x1 = x0 + w - 1; const y1 = y0 + h - 1;
      const mat = o.wall || 'mudbrick';
      const hgt = num(r, o.height, 5);
      // The burial shaft, cut first through the ground, then the superstructure over it.
      const sr = num(r, o.shaft_r, 1.5);
      const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
      const shaftCut = newUnit('cut', null, { verb: 'shaft', interp: 'shaft-cut' });
      const sm = rectMask(Math.round(cx - sr), Math.round(cy - sr), Math.round(cx + sr), Math.round(cy + sr));
      const { taken } = cut(shaftCut, () => num(r, o.shaft, 8), sm);
      const bottom = shaftCut.cols.length ? Math.min(...shaftCut.cols.map(([, zb]) => zb)) : 1;
      if (S.human && shaftCut.cols.length) burial(shaftCut, bottom, o.goods, [Math.round(cx - sr), Math.round(cy)], [Math.round(cx + sr), Math.round(cy)]);
      fillCut(shaftCut, soils(o.fill || 'shaft-fill'), o.goods ? { set: o.goods.set, density: o.goods.density * 0.3 } : null, taken, { verb: 'shaft' });
      const ring = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
      const wl = wall(ring, [x0, y0, x1, y1], mat, hgt, 0, { interp: 'mastaba' });
      const b = { kind: 'mastaba', box: [x0, y0, x1, y1], inner: [x0 + 2, y0 + 2, x1 - 2, y1 - 2], wall: wl.unit, phase: ctx.phase?.id, unit: o.unit || 'tomb', material: wl.material, centre: [cx, cy] };
      ctx.phaseStructures.push(b); ctx.allStructures.push(b); ctx.buildings.push(b);
    },
    graves(o) {
      if (!S.human) return;
      const n = num(r, o.n, 1);
      for (let k = 0; k < n; k++) {
        const [l, w] = pair(r, o.size, [7, 3]);
        const flip = rand(r) < 0.5;
        const gw = flip ? w : l; const gh = flip ? l : w;
        const p = place(gw, gh, o.where || 'outside', 2);
        if (!p) continue;
        const [x0, y0] = p;
        const u = newUnit('cut', null, { verb: 'grave', interp: 'grave-cut' });
        const { taken } = cut(u, () => num(r, o.depth, 4), rectMask(x0, y0, x0 + gw - 1, y0 + gh - 1));
        if (!u.cols.length) continue;
        const bottom = Math.min(...u.cols.map(([, zb]) => zb));
        const a = flip ? [x0 + Math.floor(gw / 2), y0 + 1] : [x0 + 1, y0 + Math.floor(gh / 2)];
        const b = flip ? [x0 + Math.floor(gw / 2), y0 + gh - 2] : [x0 + gw - 2, y0 + Math.floor(gh / 2)];
        burial(u, bottom, o.goods, a, b);
        fillCut(u, soils(o.fill || 'grave-fill'), null, taken, { verb: 'grave' });
      }
    },
    hearth(o) { hearths(o); },
    collapse(o) {
      const of = o.of || 'all';
      const reach = num(r, o.reach, 4); const t = num(r, o.thick, 2); const keep = num(r, o.keep, 2);
      const walls = ctx.walls.filter((w) => !w.robbed && (of === 'all' || w.material === of));
      for (const w of walls) {
        const iface = newUnit('interface', null, { verb: 'collapse', interp: 'destruction-interface' });
        const [x0, y0, x1, y1] = w.box;
        const ground = groundAround(x0 - 3, y0 - 3, x1 + 3, y1 + 3);
        const removedSome = [];
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          if (!inside(x, y)) continue;
          const c = col(x, y);
          if (S.surf[c] !== w.unit) continue;
          const lim = ground + keep + randInt(r, 2);
          if (S.top[c] <= lim) continue;
          for (let z = lim; z < S.top[c]; z++) {
            const i = idx(x, y, z);
            if (S.findAt.has(i)) { S.finds[S.findAt.get(i)].lost = true; S.findAt.delete(i); }
            S.unit[i] = 0; S.incl[i] = 0;
          }
          S.top[c] = lim; S.surf[c] = iface.id; removedSome.push(c);
        }
        // Nothing left standing above the ground to truncate (a low footing whose upper walls were
        // of earth or timber, never voxels here): no interface, but the fallen walls still lie around.
        if (!removedSome.length) iface.empty = true; else rel(iface.id, w.unit, 'cuts');
        const soil = o.soil || (w.material === 'mudbrick' ? 'mudbrick-melt' : 'rubble');
        const rb = newUnit('deposit', soil, { verb: 'collapse', interp: 'collapse' });
        const near = (x, y) => {
          let best = Infinity;
          for (let yy = Math.max(y0, y - reach); yy <= Math.min(y1, y + reach); yy++) for (let xx = Math.max(x0, x - reach); xx <= Math.min(x1, x + reach); xx++) {
            if (w.mask(xx, yy)) best = Math.min(best, Math.hypot(xx - x, yy - y));
          }
          return best;
        };
        const cells = deposit(rb, soil, (x, y) => { const d = near(x, y); return d > reach ? 0 : t * (1 - d / (reach + 1)) + 0.6; }, (x, y) => x >= x0 - reach && x <= x1 + reach && y >= y0 - reach && y <= y1 + reach, { over: true });
        scatterFinds(rb.id, cells, o.finds);
        w.collapsed = true;
      }
    },
    burn(o) {
      const bs = ctx.buildings.filter((b) => b.phase === ctx.phase?.id || o.all);
      for (const b of bs) {
        const u = newUnit('deposit', o.soil || 'burnt', { verb: 'burn', interp: 'burnt-layer' });
        const cells = deposit(u, o.soil || 'burnt', () => num(r, o.thick, 1), b.round ? disc(b.round[0], b.round[1], b.round[2]) : rectMask(...b.inner));
        scatterFinds(u.id, cells, o.finds);
      }
    },
    robbing(o) {
      const of = o.of || 'stone';
      const share = num(r, o.share, 0.7);
      for (const w of ctx.walls) {
        if (w.robbed || (of !== 'all' && w.material !== of) || rand(r) > share) continue;
        const u = newUnit('cut', null, { verb: 'robbing', interp: 'robber-cut' });
        // The trench follows the wall, a little wider here and there.
        const wide = (x, y) => w.mask(x, y) || (noise(nseed + u.id, x, y, 3) > 0.55 && (w.mask(x + 1, y) || w.mask(x - 1, y) || w.mask(x, y + 1) || w.mask(x, y - 1)));
        let base = Infinity;
        for (let y = w.box[1]; y <= w.box[3]; y++) for (let x = w.box[0]; x <= w.box[2]; x++) {
          if (!inside(x, y) || !w.mask(x, y)) continue;
          for (let z = 0; z < nz; z++) if (S.unit[idx(x, y, z)] === w.unit) { base = Math.min(base, z); break; }
        }
        if (!Number.isFinite(base)) continue;
        const keepCourse = 1 + randInt(r, 2);   // the lowest courses are left in the ground
        const { taken } = cut(u, (x, y) => S.top[col(x, y)] - (base + keepCourse), (x, y) => inside(x, y) && wide(x, y));
        if (!u.cols.length) continue;
        fillCut(u, soils(o.fill || 'robber-fill'), o.finds, taken, { verb: 'robbing' });
        w.robbed = true;
      }
    },
    backfill(o) {
      const open = ctx.openCuts.splice(0);
      for (const oc of open) {
        oc.cut.cols = oc.cut.cols.filter(([c]) => S.surf[c] === oc.cut.id);
        fillCut(oc.cut, soils(o.soil || 'backfill'), o.finds || oc.finds, oc.taken, { verb: 'ditch' });
      }
      // Inside enclosures: the deliberate backfill (or the slope's, the debate is open) up to their tops.
      for (const b of ctx.buildings.filter((x) => x.kind === 'enclosure' && x.phase === ctx.phase?.id)) {
        const u = newUnit('deposit', o.soil || 'backfill', { verb: 'backfill', interp: 'backfill' });
        let topW = 0;
        for (let y = b.box[1]; y <= b.box[3]; y++) for (let x = b.box[0]; x <= b.box[2]; x++) if (inside(x, y)) topW = Math.max(topW, S.top[col(x, y)]);
        const cells = deposit(u, o.soil || 'backfill', () => topW - 1, disc(b.round[0], b.round[1], b.round[2] + 0.5), { level: true });
        scatterFinds(u.id, cells, o.finds);
        setHeads();
      }
    },
    erode(o) {
      const u = newUnit('interface', null, { verb: 'erode', interp: 'erosion-interface' });
      const dep = num(r, o.depth, 2);
      const lv = levelOf(null);
      const above = num(r, o.above, 0);
      const { taken } = cut(u, (x, y) => { const h = S.top[col(x, y)]; return h > lv + above ? Math.min(dep, h - lv - above) * (0.5 + noise(nseed + u.id, x, y, 8)) : 0; }, () => true);
      for (const fi of taken) S.finds[fi].lost = true;
      if (!u.cols.length) u.empty = true;
    },
    topsoil(o) {
      const u = newUnit('deposit', o.soil || 'topsoil', { verb: 'topsoil', interp: 'topsoil' });
      // A ploughed field is about level: the ploughsoil fills to a level, at least a voxel thick everywhere.
      const t = num(r, o.thick, 2);
      const lv = levelOf(null) + t;
      const cells = deposit(u, o.soil || 'topsoil', (x, y) => Math.max(S.top[col(x, y)] + 1, lv + (noise(nseed + u.id, x, y, 14) > 0.75 ? 1 : 0)), null, { over: true, level: true });
      u.topsoil = true;
      scatterFinds(u.id, cells, o.finds);
    },
  };

  function lineProfile(o, w) {
    const shape = o.shape || 'line';
    if (shape === 'ring') {
      const rad = num(r, o.r, Math.min(nx, ny) * 0.4);
      const cx = num(r, o.cx, nx / 2); const cy = num(r, o.cy, ny / 2);
      return (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - rad) / (w / 2);
    }
    const along = o.axis === 'y' || (o.axis !== 'x' && rand(r) < 0.5);
    const at = num(r, o.at, (along ? nx : ny) * (0.25 + rand(r) * 0.5));
    return (x, y) => Math.abs((along ? x : y) - at + (noise(nseed, along ? y : x, 0, 12) - 0.5) * 3) / (w / 2);
  }
  function areaMask(area) {
    if (!area || area === 'all') return null;
    if (area === 'inside') return (x, y) => ctx.buildings.some((b) => b.phase === ctx.phase?.id && (b.round ? Math.hypot(x - b.round[0], y - b.round[1]) < b.round[2] : x >= b.inner[0] && x <= b.inner[2] && y >= b.inner[1] && y <= b.inner[3]));
    if (area === 'outside') return (x, y) => !ctx.buildings.some((b) => b.phase === ctx.phase?.id && x >= b.box[0] && x <= b.box[2] && y >= b.box[1] && y <= b.box[3]);
    if (area === 'centre') return (x, y) => Math.hypot(x - nx / 2, y - ny / 2) < Math.min(nx, ny) * 0.35;
    if (area === 'ring') return (x, y) => Math.hypot(x - nx / 2, y - ny / 2) >= Math.min(nx, ny) * 0.35;
    if (area === 'north') return (x, y) => y >= ny * 0.45;
    if (area === 'south') return (x, y) => y < ny * 0.45;
    if (area === 'east') return (x, y) => x >= nx * 0.5;
    if (area === 'west') return (x, y) => x < nx * 0.5;
    return null;
  }
  function levelOf(mask) {
    const hs = [];
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      if (mask && !mask(x, y)) continue;
      if (isStructure(S.surf[col(x, y)])) continue;
      hs.push(S.top[col(x, y)]);
    }
    hs.sort((a, b) => a - b);
    return hs.length ? hs[Math.floor(hs.length * 0.35)] : 0;
  }
  /** A burial at the bottom of a cut: the remains (one find spread along a line) and grave goods beside. */
  function burial(cu, bottom, goods, a, b) {
    const skel = newUnit('deposit', 'grave-fill', { verb: 'burial', interp: 'inhumation', parent: cu.id });
    skel.human = true;
    const cells = [];
    const steps = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), 1);
    for (let k = 0; k <= steps; k++) {
      const x = Math.round(a[0] + ((b[0] - a[0]) * k) / steps); const y = Math.round(a[1] + ((b[1] - a[1]) * k) / steps);
      if (!inside(x, y)) continue;
      const c = col(x, y);
      if (S.surf[c] !== cu.id) continue;
      setVox(x, y, S.top[c], skel.id, 'grave-fill');
      cells.push(idx(x, y, S.top[c]));
      S.top[c] += 1; S.surf[c] = skel.id;
    }
    rel(skel.id, cu.id, 'fills');
    const group = `burial-${skel.id}`;
    const hum = Object.keys(G.finds).find((k) => G.finds[k].category === 'human');
    if (hum && cells.length) {
      const i = cells[Math.floor(cells.length / 2)];
      const f = addFind(i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny)), skel.id, hum, { group, human: true });
      if (f) f.cells = cells.slice();
    }
    if (goods && G.findsets[goods.set]) {
      for (const i of cells) if (rand(r) < goods.density && !S.findAt.has(i)) {
        const pf = pickFind(goods.set, skel.year, 0);
        if (pf) addFind(i % nx, Math.floor(i / nx) % ny, Math.floor(i / (nx * ny)), skel.id, pf.type, { group });
      }
    }
    // Shaft/grave cut columns that are not under the body keep their bottom for the fill.
    cu.cols = cu.cols.map(([c, zb, t]) => [c, S.top[c], t]).filter(([, zb, t]) => zb < t);
  }
  /** Pillar heads whose column has been filled up to them: set now, in the fill. */
  function setHeads() {
    for (let k = heads.length - 1; k >= 0; k--) {
      const hd = heads[k];
      if (S.top[hd.c] < hd.z0) continue;
      for (let z = hd.z0; z < hd.z1; z++) {
        const v = S.unit[idx(hd.x, hd.y, z)];
        if (v && v !== hd.unit) rel(Math.max(v, hd.unit), Math.min(v, hd.unit), 'abuts');
        setVox(hd.x, hd.y, z, hd.unit, hd.mat);
      }
      if (S.top[hd.c] <= hd.z1) { S.top[hd.c] = hd.z1; S.surf[hd.c] = hd.unit; }
      heads.splice(k, 1);
    }
  }

  function buildingAt(o, x0, y0, x1, y1) {
    if (!free(x0, y0, x1, y1, 0)) return null;
    placeOverride = () => [x0, y0];
    try { return building({ ...o, size: [x1 - x0 + 1, y1 - y0 + 1], n: 1 }); } finally { placeOverride = null; }
  }

  // ---------------------------------------------------------------------------------------------
  // Running the site's statements, phase by phase.
  const body = expand(G, def.body);
  const phaseCount = new Map();
  let cur = null;
  for (const s of body) {
    if (s.verb === 'phase') { cur = s; phaseCount.set(s, 0); } else if (cur) phaseCount.set(cur, phaseCount.get(cur) + 1);
  }
  let k = 0; let n = 1;
  ctx.year = def.body.find((s) => s.verb === 'phase')?.opts.from ?? 0;
  for (const s of body) {
    if (s.verb === 'phase') {
      ctx.phase = { id: String(s.pos[0]), from: s.opts.from, to: s.opts.to };
      S.phases.push(ctx.phase);
      ctx.phaseStructures = [];
      k = 0; n = Math.max(1, phaseCount.get(s));
      ctx.year = s.opts.from;
      continue;
    }
    if (ctx.phase) { ctx.year = ctx.phase.from + ((ctx.phase.to - ctx.phase.from) * (k + 0.5)) / n; k++; }
    const reps = num(r, s.opts.repeat, 1);
    for (let i = 0; i < reps; i++) {
      if (s.opts.chance !== undefined && rand(r) >= s.opts.chance) continue;
      if (s.verb === 'natural') ctx.year = (def.body.find((x) => x.verb === 'phase')?.opts.from ?? 0) - 5000;
      V[s.verb]({ ...s.opts, interp: s.opts.interp });
    }
  }
  // Open cuts never filled are filled by the topsoil's own soil, so no column ends in a hole.
  for (const oc of ctx.openCuts) { oc.cut.cols = oc.cut.cols.filter(([c]) => S.surf[c] === oc.cut.id); fillCut(oc.cut, ['backfill'], null, oc.taken, { verb: 'ditch' }); }

  bioturbation(S, r, F.intrusive, idx);
  finish(S);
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

/** Roots and burrows: a few finds moved down into the unit below (intrusive). */
function bioturbation(S, r, share, idx) {
  if (!share) return;
  const { nx, ny } = S;
  for (const f of S.finds) {
    if (f.lost || f.human || f.cells) continue;
    if (rand(r) >= share) continue;
    const drop = 1 + randInt(r, 3);
    const z = f.z - drop;
    if (z < 1) continue;
    const i = idx(f.x, f.y, z);
    const u = S.unit[i];
    if (!u || u === f.unit || S.findAt.has(i) || S.units[u].kind === 'structure') continue;
    S.findAt.delete(idx(f.x, f.y, f.z));
    f.z = z; f.unit = u; f.intrusive = true;
    S.findAt.set(i, S.finds.indexOf(f));
  }
  void nx; void ny;
}

/** Volumes, extents, the final relations as a list, lost units marked. */
function finish(S) {
  const { nx, ny, nz } = S;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const v = S.unit[x + nx * (y + ny * z)];
    if (!v) continue;
    const u = S.units[v];
    u.volume++;
    if (z > u.top) u.top = z;
    if (z < u.bottom) u.bottom = z;
    const b = u.bbox;
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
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
        for (const [c] of u.cols) {
          const x = c % nx; const y = Math.floor(c / nx);
          const b = u.bbox;
          if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
        }
        u.top = Math.max(...u.cols.map((c) => c[2]), -1);
        u.bottom = Math.min(...u.cols.map((c) => c[1]), nz);
        delete u.cols;
      }
    } else u.lost = u.volume === 0;
  }
  S.relations = [...S.rels].map(([key, rel]) => { const [a, b] = key.split('>').map(Number); return { a, b, rel }; });
  S.relations.sort((p, q) => p.a - q.a || p.b - q.b);
  delete S.rels;
  delete S.surf;
  S.finds = S.finds.filter((f) => !f.lost);
  S.findAt = new Map();
  S.finds.forEach((f, i) => { f.id = i + 1; S.findAt.set(f.x + nx * (f.y + ny * f.z), i); });
  S.finds.forEach((f, i) => { if (f.cells) for (const c of f.cells) if (!S.findAt.has(c)) S.findAt.set(c, i); });
  // The surface: the first empty voxel of each column.
  S.top = new Int16Array(nx * ny);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    let z = nz - 1;
    while (z >= 0 && !S.unit[x + nx * (y + ny * z)]) z--;
    S.top[x + nx * y] = z + 1;
  }
}
