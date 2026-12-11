// The round trip into Wunderkammer (https://github.com/sirmmo/wunderkammer): a dig's find register,
// exported as a collection, is read by Wunderkammer's own importer (js/finds.js) without errors.
// Needs a Wunderkammer checkout beside this one (../wunderkammer, or $WUNDERKAMMER); skipped otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { engine, root, digBlock } from './load.mjs';

const wk = process.env.WUNDERKAMMER || `${root}../wunderkammer/`;
const here = existsSync(`${wk}js/finds.js`);

test('a find register goes into Wunderkammer', { skip: !here && 'no Wunderkammer checkout beside this one' }, async () => {
  const { parseCollection } = await import(`${wk}js/finds.js`);
  const { engineFromDir } = await import(`${wk}vendor/opencurator/src/node.js`);
  const W = (await engineFromDir(`${wk}game/`)).world;
  const E = await engine();
  // A tiny PNG stands for the rendered drawing (the page renders each find's model).
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  for (const [place, preset] of [['bologna', 'recording'], ['marzabotto', 'light'], ['saqqara', 'recording']]) {
    const st = E.newDig({ place, seed: 'wk-trip', preset });
    const S = E.site(st);
    digBlock(E, st, [10, 10, 38, 38], 'trowel', 10);
    const images = Object.fromEntries(st.finds.map((f) => [f.n, png]));
    const col = E.collection(st, { images, lang: 'it', generator: 'ArchaeoDig 0.1.0' });
    assert.ok(col.works.length > 0, place);
    const { collection, errors, warnings } = parseCollection(JSON.stringify(col), W);
    assert.deepEqual(errors, [], `${place}: ${errors.join('; ')}`);
    assert.ok(collection, place);
    // Finds made after 1750 have no age in Wunderkammer's vocabulary: those alone may be left out.
    const kept = new Set(collection.works.map((w) => w.id));
    for (const w of col.works) if (!kept.has(w.id)) assert.ok(w.year_end > 1750 || !w.tags.culture, `${place}: ${w.title} dropped: ${warnings.join('; ')}`);
    for (const w of collection.works) { assert.equal(w.set, 'excavated'); assert.ok(w.excavation.site_name); assert.ok(w.image.startsWith('data:image/png')); }
    void S;
  }
});

test('the finds of OpenDorf\'s digs (a harbour, a fen, a wreck) go into Wunderkammer, every one in its vocabulary', { skip: !here && 'no Wunderkammer checkout beside this one' }, async () => {
  const { parseCollection } = await import(`${wk}js/finds.js`);
  const { engineFromDir } = await import(`${wk}vendor/opencurator/src/node.js`);
  const { parseLink, metaOf } = await import('../js/opendorf.js');
  const W = (await engineFromDir(`${wk}game/`)).world;
  const E = await engine();
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const seen = new Set();
  for (const kind of ['harbour', 'fen', 'wreck', 'villa']) {
    const l = parseLink(`?from=opendorf&site=${kind}&seed=wk-${kind}&name=Rovine&realm=wk&realmName=Regno`);
    const st = E.newDig({ site: l.site, seed: l.seed, preset: 'light', meta: metaOf(l) });
    digBlock(E, st, [4, 4, 91, 91], 'shovel', 40);
    const images = Object.fromEntries(st.finds.map((f) => [f.n, png]));
    const col = E.collection(st, { images, lang: 'en', generator: 'ArchaeoDig 0.1.0' });
    const { collection, errors, warnings } = parseCollection(JSON.stringify(col), W);
    assert.deepEqual(errors, [], kind);
    const kept = new Set(collection.works.map((w) => w.id));
    for (const w of col.works) {
      seen.add(w.excavation.category);
      if (!kept.has(w.id)) assert.ok(w.year_end > 1750, `${kind}: ${w.title} dropped: ${JSON.stringify(warnings.filter((x) => x.id === w.id))}`);
    }
  }
  assert.ok(seen.has('organic') && seen.has('shell'), [...seen].join());
});
