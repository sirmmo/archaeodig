// The excavation: a dig is a site (made from its seed by src/formation.js, never saved) and the
// commands of the people digging it, in order. The state is plain JSON: the record (the US
// numbers opened, their sheets, the find register, the matrix edges, the phases, the samples, the
// narrative), the buckets of soil not yet sieved, the trenches, the players and their tallies, and
// the generator; the voxels dug are kept beside it (rtOf), rebuilt by replaying the commands.
//
// Commands, each { t, ... } made by a player (`by`, an index into st.players):
//   trench {slot}              take a trench (in a shared dig; alone, the whole site is yours)
//   dig {tool, x, y, z, us}    dig with a tool at a voxel; `us` the context (the US the soil goes
//                              into; 'new' opens one at that voxel); without recording, the soil
//                              is bagged by what it really is
//   lift {find}                record a find seen in place (its coordinates) and lift it
//   sieve {us}                 sieve a context's bucket: small finds, with their context only
//   us {x, y, z} / us {neg}    open a US at a voxel, or the cut/interface of a recorded US
//   active {us}                the context your digging goes into
//   sheet {us, fields}         fill in the recording sheet (scheda US)
//   rel {a, rel, b} / unrel    a relation of the matrix, or take one back
//   phase {id, name, us, from, to} / unphase {id}
//   sample {us, kind}          radiocarbon, soil, bone: a result comes back
//   photo {us}                 a photograph of a US (and of a burial, before it is lifted)
//   note {text}                the site narrative, a line at a time
//   end {}                     close the season: scores, the paper
//   survey, process, mark, unmark, detect, auger   geophysics and coring (src/fieldwork.js)
//   operate, drive, strip, heap                     machines (src/machines.js)
//
// Each command's result is deterministic from the state, so a dig replays to the same
// fingerprint and every browser of a shared dig, applying the same commands in the same order,
// agrees.
import { seedFrom, rand } from './rng.js';
import { generateSite, GRID } from './formation.js';
import { fingerprint as fp } from './fingerprint.js';
import { normalise } from './matrix.js';
import { radiocarbon } from './dating.js';
import { parseColour, formatColour } from './colour.js';
import { surveyCommands, funded, seasonOver, labour } from './fieldwork.js';
import { machineCommands, inSwing } from './machines.js';
import { grantOf } from './missions.js';

export const SHEET_FIELDS = ['kind', 'colour', 'texture', 'compaction', 'inclusions', 'interp', 'description'];
export const RELS = ['above', 'below', 'cuts', 'cut_by', 'fills', 'filled_by', 'abuts', 'abutted_by', 'same'];

const RT = new WeakMap();

/** Toggles from a preset and overrides, with each toggle's needs met (off when a need is off). */
export function resolveToggles(G, preset, overrides = {}) {
  const out = {};
  for (const t of Object.values(G.toggles)) out[t.id] = t.default;
  if (preset && G.presets[preset]) Object.assign(out, G.presets[preset].toggles);
  for (const [k, v] of Object.entries(overrides || {})) if (k in out) out[k] = !!v;
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of Object.values(G.toggles)) if (out[t.id] && t.needs.some((n) => !out[n])) { out[t.id] = false; changed = true; }
  }
  return out;
}

/** Trench slots of a shared site: squares of `size` metres with baulks (testimoni) of `baulk` metres between. */
export function slots(S, sizeM = 4, baulkM = 0.5) {
  const out = [];
  const size = Math.max(2, Math.round(sizeM / S.voxel)); const baulk = Math.max(1, Math.round(baulkM / S.voxel));
  const n = (len) => Math.max(1, Math.floor((len - baulk) / (size + baulk)));
  const kx = n(S.nx); const ky = n(S.ny);
  const ox = Math.floor((S.nx - (kx * (size + baulk) - baulk)) / 2);
  const oy = Math.floor((S.ny - (ky * (size + baulk) - baulk)) / 2);
  for (let j = 0; j < ky; j++) for (let i = 0; i < kx; i++) {
    const x0 = ox + i * (size + baulk); const y0 = oy + j * (size + baulk);
    out.push({ slot: out.length, box: [x0, y0, Math.min(S.nx - 1, x0 + size - 1), Math.min(S.ny - 1, y0 + size - 1)] });
  }
  return out;
}

