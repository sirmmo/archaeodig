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
  // Machines and the ground they work: units laid down from `modern` on are overburden (with the
  // topsoil); a trench `open` metres deep stops the tracks, which collapse its edges within `edge`
  // metres; spoil bulks up by `bulking`.
  fieldwork: { modern: 1800, open: 0.3, edge: 0.5, bulking: 1.25 },
  instrument: { kind: null, spacing: [1], interval: 0.25, minutes: 0.05, setup: 10, depth: 1.5, probe: 0.5, noise: null, toggle: null },
  machine: { model: 'excavator', bucket: 1.5, spit: 0.1, reach: 6, body: [2.3, 3.6], tail: 1.8, minutes: 0.3, toggle: null },
};
DEFAULTS.score.survey = 10;
DEFAULTS.score.machining = 15;

/** Kinds of geophysical instrument the engine models (src/geophysics.js). */
export const INSTRUMENTS = ['mag', 'res', 'gpr', 'metal', 'auger', 'core'];
/** Kinds of a mission's objectives (src/missions.js). */
export const OBJECTIVES = ['phase-date', 'sequence', 'feature', 'locate', 'finds', 'strip', 'survey', 'deadline', 'score'];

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
  G.fieldwork = { ...DEFAULTS.fieldwork, ...(root.fieldwork || {}) };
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
    // Physical properties for the geophysics, when the soil sets them (the rest come from its
    // texture, material and interpretation: src/geophysics.js).
    const geo = {};
    for (const k of ['magnetic', 'resistivity', 'permittivity', 'density']) {
      if (x[k] === undefined) continue;
      if (!isNum(x[k]) || x[k] < (k === 'magnetic' ? -100 : 0.01)) bad(it, k, `${k} is a number (${k === 'magnetic' ? 'volume susceptibility in 10⁻⁵ SI' : k === 'resistivity' ? 'ohm metres' : k === 'permittivity' ? 'relative, 1 for air' : 'g/cm³'})`);
      else geo[k] = x[k];
    }
    return {
      name: text(x.name) || { it: x.id, en: x.id }, colour, rgb: colourRgb(colour, G.hues), texture: x.texture || 'silt',
      compaction: x.compaction || 'medium', inclusions, material: x.material || 'soil', kind: x.kind || null, interp: x.interp || null, geo,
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
      // Metal, for the metal detector and the magnetometer: iron is ferrous (a dipole in the
      // magnetometry), bronze, silver, gold, copper and lead are not.
      metal: x.metal !== undefined ? (x.metal || null) : (['iron', 'steel'].includes(x.material) ? 'ferrous' : ['bronze', 'silver', 'gold', 'copper', 'lead', 'brass'].includes(x.material) || ['coin', 'metal'].includes(x.category) ? 'non-ferrous' : null),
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

  G.samples = declare('sample', (x) => ({ needs: list(x.needs), minutes: x.minutes || 10, toggle: x.toggle || 'samples', specialist: x.specialist || null }));

  // Geophysical instruments and coring (src/geophysics.js): each of a kind the engine models.
  G.instruments = declare('instrument', (x, it) => {
    const t = { ...DEFAULTS.instrument, ...x };
    if (!INSTRUMENTS.includes(t.kind)) bad(it, 'kind', `kind is one of ${INSTRUMENTS.join(', ')}`);
    const spacing = list(t.spacing).filter((n) => isNum(n) && n > 0 && n <= 4);
    if (!spacing.length) bad(it, 'spacing', 'line spacings in metres, above 0 and at most 4');
    return { name: text(x.name), kind: t.kind, spacing, interval: t.interval, minutes: t.minutes, setup: t.setup, depth: t.depth, probe: t.probe, noise: t.noise, toggle: t.toggle || null };
  });
  // Machines (src/machines.js): a tracked excavator with its toothless ditching bucket.
  G.machines = declare('machine', (x, it) => {
    const t = { ...DEFAULTS.machine, ...x };
    for (const k of ['bucket', 'spit', 'reach', 'tail', 'minutes']) if (!isNum(t[k]) || t[k] <= 0) bad(it, k, `${k} is a number above 0 (metres, or minutes a square metre a spit)`);
    if (!Array.isArray(t.body) || t.body.length !== 2 || !t.body.every((n) => isNum(n) && n > 0)) bad(it, 'body', 'body is [width, length] of the tracks, in metres');
    return { name: text(x.name), model: t.model, bucket: t.bucket, spit: t.spit, reach: t.reach, body: t.body, tail: t.tail, minutes: t.minutes, toggle: t.toggle || null };
  });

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

  // Missions (src/missions.js): funding tiers (what a grant pays for), institutions, funding
  // programmes, and the missions themselves (an institution, a site, a question, a season, a grant).
  G.tiers = declare('tier', (x) => ({
    name: text(x.name), rank: x.rank ?? 0, tools: x.tools ? list(x.tools) : null, instruments: x.instruments ? list(x.instruments) : null, machines: x.machines ? list(x.machines) : [],
    machine_days: x.machine_days ?? 0, samples: isObj(x.samples) ? x.samples : null, specialists: list(x.specialists), team: x.team ?? 2, seats: x.seats ?? 4,
    off: list(x.off), budget: x.budget ?? 0, reputation: x.reputation ?? 0,
  }));
  G.institutions = declare('institution', (x) => ({
    name: text(x.name), kind: x.kind || 'university', city: text(x.city), places: list(x.places), tiers: list(x.tiers), values: isObj(x.values) ? x.values : {}, note: text(x.note),
  }));
  G.funders = declare('funder', (x) => ({ name: text(x.name), kind: x.kind || 'national', tiers: list(x.tiers), note: text(x.note), deadline: x.deadline === true }));
  G.missions = declare('mission', (x, it) => {
    const objectives = [];
    for (const [k, o] of list(x.objectives).entries()) {
      if (!isObj(o) || !OBJECTIVES.includes(o.kind)) { bad(it, `objectives.${k}`, `an objective is { kind = ${OBJECTIVES.join(' | ')}, ... }`); continue; }
      objectives.push({ weight: 1, ...o, text: text(o.text) });
    }
    return {
      place: x.place, institution: x.institution, funder: x.funder || null, tier: x.tier, days: x.days ?? 10, reputation: x.reputation ?? 0, permit: x.permit ?? 0,
      question: text(x.question), brief: text(x.brief), objectives, presets: list(x.presets),
    };
  });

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
  for (const d of [...Object.values(G.instruments), ...Object.values(G.machines)]) if (d.toggle && !G.toggles[d.toggle]) errors.push(`game.toml: ${d.id}: toggle ${d.toggle} is not a toggle`);
  for (const tr of Object.values(G.tiers)) {
    for (const k of tr.tools || []) if (!G.tools[k]) errors.push(`game.toml: tier ${tr.id}: there is no tool ${k}`);
    for (const k of tr.instruments || []) if (!G.instruments[k]) errors.push(`game.toml: tier ${tr.id}: there is no instrument ${k}`);
    for (const k of tr.machines) if (!G.machines[k]) errors.push(`game.toml: tier ${tr.id}: there is no machine ${k}`);
    for (const k of Object.keys(tr.samples || {})) if (!G.samples[k]) errors.push(`game.toml: tier ${tr.id}: there is no sample ${k}`);
  }
  for (const i of Object.values(G.institutions)) for (const k of i.tiers) if (!G.tiers[k]) errors.push(`game.toml: institution ${i.id}: there is no tier ${k}`);
  for (const f of Object.values(G.funders)) for (const k of f.tiers) if (!G.tiers[k]) errors.push(`game.toml: funder ${f.id}: there is no tier ${k}`);
  for (const m of Object.values(G.missions)) {
    if (!G.places[m.place]) errors.push(`game.toml: mission ${m.id}: there is no place ${m.place}`);
    if (!G.institutions[m.institution]) errors.push(`game.toml: mission ${m.id}: there is no institution ${m.institution}`);
    if (m.funder && !G.funders[m.funder]) errors.push(`game.toml: mission ${m.id}: there is no funder ${m.funder}`);
    if (!G.tiers[m.tier]) errors.push(`game.toml: mission ${m.id}: there is no tier ${m.tier}`);
  }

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
