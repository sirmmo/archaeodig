// Drawings, as SVG text (for the page and for export) and GeoJSON: the plan of each US (its extent
// as dug, outlined), the sections (a trench wall as it stands, its units coloured as they look and
// their boundaries drawn), and the Harris matrix.
import { runtime, trueUnitOf, solidAt, coords } from './engine.js';
import { layout, reduction, graph } from './matrix.js';

const hex = (rgb) => `#${rgb.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('')}`;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Outline rings of a set of grid cells (indices x + nx*y), as lists of [x, y] corners. */
export function outline(cells, nx) {
  const set = new Set(cells);
  const next = new Map();
  const key = (x, y) => `${x},${y}`;
  const add = (a, b) => { const k = key(...a); if (!next.has(k)) next.set(k, []); next.get(k).push(b); };
  for (const c of set) {
    const x = c % nx; const y = Math.floor(c / nx);
    // Edges with the cell on their left, going counter-clockwise around it (y up).
    if (!set.has(c - nx) || y === 0) add([x, y], [x + 1, y]);
    if (!set.has(c + 1) || x === nx - 1) add([x + 1, y], [x + 1, y + 1]);
    if (!set.has(c + nx)) add([x + 1, y + 1], [x, y + 1]);
    if (!set.has(c - 1) || x === 0) add([x, y + 1], [x, y]);
  }
  const rings = [];
  for (;;) {
    const startKey = [...next.keys()].find((k) => next.get(k).length);
    if (!startKey) break;
    const ring = [];
    let cur = startKey.split(',').map(Number);
    for (let guard = 0; guard < 100000; guard++) {
      ring.push(cur);
      const list = next.get(key(...cur));
      if (!list || !list.length) break;
      const nxt = list.shift();
      cur = nxt;
      if (key(...cur) === startKey) break;
    }
    // Drop corners on straight runs.
    const simple = ring.filter((p, i) => {
      const a = ring[(i - 1 + ring.length) % ring.length]; const b = ring[(i + 1) % ring.length];
      return (b[0] - p[0]) * (p[1] - a[1]) - (b[1] - p[1]) * (p[0] - a[0]) !== 0;
    });
    rings.push(simple.length >= 3 ? simple : ring);
  }
  return rings;
}
const area = (ring) => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
function inside(pt, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Rings grouped into polygons: [outer, ...holes]. */
export function polygons(rings) {
  const outers = rings.filter((r) => area(r) > 0).map((r) => [r]);
  for (const h of rings.filter((r) => area(r) < 0)) {
    const o = outers.find((p) => inside([h[0][0] + 0.01, h[0][1] + 0.01], p[0]));
    if (o) o.push(h);
  }
  return outers;
}

/** The cells each recorded US covers (dug into it), or each true unit (truth). */
function footprints(G, st, truth) {
  const rt = runtime(G, st);
  const S = rt.S;
  const per = new Map();
  const n2 = S.nx * S.ny;
  const each = truth ? { length: S.unit.length, at: (j) => j } : { length: rt.dugList.length, at: (j) => rt.dugList[j] };
  for (let j = 0; j < each.length; j++) {
    const i = each.at(j);
    const k = truth ? S.unit[i] : rt.attr[i];
    if (!k) continue;
    const c = i % n2;
    if (!per.has(k)) per.set(k, new Set());
    per.get(k).add(c);
  }
  return per;
}

/** The plans as GeoJSON: one feature per US (its extent as dug), georeferenced around the site when its place is known. */
export function plansGeojson(G, st, rec, opts = {}) {
  const rt = runtime(G, st);
  const S = rt.S;
  const v = S.voxel;
  const lat0 = rec.site.lat ?? 0; const lon0 = rec.site.lon ?? 0;
  const geo = rec.site.lat !== null && rec.site.lon !== null;
  const mPerDegLat = 111320; const mPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180) || 1;
  const pt = ([x, y]) => (geo ? [+(lon0 + (x * v - S.nx * v / 2) / mPerDegLon).toFixed(8), +(lat0 + (y * v - S.ny * v / 2) / mPerDegLat).toFixed(8)] : [+(x * v).toFixed(2), +(y * v).toFixed(2)]);
  const per = footprints(G, st, !!opts.truth);
  const features = [];
  for (const [k, cells] of [...per].sort((a, b) => a[0] - b[0])) {
    const ctx = rec.contexts.find((c) => c.n === k);
    if (!ctx && !opts.truth) continue;
    const polys = polygons(outline([...cells], S.nx)).map((p) => p.map((ring) => { const r = ring.map(pt); r.push(r[0]); return r; }));
    if (!polys.length) continue;
    features.push({
      type: 'Feature', id: `US${k}`,
      properties: { us: String(k), trench: ctx?.trench || '', kind: ctx?.kind || '', interpretation: ctx?.interpText || '', colour: ctx?.colour || '', phase: ctx?.phase || '', top_m: ctx?.top ?? null, bottom_m: ctx?.bottom ?? null, area_m2: +(cells.size * v * v).toFixed(2) },
      geometry: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys },
    });
  }
  return {
    type: 'FeatureCollection', name: `${rec.site.name} — ${opts.truth ? 'ground truth' : 'plans'}`,
    ...(geo ? {} : { crs_note: 'Local site grid in metres (no location known): x east, y north from the south-west corner.' }),
    note: 'ArchaeoDig: a fictional reconstruction; the georeferencing only places the game site at the location of its inspiration.',
    features,
  };
}

