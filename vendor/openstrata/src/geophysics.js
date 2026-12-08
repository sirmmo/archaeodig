// Geophysics: what the ground's instruments would read over the site before (and during) the
// dig, computed from the voxels themselves. Each unit has physical properties (from its soil's
// texture, material and interpretation, or set by the soil or the script): magnetic volume
// susceptibility (in 10⁻⁵ SI; burnt and fired material enhanced, standing for its thermoremanence
// too), resistivity (ohm metres: damp, clayey and organic fills low, stone high), relative
// permittivity (the radar's velocity and reflections) and density. Fired things (hearths, kilns,
// burnt layers, brick) carry a thermoremanent magnetisation stronger than what the Earth's field
// induces in them: their `magnetic` is an effective susceptibility that includes it. From them, as plainly as the
// physics allows and fast enough for a phone:
//
//   mag    a fluxgate gradiometer (sensors 0.3 and 1.3 m above the ground) walked along lines:
//          the vertical gradient of the field induced in each column's material, by depth bands
//          convolved with a vertical dipole's response (zero over a uniform layer); ferrous finds
//          as dipoles with their negative lobe to the north; noise, line striping, a heading error
//          between the traverses walked up and down, a slow drift
//   res    twin-probe earth resistance: each column's resistivity weighted by depth (the probes'
//          spacing sets how deep it reads), smoothed laterally; contact noise and spikes
//   gpr    ground-penetrating radar along lines: reflections at every change of permittivity, two-
//          way travel times from each column's own velocity, attenuation by conductivity
//          (clays swallow the signal), spreading, the antenna's footprint (diffraction hyperbolas
//          from walls' edges, stones and metal), a 450 MHz Ricker wavelet; time slices read at a
//          depth through an assumed velocity (calibrate it, or the depths are off)
//   metal  a metal detector swept over an area: a signal over metal finds near the surface
//   auger, core: the sequence in a column (the engine's `auger` command takes it out)
//
// Everything is seeded (noise from the dig's seed and the survey's number) and computed from the
// voxel store; the fields are cached per state of the dig (rt.ver).
//
// Sources: Gaffney and Gater, *Revealing the Buried Past: Geophysics for Archaeologists* (2003);
// English Heritage, *Geophysical Survey in Archaeological Field Evaluation* (2nd ed. 2008) and
// Historic England's guidance (2023); Conyers, *Ground-penetrating Radar for Archaeology* (3rd ed.
// 2013); Clark, *Seeing Beneath the Soil* (1990). Cited, not copied: the numbers here are plausible
// orders of magnitude, not a calibrated model.
import { seedFrom, rand } from './rng.js';

const CACHE = new WeakMap();      // S -> unit properties
const FIELDS = new WeakMap();     // rt -> { ver, mag, res: Map, gpr }

// --- Physical properties ----------------------------------------------------------------------
// [magnetic (10⁻⁵ SI), resistivity (Ω m), permittivity, density (g/cm³)] by texture, then by material
// and by interpretation; a soil's own values and a script's override them.
const BY_TEXTURE = {
  clay: [25, 25, 20, 1.8], 'silty-clay': [25, 35, 18, 1.75], silt: [30, 60, 14, 1.6], 'sandy-silt': [22, 120, 10, 1.65], sand: [8, 600, 5, 1.6],
  gravel: [12, 500, 7, 1.9], rubble: [12, 900, 7, 1.9], organic: [80, 22, 25, 1.2], ash: [220, 80, 9, 0.9], masonry: [6, 2500, 7, 2.3],
};
const BY_MATERIAL = {
  stone: { magnetic: 4, resistivity: 3000, permittivity: 7, density: 2.5 }, brick: { magnetic: 450, resistivity: 1200, permittivity: 6, density: 1.9 },
  mudbrick: { magnetic: 45, resistivity: 180, permittivity: 12, density: 1.7 }, wood: { magnetic: 60, resistivity: 30, permittivity: 24, density: 0.8 },
  ash: { magnetic: 250 }, rubble: { resistivity: 1100 },
};
const BY_INTERP = {
  hearth: { magnetic: 7000, resistivity: 400, permittivity: 7 }, kiln: { magnetic: 15000, resistivity: 600, permittivity: 6 }, 'burnt-layer': { magnetic: 600 },
  topsoil: { magnetic: 55 }, 'pit-fill': { magnetic: 80 }, 'cesspit-fill': { magnetic: 100, resistivity: 18, permittivity: 28 }, 'well-fill': { resistivity: 16, permittivity: 30 },
  'ditch-fill': { magnetic: 70, resistivity: 20, permittivity: 24 }, 'post-pipe': { magnetic: 75 }, 'robber-fill': { resistivity: 500 }, 'shaft-fill': { permittivity: 4, resistivity: 900 },
  'grave-fill': { magnetic: 40 }, occupation: { magnetic: 70 }, backfill: { magnetic: 45 },
};

/** A soil's physical properties: { magnetic, resistivity, permittivity, density }. */
export function soilGeo(soil) {
  const [magnetic, resistivity, permittivity, density] = BY_TEXTURE[soil?.texture] || BY_TEXTURE.silt;
  return { magnetic, resistivity, permittivity, density, ...(BY_MATERIAL[soil?.material] || {}), ...(BY_INTERP[soil?.interp] || {}), ...(soil?.geo || {}) };
}

/** The class of feature a unit belongs to, for interpretations: hearth, void, wall, ditch, pit, floor, or null. */
export function featureClass(u) {
  if (!u) return null;
  const i = u.interp || '';
  if (/hearth|burnt|kiln/.test(i)) return 'hearth';
  if (/well|shaft/.test(i)) return 'void';
  if (/wall|pillar|mastaba|portico|robber|foundation|enclosure/.test(i) || (u.kind === 'structure' && !/floor|street/.test(i))) return 'wall';
  if (/ditch/.test(i)) return 'ditch';
  if (/pit|post|grave|inhumation/.test(i)) return 'pit';
  if (/floor|street/.test(i)) return 'floor';
  return null;
}
/** The interpretations a player may mark on a survey, and what each can be. */
export const MARKS = ['pit', 'ditch', 'wall', 'hearth', 'floor', 'void', 'metal', 'modern', 'natural'];

