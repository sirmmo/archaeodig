// Exports of an excavation record (src/record.js), as files other programs read:
//
//   matrixCsv     the Harris matrix as a relation table (from, relation, to, trench, period, phase,
//                 description), the words in Italian or English; Strata's `edges` reader and
//                 spreadsheets take it
//   matrixLst     the .lst list of BASP Harris / ArchEd / Stratify, in Stratify's extended form
//                 (unit type, phase, period, description, first and last year, part of a trench)
//   matrixGraphml GraphML for yEd, Gephi or igraph: arrows from the later unit to the earlier, edge
//                 labels naming the relation, trenches as groups
//   strataSource  a Strata source folder (site.json, contexts.csv, statements.csv, finds.csv): what
//                 `strata build` loads, lossless (finds, periods with their years, the site's Wikidata)
//   strataBundle  the .strata.json bundle Strata's viewer opens (https://www.openhistorymap.org/strata/),
//                 written here the way `strata convert` writes it, with its checks run
//   findsCsv      the find register
//   collection    the finds as a Wunderkammer collection (https://ingmmo.com/wunderkammer/)
//   zip           several files in one .zip (stored, not compressed)
//
// Strata (https://github.com/openhistorymap/strata, Apache-2.0) is by Open History Map; the
// graph schema and the checks below follow its strata/schema.cypher and strata/checks.py.
import { WORDS } from './record.js';

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(';') : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csv = (rows) => `${rows.map((r) => r.map(csvCell).join(',')).join('\n')}\n`;
const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** The relation table: every row a statement, each unit described on its first row. */
export function matrixCsv(rec, lang = rec.lang) {
  const W = WORDS[lang] || WORDS.en;
  const ctx = new Map(rec.contexts.map((c) => [c.id, c]));
  const rows = [['from', 'relation', 'to', 'trench', 'period', 'phase', 'description']];
  const described = new Set();
  const row = (a, word, b) => {
    const c = ctx.get(a);
    const first = !described.has(a);
    described.add(a);
    rows.push([a, W[word] || word, b, c?.trench || '', first ? c?.period || '' : '', first ? c?.phase || '' : '', first ? oneLine(c?.description) : '']);
  };
  for (const s of rec.statements) row(s.a, s.word, s.b);
  // Units only ever named on the right: one of their statements again, from their side.
  const inverse = { above: 'below', below: 'above', cuts: 'cut_by', cut_by: 'cuts', fills: 'filled_by', filled_by: 'fills', abuts: 'abutted_by', abutted_by: 'abuts', same: 'same' };
  for (const s of rec.statements) if (!described.has(s.b)) row(s.b, inverse[s.word] || 'below', s.a);
  return csv(rows);
}

/** The .lst list (Stratify's extended form). "above: X" under a unit U says X lies above U. */
export function matrixLst(rec) {
  const above = new Map(); const below = new Map(); const equal = new Map();
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  for (const s of rec.statements) {
    if (s.rel === 'same') { add(equal, s.later, s.earlier); add(equal, s.earlier, s.later); continue; }
    add(above, s.earlier, s.later);
    add(below, s.later, s.earlier);
  }
  const ids = rec.contexts.map((c) => c.id);
  const sorted = (m, k) => [...(m.get(k) || [])].sort((a, b) => Number(a) - Number(b)).join(', ');
  const name = String(rec.site.id).replace(/\s+/g, '_');
  const out = [`               Stratigraphic Dataset ${name}`, '', '  Name'];
  for (const tr of [...new Set(rec.contexts.map((c) => c.trench).filter(Boolean))]) {
    out.push(tr, '            Unit class: group');
  }
  for (const id of ids) {
    const c = rec.contexts.find((x) => x.id === id);
    out.push(id);
    out.push(`            above: ${sorted(above, id)}`);
    out.push('            contemporary with: ');
    out.push(`            equal to: ${sorted(equal, id)}`);
    out.push(`            below: ${sorted(below, id)}`);
    if (c.trench) out.push(`            part of: ${c.trench}`);
    out.push('            Unit class: context');
    if (c.kind) out.push(`            Unit type: ${c.kind}`);
    if (c.phase) out.push(`            Phase: ${c.phase}`);
    if (c.period) out.push(`            Period: ${oneLine(c.period)}`);
    if (c.description) out.push(`            Description: ${oneLine(c.description)}`);
    if (c.from !== null && c.from !== undefined) out.push(`            first year: ${c.from}`);
    if (c.to !== null && c.to !== undefined) out.push(`            last year: ${c.to}`);
  }
  return `${out.join('\r\n')}\r\n`;
}

