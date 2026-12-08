// Loading a game folder, the way Lilienstern, OpenColumns, OpenCurator and OpenRogue load one:
//
//   game.toml     the game: soils, finds and find sets, tools, samples, toggles and presets,
//                 places (the sites a player can open), OSM period profiles, GlassBox maps,
//                 scoring weights; `include` adds more files of the same kind
//   params.toml   its numbers, used as $name in game.toml, the included files and the scripts
//   *.gbx         GlassBox rules (unitRule, mapRule) run on the site's cells while it is occupied
//   *.sfp         site formation scripts: `process` recipes and `site` histories (src/script.js)
//   i18n/<lang>.toml  the texts, one table per language (src/i18n.js)
//
// `loadGame(read, opts)` takes a function that reads a file of the folder by name (from disk in
// Node, by fetch in a browser) and gives back the game, checked: every error names its file and
// the key. `opts.params` overrides parameters.
import { parseToml } from './toml.js';
import { readParams, applyParams, substitute } from './params.js';
import { Rules, compile, GlassBoxError } from './glassbox.js';
import { compileScripts, checkScripts, ScriptError } from './script.js';
import { HUES, parseColour, colourRgb } from './colour.js';

export class GameError extends Error {
  constructor(errors) {
    super(errors.length === 1 ? errors[0] : `${errors.length} problems:\n  ${errors.join('\n  ')}`);
    this.errors = errors;
  }
}

const ID = /^[a-z0-9_][a-z0-9_-]{0,47}$/i;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const list = (x) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

/** Categories of finds the engine knows (each game names its finds within them). */
export const CATEGORIES = ['pottery', 'coin', 'metal', 'glass', 'bone', 'flint', 'stone', 'seed', 'charcoal', 'shell', 'tile', 'organic', 'human'];
export const SIZES = ['large', 'small', 'tiny'];
export const TEXTURES = ['clay', 'silty-clay', 'silt', 'sandy-silt', 'sand', 'gravel', 'rubble', 'organic', 'ash', 'masonry'];
export const COMPACTIONS = ['loose', 'medium', 'compact', 'hard'];
export const KINDS = ['deposit', 'cut', 'structure', 'natural', 'interface'];

/** What a game.toml may leave out. */
export const DEFAULTS = {
  game: { voxel: 0.25, unit: null, language: 'it', languages: ['it', 'en'], season: 0 },
  score: { boundary: 25, recording: 25, matrix: 25, dating: 10, finds: 15, sequence_penalty: 2, mixed_threshold: 0.75 },
  tool: { box: null, size: null, follows: false, notice: { large: 0.9, small: 0.5, tiny: 0.05 }, damage: 0, minutes: 1, sieve: false },
  formation: { places: 4, residual: 0.15, intrusive: 0.01, oldwood: 120, c14_sigma: 35 },
};

