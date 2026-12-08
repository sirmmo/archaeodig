// OpenStrata: an engine for games about archaeological excavation, where the site is made by
// running its history forward (src/formation.js), dug a voxel at a time (src/engine.js), recorded
// as archaeologists record it (US sheets, the Harris matrix, phases, samples) and scored against
// the truth (src/score.js). Everything here is pure and seeded: a dig is its seed and its commands.
//
//   import { engineFromUrl } from './vendor/openstrata/src/browser.js';   // or engineFromDir, src/node.js
//   const engine = await engineFromUrl(new URL('game/', location.href));
//   const st = engine.newDig({ place: 'terramare', seed: 'montale-1', preset: 'light' });
//   engine.act(st, { t: 'dig', tool: 'trowel', x: 20, y: 20, z: 14 });
//   engine.score(st);  engine.paperMarkdown(st);  engine.fingerprint(st);
//   const again = engine.load(engine.save(st));             // the same dig, replayed
import { createDig, act, runtime, save, load, canLoad, digFingerprint, resolveToggles, slots, exposed, solidAt, coords, trueUnitOf, footprint, SAVE_VERSION } from './engine.js';
import { generateSite, GRID } from './formation.js';
import { score, authorOrder, sheetQuality, truthGraph } from './score.js';
import { record, WORDS } from './record.js';
import { paper, paperMarkdown, paperHtml } from './report.js';
import * as X from './export.js';
import * as D from './draw.js';
import * as M from './matrix.js';
import * as osm from './osm.js';
import { brackets, tpqOf, rangeScore } from './dating.js';
import { makeTexts } from './i18n.js';
import * as GEO from './geophysics.js';
import { funded, seasonOver, judgeMarks, targeting, surveyFiles, geoState } from './fieldwork.js';
import { horizons, assistConfidence, heapRadius, machState } from './machines.js';
import * as MI from './missions.js';

export const VERSION = '0.1.0';