/**
 * Per unit (index by unit id): its properties (Float32Arrays), its class for machining (CLASS:
 * 1 overburden, 2 sterile, 3 natural, 4 archaeology), its feature class and feature group (the cut a
 * fill belongs to, or itself).
 */
export const CLASS = { overburden: 1, sterile: 2, natural: 3, archaeology: 4 };
export function unitProps(G, S) {
  let p = CACHE.get(S);
  if (p) return p;
  const n = S.units.length;
  p = { chi: new Float32Array(n), lnrho: new Float32Array(n), rho: new Float32Array(n), eps: new Float32Array(n), cls: new Uint8Array(n), feature: new Array(n).fill(null), group: new Int32Array(n) };
  const finds = new Map();
  for (const f of S.finds) finds.set(f.unit, (finds.get(f.unit) || 0) + 1);
  const modern = G.fieldwork?.modern ?? 1800;
  for (let k = 1; k < n; k++) {
    const u = S.units[k];
    const g = { ...soilGeo(G.soils[u.soil] ? { ...G.soils[u.soil], interp: u.interp || G.soils[u.soil].interp } : { interp: u.interp }), ...(u.geo || {}) };
    if (u.verb === 'burn') g.magnetic = Math.max(g.magnetic, 400);
    p.chi[k] = g.magnetic; p.rho[k] = g.resistivity; p.lnrho[k] = Math.log(g.resistivity); p.eps[k] = g.permittivity;
    const sterile = u.kind === 'deposit' && !u.parent && !finds.get(k) && ['flood', 'aeolian', 'slope', 'natural'].includes(u.interp);
    p.cls[k] = u.topsoil || u.interp === 'topsoil' || (u.year >= modern && u.kind !== 'natural') ? 1 : u.kind === 'natural' ? 3 : sterile ? 2 : 4;
    p.feature[k] = featureClass(u);
    let gp = k; let guard = 0;
    while (S.units[gp]?.parent && guard++ < 8) gp = S.units[gp].parent;
    p.group[k] = gp;
  }
  CACHE.set(S, p);
  return p;
}

// --- The ground as it is now --------------------------------------------------------------------
/** Each column's surface now: the first voxel above its highest solid, undug one (Int16Array). */
export function surfaces(rt) {
  if (rt._surf && rt._surfVer === rt.ver) return rt._surf;
  const S = rt.S; const nxy = S.nx * S.ny;
  const out = rt._surf && rt._surf.length === nxy ? rt._surf : new Int16Array(nxy);
  for (let c = 0; c < nxy; c++) {
    let z = S.top[c] - 1;
    while (z >= 0 && (!S.unit[c + nxy * z] || rt.dug[c + nxy * z])) z--;
    out[c] = z + 1;
  }
  rt._surf = out; rt._surfVer = rt.ver;
  return out;
}

/** The base grid of a field: cells of `cell` metres over the site. */
function gridOf(S, cell) {
  const W = S.nx * S.voxel; const H = S.ny * S.voxel;
  return { cell, W, H, nx: Math.max(1, Math.round(W / cell)), ny: Math.max(1, Math.round(H / cell)) };
}
function fieldsOf(rt) {
  let f = FIELDS.get(rt);
  if (!f || f.ver !== rt.ver) { f = { ver: rt.ver, res: new Map() }; FIELDS.set(rt, f); }
  return f;
}
/** Columns whose ground is lowered by more than `m` metres: open trenches, where nobody walks a survey. */
function openCells(rt, g, m = 0.35) {
  const S = rt.S; const v = S.voxel; const surf = surfaces(rt);
  const open = new Float32Array(g.nx * g.ny); const cnt = new Float32Array(g.nx * g.ny);
  for (let y = 0; y < S.ny; y++) for (let x = 0; x < S.nx; x++) {
    const c = x + S.nx * y;
    const ci = Math.min(g.nx - 1, Math.floor((x + 0.5) * v / g.cell)) + g.nx * Math.min(g.ny - 1, Math.floor((y + 0.5) * v / g.cell));
    cnt[ci]++;
    if ((S.top[c] - surf[c]) * v > m || rt.spoil?.[c]) open[ci]++;
  }
  const out = new Uint8Array(g.nx * g.ny);
  for (let i = 0; i < out.length; i++) out[i] = cnt[i] && open[i] / cnt[i] > 0.5 ? 1 : 0;
  return out;
}

// The vertical-dipole response of a gradiometer (lower sensor at h, upper at h + 1 m), per unit moment.
const dip = (r2, h) => (2 * h * h - r2) / (h * h + r2) ** 2.5;
const grad = (r2, h) => dip(r2, h) - dip(r2, h + 1);
const BANDS = [0, 0.25, 0.5, 0.8, 1.2, 2.0];
const KF = 47000 / (4 * Math.PI) * 1e-5;   // nT per (10⁻⁵ SI × m³ × m⁻³): the Earth's field ~47,000 nT
const KERNELS = new Map();
function magKernels(cell) {
  if (KERNELS.has(cell)) return KERNELS.get(cell);
  const out = [];
  for (let b = 0; b < BANDS.length - 1; b++) {
    const h = (BANDS[b] + BANDS[b + 1]) / 2 + 0.3;
    const R = Math.min(3, Math.max(1, 3.2 * h));
    const rc = Math.ceil(R / cell);
    const taps = [];
    let sum = 0;
    for (let dy = -rc; dy <= rc; dy++) for (let dx = -rc; dx <= rc; dx++) {
      const r2 = (dx * cell) ** 2 + (dy * cell) ** 2;
      if (r2 > R * R) continue;
      const w = grad(r2, h);
      taps.push([dx, dy, w]); sum += w;
    }
    for (const t of taps) t[2] -= sum / taps.length;   // a uniform layer reads nothing
    // Taps too small to matter are dropped (the field is read to a tenth of a nanotesla).
    const peak = Math.max(...taps.map((t) => Math.abs(t[2])));
    out.push(taps.filter((t) => Math.abs(t[2]) > peak * 2e-3));
  }
  KERNELS.set(cell, out);
  return out;
}

