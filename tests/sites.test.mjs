// ArchaeoDig's sites: every place and profile makes a valid stratigraphy; the texts are there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engine, root } from './load.mjs';

const E = await engine();
const G = E.G;

test('every site, several seeds: valid, layered, with finds and a true matrix', () => {
  for (const site of Object.keys(G.sites)) {
    for (const seed of ['one', 'two']) {
      const S = E.generate(site, seed);
      const { nx, ny, nz } = S;
      for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
        const top = S.top[x + nx * y];
        for (let z = 0; z < top; z++) assert.ok(S.unit[x + nx * (y + ny * z)] > 0, `${site}/${seed}: hole at ${x},${y},${z}`);
      }
      for (const e of S.relations) assert.ok(e.a > e.b);
      const alive = S.units.slice(1).filter((u) => !u.lost);
      assert.ok(alive.length >= 10, `${site}: only ${alive.length} units`);
      assert.ok(S.finds.length > (site === 'chance' ? 8 : 20), `${site}: only ${S.finds.length} finds`);
      assert.ok(alive.some((u) => u.kind === 'cut'), `${site}: no cuts`);
      assert.ok(Math.max(...S.top) < nz - 1, `${site}: deposits up to the sky`);
      for (const f of S.finds) if (!f.intrusive) assert.ok(G.finds[f.type].from <= S.units[f.unit].year + 1, `${site}: ${f.type} before its deposit`);
    }
  }
});

test('the curated sites are what they say', () => {
  const interps = (site) => new Set(E.generate(site, 'look').units.slice(1).filter((u) => !u.lost).map((u) => u.interp));
  const ter = interps('terramare');
  for (const i of ['ditch-cut', 'bank', 'posthole-cut', 'post-pipe', 'occupation']) assert.ok(ter.has(i), `terramare: ${i}`);
  const mz = interps('marzabotto');
  for (const i of ['street', 'wall', 'floor', 'collapse']) assert.ok(mz.has(i), `marzabotto: ${i}`);
  const bo = interps('bologna');
  for (const i of ['cesspit-cut', 'cesspit-fill', 'well-cut', 'robber-cut', 'portico-footing', 'wall']) assert.ok(bo.has(i), `bologna: ${i}`);
  const gt = interps('ppn');
  for (const i of ['enclosure-wall', 'pillar', 'central-pillar', 'backfill']) assert.ok(gt.has(i), `ppn: ${i}`);
  const eg = interps('egypt');
  for (const i of ['mastaba', 'shaft-cut', 'collapse', 'aeolian']) assert.ok(eg.has(i), `egypt: ${i}`);
  // Bologna's pottery: archaic maiolica and sgraffito, dated.
  const S = E.generate('bologna', 'pots');
  const types = new Set(S.finds.map((f) => f.type));
  assert.ok(types.has('maiolica-arcaica') || types.has('graffita-arcaica'));
});

test('the suggested OSM sites choose their profiles', () => {
  const json = JSON.parse(readFileSync(`${root}game/osm/suggested.json`, 'utf8'));
  const sites = E.osm.parseSites(json, 'en');
  const pick = (re) => E.osm.chooseProfile(G, sites.find((s) => re.test(s.name)));
  assert.equal(pick(/Göbekli/).profile, 'ppn-anatolia');
  assert.equal(pick(/Djoser/).profile, 'egypt');
  assert.equal(pick(/Kainua/).profile, 'etruscan');
});

test('every text the game shows, in Italian and in English', () => {
  for (const lang of ['it', 'en']) {
    const t = E.texts(lang);
    for (const p of Object.keys(G.places)) for (const k of ['name', 'short', 'note']) assert.ok(t.has(`place.${p}.${k}`), `${lang}: place.${p}.${k}`);
    for (const k of Object.keys(G.toggles)) assert.ok(t.has(`toggle.${k}`), `${lang}: toggle.${k}`);
    for (const k of Object.keys(G.profiles)) assert.ok(t.has(`osm.profile.${k}`), `${lang}: osm.profile.${k}`);
    const interps = new Set(); const phases = new Set();
    for (const s of Object.keys(G.sites)) { const S = E.generate(s, 'texts'); for (const u of S.units.slice(1)) if (u.interp) interps.add(u.interp); for (const p of S.phases) phases.add(p.id); }
    for (const i of interps) assert.ok(t.has(`interp.${i}`), `${lang}: interp.${i}`);
    for (const p of phases) assert.ok(t.has(`phase.${p}`), `${lang}: phase.${p}`);
    for (const so of Object.values(G.soils)) { assert.ok(t.has(`texture.${so.texture}`), `${lang}: texture.${so.texture}`); for (const i of so.inclusions) assert.ok(t.has(`inclusion.${i.id}`)); }
  }
  const flat = (lang) => Object.keys(G.texts[lang]).sort();
  assert.deepEqual(flat('it'), flat('en'), 'the same keys in both languages');
});
