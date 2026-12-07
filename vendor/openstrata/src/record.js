// The excavation record, as one plain object every export is written from: the site, its
// trenches, the contexts (US) with their sheets, the statements of the matrix as recorded, the
// finds, the phases. `record(G, st)` is what the diggers wrote; `record(G, st, { truth: true })`
// is the site as it really was (every unit the history made and still in the ground, its true
// relations, every find), for teaching and for comparing.
import { runtime, trueUnitOf, coords, slots } from './engine.js';
import { makeTexts, named } from './i18n.js';

/** The words of the relations, as each language records them (and Strata reads them). */
export const WORDS = {
  it: { above: 'copre', below: 'coperto da', cuts: 'taglia', cut_by: 'tagliato da', fills: 'riempie', filled_by: 'riempito da', abuts: 'si appoggia a', abutted_by: 'gli si appoggia', same: 'uguale a' },
  en: { above: 'above', below: 'below', cuts: 'cuts', cut_by: 'cut by', fills: 'fills', filled_by: 'filled by', abuts: 'abuts', abutted_by: 'abutted by', same: 'same as' },
};

const elev = (S, z) => +(((z + 1) - (S.datum ?? 0)) * S.voxel).toFixed(2);

export function record(G, st, opts = {}) {
  const rt = runtime(G, st);
  const S = rt.S;
  const lang = opts.lang || G.language;
  const t = makeTexts(G, lang);
  coords(S, 0, 0, 0);   // sets the datum
  const place = st.place ? G.places[st.place] : null;
  const meta = st.meta || {};
  const site = {
    id: meta.id || st.place || st.site, name: meta.name || (place ? t(`place.${place.id}.name`) : st.site), site: st.site, seed: st.seed,
    wikidata: meta.wikidata || place?.wikidata || '', osm: meta.osm || '', lat: meta.lat ?? place?.lat ?? null, lon: meta.lon ?? place?.lon ?? null,
    fictional: true, kind: place?.kind || meta.kind || 'osm', refs: [...(place?.refs || []), ...(meta.refs || [])], voxel: S.voxel, size: [S.nx, S.ny, S.nz],
    note: place ? t(`place.${place.id}.note`) : meta.note || '',
  };
  const trenchName = (slot) => `T${slot + 1}`;
  const slotOf = (x, y) => {
    const tr = st.trenches.find((q) => x >= q.box[0] && x <= q.box[2] && y >= q.box[1] && y <= q.box[3]);
    if (tr) return tr.slot;
    const s = slots(S).find((q) => x >= q.box[0] && x <= q.box[2] && y >= q.box[1] && y <= q.box[3]);
    return s ? s.slot : 0;
  };
  const interpName = (k) => (k ? (t.has(`interp.${k}`) ? t(`interp.${k}`) : k.replace(/-/g, ' ')) : '');
  const kindName = (k) => (k ? (t.has(`kind.${k}`) ? t(`kind.${k}`) : k) : '');

  if (opts.truth) return truthRecord(G, st, rt, S, site, lang, t, trenchName, slotOf, interpName, kindName);

  // Where each US's soil is, and its height.
  const ext = new Map();
  for (let i = 0; i < rt.attr.length; i++) {
    const n = rt.attr[i];
    if (!n) continue;
    const z = Math.floor(i / (S.nx * S.ny));
    const x = i % S.nx; const y = Math.floor(i / S.nx) % S.ny;
    const e = ext.get(n) || { top: -1, bottom: 1e9, sx: 0, sy: 0, k: 0 };
    e.top = Math.max(e.top, z); e.bottom = Math.min(e.bottom, z); e.sx += x; e.sy += y; e.k++;
    ext.set(n, e);
  }
  const phaseOf = new Map();
  for (const ph of st.phases) for (const n of ph.us) phaseOf.set(n, ph);
  const contexts = st.us.map((u) => {
    const e = ext.get(u.n);
    const of = u.of ? st.us.find((x) => x.n === u.of) : null;
    const xy = u.origin ? u.origin : e ? [Math.round(e.sx / e.k), Math.round(e.sy / e.k)] : of?.origin || [0, 0];
    const ph = phaseOf.get(u.n);
    const s = u.sheet || {};
    return {
      id: String(u.n), n: u.n, label: `US ${u.n}`, trench: trenchName(slotOf(xy[0], xy[1])), kind: s.kind || '', interp: s.interp || '', interpText: interpName(s.interp),
      description: s.description || interpName(s.interp) || '', colour: s.colour || '', texture: s.texture || '', compaction: s.compaction || '', inclusions: s.inclusions || [],
      phase: ph ? ph.id : '', period: ph ? (ph.name || ph.id) : '', from: ph?.from ?? null, to: ph?.to ?? null,
      top: e ? elev(S, e.top) : null, bottom: e ? elev(S, e.bottom - 1) : null, by: st.players[u.by]?.name || '', volume: u.vol, photo: !!u.photo,
      truth: trueUnitOf(st, u),
    };
  });
  const statements = st.edges.map((e) => ({
    a: String(e.wa ?? e.a), word: e.word || e.rel, b: String(e.wb ?? e.b), rel: e.rel, later: String(e.a), earlier: String(e.b),
    by: st.players[e.by]?.name || '', text: WORDS[lang]?.[e.word || e.rel] || e.word,
  }));
  const finds = st.finds.map((f) => findRow(G, st, S, f, lang, contexts, site));
  const phases = st.phases.map((p) => ({ id: p.id, name: p.name || p.id, from: p.from, to: p.to, us: p.us.map(String), by: st.players[p.by]?.name || '' }));
  const samples = st.samples.map((s) => ({ ...s, us: String(s.us), by: st.players[s.by]?.name || '' }));
  return { site, truth: false, lang, contexts, statements, finds, phases, samples, notes: st.notes.map((n) => ({ by: st.players[n.by]?.name || '', text: n.text })), trenches: st.trenches.map((q) => ({ id: trenchName(q.slot), box: q.box, by: st.players[q.by]?.name || '' })) };
}