/** The gradiometer's field (nT, noise-free) on a 0.25 m grid over the site as it is now. */
export function magField(G, rt) {
  const f = fieldsOf(rt);
  if (f.mag) return f.mag;
  const S = rt.S; const v = S.voxel; const P = unitProps(G, S);
  const g = gridOf(S, Math.max(0.25, v));
  const nb = BANDS.length - 1; const N = g.nx * g.ny;
  const M = Array.from({ length: nb }, () => new Float32Array(N));
  const surf = surfaces(rt); const nxy = S.nx * S.ny; const v3 = v * v * v;
  const zmax = Math.ceil(2 / v);
  for (let y = 0; y < S.ny; y++) for (let x = 0; x < S.nx; x++) {
    const c = x + S.nx * y; const zs = surf[c];
    const ci = Math.min(g.nx - 1, Math.floor((x + 0.5) * v / g.cell)) + g.nx * Math.min(g.ny - 1, Math.floor((y + 0.5) * v / g.cell));
    for (let k = 0; k < zmax && zs - 1 - k >= 0; k++) {
      const i = c + nxy * (zs - 1 - k);
      const u = rt.dug[i] ? 0 : S.unit[i];
      if (!u) continue;
      const d = (k + 0.5) * v;
      let b = 0; while (b < nb - 1 && d >= BANDS[b + 1]) b++;
      M[b][ci] += P.chi[u] * v3;
    }
  }
  const K = magKernels(g.cell);
  const out = new Float32Array(N);
  const cellA = 1 / (g.cell * g.cell);   // per unit area: M holds volumes in a cell
  for (let b = 0; b < nb; b++) {
    const m = M[b]; const taps = K[b];
    let rc = 0; for (const tp of taps) rc = Math.max(rc, Math.abs(tp[0]), Math.abs(tp[1]));
    const off = Int32Array.from(taps, (tp) => tp[0] + g.nx * tp[1]); const w = Float64Array.from(taps, (tp) => tp[2]);
    const k = KF * cellA * g.cell * g.cell;
    for (let cy = 0; cy < g.ny; cy++) for (let cx = 0; cx < g.nx; cx++) {
      let s = 0;
      const c = cx + g.nx * cy;
      if (cx >= rc && cy >= rc && cx < g.nx - rc && cy < g.ny - rc) {
        for (let t = 0; t < off.length; t++) s += w[t] * m[c + off[t]];
      } else {
        for (let t = 0; t < taps.length; t++) {
          const tp = taps[t];
          // Beyond the edge, the ground goes on as at the edge.
          const X = Math.min(g.nx - 1, Math.max(0, cx + tp[0])); const Y = Math.min(g.ny - 1, Math.max(0, cy + tp[1]));
          s += tp[2] * m[X + g.nx * Y];
        }
      }
      out[c] += s * k;
    }
  }
  // Ferrous finds still in the ground: dipoles, negative to the north (the field dips south to north here).
  for (const fd of S.finds) {
    const def = G.finds[fd.type];
    if (def?.metal !== 'ferrous') continue;
    const i = fd.x + S.nx * (fd.y + S.ny * fd.z);
    if (rt.dug[i]) continue;
    const d = Math.max(0.03, (surf[fd.x + S.nx * fd.y] - fd.z - 0.5) * v);
    if (d > 1.6) continue;
    const m = def.size === 'large' ? 0.0012 : def.size === 'tiny' ? 0.0001 : 0.0004;
    const fx = (fd.x + 0.5) * v; const fy = (fd.y + 0.5) * v; const h = d + 0.3; const off = 0.2 + 0.5 * d;
    const R = 1.2 + d; const rc = Math.ceil(R / g.cell);
    const cx0 = Math.floor(fx / g.cell); const cy0 = Math.floor(fy / g.cell);
    for (let cy = cy0 - rc; cy <= cy0 + rc; cy++) for (let cx = cx0 - rc; cx <= cx0 + rc; cx++) {
      if (cx < 0 || cy < 0 || cx >= g.nx || cy >= g.ny) continue;
      const px = (cx + 0.5) * g.cell; const py = (cy + 0.5) * g.cell;
      const r2 = (px - fx) ** 2 + (py - fy) ** 2; const r2n = (px - fx) ** 2 + (py - fy - off) ** 2;
      out[cx + g.nx * cy] += 47000 / (4 * Math.PI) * m * (grad(r2, h) - 0.55 * grad(r2n, h));
    }
  }
  const open = openCells(rt, g);
  for (let i = 0; i < N; i++) if (open[i]) out[i] = NaN;
  f.mag = { ...g, values: out };
  return f.mag;
}

function blur(src, nx, ny, sigmaCells) {
  if (sigmaCells < 0.3) return src;
  const r = Math.ceil(sigmaCells * 2.5);
  const w = []; let ws = 0;
  for (let k = -r; k <= r; k++) { const x = Math.exp(-(k * k) / (2 * sigmaCells * sigmaCells)); w.push(x); ws += x; }
  const tmp = new Float32Array(src.length); const out = new Float32Array(src.length);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    let s = 0; let n = 0;
    for (let k = -r; k <= r; k++) { const X = x + k; if (X < 0 || X >= nx) continue; const val = src[X + nx * y]; if (Number.isNaN(val)) continue; s += val * w[k + r]; n += w[k + r]; }
    tmp[x + nx * y] = n ? s / n : NaN;
  }
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    let s = 0; let n = 0;
    for (let k = -r; k <= r; k++) { const Y = y + k; if (Y < 0 || Y >= ny) continue; const val = tmp[x + nx * Y]; if (Number.isNaN(val)) continue; s += val * w[k + r]; n += w[k + r]; }
    out[x + nx * y] = n ? s / n : NaN;
  }
  void ws;
  return out;
}