export function createDig(G, opts = {}) {
  const place = opts.place ? G.places[opts.place] : null;
  if (opts.place && !place) throw new Error(`no place ${opts.place}`);
  const site = opts.site || place?.site;
  if (!G.sites[site]) throw new Error(`no site ${site}`);
  const toggles = resolveToggles(G, opts.preset, opts.toggles);
  // A dig of an older room or save (version 2) knows nothing of surveys, machines and missions.
  const legacy = (opts.v ?? SAVE_VERSION) < 3;
  if (legacy) for (const k of V3_TOGGLES) delete toggles[k];
  // A mission: its grant's toolkit and season (the tier's unfunded features off).
  const mission = !legacy && opts.mission && G.missions?.[opts.mission] ? opts.mission : null;
  const grant = mission ? grantOf(G, mission) : null;
  if (grant && toggles.funding_limits !== false) for (const k of grant.off) if (k in toggles) toggles[k] = false;
  // The grid: the game's voxel, or the one a save was made on.
  const voxel = Number(opts.voxel ?? G.game.voxel);
  if (!(voxel > 0)) throw new Error(`bad voxel ${opts.voxel}`);
  const players = (opts.players || [{ name: 'Archeologo' }]).map((p, i) => ({
    i, name: String(p.name || `#${i + 1}`).slice(0, 24), color: p.color || '', peer: p.peer ?? null, active: null,
    dug: 0, mixed: 0, seq: 0, lifted: 0, sieved: 0, damaged: 0, destroyed: 0, minutes: 0, actions: 0,
  }));
  const st = {
    v: legacy ? 2 : SAVE_VERSION, game: G.game.id, site, place: opts.place || null, seed: String(opts.seed ?? 'strata'), preset: opts.preset || null, voxel, grid: GRID,
    toggles, size: opts.size || null, shared: !!opts.shared, meta: opts.meta || null,
    rng: seedFrom(`dig|${opts.seed}`), players, cmds: [], minutes: 0, ended: false,
    trenches: [], us: [], finds: [], exposed: [], buckets: {}, edges: [], phases: [], samples: [], photos: [], notes: [], burials: [],
    counters: { us: 0, find: 0, sample: 0 },
  };
  if (mission) { st.mission = mission; st.grant = grant; }
  const rt = runtime(G, st);
  // Alone, the whole site but a margin of half a metre is your trench.
  const m = Math.max(1, Math.round(0.5 / voxel));
  if (!st.shared) st.trenches.push({ slot: 0, by: 0, box: [m, m, rt.S.nx - 1 - m, rt.S.ny - 1 - m] });
  return st;
}

/** The site and the voxels dug, made again when missing (after a load). */
export function runtime(G, st) {
  let rt = RT.get(st);
  if (rt) return rt;
  const T = st.toggles;
  const S = generateSite(G, st.site, st.seed, {
    human: T.human_remains !== false, size: st.size || undefined, voxel: st.voxel ?? G.game.voxel,
    residual: T.residuality === false ? 0 : undefined, intrusive: 'intrusions' in T && !T.intrusions ? 0 : undefined,
  });
  const n = S.nx * S.ny * S.nz;
  // dug: a byte a voxel; dugList: the voxels dug, in order (what the record and the score walk,
  // rather than every voxel of the site).
  // ver: a count of the changes to the voxels (what the geophysics' caches follow); machined and
  // cored: the voxels the machines and the augers took; hand: the columns dug by hand (trenches);
  // spoil: the columns under a spoil heap; surveys: each survey's data (made again on a replay).
  rt = { S, dug: new Uint8Array(n), dugList: [], attr: new Uint16Array(n), later: truthLater(S), ver: 0, machined: [], cored: [], hand: new Uint8Array(S.nx * S.ny), spoil: null, surveys: new Map() };
  RT.set(st, rt);
  return rt;
}

/** Map(unit -> Set of all earlier units) of the true matrix. */
function truthLater(S) {
  const succ = new Map();
  for (const u of S.units.slice(1)) succ.set(u.id, new Set());
  for (const e of S.relations) if (e.rel !== 'same') succ.get(e.a).add(e.b);
  const memo = new Map();
  const down = (n) => {
    if (memo.has(n)) return memo.get(n);
    const s = new Set();
    memo.set(n, s);
    for (const m of succ.get(n) || []) { s.add(m); for (const k of down(m)) s.add(k); }
    return s;
  };
  for (const n of succ.keys()) down(n);
  return memo;
}

const err = (msg, extra = {}) => ({ ok: false, msg, ...extra });