export function createEngine(G) {
  return {
    G,
    version: VERSION,
    texts: (lang) => makeTexts(G, lang),
    toggles: (preset, over) => resolveToggles(G, preset, over),
    newDig: (opts) => createDig(G, opts),
    act: (st, c, by = 0) => act(G, st, c, by),
    runtime: (st) => runtime(G, st),
    site: (st) => runtime(G, st).S,
    generate: (site, seed, opts) => generateSite(G, site, seed, opts),
    save,
    load: (s) => load(G, s),
    /** Null when a save (or a shared room's dig) replays here, or why not ('old-grid', ...). */
    canLoad: (s) => canLoad(G, s),
    grid: GRID, saveVersion: SAVE_VERSION,
    /** A tool's footprint in voxels on a dig's grid: [east, north, down]. */
    footprint: (st, tool) => footprint(G.tools[tool], runtime(G, st).S.voxel),
    fingerprint: (st) => digFingerprint(G, st),
    slots: (st) => slots(runtime(G, st).S),
    exposed: (st, x, y, z) => exposed(runtime(G, st), x, y, z),
    solid: (st, i) => solidAt(runtime(G, st), i),
    coords: (st, x, y, z) => coords(runtime(G, st).S, x, y, z),
    trueUnitOf,
    score: (st) => score(G, st),
    authorOrder,
    sheetQuality: (st, u) => sheetQuality(G, st, runtime(G, st), u),
    truth: (st) => truthGraph(runtime(G, st).S),
    record: (st, opts) => record(G, st, opts),
    paper: (st, opts) => paper(G, st, opts),
    paperMarkdown: (st, opts) => paperMarkdown(G, st, opts),
    paperHtml: (st, opts) => paperHtml(G, st, opts),
    dating: { brackets, tpqOf, rangeScore },
    /** Every export of a dig (or of its truth), as { filename: text | bytes }. */
    exports(st, opts = {}) {
      const rec = record(G, st, { lang: opts.lang, truth: opts.truth });
      const base = `${String(rec.site.id).replace(/[^A-Za-z0-9-]+/g, '-')}${opts.truth ? '-truth' : ''}`;
      const S = runtime(G, st).S;
      const files = {
        [`${base}-matrix.csv`]: X.matrixCsv(rec),
        [`${base}-matrix.graphml`]: X.matrixGraphml(rec),
        [`${base}-matrix.lst`]: X.matrixLst(rec),
        [`${base}-finds.csv`]: X.findsCsv(rec),
        [`${base}-plans.geojson`]: JSON.stringify(D.plansGeojson(G, st, rec, { truth: opts.truth }), null, 1),
        [`${base}-plan.svg`]: D.planSvg(G, st, rec, { truth: opts.truth }),
        [`${base}-section-we.svg`]: D.sectionSvg(G, st, rec, { axis: 'x', truth: opts.truth, ...(opts.truth ? { at: Math.floor(S.ny / 2) } : {}) }),
        [`${base}-section-sn.svg`]: D.sectionSvg(G, st, rec, { axis: 'y', truth: opts.truth, ...(opts.truth ? { at: Math.floor(S.nx / 2) } : {}) }),
        [`${base}-matrix.svg`]: D.matrixSvg(rec),
        [`${base}.strata.json`]: JSON.stringify(X.strataBundle(rec, { built: opts.built })),
      };
      if (!opts.truth) Object.assign(files, surveyFiles(G, st, runtime(G, st), rec.site, base, { ...GEO, outline: D.outline, polygons: D.polygons }));
      const src = X.strataFiles(rec);
      for (const [k, v] of Object.entries(src)) files[`${base}-strata/${k}`] = v;
      if (!opts.truth) {
        files[`${base}-report.md`] = paperMarkdown(G, st, { lang: opts.lang });
        files[`${base}-report.html`] = paperHtml(G, st, { lang: opts.lang });
      }
      return files;
    },
    /** The geophysics: a survey's data and processed maps, images, radargrams, the marks judged. */
    geo: {
      ...GEO,
      data: (st, n) => runtime(G, st).surveys.get(n) || null,
      processed(st, n, o = {}) {
        const s = st.geo?.surveys.find((x) => x.n === n); const d = runtime(G, st).surveys.get(n);
        if (!s || !d) return null;
        return GEO.processSurvey(d, o.steps ?? s.steps, { depth: o.depth ?? 0.5, velocity: o.velocity ?? s.velocity });
      },
      radargramOf(st, n, line, steps) { const d = runtime(G, st).surveys.get(n); return d?.traces ? GEO.radargram(d, line, steps) : null; },
      marks: (st) => judgeMarks(G, st, runtime(G, st)),
      targeting: (st) => targeting(G, st, runtime(G, st)),
      horizons: (st) => horizons(G, runtime(G, st).S),
      surfaces: (st) => GEO.surfaces(runtime(G, st)),
      confidence: assistConfidence,
      state: geoState,
    },
    machines: { state: machState, heapRadius },
    /** Missions: grants, objectives, the funder's verdict, the career (reputation, the CV). */
    missions: {
      grant: (id) => MI.grantOf(G, id), objectives: (st) => MI.objectives(G, st), verdict: (st) => MI.verdict(G, st),
      newCareer: MI.newCareer, offers: (c) => MI.offers(G, c), open: (c, id) => MI.missionOpen(G, c, id), accept: (c, id) => MI.accept(G, c, id), complete: (c, id, vd, paper) => MI.complete(G, c, id, vd, paper),
    },
    funded: (st, what, id) => funded(G, st, what, id),
    seasonOver,
    collection: (st, opts = {}) => X.collection(record(G, st, { lang: opts.lang }), { ...opts, fingerprint: digFingerprint(G, st) }),
    X, D, M, osm, WORDS,
  };
}

export { createDig, act, save, load, canLoad, digFingerprint, generateSite, score, record, paper, GRID };