/** Twin-probe earth resistance (ohms, noise-free) on a 0.25 m grid, for a probe spacing (m). */
export function resField(G, rt, probe = 0.5) {
  const f = fieldsOf(rt);
  if (f.res.has(probe)) return f.res.get(probe);
  const S = rt.S; const v = S.voxel; const P = unitProps(G, S);
  const g = gridOf(S, Math.max(0.25, v));
  const N = g.nx * g.ny;
  const acc = new Float64Array(N); const wsum = new Float64Array(N);
  const surf = surfaces(rt); const nxy = S.nx * S.ny;
  const e = 0.9 * probe; const zmax = Math.ceil((3 * e) / v);
  for (let y = 0; y < S.ny; y++) for (let x = 0; x < S.nx; x++) {
    const c = x + S.nx * y; const zs = surf[c];
    const ci = Math.min(g.nx - 1, Math.floor((x + 0.5) * v / g.cell)) + g.nx * Math.min(g.ny - 1, Math.floor((y + 0.5) * v / g.cell));
    for (let k = 0; k < zmax && zs - 1 - k >= 0; k++) {
      const i = c + nxy * (zs - 1 - k);
      const u = rt.dug[i] ? 0 : S.unit[i];
      if (!u) continue;
      const w = Math.exp(-((k + 0.5) * v) / e);
      acc[ci] += w * P.lnrho[u]; wsum[ci] += w;
    }
  }
  let mean = new Float32Array(N);
  for (let i = 0; i < N; i++) mean[i] = wsum[i] ? acc[i] / wsum[i] : NaN;
  mean = blur(mean, g.nx, g.ny, (0.3 * probe) / g.cell);
  const out = new Float32Array(N);
  const open = openCells(rt, g);
  for (let i = 0; i < N; i++) out[i] = open[i] || Number.isNaN(mean[i]) ? NaN : Math.exp(mean[i]) / (Math.PI * probe);
  const r = { ...g, values: out, probe };
  f.res.set(probe, r);
  return r;
}

// --- The radar --------------------------------------------------------------------------------
const C0 = 0.3;               // m/ns, the speed of light
const DT = 0.5;               // ns a sample
const NT = 110;               // samples a trace (55 ns: some 2.7 m at 0.1 m/ns)
const RICKER = (() => { const f = 0.45; const out = []; for (let k = -7; k <= 7; k++) { const a = (Math.PI * f * k * DT) ** 2; out.push((1 - 2 * a) * Math.exp(-a)); } return out; })();

/** Each column's reflectors: { t (two-way ns), a (amplitude) } lists, and its mean velocity in the top metre. */
function columnReflectors(G, rt) {
  const f = fieldsOf(rt);
  if (f.refl) return f.refl;
  const S = rt.S; const v = S.voxel; const P = unitProps(G, S);
  const nxy = S.nx * S.ny; const surf = surfaces(rt);
  const refl = new Array(nxy); const vel = new Float32Array(nxy);
  const metal = new Map();
  for (const fd of S.finds) if (G.finds[fd.type]?.metal) metal.set(fd.x + S.nx * (fd.y + S.ny * fd.z), G.finds[fd.type].size === 'large' ? 0.5 : 0.3);
  const zmax = Math.ceil(3 / v);
  for (let c = 0; c < nxy; c++) {
    const list = [];
    const zs = surf[c];
    let t = 0; let loss = 0; let prev = 1; let d = 0; let t1 = 0;
    let scat = seedFrom(c) / 4294967296;
    for (let k = 0; k < zmax && zs - 1 - k >= 0; k++) {
      const i = c + nxy * (zs - 1 - k);
      const u = rt.dug[i] ? 0 : S.unit[i];
      const eps = u ? P.eps[u] : 1;
      const se = Math.sqrt(eps);
      // The interface at the top of this voxel.
      const R = (prev - se) / (prev + se);
      const A = Math.exp(-loss) / (0.25 + d);
      if (k > 0 && Math.abs(R) > 0.004) list.push(t, R * A);
      // Stones, rubble and metal scatter.
      if (u && (P.rho[u] > 800)) { scat = (scat * 9301 + 49297) % 233280 / 233280; if (scat < 0.3) list.push(t + v * se / C0, (scat - 0.15) * 0.25 * A); }
      const mt = metal.get(i);
      if (mt && !rt.dug[i]) list.push(t + v * se / C0, mt * A);
      // Through the voxel: time, and loss (α in nepers a metre ≈ 1640 σ / √ε / 8.686, both ways).
      t += (2 * v * se) / C0;
      if (u) loss += (2 * v * 1640 / (P.rho[u] * se)) / 8.686;
      d += v;
      if (d <= 1.0) t1 = t;
      prev = se;
    }
    refl[c] = list;
    vel[c] = t1 > 0 ? (2 * Math.min(1, d)) / t1 : 0.1;
  }
  f.refl = { refl, vel };
  return f.refl;
}

/**
 * Radar traces along lines running north (x fixed): { lines, traces, nt, dt, data (Float32Array,
 * [line][trace][sample]) }, raw (with the direct wave), for the survey's line positions.
 */