/** A tool's footprint in voxels of a grid: [east, north, down], from its size in metres. */
export function footprint(tool, voxel) {
  return tool.size.map((m) => Math.max(1, Math.round(m / voxel)));
}

/** Applies one command made by player `by`. Returns { ok, ... } (and logs it when it changed the dig). */
export function act(G, st, c, by = 0) {
  if (st.ended && c.t !== 'note') return err('ended');
  const p = st.players[by];
  if (!p && c.t !== 'join') return err('no-player');
  const rt = runtime(G, st);
  const fn = COMMANDS[c.t];
  if (!fn) return err('unknown-command');
  const res = fn(G, st, rt, c, p);
  if (res.ok) st.cmds.push({ by, c });
  return res;
}

// ---------------------------------------------------------------------------------------------
// Voxels.
const at = (S, i) => [i % S.nx, Math.floor(i / S.nx) % S.ny, Math.floor(i / (S.nx * S.ny))];
const ix = (S, x, y, z) => x + S.nx * (y + S.ny * z);
export const solidAt = (rt, i) => rt.S.unit[i] !== 0 && !rt.dug[i];
function solid(rt, x, y, z) {
  const S = rt.S;
  if (x < 0 || y < 0 || z < 0 || x >= S.nx || y >= S.ny || z >= S.nz) return false;
  return solidAt(rt, ix(S, x, y, z));
}
/** A voxel the digger can reach: solid, with air above it or at one side. */
export function exposed(rt, x, y, z) {
  if (!solid(rt, x, y, z)) return false;
  return !solid(rt, x, y, z + 1) || !solid(rt, x + 1, y, z) || !solid(rt, x - 1, y, z) || !solid(rt, x, y + 1, z) || !solid(rt, x, y - 1, z);
}
const inTrench = (st, by, x, y) => st.trenches.some((t) => (t.by === by || !st.shared) && x >= t.box[0] && x <= t.box[2] && y >= t.box[1] && y <= t.box[3]);
/** Whose trench a column is in (a seat), or null. */
const inTrenchOf = (st, x, y) => { const t = st.trenches.find((q) => x >= q.box[0] && x <= q.box[2] && y >= q.box[1] && y <= q.box[3]); return t ? t.by : null; };

/** Metres east, north and the elevation (relative to the site's datum, the mean surface) of a voxel. */
export function coords(S, x, y, z, jitter = 0.5) {
  const v = S.voxel;
  if (S.datum === undefined) { let s = 0; for (const t of S.top) s += t; S.datum = s / S.top.length; }
  return [+((x + jitter) * v).toFixed(2), +((y + jitter) * v).toFixed(2), +((z + 1 - S.datum) * v - (1 - jitter) * v).toFixed(2)];
}

/** The US a player's soil goes into, by number. */
const usByN = (st, n) => st.us.find((u) => u.n === n) || null;

function openUs(G, st, rt, p, anchor, origin, extra = {}) {
  st.counters.us += 1;
  const u = { n: st.counters.us, by: p.i, anchor, origin, sheet: {}, vol: 0, mix: {}, photo: false, cmd: st.cmds.length, ...extra };
  st.us.push(u);
  return u;
}