function findRow(G, st, S, f, lang, contexts, site) {
  const def = G.finds[f.type];
  const ctx = f.us !== null && f.us !== undefined ? contexts.find((c) => c.n === f.us) : null;
  const sf = S.finds[f.find - 1];
  const code = String(site.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'SITE';
  return {
    n: f.n, id: `F${f.n}`, type: f.type, name: named(def.name, lang), category: def.category, material: def.material, culture: def.culture,
    us: ctx ? ctx.id : '', trench: ctx ? ctx.trench : '', bag: `${code}-${ctx ? ctx.id : 'X'}-${f.n}`, how: f.how, damaged: f.damaged, human: f.human,
    x: f.coords ? f.coords[0] : null, y: f.coords ? f.coords[1] : null, z: f.coords ? f.coords[2] : null, from: def.from, to: def.to,
    by: st.players[f.by]?.name || '', taxon: def.taxon || '', gbif: def.gbif || '', wk: def.wk || null, model: def.model, color: def.color,
    trueUnit: sf ? sf.unit : null, residual: sf ? sf.residual : false, intrusive: sf ? sf.intrusive : false,
  };
}

function truthRecord(G, st, rt, S, site, lang, t, trenchName, slotOf, interpName, kindName) {
  const units = S.units.slice(1).filter((u) => !u.lost);
  const keep = new Set(units.map((u) => u.id));
  const phases = S.phases.map((p) => ({ id: p.id, name: t.has(`phase.${p.id}`) ? t(`phase.${p.id}`) : p.id, from: p.from, to: p.to, us: units.filter((u) => u.phase === p.id).map((u) => String(u.id)) }));
  const contexts = units.map((u) => {
    const soil = G.soils[u.soil];
    const ph = S.phases.find((p) => p.id === u.phase);
    const cx = Math.round((u.bbox[0] + u.bbox[2]) / 2); const cy = Math.round((u.bbox[1] + u.bbox[3]) / 2);
    return {
      id: String(u.id), n: u.id, label: `US ${u.id}`, trench: trenchName(slotOf(cx, cy)), kind: u.kind, interp: u.interp || '', interpText: interpName(u.interp),
      description: [interpName(u.interp), soil ? named(soil.name, lang) : ''].filter(Boolean).join(': '), colour: soil ? `${soil.colour.hue} ${soil.colour.value}/${soil.colour.chroma}` : '',
      texture: soil?.texture || '', compaction: soil?.compaction || '', inclusions: soil ? soil.inclusions.map((x) => x.id) : [], phase: u.phase || '', period: ph ? (t.has(`phase.${ph.id}`) ? t(`phase.${ph.id}`) : ph.id) : '',
      from: ph?.from ?? null, to: ph?.to ?? null, year: u.year, top: u.top >= 0 ? elev(S, u.top) : null, bottom: u.bottom < S.nz ? elev(S, u.bottom - 1) : null, by: '', volume: u.volume, truth: u.id,
    };
  });
  const verbOf = { above: 'above', cuts: 'cuts', fills: 'fills', abuts: 'abuts', same: 'same' };
  const statements = S.relations.filter((e) => keep.has(e.a) && keep.has(e.b)).map((e) => ({ a: String(e.a), word: verbOf[e.rel], b: String(e.b), rel: e.rel, later: String(e.a), earlier: String(e.b), by: 'truth', text: WORDS[lang]?.[e.rel] || e.rel }));
  const code = String(site.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'SITE';
  const finds = S.finds.filter((f) => keep.has(f.unit)).map((f, k) => {
    const def = G.finds[f.type];
    const c = coords(S, f.x, f.y, f.z);
    const ctx = contexts.find((q) => q.n === f.unit);
    return {
      n: k + 1, id: `F${k + 1}`, type: f.type, name: named(def.name, lang), category: def.category, material: def.material, culture: def.culture,
      us: String(f.unit), trench: ctx?.trench || '', bag: `${code}-${f.unit}-${k + 1}`, how: 'truth', damaged: false, human: f.human,
      x: c[0], y: c[1], z: c[2], from: def.from, to: def.to, by: '', taxon: def.taxon || '', gbif: def.gbif || '', wk: def.wk || null, model: def.model, color: def.color,
      trueUnit: f.unit, residual: f.residual, intrusive: f.intrusive,
    };
  });
  void st; void rt; void kindName;
  return { site, truth: true, lang, contexts, statements, finds, phases, samples: [], notes: [], trenches: [] };
}