function gprTraces(G, rt, xs, ys, r) {
  const S = rt.S; const v = S.voxel;
  const { refl, vel } = columnReflectors(G, rt);
  const nl = xs.length; const ntr = ys.length;
  const data = new Float32Array(nl * ntr * NT);
  const imp = new Float32Array(NT + 16);
  const surf = surfaces(rt);
  const R = 1.0; const rv = Math.ceil(R / v);
  for (let li = 0; li < nl; li++) {
    const vx = Math.min(S.nx - 1, Math.max(0, Math.floor(xs[li] / v)));
    for (let tj = 0; tj < ntr; tj++) {
      imp.fill(0);
      const vy = Math.min(S.ny - 1, Math.max(0, Math.floor(ys[tj] / v)));
      const c0 = vx + S.nx * vy;
      if ((S.top[c0] - surf[c0]) * v > 0.35 || rt.spoil?.[c0]) { for (let s = 0; s < NT; s++) data[(li * ntr + tj) * NT + s] = NaN; continue; }
      // The direct wave.
      imp[2] += 1.2;
      for (let dy = -rv; dy <= rv; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = vx + dx; const Y = vy + dy;
        if (X < 0 || Y < 0 || X >= S.nx || Y >= S.ny) continue;
        const list = refl[X + S.nx * Y];
        const s = Math.hypot(dx * v * 0.6, dy * v);
        const vv = vel[X + S.nx * Y] || 0.1;
        for (let k = 0; k < list.length; k += 2) {
          const t0 = list[k];
          const depth = (t0 * vv) / 2;
          const foot = 0.12 + 0.35 * depth;
          const w = Math.exp(-((s / foot) ** 2));
          if (w < 0.02) continue;
          const t = Math.sqrt(t0 * t0 + ((2 * s) / vv) ** 2);
          const ts = t / DT + 2;
          const i0 = Math.floor(ts); const fr = ts - i0;
          if (i0 >= NT) continue;
          const a = list[k + 1] * w * (dx === 0 ? 1 : 0.5);
          imp[i0] += a * (1 - fr); imp[i0 + 1] += a * fr;
        }
      }
      const base = (li * ntr + tj) * NT;
      for (let s = 0; s < NT; s++) {
        let acc = 0;
        for (let k = 0; k < RICKER.length; k++) { const j = s - k + 7; if (j >= 0 && j < NT + 16) acc += imp[j] * RICKER[k]; }
        data[base + s] = acc + gauss(r) * 0.0012;
      }
    }
  }
  return { lines: nl, traces: ntr, nt: NT, dt: DT, data };
}