/** Reads a game folder. `read(name)` gives a file's text (or a promise of it). */
export async function loadGame(read, opts = {}) {
  const errors = [];
  const at = (file, line) => (line ? `${file}:${line}` : file);

  let params = {};
  try { params = readParams(await read('params.toml'), 'params.toml'); } catch (e) {
    if (!/ENOENT|404/.test(String(e.message))) throw e;
  }
  params = applyParams(params, opts.params || {});
  const docs = [];
  const readToml = async (file) => {
    const text = substitute(params, file, await read(file));
    const { value, lines } = parseToml(text, file);
    docs.push({ file, value, lines });
    for (const inc of list(value.include)) if (inc) await readToml(inc);
  };
  await readToml('game.toml');
  const root = docs[0].value;
  const all = (key) => docs.flatMap((d) => list(d.value[key]).map((x, i) => ({ x, file: d.file, lines: d.lines, key: `${key}.${i}` })));
  const bad = (it, k, msg) => errors.push(`${at(it.file, it.lines?.get(k ? `${it.key}.${k}` : it.key) || it.lines?.get(it.key))}: ${it.key}${k ? `.${k}` : ''}: ${msg}`);
  const declare = (key, make) => {
    const out = {};
    for (const it of all(key)) {
      if (!isObj(it.x) || typeof it.x.id !== 'string' || !ID.test(it.x.id)) { bad(it, 'id', 'needs an id (letters, digits, - and _)'); continue; }
      if (out[it.x.id]) { bad(it, 'id', `${it.x.id} is declared twice`); continue; }
      const v = make(it.x, it);
      if (v) out[it.x.id] = { id: it.x.id, ...v };
    }
    return out;
  };
  const text = (x) => (typeof x === 'string' ? { it: x, en: x } : isObj(x) ? x : null);

  const G = { params, version: 1 };
  G.game = { ...DEFAULTS.game, ...(root.game || {}) };
  // The voxel's edge and the unit of the scripts' lengths, in metres. A game written for one grid
  // keeps its sites' real sizes on another: only `voxel` changes.
  if (!isNum(G.game.voxel) || G.game.voxel < 0.01 || G.game.voxel > 4) errors.push(`game.toml: game.voxel: ${JSON.stringify(G.game.voxel)}: the voxel's edge in metres (0.01 to 4)`);
  if (G.game.unit === null || G.game.unit === undefined) G.game.unit = G.game.voxel;
  if (!isNum(G.game.unit) || G.game.unit <= 0 || G.game.unit > 10) errors.push(`game.toml: game.unit: ${JSON.stringify(G.game.unit)}: the scripts' unit of length in metres`);
  G.score = { ...DEFAULTS.score, ...(root.score || {}) };
  G.formation = { ...DEFAULTS.formation, ...(root.formation || {}) };
  G.language = G.game.language;
  G.languages = list(G.game.languages);
  G.hues = all('hue').length ? all('hue').map((h) => h.x) : HUES;

  G.soils = declare('soil', (x, it) => {
    const colour = parseColour(x.colour);
    if (!colour) { bad(it, 'colour', `${JSON.stringify(x.colour)}: write it as FAMILY value/chroma, e.g. "BR 4/3"`); return null; }
    if (x.texture && !TEXTURES.includes(x.texture)) bad(it, 'texture', `unknown texture ${x.texture} (${TEXTURES.join(', ')})`);
    if (x.compaction && !COMPACTIONS.includes(x.compaction)) bad(it, 'compaction', `unknown compaction ${x.compaction} (${COMPACTIONS.join(', ')})`);
    const inclusions = [];
    for (const s of list(x.inclusions)) {
      const m = /^([a-z-]+):(\d*\.?\d+)$/.exec(s);
      if (!m) { bad(it, 'inclusions', `${JSON.stringify(s)}: write inclusions as name:share, e.g. "charcoal:0.03"`); continue; }
      inclusions.push({ id: m[1], share: Number(m[2]) });
    }
    return {
      name: text(x.name) || { it: x.id, en: x.id }, colour, rgb: colourRgb(colour, G.hues), texture: x.texture || 'silt',
      compaction: x.compaction || 'medium', inclusions, material: x.material || 'soil', kind: x.kind || null, interp: x.interp || null,
    };
  });
  G.inclusions = declare('inclusion', (x) => ({ name: text(x.name) || { it: x.id, en: x.id }, rgb: colourRgb(parseColour(x.colour) || { hue: 'NE', value: 2, chroma: 0 }, G.hues), sample: x.sample || null }));

  G.finds = declare('find', (x, it) => {
    if (!CATEGORIES.includes(x.category)) bad(it, 'category', `unknown category ${x.category} (${CATEGORIES.join(', ')})`);
    if (!isNum(x.from) || !isNum(x.to) || x.from > x.to) bad(it, 'from', 'needs from and to years (from <= to; negative is BC)');
    if (x.size && !SIZES.includes(x.size)) bad(it, 'size', `unknown size ${x.size} (${SIZES.join(', ')})`);
    return {
      category: x.category, name: text(x.name) || { it: x.id, en: x.id }, from: x.from, to: x.to, size: x.size || 'small',
      material: x.material || null, culture: x.culture || null, model: x.model || x.category, color: x.color || '#8a7560',
      wk: isObj(x.wk) ? x.wk : null, c14: x.c14 === true || x.category === 'seed' || x.category === 'charcoal', note: text(x.note),
    };
  });
  G.findsets = declare('findset', (x, it) => {
    const items = [];
    for (const [k, w] of Object.entries(x.items || {})) {
      if (!G.finds[k]) bad(it, 'items', `there is no find ${k}`);
      else if (!isNum(w) || w <= 0) bad(it, 'items', `${k}: weights are numbers above 0`);
      else items.push([k, w]);
    }
    if (!items.length) bad(it, 'items', 'a find set needs items');
    return { items };
  });

  // A tool's footprint: `size` [east, north, down] in metres, or `box` in voxels of the game's grid
  // (as it was written for). Either way the engine keeps it in metres and makes it voxels on the
  // dig's own grid (src/engine.js, footprint).
  G.tools = declare('tool', (x, it) => {
    const t = { ...DEFAULTS.tool, ...x, notice: { ...DEFAULTS.tool.notice, ...(x.notice || {}) } };
    let size = null;
    if (t.size !== null && t.size !== undefined) {
      if (!Array.isArray(t.size) || t.size.length !== 3 || !t.size.every((n) => isNum(n) && n > 0 && n <= 3)) bad(it, 'size', 'size is [east, north, down] in metres, above 0 and at most 3 each');
      else size = t.size.slice();
    } else {
      const box = t.box || [1, 1, 1];
      if (!Array.isArray(box) || box.length !== 3 || !box.every((n) => Number.isInteger(n) && n >= 1 && n <= 5)) bad(it, 'box', 'box is [x, y, z] voxels, 1 to 5 each');
      else size = box.map((n) => n * G.game.voxel);
    }
    size ||= [G.game.voxel, G.game.voxel, G.game.voxel];
    const box = size.map((m) => Math.max(1, Math.round(m / G.game.voxel)));
    if (box.some((n) => n > 40)) bad(it, 'size', 'a tool of more than 40 voxels a side');
    const load = isNum(x.load) && x.load > 0 ? x.load : null;
    return { size, box, follows: !!t.follows, notice: t.notice, damage: t.damage, minutes: t.minutes, sieve: !!t.sieve, icon: x.icon || x.id, toggle: x.toggle || null, load };
  });
  if (!Object.keys(G.tools).length) errors.push('game.toml: a game needs at least one [[tool]]');

  G.samples = declare('sample', (x) => ({ needs: list(x.needs), minutes: x.minutes || 10, toggle: x.toggle || 'samples' }));

  G.toggles = declare('toggle', (x) => ({ default: x.default !== false, group: x.group || 'game', needs: list(x.needs) }));
  for (const t of Object.values(G.toggles)) for (const n of t.needs) if (!G.toggles[n]) errors.push(`game.toml: toggle ${t.id}: needs ${n}, which is not a toggle`);
  G.presets = declare('preset', (x, it) => {
    const on = {};
    for (const [k, v] of Object.entries(x.toggles || {})) {
      if (!G.toggles[k]) bad(it, 'toggles', `there is no toggle ${k}`);
      else on[k] = v === true;
    }
    return { toggles: on };
  });

  G.places = declare('place', (x, it) => {
    if (!['curated', 'chance', 'osm', 'example'].includes(x.kind || 'curated')) bad(it, 'kind', 'kind is curated, chance, osm or example');
    return {
      kind: x.kind || 'curated', site: x.site || x.id, lat: x.lat ?? null, lon: x.lon ?? null, wikidata: x.wikidata || '', wikipedia: text(x.wikipedia),
      refs: list(x.refs), fictional: x.fictional !== false, size: x.size || null,
    };
  });
  G.profiles = declare('profile', (x) => ({
    site: x.site || x.id, weight: x.weight ?? 1, civilization: list(x.civilization), site_type: list(x.site_type), period: list(x.period),
    words: list(x.words), wikidata: list(x.wikidata), bbox: list(x.bbox), refs: list(x.refs), fallback: x.fallback === true,
  }));

  // GlassBox and the formation scripts.
  const gb = new Rules();
  G.maps = all('map').map((it) => it.x);
  for (const m of G.maps) gb.declareMap(m.id, { decay: m.decay ?? 0, diffuse: m.diffuse ?? 0, min: m.min ?? 0, max: m.max ?? Infinity });
  for (const u of list(root.units)) gb.declareUnit(u, u);
  G.processes = {};
  G.sites = {};
  G.warnings = [];
  for (const file of list(root.scripts)) {
    let t;
    try { t = substitute(params, file, await read(file)); } catch (e) { errors.push(`${file}: ${e.message}`); continue; }
    try {
      const { warnings, rest } = compile(gb, file, t, ['process', 'site']);
      G.warnings.push(...warnings);
      const { processes, sites } = compileScripts(file, rest);
      for (const [k, v] of Object.entries(processes)) { if (G.processes[k]) errors.push(`${file}:${v.line}: process ${k} is declared twice`); G.processes[k] = v; }
      for (const [k, v] of Object.entries(sites)) { if (G.sites[k]) errors.push(`${file}:${v.line}: site ${k} is declared twice`); G.sites[k] = v; }
    } catch (e) {
      if (e instanceof GlassBoxError || e instanceof ScriptError) errors.push(e.message); else throw e;
    }
  }
  G.gb = gb;
  if (gb.map('Debris') === null) gb.declareMap('Debris', { decay: 0.05, diffuse: 0.1 });
  checkScripts(G, errors);
  for (const p of Object.values(G.places)) if (!G.sites[p.site]) errors.push(`game.toml: place ${p.id}: there is no site ${p.site} in the scripts`);
  for (const p of Object.values(G.profiles)) if (!G.sites[p.site]) errors.push(`game.toml: profile ${p.id}: there is no site ${p.site} in the scripts`);

  // The texts.
  G.texts = {};
  for (const lang of G.languages) {
    try {
      const { value } = parseToml(await read(`i18n/${lang}.toml`), `i18n/${lang}.toml`);
      G.texts[lang] = flatten(value);
    } catch (e) {
      if (/ENOENT|404/.test(String(e.message))) G.texts[lang] = {}; else errors.push(e.message);
    }
  }
  if (errors.length) throw new GameError(errors);
  return G;
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isObj(v)) flatten(v, key, out); else out[key] = v;
  }
  return out;
}

export { list, isObj, isNum };