// ---------------------------------------------------------------------------------------------
const COMMANDS = {
  trench(G, st, rt, c, p) {
    const s = slots(rt.S).find((x) => x.slot === c.slot);
    if (!s) return err('no-slot');
    if (st.trenches.some((t) => t.slot === c.slot)) return err('taken');
    if (st.trenches.some((t) => t.by === p.i) && !c.second) return err('have-one');
    st.trenches.push({ slot: s.slot, by: p.i, box: s.box });
    return { ok: true, slot: s.slot };
  },

  dig(G, st, rt, c, p) {
    const S = rt.S;
    const tool = G.tools[c.tool];
    if (!tool || tool.sieve) return err('no-tool');
    if (tool.toggle && !st.toggles[tool.toggle]) return err('tool-off');
    if (!funded(G, st, 'tool', c.tool)) return err('not-funded');
    if (seasonOver(st)) return err('season-over');
    const { x, y, z } = c;
    if (!exposed(rt, x, y, z)) return err('not-exposed');
    if (!inTrench(st, p.i, x, y)) return err('outside-trench');
    if (rt.spoil?.[x + S.nx * y]) return err('under-spoil');
    if (inSwing(G, st, x, y, p.i, S.voxel)) return err('swing-radius');
    const i0 = ix(S, x, y, z);
    const u0 = S.unit[i0];
    if (S.units[u0].human) return err('human-remains');
    // Finds lying in place: nothing is dug from under them.
    const under = new Set(st.exposed.map((e) => { const f = S.finds[e.find - 1]; return ix(S, f.x, f.y, f.z - 1); }));
    if (under.has(ix(S, x, y, z))) return err('find-on-top');
    // The context: the active US, a new one here, or (without recording) the unit itself.
    let us = null;
    if (st.toggles.recording) {
      if (c.us === 'new' || (!p.active && !c.us)) us = openUs(G, st, rt, p, u0, [x, y, z]);
      else us = usByN(st, c.us ?? p.active);
      if (!us) return err('no-us');
      p.active = us.n;
    }
    const [bx, by, bz] = footprint(tool, S.voxel);
    const x0 = x - Math.floor((bx - 1) / 2); const y0 = y - Math.floor((by - 1) / 2);
    const removed = [];
    const exposedNow = [];
    const warnings = new Set();
    let mixed = 0;
    for (let zz = z; zz > z - bz && zz >= 0; zz--) {
      for (let yy = y0; yy < y0 + by; yy++) for (let xx = x0; xx < x0 + bx; xx++) {
        if (!exposed(rt, xx, yy, zz)) continue;
        if (!inTrench(st, p.i, xx, yy)) continue;
        const i = ix(S, xx, yy, zz);
        const u = S.unit[i];
        if (tool.follows && u !== u0) continue;
        if (S.units[u].human) { warnings.add('human-remains'); continue; }
        if (under.has(i)) continue;
        // Digging out of sequence: an earlier unit taken while a later one still stands beside it.
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (!solid(rt, xx + dx, yy + dy, zz)) continue;
          const v = S.unit[ix(S, xx + dx, yy + dy, zz)];
          if (v !== u && rt.later.get(v)?.has(u) && S.units[v].kind !== 'structure') { warnings.add('sequence'); p.seq += 1; break; }
        }
        rt.dug[i] = 1;
        rt.dugList.push(i);
        rt.hand[i % (S.nx * S.ny)] = 1;
        removed.push(i);
        const anchor = us ? us.anchor : u;
        if (us) {
          rt.attr[i] = us.n;
          us.vol += 1;
          us.mix[u] = (us.mix[u] || 0) + 1;
          if (u !== anchor) { mixed += 1; warnings.add('mixed'); }
        }
        // A find in this voxel: seen in place, or into the bucket with the soil.
        const fi = S.findAt.get(i);
        if (fi !== undefined && !S.finds[fi].human && !st.finds.some((r) => r.find === fi + 1) && !st.exposed.some((e) => e.find === fi + 1) && !inBuckets(st, fi + 1)) {
          const f = S.finds[fi];
          const def = G.finds[f.type];
          const roll = rand(st);
          const dmg = rand(st);
          const damaged = st.toggles.fragile_finds !== false && ['pottery', 'glass', 'bone'].includes(def.category) && dmg < tool.damage;
          if (roll < (tool.notice[def.size] ?? 0.5)) {
            if (damaged) p.damaged += 1;
            if (st.toggles.recording) { st.exposed.push({ find: fi + 1, by: p.i, us: us ? us.n : null, damaged }); exposedNow.push(fi + 1); under.add(ix(S, f.x, f.y, f.z - 1)); } else exposedNow.push(collect(G, st, rt, fi, p, null, 'in-situ', damaged).n);
          } else {
            const key = us ? String(us.n) : `u${u}`;
            (st.buckets[key] ||= { finds: [], voxels: 0, sieved: false }).finds.push({ find: fi + 1, damaged });
          }
        }
        const key = us ? String(us.n) : `u${u}`;
        (st.buckets[key] ||= { finds: [], voxels: 0, sieved: false }).voxels += 1;
        if (st.buckets[key].sieved) st.buckets[key].sieved = false;
      }
    }
    if (!removed.length) return err('nothing');
    rt.ver++;
    if (st.shared && st.toggles.machines) p.last = [x, y, st.cmds.length];
    // A burial uncovered: noticed at once.
    for (const i of removed) {
      const [xx, yy, zz] = at(S, i);
      const below = zz > 0 ? S.unit[ix(S, xx, yy, zz - 1)] : 0;
      if (below && S.units[below].human && !st.burials.some((b) => b.unit === below)) {
        st.burials.push({ unit: below, by: p.i, photo: false, lifted: false });
        warnings.add('burial');
      }
    }
    p.dug += removed.length;
    p.mixed += mixed;
    p.actions += 1;
    const mins = labour(st, tool.minutes);
    p.minutes += mins;
    st.minutes += mins;
    return { ok: true, removed, exposed: exposedNow, warnings: [...warnings], us: us ? us.n : null, mixed };
  },

  lift(G, st, rt, c, p) {
    const S = rt.S;
    const burial = st.burials.find((b) => b.unit === c.burial);
    if (c.burial !== undefined) {
      if (!burial || burial.lifted) return err('no-burial');
      if ((st.toggles.photo && !burial.photo) || (st.toggles.recording && !st.us.some((u) => u.anchor === c.burial && u.sheet.interp))) return err('record-first');
      // The anthropologist lifts the remains: recorded, kept with care, not a trophy.
      const cells = [];
      for (let i = 0; i < S.unit.length; i++) if (S.unit[i] === c.burial && !rt.dug[i]) cells.push(i);
      const us = st.us.find((u) => u.anchor === c.burial) || null;
      for (const i of cells) {
        rt.dug[i] = 1;
        rt.dugList.push(i);
        if (us) { rt.attr[i] = us.n; us.vol += 1; us.mix[c.burial] = (us.mix[c.burial] || 0) + 1; }
        const fi = S.findAt.get(i);
        if (fi !== undefined && !st.finds.some((r) => r.find === fi + 1)) collect(G, st, rt, fi, p, us ? us.n : null, S.finds[fi].human ? 'documented' : 'in-situ', false);
      }
      burial.lifted = true;
      rt.ver++;
      p.lifted += 1;
      return { ok: true, burial: c.burial };
    }
    const k = st.exposed.findIndex((e) => e.find === c.find);
    if (k < 0) return err('not-exposed');
    const e = st.exposed[k];
    st.exposed.splice(k, 1);
    const r = collect(G, st, rt, e.find - 1, p, e.us, 'in-situ', e.damaged);
    p.lifted += 1;
    const lm = labour(st, 2);
    p.minutes += lm; st.minutes += lm;
    return { ok: true, entry: r };
  },

  sieve(G, st, rt, c, p) {
    if (!st.toggles.sieve) return err('sieve-off');
    const key = String(c.us);
    const b = st.buckets[key];
    if (!b || b.sieved) return err('nothing');
    const sv = Object.values(G.tools).find((t) => t.sieve);
    const found = [];
    const keep = [];
    for (const h of b.finds) {
      const fi = h.find - 1;
      const def = G.finds[rt.S.finds[fi].type];
      if (rand(st) < (sv?.notice[def.size] ?? 0.8)) found.push(collect(G, st, rt, fi, p, /^\d+$/.test(key) ? Number(key) : null, 'sieve', h.damaged).n);
      else keep.push(h);
    }
    // What the sieve misses is gone with the spoil.
    b.finds = [];
    b.lost = (b.lost || 0) + keep.length;
    b.sieved = true;
    p.sieved += 1;
    // A load of the sieve at a time (20 voxels of 25 cm, unless the tool says otherwise).
    const load = sv?.load || 0.3125;
    const m = labour(st, (sv?.minutes || 5) * Math.max(1, Math.ceil((b.voxels * rt.S.voxel ** 3) / load - 1e-9)));
    p.minutes += m; st.minutes += m;
    return { ok: true, found };
  },

  us(G, st, rt, c, p) {
    if (!st.toggles.recording) return err('recording-off');
    const S = rt.S;
    if (c.neg !== undefined) {
      // The cut (or interface) of a recorded US: the cut it fills, or the one that truncates it.
      const of = usByN(st, c.neg);
      if (!of) return err('no-us');
      const a = trueUnitOf(st, of);
      let neg = S.units[a]?.parent && ['cut', 'interface'].includes(S.units[S.units[a].parent]?.kind) ? S.units[a].parent : null;
      if (!neg) {
        const cand = S.relations.filter((e) => e.b === a && e.rel === 'cuts' && ['cut', 'interface'].includes(S.units[e.a].kind));
        neg = cand.length ? cand[cand.length - 1].a : 0;
      }
      const u = openUs(G, st, rt, p, neg || 0, null, { of: of.n });
      if (neg) u.sheet.kind = S.units[neg].kind === 'interface' ? 'interface' : 'cut';
      return { ok: true, us: u.n, found: !!neg };
    }
    if (!exposed(rt, c.x, c.y, c.z)) return err('not-exposed');
    const u = openUs(G, st, rt, p, S.unit[ix(S, c.x, c.y, c.z)], [c.x, c.y, c.z]);
    if (c.activate !== false) p.active = u.n;
    return { ok: true, us: u.n };
  },

  active(G, st, rt, c, p) {
    if (c.us !== null && !usByN(st, c.us)) return err('no-us');
    p.active = c.us;
    return { ok: true };
  },

  sheet(G, st, rt, c, p) {
    const u = usByN(st, c.us);
    if (!u) return err('no-us');
    const f = c.fields || {};
    for (const [k, v] of Object.entries(f)) {
      if (!SHEET_FIELDS.includes(k)) continue;
      if (k === 'colour') { const cc = parseColour(v); if (v && !cc) return err('bad-colour'); u.sheet.colour = cc ? formatColour(cc) : ''; } else if (k === 'inclusions') u.sheet.inclusions = (Array.isArray(v) ? v : []).filter((x) => G.inclusions[x]).slice(0, 8);
      else if (k === 'description') u.sheet.description = String(v || '').slice(0, 600);
      else u.sheet[k] = v === null ? '' : String(v).slice(0, 40);
    }
    u.sheetBy = u.sheetBy || p.i;
    return { ok: true };
  },

  rel(G, st, rt, c, p) {
    if (!st.toggles.matrix) return err('matrix-off');
    if (!usByN(st, c.a) || !usByN(st, c.b) || c.a === c.b) return err('no-us');
    const e = normalise(c.a, c.rel, c.b);
    if (!e) return err('bad-rel');
    const k = st.edges.findIndex((x) => (x.a === e.a && x.b === e.b) || (x.a === e.b && x.b === e.a));
    if (k >= 0) st.edges.splice(k, 1);
    st.edges.push({ ...e, by: p.i, word: c.rel, wa: c.a, wb: c.b });
    return { ok: true, edge: e };
  },
  unrel(G, st, rt, c) {
    const k = st.edges.findIndex((x) => (x.a === c.a && x.b === c.b) || (x.a === c.b && x.b === c.a));
    if (k < 0) return err('no-edge');
    st.edges.splice(k, 1);
    return { ok: true };
  },

  phase(G, st, rt, c, p) {
    if (!st.toggles.dating) return err('dating-off');
    const id = c.id || `F${st.phases.length + 1}`;
    let ph = st.phases.find((x) => x.id === id);
    if (!ph) { ph = { id, by: p.i, name: '', us: [], from: null, to: null }; st.phases.push(ph); }
    if (c.name !== undefined) ph.name = String(c.name).slice(0, 60);
    if (Array.isArray(c.us)) ph.us = [...new Set(c.us.filter((n) => usByN(st, n)))];
    if (c.from !== undefined) ph.from = c.from === null ? null : Math.round(Number(c.from));
    if (c.to !== undefined) ph.to = c.to === null ? null : Math.round(Number(c.to));
    if (ph.from !== null && ph.to !== null && ph.from > ph.to) [ph.from, ph.to] = [ph.to, ph.from];
    return { ok: true, id };
  },
  unphase(G, st, rt, c) {
    const k = st.phases.findIndex((x) => x.id === c.id);
    if (k < 0) return err('no-phase');
    st.phases.splice(k, 1);
    return { ok: true };
  },

  sample(G, st, rt, c, p) {
    const s = G.samples[c.kind];
    if (!s) return err('no-sample');
    if (!st.toggles[s.toggle]) return err('samples-off');
    if (!funded(G, st, 'sample', c.kind) || (s.specialist && !funded(G, st, 'specialist', s.specialist))) return err('not-funded');
    const u = usByN(st, c.us);
    if (!u || !u.vol) return err('dig-first');
    const S = rt.S;
    const a = trueUnitOf(st, u);
    const unit = S.units[a];
    const n = st.counters.sample + 1;
    let result;
    if (c.kind === 'radiocarbon') {
      const regFinds = st.finds.filter((r) => r.us === u.n && G.finds[r.type].c14);
      const soil = G.soils[unit.soil];
      const charcoal = soil?.inclusions.some((x) => G.inclusions[x.id]?.sample === 'radiocarbon');
      if (!regFinds.length && !charcoal) return err('nothing-to-date');
      const material = regFinds.some((r) => G.finds[r.type].category === 'seed') ? 'seed' : 'charcoal';
      // The material comes from the soil actually bagged: a mixed context dates its majority.
      result = radiocarbon(unit.year, material, `${st.seed}|${n}|${a}`, { sigma: G.formation.c14_sigma, oldwood: G.formation.oldwood });
    } else if (c.kind === 'soil') {
      const soil = G.soils[unit.soil] || {};
      result = { texture: soil.texture || null, compaction: soil.compaction || null, inclusions: (soil.inclusions || []).map((x) => x.id), hint: unit.interp, kind: unit.kind };
    } else if (c.kind === 'bone') {
      const bones = S.finds.filter((f) => f.unit === a && G.finds[f.type].category === 'bone').map((f) => f.type);
      result = { taxa: [...new Set(bones)], n: bones.length };
    } else if (c.kind === 'pottery') {
      // The pottery specialist's spot date: the context's sherds, their latest date of manufacture
      // (the TPQ) and which of them are residual (much older than the rest).
      const pots = st.finds.filter((r) => r.us === u.n && G.finds[r.type].category === 'pottery').map((r) => G.finds[r.type]);
      if (!pots.length) return err('nothing-to-date');
      const tpq = Math.max(...pots.map((d) => d.from));
      const to = Math.min(...pots.filter((d) => d.from === tpq).map((d) => d.to));
      result = { from: tpq, to, residual: pots.filter((d) => d.to < tpq - 50).length, n: pots.length };
    } else if (c.kind === 'botany') {
      const seeds = S.finds.filter((f) => f.unit === a && ['seed', 'charcoal'].includes(G.finds[f.type].category)).map((f) => f.type);
      result = { taxa: [...new Set(seeds)], n: seeds.length };
    } else result = {};
    st.counters.sample = n;
    st.samples.push({ n, us: u.n, kind: c.kind, by: p.i, result });
    p.minutes += s.minutes; st.minutes += s.minutes;
    return { ok: true, sample: n, result };
  },

  photo(G, st, rt, c, p) {
    if (!st.toggles.photo) return err('photo-off');
    if (c.burial !== undefined) {
      const b = st.burials.find((x) => x.unit === c.burial);
      if (!b) return err('no-burial');
      b.photo = true;
      return { ok: true };
    }
    const u = usByN(st, c.us);
    if (!u) return err('no-us');
    u.photo = true;
    st.photos.push({ us: u.n, by: p.i, cmd: st.cmds.length });
    return { ok: true };
  },

  note(G, st, rt, c, p) {
    const text = String(c.text || '').slice(0, 2000);
    if (!text) return err('empty');
    st.notes.push({ by: p.i, text });
    return { ok: true };
  },

  end(G, st) {
    st.ended = true;
    return { ok: true };
  },

  rename(G, st, rt, c, p) {
    p.name = String(c.name || p.name).slice(0, 24);
    if (c.color) p.color = String(c.color).slice(0, 16);
    return { ok: true };
  },

  ...surveyCommands({ inTrenchOf, collect: (...a) => collect(...a) }),
  ...machineCommands({ funded, seasonOver, inTrenchOf }),

  join(G, st, rt, c) {
    // A shared dig: a new person (their peer id from the room) gets a seat.
    if (st.players.some((x) => x.peer === c.peer)) return err('seated');
    st.players.push({ i: st.players.length, name: String(c.name || `#${st.players.length + 1}`).slice(0, 24), color: c.color || '', peer: c.peer, active: null, dug: 0, mixed: 0, seq: 0, lifted: 0, sieved: 0, damaged: 0, destroyed: 0, minutes: 0, actions: 0 });
    return { ok: true, seat: st.players.length - 1 };
  },
};