/** GraphML (yEd flavour): trenches as groups, labelled edges from later to earlier. */
export function matrixGraphml(rec, lang = rec.lang) {
  const W = WORDS[lang] || WORDS.en;
  const node = (c) => `<node id="n${xml(c.id)}"><data key="d0"><y:ShapeNode><y:NodeLabel>${xml(c.id)}</y:NodeLabel></y:ShapeNode></data><data key="d2">${xml(oneLine(c.description))}</data><data key="d3">${xml(c.kind)}</data><data key="d4">${xml(c.phase)}</data></node>`;
  const groups = new Map();
  for (const c of rec.contexts) { const g = c.trench || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
  const body = [];
  for (const [g, cs] of groups) {
    if (!g) { body.push(...cs.map(node)); continue; }
    body.push(`<node id="g${xml(g)}" yfiles.foldertype="group"><data key="d0"><y:ProxyAutoBoundsNode><y:Realizers active="0"><y:GroupNode><y:NodeLabel>${xml(g)}</y:NodeLabel></y:GroupNode></y:Realizers></y:ProxyAutoBoundsNode></data><graph id="g${xml(g)}:" edgedefault="directed">`);
    body.push(...cs.map(node));
    body.push('</graph></node>');
  }
  rec.statements.forEach((s, i) => {
    const [from, to] = s.rel === 'same' ? [s.a, s.b] : [s.later, s.earlier];
    const word = s.rel === 'same' ? W.same : W[s.rel] || s.rel;
    body.push(`<edge id="e${i}" source="n${xml(from)}" target="n${xml(to)}"><data key="d1"><y:PolyLineEdge><y:EdgeLabel>${xml(word)}</y:EdgeLabel></y:PolyLineEdge></data><data key="d5">${xml(word)}</data></edge>`);
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:y="http://www.yworks.com/xml/graphml">
  <key for="node" id="d0" yfiles.type="nodegraphics"/>
  <key for="edge" id="d1" yfiles.type="edgegraphics"/>
  <key for="node" id="d2" attr.name="description" attr.type="string"/>
  <key for="node" id="d3" attr.name="type" attr.type="string"/>
  <key for="node" id="d4" attr.name="phase" attr.type="string"/>
  <key for="edge" id="d5" attr.name="relation" attr.type="string"/>
  <graph id="G" edgedefault="directed">
${body.join('\n')}
  </graph>
</graphml>
`;
}

/** The find register as CSV. */
export function findsCsv(rec) {
  const rows = [['n', 'find', 'name', 'category', 'material', 'us', 'trench', 'bag', 'recovered', 'x_m', 'y_m', 'z_m', 'from', 'to', 'damaged', 'excavator']];
  for (const f of rec.finds) rows.push([f.n, f.type, f.name, f.category, f.material || '', f.us, f.trench, f.bag, f.how, f.x, f.y, f.z, f.from, f.to, f.damaged ? 'yes' : '', f.by]);
  return csv(rows);
}

// ---------------------------------------------------------------------------------------------
// Strata.
const STRATA_VERB = { above: 'above', cuts: 'cuts', fills: 'fills', abuts: 'abuts', same: 'equals' };
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'site';

/** Strata's id for the site, and the source shape its importer (strata/importers/load.py) loads. */
export function strataSource(rec, opts = {}) {
  const sid = slug(opts.site || `${rec.site.id}${rec.truth ? '-truth' : ''}`);
  const uid = (id) => `${sid}:${id}`;
  const site = {
    id: sid, name: `${rec.site.name}${rec.truth ? ' (ground truth)' : ''}`, source: `ArchaeoDig / OpenStrata dig, seed ${rec.site.seed}${rec.truth ? ' (the site as it was generated)' : ''}`,
    source_uri: opts.uri || '', license: 'CC0-1.0', license_label: 'CC0 1.0 (a game record; the site is a fictional reconstruction)',
    ...(rec.site.wikidata ? { wikidata: rec.site.wikidata } : {}), ...(rec.site.osm ? { osm: rec.site.osm } : {}),
    ...(rec.site.lat !== null && rec.site.lon !== null ? { location: [rec.site.lat, rec.site.lon] } : {}), fictional: true,
  };
  const contexts = rec.contexts.map((c) => clean({
    uid: uid(c.id), label: c.label, path: c.trench ? `${c.trench}/${c.label}` : c.label, trench: c.trench || null, type: c.kind || null,
    period_label: c.period || null, phase: c.phase || null, description: c.description || null, start_year: c.from, end_year: c.to,
    top_depth: c.top, bottom_depth: c.bottom, colour: c.colour || null, texture: c.texture || null, interpretation: c.interpText || null,
  }));
  const statements = rec.statements.map((s) => ({
    subject: uid(s.a), verb: verbOfWord(s.word), object: uid(s.b), source: `${s.by ? `${s.by}, ` : ''}${s.text || s.word}`,
  }));
  const finds = rec.finds.filter((f) => f.us).map((f) => clean({
    uid: `${sid}:${f.id}`, label: `${f.id} ${f.name}`, context: uid(f.us), bag: f.bag, category: f.category, material: f.material || null,
    type: f.type, start_year: f.from, end_year: f.to, x: f.x, y: f.y, z: f.z, recovered: f.how, taxon_uri: f.gbif || null, taxon: f.taxon || null,
  }));
  return { site, contexts, statements, finds };
}
function verbOfWord(w) {
  return { above: 'above', below: 'below', cuts: 'cuts', cut_by: 'cut_by', fills: 'fills', filled_by: 'filled_by', abuts: 'abuts', abutted_by: 'abuts', same: 'equals' }[w] || STRATA_VERB[w] || 'above';
}
function clean(o) { const out = {}; for (const [k, v] of Object.entries(o)) if (v !== null && v !== undefined && v !== '') out[k] = v; return out; }

/** The Strata source folder as files: { 'site.json': text, 'contexts.csv': ..., ... }. */
export function strataFiles(rec, opts = {}) {
  const src = strataSource(rec, opts);
  const table = (rows, cols) => csv([cols, ...rows.map((r) => cols.map((c) => r[c] ?? ''))]);
  const ccols = ['uid', 'label', 'path', 'trench', 'type', 'period_label', 'phase', 'description', 'start_year', 'end_year', 'top_depth', 'bottom_depth', 'colour', 'texture', 'interpretation'];
  const fcols = ['uid', 'label', 'context', 'bag', 'category', 'material', 'type', 'start_year', 'end_year', 'x', 'y', 'z', 'recovered', 'taxon_uri', 'taxon'];
  return {
    'site.json': `${JSON.stringify(src.site, null, 2)}\n`,
    'contexts.csv': table(src.contexts, ccols),
    'statements.csv': table(src.statements, ['subject', 'verb', 'object', 'source']),
    'finds.csv': table(src.finds, fcols),
  };
}

// The relations, verbs and canonical edges, as strata/importers/load.py makes them.
const VERBS = {
  above: ['ABOVE', true], below: ['ABOVE', false], cuts: ['ABOVE', true], cut_by: ['ABOVE', false], fills: ['ABOVE', true], filled_by: ['ABOVE', false],
  equals: ['SAME_AS', true], abuts: ['ABUTS', true],
};
const CANONICAL = { below: 'above', cut_by: 'cuts', filled_by: 'fills' };
const SEVERITY = { self_contradiction: 'error', enclosed: 'info', conflicting_records: 'error', cut_or_cover: 'warning', cycle: 'error', same_as_conflict: 'error', elevation_conflict: 'warning', period_inversion: 'warning' };
const SCHEMA = [
  'CREATE CONSTRAINT site_id IF NOT EXISTS FOR (s:Site) REQUIRE s.id IS UNIQUE',
  'CREATE CONSTRAINT trench_uid IF NOT EXISTS FOR (t:Trench) REQUIRE t.uid IS UNIQUE',
  'CREATE CONSTRAINT context_uid IF NOT EXISTS FOR (c:Context) REQUIRE c.uid IS UNIQUE',
  'CREATE CONSTRAINT find_uid IF NOT EXISTS FOR (f:Find) REQUIRE f.uid IS UNIQUE',
  'CREATE CONSTRAINT period_uid IF NOT EXISTS FOR (p:Period) REQUIRE p.uid IS UNIQUE',
  'CREATE CONSTRAINT phase_uid IF NOT EXISTS FOR (p:Phase) REQUIRE p.uid IS UNIQUE',
  'CREATE CONSTRAINT taxon_uri IF NOT EXISTS FOR (t:Taxon) REQUIRE t.uri IS UNIQUE',
  'CREATE CONSTRAINT edit_id IF NOT EXISTS FOR (e:Edit) REQUIRE e.id IS UNIQUE',
  'CREATE CONSTRAINT issue_id IF NOT EXISTS FOR (i:Issue) REQUIRE i.id IS UNIQUE',
  'CREATE INDEX context_site IF NOT EXISTS FOR (c:Context) ON (c.site)',
  'CREATE INDEX context_label IF NOT EXISTS FOR (c:Context) ON (c.label)',
  'CREATE INDEX context_depth IF NOT EXISTS FOR (c:Context) ON (c.depth)',
  'CREATE INDEX find_label IF NOT EXISTS FOR (f:Find) ON (f.label)',
  'CREATE INDEX issue_kind IF NOT EXISTS FOR (i:Issue) ON (i.kind)',
];
const KEYS = { Site: 'id', Trench: 'uid', Context: 'uid', Find: 'uid', Period: 'uid', Phase: 'uid', Taxon: 'uri', Issue: 'id' };

/** Strata's checks on the canonical edges (strata/checks.py, run in memory): depth, contested, redundant, issues. */
export function strataChecks(src) {
  const sid = src.site.id;
  const ctx = new Map(src.contexts.map((c) => [c.uid, { ...c }]));
  // Canonical edges: one per (type, upper, lower), with the verbs and who stated them.
  const edges = new Map();
  for (const s of src.statements) {
    const [rel, first] = VERBS[s.verb];
    let a = first ? s.subject : s.object; let b = first ? s.object : s.subject;
    if (rel === 'SAME_AS' || rel === 'ABUTS') [a, b] = [a, b].sort();
    if (a === b) continue;
    const key = `${rel}|${a}|${b}`;
    const e = edges.get(key) || { rel, a, b, verbs: new Set(), stated_by: new Set(), sources: new Set() };
    e.verbs.add(CANONICAL[s.verb] || s.verb); e.stated_by.add(s.subject); if (s.source) e.sources.add(s.source);
    edges.set(key, e);
  }
  const above = [...edges.values()].filter((e) => e.rel === 'ABOVE');
  const issues = [];
  const pathOf = (u) => ctx.get(u)?.path || u;
  // Two-unit loops: both set aside.
  for (const e1 of above) {
    if (e1.contested || !(e1.a < e1.b)) continue;
    const e2 = above.find((x) => x.a === e1.b && x.b === e1.a);
    if (!e2) continue;
    e1.contested = true; e2.contested = true;
    const shared = [...e1.stated_by].filter((x) => e2.stated_by.has(x));
    const within = [...edges.values()].some((x) => x.rel === 'WITHIN' && ((x.a === e1.a && x.b === e1.b) || (x.a === e1.b && x.b === e1.a)));
    let kind;
    if (shared.length && within) kind = 'enclosed';
    else if (shared.length) kind = 'self_contradiction';
    else if ([...e1.verbs].sort().join() !== [...e2.verbs].sort().join()) kind = 'cut_or_cover';
    else kind = 'conflicting_records';
    issues.push({ kind, uids: [e1.a, e1.b], detail: `${pathOf(e1.a)} and ${pathOf(e1.b)} are each recorded as later than the other.`, records: [...new Set([...e1.stated_by, ...e2.stated_by])].sort() });
  }
  // Depth by peeling; a longer loop gets its closing edge contested, then peel again.
  const live = () => above.filter((e) => !e.contested);
  let structure;
  for (let round = 0; round < 25; round++) {
    const depth = new Map();
    let layer = 0;
    for (;;) {
      const L = [...ctx.keys()].filter((u) => !depth.has(u) && !live().some((e) => e.b === u && !depth.has(e.a)));
      if (!L.length) break;
      for (const u of L) depth.set(u, layer);
      layer++;
    }
    const stuck = [...ctx.keys()].filter((u) => !depth.has(u));
    structure = { layers: layer, unordered: stuck.length, depth };
    if (!stuck.length) break;
    // As strata/checks.py does: every edge between unplaced units that closes a loop, one per
    // distinct set of units in the loop, is set aside in the same round.
    const st = new Set(stuck);
    const es = live();
    const seen = new Set();
    const closing = [];
    for (const e of es) {
      if (!st.has(e.a) || !st.has(e.b)) continue;
      const loop = path(es, e.b, e.a);
      if (!loop) continue;
      const key = [...loop].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      closing.push(e);
      issues.push({ kind: 'cycle', uids: loop, detail: `Loop in the recorded order: ${[...loop, loop[0]].map(pathOf).join(' above ')}.` });
    }
    if (!closing.length) break;
    for (const e of closing) e.contested = true;
  }
  for (const [u, d] of structure.depth) ctx.get(u).depth = d;
  // Same-as pairs one above the other.
  for (const e of edges.values()) {
    if (e.rel !== 'SAME_AS') continue;
    const [a, b] = [e.a, e.b];
    if (reach(live(), a, b) || reach(live(), b, a)) issues.push({ kind: 'same_as_conflict', uids: [a, b], detail: `${pathOf(a)} and ${pathOf(b)} are recorded as the same unit, but one lies above the other.` });
  }
  // Elevations and periods.
  for (const e of live()) {
    const A = ctx.get(e.a); const B = ctx.get(e.b);
    if (!e.verbs.has('cuts') && A.top_depth !== undefined && B.bottom_depth !== undefined && A.top_depth < B.bottom_depth - 0.05) issues.push({ kind: 'elevation_conflict', uids: [e.a, e.b], records: [...e.stated_by], detail: `${pathOf(e.a)} is recorded above ${pathOf(e.b)}, but its top is lower than the other's bottom.` });
    if (A.period_label && B.period_label && A.end_year !== undefined && B.start_year !== undefined && A.end_year <= B.start_year && A.start_year < B.start_year) issues.push({ kind: 'period_inversion', uids: [e.a, e.b], records: [...e.stated_by], detail: `${pathOf(e.a)} (${A.period_label}) lies above ${pathOf(e.b)} (${B.period_label}), a later period.` });
  }
  // Redundant: implied by a longer path.
  for (const e of live()) {
    const da = ctx.get(e.a).depth; const db = ctx.get(e.b).depth;
    if (db - da > 1 && live().some((x) => x !== e && x.a === e.a && ctx.get(x.b).depth < db && reach(live(), x.b, e.b))) e.redundant = true;
  }
  const seen = new Set();
  const list = [];
  for (const i of issues) {
    const id = `${sid}:${i.kind}:${fnv(i.uids.join('|'))}`;
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({ id, site: sid, kind: i.kind, severity: SEVERITY[i.kind], detail: i.detail, records: i.records || [], status: 'open', uids: i.uids });
  }
  return { contexts: [...ctx.values()], edges: [...edges.values()], issues: list, structure: { layers: structure.layers, unordered: structure.unordered } };
}
function reach(es, from, to) {
  const seen = new Set([from]); const q = [from];
  while (q.length) { const n = q.shift(); for (const e of es) if (e.a === n && !seen.has(e.b)) { if (e.b === to) return true; seen.add(e.b); q.push(e.b); } }
  return false;
}
function path(es, from, to) {
  const prev = new Map([[from, null]]); const q = [from];
  while (q.length) {
    const n = q.shift();
    if (n === to) { const out = []; let k = to; while (k !== null) { out.unshift(k); k = prev.get(k); } return out; }
    for (const e of es) if (e.a === n && !prev.has(e.b)) { prev.set(e.b, n); q.push(e.b); }
  }
  return null;
}
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16).padStart(8, '0').slice(0, 10); }

