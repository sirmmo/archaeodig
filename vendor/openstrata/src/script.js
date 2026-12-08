// OpenStrata's site formation scripts (`.sfp`), in the family of Lilienstern's .lil, OpenColumns'
// .col, OpenCurator's .cur and OpenRogue's .rog: blocks from a keyword to `end`, one statement a
// line. GlassBox's own blocks (unitRule, mapRule, agentRule) may sit in the same files;
// src/glassbox.js compiles those and hands these back.
//
// Two kinds of block:
//
//   process house                     # a reusable recipe of statements, called with `use house`
//       building size=10..14,8..10 wall=stone-wall height=4 foundation=2 floor=beaten-floor
//       hearth soil=hearth-clay
//   end
//
//   site terramare                    # a site's history, run in order, oldest first
//       size 48 48 26                 # in the game's unit of length ([game] unit): east, north, up
//       natural soil=gravel thick=3
//       phase bm from=-1650 to=-1450   # the statements after it happen in this phase
//       bank soil=bank-clay shape=ring r=17 width=6 height=3
//       chance=0.6 use house          # any statement may be drawn, or repeated (repeat=3)
//       occupation soil=terramare-dark steps=12 scale=0.6 finds=bm-domestic:0.05
//       topsoil soil=plough-soil thick=2
//   end
//
// A statement is a verb and `key=value` words. A value may be a number, a range `a..b` (an integer
// or number drawn when the statement runs), a list `a,b`, a set:density pair (`finds=set:0.04`), or
// a word. `$name` is a parameter (params.toml), filled in before parsing. The verbs and their keys
// are VERBS below: src/formation.js runs them.
import { GlassBoxError, tokenize, splitBlocks } from './glassbox.js';

export class ScriptError extends Error {}

/** Verbs, with the keys each takes (any statement also takes chance, repeat, interp, label, and the
 * physical properties of the units it makes for the geophysics: magnetic, resistivity, permittivity, density). */
export const VERBS = {
  size: 'x y z (positional): the site block, in the game\'s unit of length (every length in a script is)',
  natural: 'soil, thick, noise: a natural (geological) deposit at the bottom',
  layer: 'soil, thick, mode (drape|level), area (all|inside|outside|centre|ring), finds: a deposit over the surface',
  flood: 'soil, thick, finds: a water-laid deposit that levels the hollows first (original horizontality)',
  sand: 'soil, thick, finds: a wind-blown drape',
  occupation: 'soil, steps, scale, max, finds: a deposit whose thickness and finds follow the GlassBox map Debris',
  dump: 'soil, n, r, height, finds: heaps (middens, occupation mounds)',
  bank: 'soil, shape (ring|line), r, width, height, finds: an embankment',
  ditch: 'shape (ring|line), r, width, depth, open (yes|no), fill, finds: a ditch, open (filled later) or filled at once',
  pits: 'n, r, depth, fill (soil[,soil...]), kind (pit|cesspit|well|shaft|posthole), lining, lining_width, finds, where (inside|outside|any): cuts and their fills',
  postholes: 'n or grid (dx,dy), r, depth, pipe, packing, area: posts and their pipes',
  building: 'size (w,h), wall, width, height, foundation, floor, door, hearth, unit, n, where: walls on footings, a floor inside',
  town: 'block (w,h), street, wall, height, foundation, floor, street_soil, unit, well, well_r, well_chance, well_lining, well_fill: an orthogonal grid of streets and houses',
  enclosure: 'r, wall, width, height, pillars, pillar, pillar_height, central_height, floor: a round enclosure with T-shaped pillars',
  mastaba: 'size (w,h), wall, width, core, height, shaft, shaft_r, fill: a mudbrick superstructure (battered walls round a core) over a burial shaft',
  graves: 'n, size (l,w), depth, fill, goods: inhumations, recorded with respect (or left out when human remains are off)',
  hearth: 'soil, r, n: hearths on the floors of this phase',
  collapse: 'of (stone|mudbrick|brick|wood|all), soil, reach, thick, keep: walls fall: an interface of destruction cuts their tops, rubble lies around',
  burn: 'soil, thick, finds: a burnt destruction layer inside the buildings of this phase',
  robbing: 'of, fill, finds, share: robber trenches that take the walls\' stone away',
  backfill: 'soil, finds: the open features of this phase deliberately filled in',
  erode: 'depth, above: an erosion surface (an interface unit) that truncates what lies high',
  topsoil: 'soil, thick, furrow, turf: the modern ploughsoil, its furrows, and its turf',
  phase: 'id (positional), from, to: the period the next statements belong to',
  use: 'process (positional): run a process block',
};
export const COMMON = ['chance', 'repeat', 'interp', 'label', 'magnetic', 'resistivity', 'permittivity', 'density'];