/** A composite plan as SVG: every US's outline, filled with its soil colour, labelled. */
export function planSvg(G, st, rec, opts = {}) {
  const rt = runtime(G, st);
  const S = rt.S;
  const px = pxOf(S, opts);
  const W = S.nx * px; const H = S.ny * px;
  const per = footprints(G, st, !!opts.truth);
  const parts = [];
  // Highest first, so what lies deeper (pits, walls, the features) is drawn over the layers above it.
  const ctxOf = (k) => rec.contexts.find((c) => c.n === k);
  const order = [...per].filter(([k]) => ctxOf(k)).sort((a, b) => (ctxOf(b[0]).top ?? 0) - (ctxOf(a[0]).top ?? 0) || a[0] - b[0]);
  const area = (S.nx * S.ny);
  for (const [k, cells] of order) {
    const ctx = ctxOf(k);
    const t = opts.truth ? k : ctx.truth;
    const unit = S.units[t];
    const soil = unit && G.soils[unit.soil];
    const fill = soil ? hex(soil.rgb) : '#bbb';
    const polys = polygons(outline([...cells], S.nx));
    for (const p of polys) {
      const d = p.map((ring) => `M${ring.map(([x, y]) => `${x * px},${H - y * px}`).join('L')}Z`).join('');
      const wide = cells.size > area * 0.25;
      parts.push(`<path d="${d}" fill="${fill}" fill-opacity="${wide ? 0.18 : 0.6}" fill-rule="evenodd" stroke="#2a2018" stroke-width="${wide ? 0.8 : 1.5}"${wide ? ' stroke-dasharray="3 2"' : ''}/>`);
    }
    if (cells.size * S.voxel ** 2 < 0.375) continue;   // too small to letter (under 0.4 m²)
    let sx = 0; let sy = 0;
    for (const c of cells) { sx += c % S.nx; sy += Math.floor(c / S.nx); }
    parts.push(`<text x="${(((sx / cells.size) + 0.5) * px).toFixed(1)}" y="${(H - ((sy / cells.size) + 0.5) * px).toFixed(1)}" font-size="${Math.max(10, Math.min(16, px))}" text-anchor="middle" dominant-baseline="middle" font-family="Courier Prime, monospace" fill="#1d150f" stroke="#fffaf0" stroke-width="3" paint-order="stroke">${esc(k)}</text>`);
  }
  for (const tr of st.trenches) {
    const [x0, y0, x1, y1] = tr.box;
    parts.push(`<rect x="${x0 * px}" y="${H - (y1 + 1) * px}" width="${(x1 - x0 + 1) * px}" height="${(y1 - y0 + 1) * px}" fill="none" stroke="#7a1f1f" stroke-dasharray="6 4" stroke-width="1.5"/>`);
  }
  const grid = [];
  const step = Math.round(1 / S.voxel);
  for (let x = 0; x <= S.nx; x += step) grid.push(`<line x1="${x * px}" y1="0" x2="${x * px}" y2="${H}"/>`);
  for (let y = 0; y <= S.ny; y += step) grid.push(`<line x1="0" y1="${H - y * px}" x2="${W}" y2="${H - y * px}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-30 -30 ${W + 60} ${H + 75}" width="${W + 60}" height="${H + 75}" font-family="Courier Prime, monospace">
<rect x="-30" y="-30" width="${W + 60}" height="${H + 75}" fill="#fbf6ea"/>
<g stroke="#d9cdb4" stroke-width="0.6">${grid.join('')}</g>
${parts.join('\n')}
<g font-size="12" fill="#3a2a1a"><text x="0" y="${H + 20}">${esc(rec.site.name)} — ${opts.truth ? 'ground truth' : 'pianta composita / composite plan'}</text><text x="0" y="${H + 35}">1 m · N ↑</text></g>
</svg>`;
}

/**
 * A section: the face of the ground along a line (axis 'x' at y = at, or 'y' at x = at), as it
 * stands now (what a trench wall shows) or all of it (truth). Units in their colours, boundaries
 * drawn, each unit labelled with the US that records it (or ? when nobody has).
 */
export function sectionSvg(G, st, rec, opts = {}) {
  const rt = runtime(G, st);
  const S = rt.S;
  const axis = opts.axis || 'x';
  const len = axis === 'x' ? S.nx : S.ny;
  const across = axis === 'x' ? S.ny : S.nx;
  let at = Math.max(0, Math.min(across - 1, opts.at ?? Math.floor(across / 2)));
  if (opts.at === undefined && !opts.truth) at = bestSection(G, st, axis);
  const px = pxOf(S, opts);
  const truth = !!opts.truth;
  const idx = (u, z) => (axis === 'x' ? u + S.nx * (at + S.ny * z) : at + S.nx * (u + S.ny * z));
  const usOf = new Map();
  for (const c of rec.contexts) { if (!usOf.has(c.truth)) usOf.set(c.truth, []); usOf.get(c.truth).push(c.id); }
  let zTop = 0;
  for (let u = 0; u < len; u++) for (let z = S.nz - 1; z >= 0; z--) if (S.unit[idx(u, z)]) { zTop = Math.max(zTop, z); break; }
  const W = len * px; const H = (zTop + 2) * px;
  const cell = (u, z) => { const i = idx(u, z); return !S.unit[i] ? 0 : truth || !rt.dug[i] ? S.unit[i] : 0; };
  // What is seen: in a live section, only voxels standing next to dug space or open air.
  const seen = (u, z) => {
    if (truth) return true;
    const i = idx(u, z);
    if (!solidAt(rt, i)) return false;
    const off = axis === 'x' ? [1, -1].map((d) => (at + d >= 0 && at + d < S.ny ? u + S.nx * (at + d + S.ny * z) : -1)) : [1, -1].map((d) => (at + d >= 0 && at + d < S.nx ? at + d + S.nx * (u + S.ny * z) : -1));
    const up = z + 1 < S.nz ? idx(u, z + 1) : -1;
    return off.some((j) => j >= 0 && !solidAt(rt, j)) || up < 0 || !solidAt(rt, up) || (u > 0 && !solidAt(rt, idx(u - 1, z))) || (u < len - 1 && !solidAt(rt, idx(u + 1, z)));
  };
  // Each unit's seen cells merged into polygons: one path a unit, its outline drawn (the
  // boundaries between units, and the section's edge), rather than a square a voxel.
  const per = new Map(); const labels = new Map();
  for (let u = 0; u < len; u++) {
    for (let z = 0; z <= zTop; z++) {
      const k = cell(u, z);
      if (!k || !seen(u, z)) continue;
      if (!per.has(k)) per.set(k, []);
      per.get(k).push(u + len * z);
      const l = labels.get(k) || { su: 0, sz: 0, n: 0 };
      l.su += u; l.sz += z; l.n++;
      labels.set(k, l);
    }
  }
  const paths = []; const edgeD = [];
  const fmt = (v) => +v.toFixed(1);
  for (const [k, cells] of [...per].sort((a, b) => a[0] - b[0])) {
    const soil = G.soils[S.units[k].soil];
    const fill = soil ? hex(soil.rgb) : '#b3b3b3';
    const d = polygons(outline(cells, len)).map((p) => p.map((ring) => `M${ring.map(([x, y]) => `${fmt(x * px)},${fmt(H - y * px)}`).join('L')}Z`).join('')).join('');
    if (d) { paths.push(`<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`); edgeD.push(d); }
  }
  const edges = edgeD.join('');
  const text = [];
  for (const [k, l] of labels) {
    if (l.n * S.voxel ** 2 < 0.125) continue;
    const name = truth ? String(k) : (usOf.get(k) || ['?']).join('=');
    text.push(`<text x="${fmt((l.su / l.n + 0.5) * px)}" y="${fmt(H - (l.sz / l.n + 0.5) * px)}" font-size="${Math.max(9, px * 0.9)}" text-anchor="middle" dominant-baseline="middle" fill="#14100c" stroke="#fffaf0" stroke-width="2.5" paint-order="stroke">${esc(name)}</text>`);
  }
  const v = S.voxel;
  const scale = [];
  for (let m = 0; m * (1 / v) <= len; m++) scale.push(`<line x1="${m * (1 / v) * px}" y1="${H + 4}" x2="${m * (1 / v) * px}" y2="${H + 10}"/><text x="${m * (1 / v) * px}" y="${H + 22}" text-anchor="middle">${m}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -24 ${W + 40} ${H + 60}" width="${W + 40}" height="${H + 60}" font-family="Courier Prime, monospace">
<rect x="-20" y="-24" width="${W + 40}" height="${H + 60}" fill="#fbf6ea"/>
${paths.join('\n')}
<path d="${edges}" stroke="#1d150f" stroke-width="1.4" stroke-linejoin="round" fill="none"/>
${text.join('\n')}
<g stroke="#3a2a1a" fill="#3a2a1a" font-size="11">${scale.join('')}</g>
<text x="0" y="-8" font-size="12" fill="#3a2a1a">${esc(rec.site.name)} — ${truth ? 'ground truth' : 'sezione / section'} ${axis === 'x' ? 'W–E' : 'S–N'} @ ${(at * v).toFixed(2)} m</text>
</svg>`;
}

/** Pixels a voxel: `px`, or `pxm` pixels a metre (48 by default: 12 a voxel of 25 cm). */
function pxOf(S, opts) {
  return opts.px || (opts.pxm || 48) * S.voxel;
}

/** The section line with the most trench wall to see: the line beside the most dug voxels. */
export function bestSection(G, st, axis = 'x') {
  const rt = runtime(G, st);
  const S = rt.S;
  const across = axis === 'x' ? S.ny : S.nx;
  const len = axis === 'x' ? S.nx : S.ny;
  // For each line, the solid voxels standing beside a dug one (on the line before it).
  const n = new Int32Array(across);
  for (const j of rt.dugList) {
    const x = j % S.nx; const y = Math.floor(j / S.nx) % S.ny; const z = Math.floor(j / (S.nx * S.ny));
    const a = (axis === 'x' ? y : x) + 1;
    if (a < 1 || a >= across - 1) continue;
    const i = axis === 'x' ? x + S.nx * (a + S.ny * z) : a + S.nx * (y + S.ny * z);
    if (solidAt(rt, i)) n[a]++;
  }
  let best = -1; let at = Math.floor(across / 2);
  for (let a = 1; a < across - 1; a++) if (n[a] > best) { best = n[a]; at = a; }
  void len;
  return at;
}

/** The Harris matrix of a record as SVG: transitive reduction, rows from the top. Optional `judged` colours edges right/wrong. */
export function matrixSvg(rec, opts = {}) {
  const nodes = rec.contexts.map((c) => c.n);
  const edges = rec.statements.map((s) => ({ a: Number(s.later), b: Number(s.earlier), rel: s.rel }));
  const g = graph(nodes, edges);
  const red = reduction(g.succ);
  const { rows } = layout(red);
  const bw = 64; const bh = 30; const gx = 22; const gy = 46;
  const maxw = Math.max(1, ...rows.map((r) => r.length));
  const W = maxw * (bw + gx) + gx; const H = rows.length * (bh + gy) + gy;
  const pos = new Map();
  rows.forEach((r, i) => r.forEach((n, j) => pos.set(n, [gx + j * (bw + gx) + ((maxw - r.length) * (bw + gx)) / 2, gy / 2 + i * (bh + gy)])));
  const kinds = new Map(rec.contexts.map((c) => [c.n, c.kind]));
  const sameOf = new Map();
  for (const n of nodes) { const r = g.rep(n); if (r !== n) { if (!sameOf.has(r)) sameOf.set(r, []); sameOf.get(r).push(n); } }
  const wrong = new Set((opts.judged || []).filter((e) => e.ok === false).map((e) => `${e.a}>${e.b}`));
  const out = [];
  for (const [a, bs] of red) for (const b of bs) {
    const [x1, y1] = pos.get(a); const [x2, y2] = pos.get(b);
    const ym = y2 - gy / 2;
    const bad = wrong.has(`${a}>${b}`);
    out.push(`<path d="M${x1 + bw / 2},${y1 + bh}V${ym}H${x2 + bw / 2}V${y2}" fill="none" stroke="${bad ? '#b3261e' : '#3a2a1a'}" stroke-width="${bad ? 2.2 : 1.4}"/>`);
  }
  for (const [n, [x, y]] of pos) {
    const k = kinds.get(n);
    const neg = k === 'cut' || k === 'interface';
    const label = [n, ...(sameOf.get(n) || [])].join('=');
    out.push(`<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="${neg ? 14 : 2}" fill="${neg ? '#efe6d2' : k === 'structure' ? '#e7dccb' : '#fffaf0'}" stroke="#3a2a1a" stroke-width="1.4"${neg ? ' stroke-dasharray="4 2"' : ''}/>`);
    out.push(`<text x="${x + bw / 2}" y="${y + bh / 2 + 1}" text-anchor="middle" dominant-baseline="middle" font-size="13">${esc(label)}</text>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Courier Prime, monospace"><rect width="${W}" height="${H}" fill="#fbf6ea"/>${out.join('')}</svg>`;
}

export { hex as rgbHex };
void trueUnitOf; void coords;