// --- Surveys ----------------------------------------------------------------------------------
function gauss(r) { const a = Math.max(1e-9, rand(r)); const b = rand(r); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); }
function bilinear(F, x, y) {
  const fx = x / F.cell - 0.5; const fy = y / F.cell - 0.5;
  const x0 = Math.max(0, Math.min(F.nx - 1, Math.floor(fx))); const y0 = Math.max(0, Math.min(F.ny - 1, Math.floor(fy)));
  const x1 = Math.min(F.nx - 1, x0 + 1); const y1 = Math.min(F.ny - 1, y0 + 1);
  const tx = Math.max(0, Math.min(1, fx - x0)); const ty = Math.max(0, Math.min(1, fy - y0));
  const a = F.values[x0 + F.nx * y0]; const b = F.values[x1 + F.nx * y0]; const c = F.values[x0 + F.nx * y1]; const d = F.values[x1 + F.nx * y1];
  if ([a, b, c, d].some(Number.isNaN)) return tx < 0.5 ? (ty < 0.5 ? a : c) : (ty < 0.5 ? b : d);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** The lines and samples of a survey over `box` [x0, y0, x1, y1] (metres): lines run north. */
export function surveyLayout(box, spacing, interval) {
  const [x0, y0, x1, y1] = box;
  const nl = Math.max(1, Math.floor((x1 - x0) / spacing + 1e-6)); const ns = Math.max(1, Math.floor((y1 - y0) / interval + 1e-6));
  return { xs: Array.from({ length: nl }, (_, i) => x0 + (i + 0.5) * spacing), ys: Array.from({ length: ns }, (_, j) => y0 + (j + 0.5) * interval), nl, ns };
}

/**
 * Runs a survey on the site as it is now: `spec` { kind, box (m), spacing, interval, probe, noise },
 * `seed` the noise's. Returns { kind, box, spacing, interval, nx (lines), ny (samples), values
 * (Float32Array [sample][line], NaN where nobody could read), unit } (and for the radar, its traces).
 */
export function runSurvey(G, rt, spec, seed) {
  const r = { rng: seedFrom(seed) };
  const L = surveyLayout(spec.box, spec.spacing, spec.interval);
  const out = { kind: spec.kind, box: spec.box, spacing: spec.spacing, interval: spec.interval, nx: L.nl, ny: L.ns, unit: '', values: new Float32Array(L.nl * L.ns) };
  if (spec.kind === 'mag') {
    const F = magField(G, rt);
    out.unit = 'nT';
    const sigma = spec.noise ?? 0.3;
    const heading = 0.6 + rand(r) * 0.8; const drift = (rand(r) - 0.5) * 2;
    let k = 0; const total = L.nl * L.ns;
    for (let i = 0; i < L.nl; i++) {
      const offset = gauss(r) * 0.35 + (i % 2 ? -heading : heading) / 2;
      for (let jj = 0; jj < L.ns; jj++) {
        const j = i % 2 ? L.ns - 1 - jj : jj;   // zigzag: up one line, down the next
        const val = bilinear(F, L.xs[i], L.ys[j]);
        out.values[j * L.nl + i] = Number.isNaN(val) ? NaN : val + offset + gauss(r) * sigma + drift * (k / total);
        k++;
      }
    }
  } else if (spec.kind === 'res') {
    const F = resField(G, rt, spec.probe ?? 0.5);
    out.unit = 'Ω';
    const sigma = spec.noise ?? 0.02;
    for (let i = 0; i < L.nl; i++) for (let j = 0; j < L.ns; j++) {
      const val = bilinear(F, L.xs[i], L.ys[j]);
      const spike = rand(r) < 0.006 ? (rand(r) < 0.5 ? 0.4 : 2.2) : 1;
      out.values[j * L.nl + i] = Number.isNaN(val) ? NaN : val * (1 + gauss(r) * sigma) * spike;
    }
  } else if (spec.kind === 'gpr') {
    const tr = gprTraces(G, rt, L.xs, L.ys, r);
    out.unit = 'ns';
    out.traces = tr;
    // The values: a depth slice at 0.5 m (at 0.1 m/ns), for a first look.
    const s = gprSliceOf(out, 0.5, 0.1, ['background']);
    out.values = s.values;
  }
  // Statistics, for the record (rounded, so a fingerprint is the same in every browser).
  let n = 0; let sum = 0; let sq = 0; let mn = Infinity; let mx = -Infinity;
  for (const x of out.values) if (!Number.isNaN(x)) { n++; sum += x; sq += x * x; if (x < mn) mn = x; if (x > mx) mx = x; }
  const mean = n ? sum / n : 0;
  out.stats = { n, mean: +mean.toFixed(2), sd: +(n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0).toFixed(2), min: +(n ? mn : 0).toFixed(2), max: +(n ? mx : 0).toFixed(2) };
  return out;
}

/** A time slice of a radar survey at a depth (m) read through an assumed velocity (m/ns): a grid [sample][line] of amplitude. */
export function gprSliceOf(sv, depth, velocity = 0.1, steps = []) {
  const T = sv.traces;
  const { lines, traces, nt, dt, data } = T;
  const bg = steps.includes('background') || steps.includes('destripe');
  const mean = new Float32Array(lines * nt);
  // Background removal: each line's median trace (the direct wave, the ringing) taken away.
  if (bg) { const col = new Float32Array(traces); for (let l = 0; l < lines; l++) for (let s = 0; s < nt; s++) { let n = 0; for (let j = 0; j < traces; j++) { const x = data[(l * traces + j) * nt + s]; if (!Number.isNaN(x)) col[n++] = x; } mean[l * nt + s] = n ? col.subarray(0, n).sort()[n >> 1] : 0; } }
  const t = (2 * depth) / velocity / dt + 2;
  const half = Math.max(1, (0.12 * 2) / velocity / dt);
  const s0 = Math.max(0, Math.floor(t - half)); const s1 = Math.min(nt - 1, Math.ceil(t + half));
  const values = new Float32Array(lines * traces);
  const gain = (1 + depth * 2) ** 1.6;
  for (let l = 0; l < lines; l++) for (let j = 0; j < traces; j++) {
    let a = 0; let n = 0; const base = (l * traces + j) * nt;
    if (Number.isNaN(data[base])) { values[j * lines + l] = NaN; continue; }
    for (let s = s0; s <= s1; s++) { const x = data[base + s] - (bg ? mean[l * nt + s] : 0); a += x * x; n++; }
    values[j * lines + l] = Math.sqrt(a / Math.max(1, n)) * gain * 100;
  }
  return { nx: lines, ny: traces, values };
}

/** A radargram: line `l` of a radar survey, [time sample][trace], background removed and gained. */
export function radargram(sv, l, steps = ['background']) {
  const { lines, traces, nt, dt, data } = sv.traces;
  const li = Math.max(0, Math.min(lines - 1, l));
  const out = new Float32Array(nt * traces);
  const bg = steps.includes('background') || steps.includes('destripe');
  const col = new Float32Array(traces);
  for (let s = 0; s < nt; s++) {
    let n = 0;
    if (bg) for (let j = 0; j < traces; j++) { const x = data[(li * traces + j) * nt + s]; if (!Number.isNaN(x)) col[n++] = x; }
    const m = n ? col.subarray(0, n).sort()[n >> 1] : 0;
    const gain = (1 + (s * dt) / 6) ** 1.7;
    for (let j = 0; j < traces; j++) out[s * traces + j] = (data[(li * traces + j) * nt + s] - m) * gain * 100;
  }
  return { nx: traces, ny: nt, dt, values: out, flip: false };
}

// --- Processing -------------------------------------------------------------------------------
export const STEPS = { mag: ['destripe', 'despike', 'clip', 'interpolate'], res: ['despike', 'highpass', 'clip', 'interpolate'], gpr: ['destripe', 'clip', 'interpolate'] };
export const DEFAULT_STEPS = { mag: ['destripe', 'clip', 'interpolate'], res: ['despike', 'interpolate'], gpr: ['destripe', 'interpolate'] };
const median = (a) => { const b = a.filter((x) => !Number.isNaN(x)).sort((p, q) => p - q); return b.length ? b[b.length >> 1] : NaN; };

/**
 * A survey's grid processed for display: `steps` from STEPS (destripe: zero-median traverse, or
 * background removal for the radar; despike: outliers to their neighbours' median; clip: to the
 * mean ± 3 SD; highpass: the geology's slow trend taken away; interpolate: square cells across the
 * lines). `opts`: { depth, velocity } for a radar slice. Returns { nx, ny, dx, dy, values, lo, hi }.
 */
export function processSurvey(sv, steps = [], opts = {}) {
  let nx = sv.nx; let ny = sv.ny; let dx = sv.spacing; const dy = sv.interval;
  let vals;
  if (sv.kind === 'gpr') vals = gprSliceOf(sv, opts.depth ?? 0.5, opts.velocity ?? 0.1, steps).values;
  else vals = Float32Array.from(sv.values);
  if (steps.includes('destripe') && sv.kind === 'mag') {
    for (let i = 0; i < nx; i++) { const col = []; for (let j = 0; j < ny; j++) col.push(vals[j * nx + i]); const m = median(col); for (let j = 0; j < ny; j++) vals[j * nx + i] -= m; }
  }
  if (steps.includes('despike')) {
    const src = Float32Array.from(vals);
    const all = median(Array.from(src)); const mad = median(Array.from(src, (x) => Math.abs(x - all))) || 1;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const nb = [];
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const I = i + a; const J = j + b; if (I >= 0 && J >= 0 && I < nx && J < ny) nb.push(src[J * nx + I]); }
      const m = median(nb);
      if (Math.abs(src[j * nx + i] - m) > 4 * mad) vals[j * nx + i] = m;
    }
  }
  if (steps.includes('highpass')) {
    const r = Math.max(1, Math.round(1.5 / Math.max(dx, dy)));
    const src = Float32Array.from(vals);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let s = 0; let n = 0;
      for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const I = i + a; const J = j + b; if (I < 0 || J < 0 || I >= nx || J >= ny) continue; const x = src[J * nx + I]; if (!Number.isNaN(x)) { s += x; n++; } }
      if (n) vals[j * nx + i] = src[j * nx + i] - s / n + (sv.stats?.mean ?? 0);
    }
  }
  let n = 0; let sum = 0; let sq = 0;
  for (const x of vals) if (!Number.isNaN(x)) { n++; sum += x; sq += x * x; }
  const mean = n ? sum / n : 0; const sd = n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 1;
  if (steps.includes('clip')) {
    const k = sv.kind === 'mag' ? 3 : 3;
    for (let i = 0; i < vals.length; i++) if (!Number.isNaN(vals[i])) vals[i] = Math.max(mean - k * sd, Math.min(mean + k * sd, vals[i]));
  }
  if (steps.includes('interpolate') && dx > dy * 1.01) {
    const f = Math.round(dx / dy);
    const nx2 = nx * f;
    const out = new Float32Array(nx2 * ny);
    for (let j = 0; j < ny; j++) for (let i2 = 0; i2 < nx2; i2++) {
      const x = (i2 + 0.5) / f - 0.5;
      const a = Math.max(0, Math.min(nx - 1, Math.floor(x))); const b = Math.min(nx - 1, a + 1); const t = Math.max(0, Math.min(1, x - a));
      const va = vals[j * nx + a]; const vb = vals[j * nx + b];
      out[j * nx2 + i2] = Number.isNaN(va) ? vb : Number.isNaN(vb) ? va : va * (1 - t) + vb * t;
    }
    vals = out; nx = nx2; dx /= f;
  }
  // The display range: symmetric about the median for the gradiometer, percentiles otherwise.
  const sorted = Array.from(vals).filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
  const q = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
  let lo; let hi;
  if (sv.kind === 'mag') { const m = q(0.5); const s = Math.max(0.5, Math.min(sd, (q(0.9) - q(0.1)) / 1.2)); lo = m - 2.5 * s; hi = m + 2.5 * s; } else { lo = q(0.02); hi = q(0.98); if (hi <= lo) hi = lo + 1; }
  return { nx, ny, dx, dy, box: sv.box, values: vals, lo, hi, mean, sd, kind: sv.kind };
}

