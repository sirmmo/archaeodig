// The game played by script: a light dig at the terramara, a recording dig in medieval Bologna, a
// stratigraphy dig at Marzabotto with its matrix built and scored, Göbekli Tepe and Saqqara from
// OpenStreetMap; then saves, replays, the paper and the exports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engine, root, digBlock, recordPerfectly } from './load.mjs';

const E = await engine();
const box = (E, st, f = [0.3, 0.3, 0.7, 0.7]) => { const S = E.site(st); return [Math.floor(S.nx * f[0]), Math.floor(S.ny * f[1]), Math.floor(S.nx * f[2]), Math.floor(S.ny * f[3])]; };

test('light at the terramara: dig and find, a collection with dates, no paperwork', () => {
  const st = E.newDig({ place: 'terramare', seed: 'light-1', preset: 'light' });
  digBlock(E, st, box(E, st), 'shovel', 10);
  assert.equal(st.us.length, 0);
  assert.ok(st.finds.length > 5, `${st.finds.length} finds`);
  assert.ok(st.finds.some((f) => E.G.finds[f.type].from <= -1150 && E.G.finds[f.type].to >= -1650 && E.G.finds[f.type].culture !== null || ['impasto-sherd', 'ansa-cornuta'].includes(f.type)));
  const sc = E.score(st);
  assert.equal(sc.parts.recording, null);
  assert.ok(sc.parts.finds > 0);
});

test('recording in medieval Bologna: sheets, finds with US and coordinates, plans and sections', () => {
  const st = E.newDig({ place: 'bologna', seed: 'rec-1', preset: 'recording' });
  digBlock(E, st, box(E, st), 'trowel', 12);
  for (const u of st.us) E.act(st, { t: 'sieve', us: u.n });
  recordPerfectly(E, st);
  for (const u of st.us.slice(0, 5)) E.act(st, { t: 'photo', us: u.n });
  assert.ok(st.us.length >= 4);
  const insitu = st.finds.filter((f) => f.how === 'in-situ');
  assert.ok(insitu.length && insitu.every((f) => f.us && f.coords));
  const sc = E.score(st);
  assert.ok(sc.parts.boundary > 0.7 && st.players[0].mixed === 0, `boundary ${sc.parts.boundary}`);
  assert.ok(sc.parts.recording > 0.6, `recording ${sc.parts.recording}`);
  const files = E.exports(st, { lang: 'it' });
  assert.match(files['bologna-plan.svg'], /pianta composita/);
  assert.ok(JSON.parse(files['bologna-plans.geojson']).features.length >= 3);
  // Medieval pottery with its dates: TPQs in the register.
  const types = new Set(st.finds.map((f) => f.type));
  assert.ok([...types].some((t) => /maiolica|graffita|acroma|invetriata|bolognino|ollare/.test(t)), [...types].join());
});

test('stratigraphy at Marzabotto: a matrix built and scored, phases dated, samples, a paper', () => {
  const st = E.newDig({ place: 'marzabotto', seed: 'strat-1', preset: 'stratigraphy' });
  digBlock(E, st, box(E, st), 'trowel', 14);
  for (const u of st.us) E.act(st, { t: 'sieve', us: u.n });
  recordPerfectly(E, st);
  // One wrong relation, as people make.
  if (st.us.length > 3) E.act(st, { t: 'rel', a: st.us[0].n, rel: 'below', b: st.us[3].n });
  const S = E.site(st);
  const byPhase = {};
  for (const u of st.us) { const p = S.units[E.trueUnitOf(st, u)].phase; if (p) (byPhase[p] ||= []).push(u.n); }
  for (const [p, us] of Object.entries(byPhase)) { const ph = S.phases.find((x) => x.id === p); E.act(st, { t: 'phase', id: p, name: p, us, from: ph.from, to: ph.to }); }
  let dated = 0;
  for (const u of st.us) if (E.act(st, { t: 'sample', us: u.n, kind: 'radiocarbon' }).ok) dated++;
  E.act(st, { t: 'note', text: 'Una casa su zoccolo di ciottoli, poi il crollo degli alzati in terra.' });
  assert.ok(dated > 0);
  const sc = E.score(st);
  assert.ok(sc.matrix.precision > 0.8 && sc.matrix.precision < 1, `precision ${sc.matrix.precision}`);
  assert.ok(sc.matrix.recall > 0.3, `recall ${sc.matrix.recall}`);
  assert.ok(sc.parts.dating > 0.5, `dating ${sc.parts.dating}`);
  E.act(st, { t: 'end' });
  const p = E.paper(st, { lang: 'it' });
  assert.equal(p.order.authors.length, 1);
  assert.match(E.paperMarkdown(st, { lang: 'it' }), /Matrice di Harris/);
});