function inBuckets(st, n) {
  for (const b of Object.values(st.buckets)) if (b.finds.some((h) => h.find === n)) return true;
  return false;
}

/** Puts a find into the register. */
function collect(G, st, rt, fi, p, usN, how, damaged) {
  const S = rt.S;
  const f = S.finds[fi];
  const def = G.finds[f.type];
  st.counters.find += 1;
  const precise = st.toggles.total_station;
  const h = seedFrom(`${st.seed}|find|${fi}`);
  const jit = precise ? 0.15 + ((h % 70) / 100) : 0.5;
  const entry = {
    n: st.counters.find, find: fi + 1, type: f.type, category: def.category, us: usN, by: p.i, how, damaged: !!damaged,
    coords: how === 'sieve' ? null : coords(S, f.x, f.y, f.z, jit), precise: how !== 'sieve' && !!precise,
    from: def.from, to: def.to, human: !!f.human, auto: !st.toggles.recording ? f.unit : null,
  };
  st.finds.push(entry);
  return entry;
}

/** The true unit a recorded US stands for: the unit most of its soil came from (its anchor before it is dug). */
export function trueUnitOf(st, u) {
  let best = u.anchor; let n = -1;
  for (const [k, v] of Object.entries(u.mix || {})) if (v > n) { n = v; best = Number(k); }
  return best;
}