// --- Images -----------------------------------------------------------------------------------
const HEAT = [[0, [40, 60, 160]], [0.35, [60, 150, 200]], [0.5, [240, 240, 210]], [0.7, [250, 190, 60]], [1, [200, 30, 30]]];
/** RGBA pixels of a grid (row 0 the northernmost): greyscale (high dark, as the field draws it) or a heat map; NaN transparent. */
export function gridImage(p, palette = 'grey', range = null) {
  const flip = p.flip !== false;   // maps: north up; a radargram: time 0 on top
  const lo = range ? range[0] : p.lo; const hi = range ? range[1] : p.hi;
  const w = p.nx; const hgt = p.ny;
  const rgba = new Uint8ClampedArray(w * hgt * 4);
  for (let j = 0; j < hgt; j++) for (let i = 0; i < w; i++) {
    const v = p.values[j * w + i];
    const o = ((flip ? hgt - 1 - j : j) * w + i) * 4;
    if (Number.isNaN(v)) { rgba[o + 3] = 0; continue; }
    const t = Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1)));
    if (palette === 'heat') {
      let k = 0; while (k < HEAT.length - 2 && t > HEAT[k + 1][0]) k++;
      const [ta, ca] = HEAT[k]; const [tb, cb] = HEAT[k + 1]; const s = (t - ta) / (tb - ta);
      rgba[o] = ca[0] + (cb[0] - ca[0]) * s; rgba[o + 1] = ca[1] + (cb[1] - ca[1]) * s; rgba[o + 2] = ca[2] + (cb[2] - ca[2]) * s;
    } else if (palette === 'radar') {
      const g = 255 * t; rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g;
    } else { const g = 255 * (1 - t); rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; }
    rgba[o + 3] = 255;
  }
  return { w, h: hgt, rgba };
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(bytes, c = 0xffffffff) { for (const x of bytes) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return c; }
/** A PNG of RGBA pixels (uncompressed deflate blocks: no zlib needed, still a valid PNG). */
export function png(w, h, rgba) {
  const raw = new Uint8Array(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); }
  const blocks = []; let a = 1; let b = 0;
  for (const x of raw) { a = (a + x) % 65521; b = (b + a) % 65521; }
  for (let i = 0; i < raw.length || i === 0; i += 65535) {
    const chunk = raw.subarray(i, Math.min(raw.length, i + 65535));
    const last = i + 65535 >= raw.length ? 1 : 0;
    blocks.push(Uint8Array.of(last, chunk.length & 255, chunk.length >> 8, ~chunk.length & 255, (~chunk.length >> 8) & 255), chunk);
    if (!raw.length) break;
  }
  const zlen = 2 + blocks.reduce((s, x) => s + x.length, 0) + 4;
  const z = new Uint8Array(zlen); z[0] = 0x78; z[1] = 0x01; let o = 2;
  for (const x of blocks) { z.set(x, o); o += x.length; }
  const ad = ((b << 16) | a) >>> 0; z[o++] = ad >>> 24; z[o++] = (ad >>> 16) & 255; z[o++] = (ad >>> 8) & 255; z[o++] = ad & 255;
  const u32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (type, data) => { const t = Uint8Array.from(type, (ch) => ch.charCodeAt(0)); const c = (crc32(data, crc32(t)) ^ 0xffffffff) >>> 0; return [...u32(data.length), ...t, ...data, ...u32(c)]; };
  const ihdr = Uint8Array.from([...u32(w), ...u32(h), 8, 6, 0, 0, 0]);
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), Uint8Array.from(chunk('IHDR', ihdr)), Uint8Array.from(chunk('IDAT', z)), Uint8Array.from(chunk('IEND', new Uint8Array(0)))];
  const out = new Uint8Array(parts.reduce((s, x) => s + x.length, 0)); o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return s;
}