/** The viewer bundle: { format: 'strata-web', version: 1, dataset, parts: [core, finds] }. */
export function strataBundle(rec, opts = {}) {
  const src = strataSource(rec, opts);
  const sid = src.site.id;
  const ch = strataChecks(src);
  const built = opts.built || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const nodes = { Site: [], Trench: [], Context: [], Period: [], Phase: [], Issue: [], Find: [], Taxon: [] };
  const rels = {};
  const edge = (type, la, lb, a, b, p = {}) => { const k = `${type}|${la}|${lb}`; (rels[k] ||= { type, from: [la, KEYS[la]], to: [lb, KEYS[lb]], rows: [] }).rows.push([a, b, p]); };
  const { location, ...siteProps } = src.site;
  nodes.Site.push({ p: siteProps, ...(location ? { pt: { location: { latitude: location[0], longitude: location[1] } } } : {}) });
  const trenches = [...new Set(src.contexts.map((c) => c.trench).filter(Boolean))].sort();
  for (const t of trenches) { nodes.Trench.push({ p: { uid: `${sid}:${t}`, name: t, site: sid } }); edge('IN_SITE', 'Trench', 'Site', `${sid}:${t}`, sid); }
  for (const c of ch.contexts) {
    nodes.Context.push({ p: { ...c, site: sid } });
    if (c.trench) edge('IN_TRENCH', 'Context', 'Trench', c.uid, `${sid}:${c.trench}`); else edge('IN_SITE', 'Context', 'Site', c.uid, sid);
  }
  for (const e of ch.edges) {
    const p = { verbs: [...e.verbs].sort(), stated_by: [...e.stated_by].sort(), sources: [...e.sources].sort(), ...(e.redundant ? { redundant: true } : {}) };
    edge(e.rel === 'ABOVE' && e.contested ? 'CONTESTED' : e.rel, 'Context', 'Context', e.a, e.b, p);
  }
  // Periods from the contexts' period labels (with the years recorded), phases by name.
  const periods = new Map();
  for (const c of src.contexts) {
    if (!c.period_label) continue;
    const id = `${sid}:${slug(c.period_label)}`;
    if (!periods.has(id)) periods.set(id, { uid: id, site: sid, name: c.period_label, ...(c.start_year !== undefined ? { start_year: c.start_year, end_year: c.end_year } : {}) });
    edge('DATED_TO', 'Context', 'Period', c.uid, id, { basis: 'tentative' });
  }
  for (const p of periods.values()) { nodes.Period.push({ p }); edge('OF_SITE', 'Period', 'Site', p.uid, sid); }
  for (const ph of [...new Set(src.contexts.map((c) => c.phase).filter(Boolean))].sort()) { nodes.Phase.push({ p: { uid: `${sid}:${ph}`, site: sid, name: ph } }); edge('OF_SITE', 'Phase', 'Site', `${sid}:${ph}`, sid); }
  for (const c of src.contexts) if (c.phase) edge('IN_PHASE', 'Context', 'Phase', c.uid, `${sid}:${c.phase}`);
  for (const i of ch.issues) {
    const { uids, ...p } = i;
    nodes.Issue.push({ p });
    uids.forEach((u, k) => edge('INVOLVES', 'Issue', 'Context', i.id, u, { position: k }));
  }
  const taxa = new Map();
  for (const f of src.finds) {
    const { context, bag, taxon_uri: tu, taxon, ...p } = f;
    nodes.Find.push({ p: { ...p, site: sid } });
    edge('FROM', 'Find', 'Context', f.uid, context, bag ? { bag } : {});
    if (tu) { if (!taxa.has(tu)) taxa.set(tu, { uri: tu, name: taxon || tu }); edge('IDENTIFIED_AS', 'Find', 'Taxon', f.uid, tu); }
  }
  for (const t of taxa.values()) nodes.Taxon.push({ p: t });
  const LATER = new Set(['Find', 'Taxon']); const LATER_RELS = new Set(['FROM', 'IDENTIFIED_AS', 'ABUTS']);
  const part = (name) => ({ nodes: [], edges: [], meta: { part: name, dataset: sid, built, schema: name === 'core' ? SCHEMA : [] } });
  const core = part('core'); const finds = part('finds');
  for (const label of Object.keys(nodes).sort()) {
    if (!nodes[label].length) continue;
    const key = KEYS[label];
    const rows = nodes[label].slice().sort((a, b) => String(a.p[key]).localeCompare(String(b.p[key])));
    (LATER.has(label) ? finds : core).nodes.push({ label, key, rows });
  }
  for (const k of Object.keys(rels).sort()) {
    const r = rels[k];
    const later = LATER_RELS.has(r.type) || LATER.has(r.from[0]) || LATER.has(r.to[0]);
    (later ? finds : core).edges.push(r);
  }
  const dataset = { id: sid, name: src.site.name, source: src.site.source, source_uri: src.site.source_uri || null, license: src.site.license_label, built, store: 'archaeodig' };
  return { format: 'strata-web', version: 1, dataset, parts: [core, finds], issues: ch.issues.map(({ kind, severity, detail, uids }) => ({ kind, severity, detail, uids })) };
}