test('OSM: Göbekli Tepe and Saqqara as imaginary, generic reconstructions', () => {
  const json = JSON.parse(readFileSync(`${root}game/osm/suggested.json`, 'utf8'));
  const sites = E.osm.parseSites(json, 'it');
  for (const re of [/Göbekli/, /Djoser/]) {
    const s = sites.find((x) => re.test(x.name));
    const ch = E.osm.chooseProfile(E.G, s);
    const meta = E.osm.siteMeta(s, ch);
    const st = E.newDig({ site: ch.site, meta, seed: `${meta.id}|1`, preset: 'recording' });
    digBlock(E, st, box(E, st), 'trowel', 10);
    const rec = E.record(st);
    assert.equal(rec.site.kind, 'osm');
    assert.equal(rec.site.wikidata, s.wikidata);
    const md = E.paperMarkdown(st, { lang: 'it' });
    assert.match(md, /OpenStreetMap/);
    assert.match(md, /non quella reale/);
    if (/Göbekli/.test(s.name)) assert.ok(st.finds.some((f) => /flint|gazelle|aurochs|stone/.test(f.type)), st.finds.map((f) => f.type).join());
    else assert.ok(E.site(st).units.some((u) => u?.interp === 'mastaba'));
  }
});

test('a save replays to the same fingerprint', () => {
  const st = E.newDig({ place: 'chance', seed: 'replay', preset: 'stratigraphy' });
  digBlock(E, st, box(E, st), 'trowel', 6);
  recordPerfectly(E, st);
  const again = E.load(JSON.parse(JSON.stringify(E.save(st))));
  assert.equal(E.fingerprint(again), E.fingerprint(st));
});

test('the collection for Wunderkammer uses its vocabulary and skips human remains', () => {
  const vocab = { type: ['painting', 'sculpture', 'drawing', 'textile', 'ceramic', 'metalwork', 'coin', 'book', 'instrument', 'naturalia', 'scientific', 'arms'], culture: ['italian', 'greek', 'roman', 'egyptian', 'near-eastern', 'german'], place: ['southern-europe', 'near-east', 'north-africa', 'central-europe'], material: ['paint', 'paper', 'parchment', 'stone', 'bronze', 'gold', 'silver', 'iron', 'wood', 'clay', 'glass', 'cloth', 'ivory', 'natural'] };
  for (const [place, preset] of [['bologna', 'recording'], ['terramare', 'light']]) {
    const st = E.newDig({ place, seed: 'wk', preset });
    digBlock(E, st, box(E, st), 'trowel', 10);
    const col = E.collection(st, { images: {}, lang: 'it', generator: 'ArchaeoDig 0.1.0' });
    const withTags = col.works.filter((w) => w.tags.type);
    assert.ok(withTags.length > 0, place);
    for (const w of withTags) for (const k of ['type', 'culture', 'place', 'material']) assert.ok(vocab[k].includes(w.tags[k]), `${w.title}: ${k}=${w.tags[k]}`);
    assert.ok(!col.works.some((w) => w.excavation.category === 'human'));
  }
});