/** Fingerprint of a dig: its JSON state and the voxels dug. */
export function digFingerprint(G, st) {
  const rt = runtime(G, st);
  let h = 0x811c9dc5;
  for (let i = 0; i < rt.dug.length; i++) if (rt.dug[i]) h = Math.imul(h ^ (i & 0xffff) ^ (i >>> 16), 0x01000193) >>> 0;
  return fp({ st, dug: h });
}

/**
 * The save's format. 1: the first grid, its voxel size implied (25 cm), made by the first
 * formation simulator. 2: the voxel size (metres) and the simulator's version (GRID) recorded. 3: surveys, machines and missions (their commands, the
 * mission's id); a version 2 save loads as it was, without them.
 */
export const SAVE_VERSION = 3;
/** The toggles the engine reads that version 2 did not have: a dig of an older save or room has none of them. */
export const V3_TOGGLES = ['magnetometry', 'resistance', 'gpr', 'metal_detector', 'auger', 'survey_processing', 'survey_scoring', 'machines', 'machine_assist', 'machine_manual', 'banter', 'missions', 'funding_limits'];

/** A save: what a dig is made from. */
export function save(st) {
  return { v: st.v ?? SAVE_VERSION, ...(st.mission ? { mission: st.mission } : {}), game: st.game, site: st.site, place: st.place, seed: st.seed, voxel: st.voxel, grid: st.grid ?? GRID, preset: st.preset, toggles: st.toggles, size: st.size, shared: st.shared, meta: st.meta, players: st.players.slice(0, st.shared ? 0 : undefined).map((p) => ({ name: p.name, color: p.color, peer: p.peer })), cmds: st.cmds };
}