// ---------------------------------------------------------------------------------------------
// Wunderkammer.
const ERA = [['antiquity', -100000, 299], ['late-antiquity', 300, 599], ['middle-ages', 600, 1399], ['renaissance', 1400, 1599], ['baroque', 1600, 1699], ['early-18th', 1700, 1750]];
const eraOf = (y) => (ERA.find(([, a, b]) => y >= a && y <= b) || ERA[ERA.length - 1])[0];

/**
 * The register as a Wunderkammer collection: Wunderkammer's own work fields (tags from its
 * vocabulary: each find's `wk` in the game, else the site's defaults), an `excavation` object with
 * the dig's record, and a drawing per find from `images` (find n -> data URI). Human remains are
 * never exported: they are not collection pieces.
 */
export function collection(rec, opts = {}) {
  const lang = opts.lang || rec.lang;
  const deposit = opts.deposit || (lang === 'it' ? 'Deposito dello scavo (finzione)' : 'Dig deposit (fictional)');
  const base = opts.wk || {};
  const sid = slug(rec.site.id);
  const fmt = (y) => (y < 0 ? `${-y} BC` : `AD ${y}`);
  // Finds without tags of their own (bones, seeds, charcoal, tiles) take the dig's usual culture and
  // place, and a kind and material from their category.
  const usual = (k) => { const n = {}; for (const f of rec.finds) if (f.wk?.[k]) n[f.wk[k]] = (n[f.wk[k]] || 0) + 1; return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const site = { culture: usual('culture'), place: usual('place') };
  const byCategory = {
    bone: { type: 'naturalia', material: 'ivory', subject: 'nature' }, seed: { type: 'naturalia', material: 'natural', subject: 'nature' },
    charcoal: { type: 'naturalia', material: 'natural', subject: 'nature' }, shell: { type: 'naturalia', material: 'natural', subject: 'nature' },
    tile: { type: 'ceramic', material: 'clay' }, pottery: { type: 'ceramic', material: 'clay' }, coin: { type: 'coin', material: 'bronze', subject: 'power' },
    metal: { type: 'metalwork', material: 'iron' }, glass: { type: 'ceramic', material: 'glass' }, flint: { type: 'scientific', material: 'stone' }, stone: { type: 'sculpture', material: 'stone' },
  };
  const works = rec.finds.filter((f) => !f.human).map((f) => {
    const year = Math.round((f.from + f.to) / 2);
    const wk = { era: eraOf(year), subject: 'everyday', ...base, ...(f.wk ? {} : { ...Object.fromEntries(Object.entries(site).filter(([, v]) => v)), ...(byCategory[f.category] || {}) }), ...(f.wk || {}) };
    const ctx = rec.contexts.find((c) => c.id === f.us);
    return {
      id: `dig-${sid}-${f.id}`.slice(0, 64), title: `${f.name}${f.us ? `, US ${f.us}` : ''}`, maker: 'unknown', date: `c. ${fmt(f.from)} – ${fmt(f.to)}`,
      year, year_start: f.from, year_end: f.to, tags: { type: wk.type, culture: wk.culture, era: wk.era, place: wk.place, subject: wk.subject, material: wk.material },
      medium: f.material || f.category, museum: deposit, accession: f.bag, credit: `Excavated in ArchaeoDig${f.by ? ` by ${f.by}` : ''}`,
      source: 'archaeodig', source_url: opts.url || 'https://ingmmo.com/archaeodig/', image: opts.images?.[f.n] || '', image_licence: 'CC0', image_credit: 'Rendered by ArchaeoDig',
      set: 'excavated', rights: 'public domain', rights_reason: 'a game object rendered by ArchaeoDig',
      provenance: {
        text: `Excavated at ${rec.site.name} (a fictional reconstruction${rec.site.kind === 'osm' ? ', not the real stratigraphy' : ''}), trench ${f.trench || '—'}, US ${f.us || '—'}${ctx?.interpText ? ` (${ctx.interpText})` : ''}, ${f.how === 'sieve' ? 'found in the sieve' : `at x ${f.x} y ${f.y} z ${f.z} m`}; dig seed ${rec.site.seed}.`,
        from: 'ArchaeoDig find register', flags: ['excavated'], claim: null,
      },
      excavation: {
        game: 'archaeodig', site: sid, site_name: rec.site.name, fictional: true, wikidata: rec.site.wikidata || '', osm: rec.site.osm || '',
        trench: f.trench || '', us: f.us ? Number(f.us) : null, us_type: ctx?.kind || '', us_interpretation: ctx?.interpText || '', find: f.id, bag: f.bag, category: f.category,
        coords: f.x === null ? null : [f.x, f.y, f.z], recovered: f.how === 'sieve' ? 'sieve' : 'in-situ', date_range: [f.from, f.to], excavator: f.by || '',
        seed: rec.site.seed, fingerprint: opts.fingerprint || '', deposit, lang,
      },
    };
  });
  return {
    format: 'wunderkammer-collection', version: 1, id: `archaeodig-${sid}-${String(rec.site.seed).replace(/[^A-Za-z0-9-]/g, '').slice(0, 24)}`, generator: opts.generator || 'OpenStrata',
    built: opts.built || new Date().toISOString().slice(0, 10), title: `${lang === 'it' ? 'Reperti da' : 'Finds from'} ${rec.site.name} (ArchaeoDig)`,
    source: { name: 'ArchaeoDig excavation register', url: opts.url || 'https://ingmmo.com/archaeodig/', licence: 'CC0 1.0 (data and rendered images)', fictional: true },
    works,
  };
}

// ---------------------------------------------------------------------------------------------
/** A .zip of text files, stored without compression (every unzip reads it). Returns a Uint8Array. */
export function zip(files) {
  const enc = new TextEncoder();
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const parts = []; const central = []; let offset = 0;
  const u16 = (n) => [n & 0xff, (n >>> 8) & 0xff];
  const u32 = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const nm = enc.encode(name);
    const crc = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0)];
    parts.push(Uint8Array.from(head), nm, data);
    central.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), nm);
    offset += head.length + nm.length + data.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const end = Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Object.keys(files).length), ...u16(Object.keys(files).length), ...u32(csize), ...u32(offset), ...u16(0)]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let k = 0;
  for (const p of all) { out.set(p, k); k += p.length; }
  return out;
}