/** A value as written: number, range, list, set:density or word. */
export function parseValue(raw) {
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  const r = /^(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/.exec(raw);
  if (r) return { range: [Number(r[1]), Number(r[2])] };
  if (raw.includes(',')) return raw.split(',').filter(Boolean).map(parseValue);
  const f = /^([a-z0-9_-]+):(\d*\.?\d+)$/i.exec(raw);
  if (f) return { set: f[1], density: Number(f[2]) };
  return raw;
}

/** A statement line (`chance=0.5 use house` puts its options before the verb, too). */
function statement(file, l, kind) {
  const err = (m) => new ScriptError(`${file}:${l.no}: ${m}`);
  const opts = {};
  const pos = [];
  let verb = null;
  for (const w of l.words) {
    const eq = w.indexOf('=');
    if (eq > 0) {
      const k = w.slice(0, eq);
      const v = w.slice(eq + 1);
      if (!v) throw err(`${k}= needs a value`);
      opts[k] = parseValue(v);
    } else if (!verb) verb = w;
    else pos.push(parseValue(w));
  }
  if (!verb) throw err('a statement needs a verb');
  if (!(verb in VERBS)) throw err(`unknown verb ${JSON.stringify(verb)} (verbs: ${Object.keys(VERBS).join(', ')})`);
  if (verb === 'size' && kind !== 'site') throw err('size belongs in a site block');
  if (verb === 'size' && (pos.length !== 3 || pos.some((x) => typeof x !== 'number'))) throw err('size needs three numbers: x y z');
  if (verb === 'phase' && !pos.length) throw err('phase needs an id');
  if (verb === 'phase' && !(typeof opts.from === 'number' && typeof opts.to === 'number' && opts.from <= opts.to)) throw err('phase needs from= and to= years, from <= to (negative years are BC)');
  if (verb === 'use' && !pos.length) throw err('use needs a process');
  for (const k of ['chance']) if (k in opts && !(typeof opts[k] === 'number' && opts[k] >= 0 && opts[k] <= 1)) throw err('chance must be a number from 0 to 1');
  return { verb, pos, opts, file, line: l.no };
}

/** The `process` and `site` blocks of a script (already split from GlassBox's), compiled. */
export function compileScripts(file, blocks) {
  const processes = {};
  const sites = {};
  for (const b of blocks) {
    const body = b.lines.map((l) => statement(file, l, b.kind));
    if (b.kind === 'process') processes[b.name] = { id: b.name, file, line: b.no, body };
    else if (b.kind === 'site') {
      const size = body.find((s) => s.verb === 'size');
      if (!size) throw new ScriptError(`${file}:${b.no}: site ${b.name} needs a size line`);
      if (!body.some((s) => s.verb === 'natural')) throw new ScriptError(`${file}:${b.no}: site ${b.name} needs a natural deposit`);
      sites[b.name] = { id: b.name, file, line: b.no, size: size.pos, body: body.filter((s) => s.verb !== 'size') };
    }
  }
  return { processes, sites };
}

/** Splits a script's blocks into GlassBox ones and formation ones, without compiling (for the loader). */
export const SCRIPT_KINDS = ['process', 'site'];
export function scriptBlocks(file, text) {
  return splitBlocks(file, tokenize(text), ['process', 'site', 'rule', 'unitRule', 'mapRule', 'agentRule', 'zoneRule']).filter((b) => SCRIPT_KINDS.includes(b.kind));
}

/** Checks that every `use` names a process and every soil / find set exists. */
export function checkScripts(G, errors) {
  const soils = new Set(Object.keys(G.soils));
  const sets = new Set(Object.keys(G.findsets));
  const soilKeys = ['soil', 'fill', 'pipe', 'packing', 'wall', 'floor', 'street_soil', 'lining', 'pillar', 'turf', 'core'];
  const visit = (owner, body) => {
    for (const s of body) {
      const at = `${s.file}:${s.line}: ${owner}`;
      if (s.verb === 'use' && !G.processes[s.pos[0]]) errors.push(`${at}: there is no process ${s.pos[0]}`);
      for (const k of soilKeys) {
        if (!(k in s.opts)) continue;
        const v = s.opts[k];
        for (const x of Array.isArray(v) ? v : [v]) {
          if (typeof x === 'string' && !soils.has(x) && !(k === 'hearth')) errors.push(`${at}: ${k}=${x}: there is no soil ${x}`);
        }
      }
      for (const k of ['finds', 'goods']) {
        const v = s.opts[k];
        if (v === undefined) continue;
        if (!(v && v.set)) errors.push(`${at}: ${k} must be set:density (e.g. ${k}=domestic:0.04)`);
        else if (!sets.has(v.set)) errors.push(`${at}: ${k}: there is no find set ${v.set}`);
      }
    }
  };
  for (const p of Object.values(G.processes)) visit(`process ${p.id}`, p.body);
  for (const s of Object.values(G.sites)) visit(`site ${s.id}`, s.body);
}

export { GlassBoxError };