/**
 * Georeferencing of a site (as the plans' GeoJSON does it): metres from the south-west corner to
 * longitude and latitude around the place's location, or the local grid in metres when it has none.
 */
export function georef(S, site) {
  const v = S.voxel; const W = S.nx * v; const H = S.ny * v;
  const geo = site?.lat !== null && site?.lat !== undefined && site?.lon !== null && site?.lon !== undefined;
  const lat0 = geo ? site.lat : 0; const lon0 = geo ? site.lon : 0;
  const mLat = 111320; const mLon = 111320 * Math.cos((lat0 * Math.PI) / 180) || 1;
  return {
    geo, mLat, mLon,
    pt: ([x, y]) => (geo ? [+(lon0 + (x - W / 2) / mLon).toFixed(8), +(lat0 + (y - H / 2) / mLat).toFixed(8)] : [+x.toFixed(2), +y.toFixed(2)]),
  };
}
/** A world file (.pgw) for an image of `w` columns over the box [x0, y0, x1, y1] metres: the upper-left pixel's centre and pixel sizes. */
export function worldFile(S, site, box, w, h) {
  const g = georef(S, site);
  const px = (box[2] - box[0]) / w; const py = (box[3] - box[1]) / h;
  const [ulx, uly] = g.pt([box[0] + px / 2, box[3] - py / 2]);
  const sx = g.geo ? px / g.mLon : px; const sy = g.geo ? py / g.mLat : py;
  return `${sx.toFixed(10)}\n0\n0\n${(-sy).toFixed(10)}\n${ulx}\n${uly}\n`;
}

// --- The metal detector and the auger ------------------------------------------------------------
/** Metal finds a detector swept over `box` (voxels) would signal: depth within reach of their size. */
export function detectMetal(G, rt, box, taken = new Set()) {
  const S = rt.S; const v = S.voxel; const surf = surfaces(rt);
  const [x0, y0, x1, y1] = box;
  const out = [];
  S.finds.forEach((f, fi) => {
    const def = G.finds[f.type];
    if (!def?.metal || f.human || taken.has(fi + 1)) return;
    if (f.x < x0 || f.x > x1 || f.y < y0 || f.y > y1) return;
    const i = f.x + S.nx * (f.y + S.ny * f.z);
    if (rt.dug[i]) return;
    const d = (surf[f.x + S.nx * f.y] - f.z - 0.5) * v;
    const reach = def.size === 'large' ? 0.4 : def.size === 'tiny' ? 0.1 : 0.25;
    if (d > reach) return;
    out.push({ find: fi + 1, x: f.x, y: f.y, depth: +Math.max(0, d).toFixed(2), strength: +(1 - Math.max(0, d) / reach).toFixed(2), tone: def.metal === 'ferrous' ? 'iron' : 'non-ferrous' });
  });
  return out;
}

/**
 * A column's sequence as an auger or a core brings it up, from the surface down to `depth` metres
 * (or refusal on stone): { cells (voxel indices taken), log: [{ top, bottom (m below the surface),
 * soil, unit, colour, texture, compaction, inclusions, finds }], refusal }. The hand auger brings
 * it up in bites of 0.2 m (its boundaries to the nearest bite); the core intact.
 */
export function coreColumn(G, rt, x, y, kind = 'auger', depth = 2) {
  const S = rt.S; const v = S.voxel; const nxy = S.nx * S.ny; const c = x + S.nx * y;
  const surf = surfaces(rt);
  const cells = []; const rows = [];
  let refusal = false;
  const incl = Object.keys(G.inclusions);
  for (let z = surf[c] - 1, k = 0; z >= 0 && k * v < depth - 1e-9; z--, k++) {
    const i = c + nxy * z;
    const u = rt.dug[i] ? 0 : S.unit[i];
    if (!u) continue;
    const unit = S.units[u]; const soil = G.soils[unit.soil];
    if (unit.human) { refusal = 'bone'; break; }
    if (soil && (soil.material === 'stone' || soil.texture === 'masonry' || soil.material === 'brick')) { refusal = 'stone'; break; }
    cells.push(i);
    const fi = S.findAt.get(i);
    rows.push({ d: k * v, u, soil: unit.soil, incl: S.incl[i] ? incl[S.incl[i] - 1] : null, find: fi !== undefined ? G.finds[S.finds[fi].type]?.category || null : null });
  }
  const bite = kind === 'core' ? v : Math.max(v, 0.2);
  const log = [];
  for (const r of rows) {
    const top = kind === 'core' ? r.d : Math.floor(r.d / bite + 1e-9) * bite;
    const last = log[log.length - 1];
    if (last && last.unit === r.u) { last.bottom = +(r.d + v).toFixed(3); if (r.incl && !last.inclusions.includes(r.incl)) last.inclusions.push(r.incl); if (r.find) last.finds.push(r.find); continue; }
    const soil = G.soils[r.soil];
    if (last && kind !== 'core') last.bottom = +Math.max(last.top + v, top).toFixed(3);
    log.push({ top: +(kind === 'core' ? r.d : Math.max(last ? last.bottom : 0, top)).toFixed(3), bottom: +(r.d + v).toFixed(3), unit: r.u, soil: r.soil, colour: soil ? `${soil.colour.hue} ${soil.colour.value}/${soil.colour.chroma}` : '', texture: soil?.texture || '', compaction: soil?.compaction || '', inclusions: r.incl ? [r.incl] : [], finds: r.find ? [r.find] : [] });
  }
  return { cells, log, refusal, depth: +(rows.length * v).toFixed(3) };
}