/**
 * Whether a save (or a shared room's dig) can be replayed here: null, or why not. A save keeps
 * its voxel size and loads on its own grid; a save made by another version of the formation
 * simulator (the first grid's, version 1, among them) would replay its commands on another site,
 * so it is refused, with the reason ('old-grid'), rather than misread.
 */
export function canLoad(G, s) {
  if (!s || typeof s !== 'object') return 'bad-save';
  if (s.game && s.game !== G.game.id) return 'other-game';
  if ((s.v ?? 1) < 2 || s.voxel === undefined || (s.grid ?? 1) !== GRID) return 'old-grid';
  if ((s.v ?? 1) > SAVE_VERSION) return 'newer';
  if (!(Number(s.voxel) > 0)) return 'bad-save';
  return null;
}

export class SaveError extends Error {
  constructor(code, s) {
    super(code === 'old-grid' ? `this dig was made on an older grid (${s?.voxel ?? 0.25} m voxels, simulator ${s?.grid ?? 1}); it cannot be replayed on this one (simulator ${GRID})` : `cannot load this save: ${code}`);
    this.code = code;
  }
}

/** A dig made again from a save, every command replayed (on the save's own grid). */
export function load(G, s) {
  const why = canLoad(G, s);
  if (why) throw new SaveError(why, s);
  const st = createDig(G, { v: s.v, mission: s.mission, site: s.site, place: s.place, seed: s.seed, voxel: s.voxel, preset: s.preset, toggles: s.toggles, size: s.size, shared: s.shared, meta: s.meta, players: s.shared ? [] : s.players });
  st.toggles = { ...s.toggles };
  if (s.shared) st.players = [];
  for (const { by, c } of s.cmds) {
    const r = act(G, st, c, by);
    if (!r.ok) throw new Error(`replay: command ${JSON.stringify(c)} by ${by} failed: ${r.msg}`);
  }
  return st;
}

export { at as voxelAt, ix as voxelIndex, collect, inTrenchOf };
