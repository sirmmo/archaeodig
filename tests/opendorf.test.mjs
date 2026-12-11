// OpenDorf's links (js/opendorf.js): the kinds of ruin and their sites, the link read (and what it
// refuses), the three new sites (a harbour, a fen, a wreck on the shore) made the same from the same
// seed and dug in the light preset, and the hand-off of the finds to Wunderkammer, with its bounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { engine, digBlock } from './load.mjs';
import {
  SITE_OF, KINDS, kindOf, siteOf, parseLink, safeBack, cleanText, metaOf, sameDig, hash,
  HANDOFF_KEY, HANDOFF_LIMITS, readHandoff, putDig, dropOldest, writeDig,
  DIG_INDEX_KEY, DIG_SLOTS, OWN_SAVE_KEY, digDataKey, readDigIndex, listDigs, loadDigSave, saveDig, dropDig, migrateOwnSave,
} from '../js/opendorf.js';

const E = await engine();
const G = E.G;
const NEW = { harbour: 'opendorf-harbour', fen: 'opendorf-fen', wreck: 'opendorf-wreck' };
const link = (q) => parseLink(new URLSearchParams(q));
const base = { from: 'opendorf', site: 'harbour', seed: 'myrealm-3--2', name: 'Porto di Sotto', realm: 'myrealm', realmName: 'Vallombrosa', back: 'https://ingmmo.com/opendorf/?realm=myrealm' };

/** A storage like localStorage, in memory; it refuses values longer than `max` characters. */
const memory = (max = Infinity) => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { if (String(v).length > max) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem: (k) => m.delete(k), m,
  };
};

test('the kinds of ruin and their sites: one map, every site a script of the game, an unknown kind a villa', () => {
  assert.deepEqual(KINDS, ['villa', 'village', 'settlement', 'harbour', 'fen', 'wreck']);
  assert.deepEqual({ ...SITE_OF }, { villa: 'roman', village: 'medieval', settlement: 'prehistoric', ...NEW });
  for (const k of KINDS) assert.ok(G.sites[siteOf(k)], `${k}: no site ${siteOf(k)}`);
  for (const bad of ['castle', '', null, undefined, '__proto__', 'constructor', 'toString', 'VILLA']) {
    assert.equal(kindOf(bad), 'villa', String(bad));
    assert.equal(siteOf(bad), 'roman', String(bad));
  }
  for (const k of KINDS) for (const lang of ['it', 'en']) {
    const t = E.texts(lang);
    assert.ok(t.has(`opendorf.${k}`) && t.has(`opendorf.${k}_note`), `${lang}: opendorf.${k}`);
  }
  // The wreck says plainly what it is: on the shore, at low tide, not under water.
  assert.match(E.texts('en')('opendorf.wreck_note'), /low tide: not an underwater excavation/);
  assert.match(E.texts('it')('opendorf.wreck_note'), /bassa marea: non è uno scavo subacqueo/);
});

test('the link from OpenDorf is read; a bad way back, an unknown kind, a missing seed', () => {
  const l = link(base);
  assert.deepEqual(l, { kind: 'harbour', site: 'opendorf-harbour', seed: 'myrealm-3--2', name: 'Porto di Sotto', realm: 'myrealm', realmName: 'Vallombrosa', back: 'https://ingmmo.com/opendorf/?realm=myrealm' });
  // The query string as a browser has it, encoded.
  const q = `?from=opendorf&site=wreck&seed=${encodeURIComponent('r 1-0-0')}&name=${encodeURIComponent('Lo scafo <b>&</b>')}&realm=r%201&realmName=${encodeURIComponent('Terra "di" mezzo')}&back=${encodeURIComponent('http://localhost:8000/opendorf/#r1')}`;
  assert.deepEqual(parseLink(q), { kind: 'wreck', site: 'opendorf-wreck', seed: 'r 1-0-0', name: 'Lo scafo <b>&</b>', realm: 'r 1', realmName: 'Terra "di" mezzo', back: 'http://localhost:8000/opendorf/#r1' });
  // Not a link from OpenDorf, or no seed: nothing happens.
  assert.equal(link({ ...base, from: 'elsewhere' }), null);
  assert.equal(link({ site: 'harbour', seed: 'x' }), null);
  assert.equal(link({ ...base, seed: '' }), null);
  assert.equal(link({ ...base, seed: '  \n ' }), null);
  // An unknown or missing kind is a villa.
  assert.equal(link({ ...base, site: 'castle' }).site, 'roman');
  assert.equal(link({ ...base, site: '__proto__' }).kind, 'villa');
  const { site: _, ...noSite } = base;
  assert.equal(link(noSite).kind, 'villa');
  // The way back: http(s) only, else ignored.
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<b>x</b>', '/opendorf/', 'opendorf/', '//evil.example/', 'ftp://ingmmo.com/', 'https://user:pw@ingmmo.com/', 'vbscript:x', '', `https://ingmmo.com/${'x'.repeat(2100)}`]) {
    assert.equal(link({ ...base, back: bad }).back, '', bad);
    assert.equal(safeBack(bad), '', bad);
  }
  assert.equal(safeBack('HTTPS://ingmmo.com/opendorf/'), 'https://ingmmo.com/opendorf/');
  assert.equal(safeBack(undefined), '');
  // Names: plain text, no control characters, at most 60 characters.
  const long = link({ ...base, name: `A${'b'.repeat(100)}`, realmName: 'Uno\u0000\u001fdue\n\ttre' });
  assert.equal(long.name.length, 60);
  assert.equal(long.realmName, 'Uno due tre');
  assert.equal(cleanText('  a​  b  '), 'a​ b');
});

test('the dig\'s metadata: marked as OpenDorf\'s, a fictional reconstruction, its own short id', () => {
  const l = link(base);
  const m = metaOf(l, { name: 'Porto', note: 'Una nota.' });
  assert.equal(m.kind, 'opendorf');
  assert.equal(m.from, 'opendorf');
  assert.equal(m.site, 'harbour');
  assert.equal(m.name, 'Porto di Sotto');
  assert.equal(m.realm, 'myrealm');
  assert.equal(m.realmName, 'Vallombrosa');
  assert.equal(m.back, base.back);
  assert.equal(m.id, `opendorf-harbour-${hash('opendorf-harbour|myrealm-3--2')}`);
  assert.equal(metaOf({ ...l, name: '' }, { name: 'Porto' }).name, 'Porto');
  // The same tile of another realm, another id; the same tile, the same id.
  assert.notEqual(metaOf(link({ ...base, seed: 'other-3--2' })).id, m.id);
  assert.equal(metaOf(link(base)).id, m.id);
  const st = E.newDig({ site: l.site, seed: l.seed, preset: 'light', meta: m });
  const rec = E.record(st, { lang: 'en' });
  assert.equal(rec.site.name, 'Porto di Sotto');
  assert.equal(rec.site.kind, 'opendorf');
  assert.equal(rec.site.fictional, true);
  assert.equal(rec.site.note, 'Una nota.');
  // A save of it is the same dig; another seed, another site or a dig not from OpenDorf is not.
  const s = JSON.parse(JSON.stringify(E.save(st)));
  assert.ok(sameDig(s, l));
  assert.ok(!sameDig(s, link({ ...base, seed: 'myrealm-3--3' })));
  assert.ok(!sameDig(s, link({ ...base, site: 'fen' })));
  assert.ok(!sameDig({ ...s, meta: null }, l));
  assert.ok(!sameDig(null, l));
  assert.deepEqual(E.load(s).meta, m);
});

test('the harbour, the fen and the wreck: the same seed makes the same site, each what it says', () => {
  const look = {
    'opendorf-harbour': ['mole', 'pile', 'harbour-deposit', 'posthole-cut', 'dump'],
    'opendorf-fen': ['peat', 'post-alignment', 'trackway', 'ditch-cut'],
    'opendorf-wreck': ['hull', 'ballast', 'cargo', 'marine-sand', 'weir-stake', 'pit-cut'],
  };
  const types = { 'opendorf-harbour': /amphora|oyster-shell/, 'opendorf-fen': /worked-wood|hazelnut/, 'opendorf-wreck': /amphora-cargo/ };
  for (const site of Object.values(NEW)) {
    const a = E.generate(site, 'myrealm-3--2');
    const b = E.generate(site, 'myrealm-3--2');
    assert.equal(hash(Array.from(a.unit).join(',')), hash(Array.from(b.unit).join(',')), `${site}: the same voxels`);
    assert.deepEqual(a.finds.map((f) => [f.type, f.x, f.y, f.z]), b.finds.map((f) => [f.type, f.x, f.y, f.z]), `${site}: the same finds`);
    assert.deepEqual(a.units.slice(1).map((u) => u.interp), b.units.slice(1).map((u) => u.interp));
    const c = E.generate(site, 'myrealm-4--2');
    assert.notEqual(hash(Array.from(a.unit).join(',')), hash(Array.from(c.unit).join(',')), `${site}: another tile, another site`);
    const interps = new Set(a.units.slice(1).filter((u) => !u.lost).map((u) => u.interp));
    for (const i of look[site]) assert.ok(interps.has(i), `${site}: no ${i} (${[...interps].join(', ')})`);
    assert.ok(a.finds.some((f) => types[site].test(f.type)), `${site}: its finds`);
  }
});

test('each new site is dug in the light preset: finds come up, with their dates, into a collection', () => {
  for (const [kind, site] of Object.entries(NEW)) {
    const l = link({ ...base, site: kind, seed: `light-${kind}` });
    const st = E.newDig({ site: l.site, seed: l.seed, preset: 'light', meta: metaOf(l, { name: kind }) });
    assert.equal(st.preset, 'light');
    assert.equal(st.toggles.recording, false);
    const S = E.site(st);
    digBlock(E, st, [Math.floor(S.nx * 0.2), Math.floor(S.ny * 0.2), Math.floor(S.nx * 0.8), Math.floor(S.ny * 0.8)], 'shovel', 12);
    assert.equal(st.us.length, 0, `${site}: no paperwork`);
    assert.ok(st.finds.length > 5, `${site}: ${st.finds.length} finds`);
    for (const f of st.finds) assert.ok(G.finds[f.type], f.type);
    const col = E.collection(st, { lang: 'en' });
    assert.ok(col.works.length > 0);
    assert.match(col.id, /^archaeodig-opendorf-/);
    for (const w of col.works) assert.match(w.id, new RegExp(`^dig-opendorf-${kind}-[0-9a-f]{8}-`), w.id);
    assert.ok(col.works.every((w) => w.excavation.fictional && w.excavation.site_name === 'Porto di Sotto'));
    // Saved and loaded: the same dig.
    const again = E.load(JSON.parse(JSON.stringify(E.save(st))));
    assert.equal(again.finds.length, st.finds.length);
  }
});

const col = (id, n = 2) => ({ format: 'wunderkammer-collection', version: 1, id, title: id, works: Array.from({ length: n }, (_, i) => ({ id: `dig-${id}-${i}` })) });
const entry = (realm, dig, extra = {}) => ({ realm, realmName: `Realm ${realm}`, back: `https://ingmmo.com/opendorf/#${realm}`, dig, kind: 'fen', name: `Dig ${dig}`, collection: col(dig), ...extra });
const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, k)).toISOString();

test('the hand-off: a dig\'s finds written under opendorf.finds, refreshed, read back', () => {
  const mem = memory();
  assert.deepEqual(readHandoff(mem), { v: 1, realms: {} });
  assert.deepEqual(writeDig(mem, entry('r1', 'r1-0-0'), at(1)), { ok: true, dropped: 0 });
  assert.deepEqual(writeDig(mem, entry('r1', 'r1-1-0', { kind: 'wreck' }), at(2)), { ok: true, dropped: 0 });
  // The same dig again: its entry replaced, not doubled; the realm's name as the link has it now.
  writeDig(mem, entry('r1', 'r1-0-0', { realmName: 'Renamed', collection: col('r1-0-0', 5) }), at(3));
  const doc = JSON.parse(mem.getItem(HANDOFF_KEY));
  assert.equal(doc.v, 1);
  assert.deepEqual(Object.keys(doc.realms), ['r1']);
  const r = doc.realms.r1;
  assert.equal(r.name, 'Renamed');
  assert.equal(r.back, 'https://ingmmo.com/opendorf/#r1');
  assert.equal(r.updated, at(3));
  assert.deepEqual(Object.keys(r.digs), ['r1-0-0', 'r1-1-0']);
  assert.deepEqual(r.digs['r1-0-0'], { site: 'fen', name: 'Dig r1-0-0', updated: at(3), collection: col('r1-0-0', 5) });
  assert.equal(r.digs['r1-1-0'].site, 'wreck');
  assert.deepEqual(readHandoff(mem), doc);
  // Without a realm (an old link), or without a collection, nothing is written.
  assert.equal(writeDig(mem, entry('', 'x')).ok, false);
  assert.equal(writeDig(mem, entry('r1', 'x', { collection: null })).ok, false);
  // Unreadable or foreign data is started afresh.
  mem.setItem(HANDOFF_KEY, '{not json');
  assert.deepEqual(readHandoff(mem), { v: 1, realms: {} });
  mem.setItem(HANDOFF_KEY, JSON.stringify({ v: 2, realms: { a: {} } }));
  assert.deepEqual(readHandoff(mem), { v: 1, realms: {} });
  // A realm called like an object's own properties is only a key.
  const p = putDig({ v: 1, realms: {} }, entry('__proto__', 'd'), at(1));
  assert.ok(Object.hasOwn(p.realms, '__proto__'));
  assert.equal(Object.getPrototypeOf(p.realms), Object.prototype);
});

test('the hand-off is bounded: 12 digs a realm, 8 realms, the oldest dropped; a full storage drops the oldest and tries once more', () => {
  let doc = { v: 1, realms: {} };
  for (let i = 0; i < 15; i++) doc = putDig(doc, entry('r', `d${i}`), at(i));
  assert.equal(Object.keys(doc.realms.r.digs).length, HANDOFF_LIMITS.digs);
  assert.ok(!doc.realms.r.digs.d0 && !doc.realms.r.digs.d2 && doc.realms.r.digs.d3 && doc.realms.r.digs.d14);
  // An old dig refreshed is kept, as the newest.
  doc = putDig(doc, entry('r', 'd3'), at(20));
  doc = putDig(doc, entry('r', 'd15'), at(21));
  assert.ok(doc.realms.r.digs.d3 && !doc.realms.r.digs.d4);
  for (let i = 0; i < 10; i++) doc = putDig(doc, entry(`x${i}`, 'd'), at(30 + i));
  assert.equal(Object.keys(doc.realms).length, HANDOFF_LIMITS.realms);
  assert.ok(!doc.realms.r && !doc.realms.x0 && !doc.realms.x1 && doc.realms.x9);
  // dropOldest: the oldest dig anywhere, but never the one being written; a realm left empty goes.
  let d = putDig(putDig({ v: 1, realms: {} }, entry('a', 'a1'), at(1)), entry('b', 'b1'), at(2));
  d = putDig(d, entry('b', 'b2'), at(3));
  assert.deepEqual(Object.keys(dropOldest(d, { realm: 'b', dig: 'b2' }).realms), ['b']);
  assert.deepEqual(Object.keys(dropOldest(d, { realm: 'a', dig: 'a1' }).realms.b.digs), ['b2']);
  assert.equal(dropOldest(putDig({ v: 1, realms: {} }, entry('a', 'a1'), at(1)), { realm: 'a', dig: 'a1' }), null);
  // A storage that takes only so much: the oldest dig goes, once.
  const one = JSON.stringify(putDig({ v: 1, realms: {} }, entry('a', 'a1'), at(1))).length;
  const mem = memory(one * 2 + 40);
  assert.equal(writeDig(mem, entry('a', 'a1'), at(1)).ok, true);
  assert.equal(writeDig(mem, entry('b', 'b1'), at(2)).ok, true);
  assert.deepEqual(writeDig(mem, entry('c', 'c1'), at(3)), { ok: true, dropped: 1 });
  assert.deepEqual(Object.keys(readHandoff(mem).realms).sort(), ['b', 'c']);
  // Longer than the budget of characters: the oldest digs go first, never the one written.
  const big = memory();
  for (let i = 0; i < 6; i++) writeDig(big, entry('a', `a${i}`), at(i), { ...HANDOFF_LIMITS, chars: one * 3 });
  const left = Object.keys(readHandoff(big).realms.a.digs);
  assert.ok(left.length >= 2 && left.length < 6 && left.includes('a5') && !left.includes('a0'), left.join());
  assert.ok(big.getItem(HANDOFF_KEY).length <= one * 3);
  assert.equal(writeDig(memory(), entry('a', 'alone'), at(1), { ...HANDOFF_LIMITS, chars: 10 }).ok, true, 'a dig alone is kept even over the budget');
  assert.equal(HANDOFF_LIMITS.chars, 1_500_000);
  // Nothing fits: it says so, and what was kept stays.
  const tiny = memory(10);
  assert.deepEqual(writeDig(tiny, entry('a', 'a1'), at(1)), { ok: false, error: 'quota' });
  const full = { getItem: () => null, setItem: () => { throw new Error('SecurityError'); } };
  assert.deepEqual(writeDig(full, entry('a', 'a1')), { ok: false, error: 'quota' });
});

/** A storage holding at most `max` characters in all, as a browser's does. */
const budget = (max = Infinity) => {
  const m = new Map();
  const size = () => [...m.values()].reduce((k, v) => k + v.length, 0);
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { const old = m.get(k)?.length || 0; if (size() - old + String(v).length > max) throw new Error('QuotaExceededError'); m.set(k, String(v)); },
    removeItem: (k) => m.delete(k), m,
  };
};
/** A dig from an OpenDorf link, dug a little; its save. */
const odDig = (kind, seed, strokes = 3) => {
  const l = link({ ...base, site: kind, seed, name: `Rovine ${seed}` });
  const st = E.newDig({ site: l.site, seed: l.seed, preset: 'light', meta: metaOf(l) });
  const S = E.site(st);
  digBlock(E, st, [40, 40, 40 + strokes, 41], 'shovel', 2);
  void S;
  return { l, st, save: JSON.parse(JSON.stringify(E.save(st))) };
};

test('OpenDorf\'s digs keep slots of their own: the player\'s own dig is never touched, two ruins two digs', () => {
  const mem = budget();
  // The player's own dig, in the player's slot.
  const own = E.newDig({ place: 'terramare', seed: 'mine', preset: 'light' });
  digBlock(E, own, [30, 30, 34, 34], 'shovel', 2);
  const ownText = JSON.stringify(E.save(own));
  mem.setItem(OWN_SAVE_KEY, ownText);
  // Two ruins of the realm, opened from OpenDorf and saved.
  const a = odDig('harbour', 'myrealm-1--2');
  const b = odDig('wreck', 'myrealm-2--2', 6);
  assert.equal(saveDig(mem, a.save, at(1)).ok, true);
  assert.equal(saveDig(mem, b.save, at(2)).ok, true);
  assert.equal(mem.getItem(OWN_SAVE_KEY), ownText, 'the player\'s own dig, as it was');
  assert.deepEqual(E.load(JSON.parse(mem.getItem(OWN_SAVE_KEY))).cmds.length, own.cmds.length);
  // Each resumable from its own slot, the same dig.
  const la = loadDigSave(mem, a.l.site, a.l.seed);
  const lb = loadDigSave(mem, b.l.site, b.l.seed);
  assert.ok(sameDig(la, a.l) && sameDig(lb, b.l));
  assert.equal(E.load(la).cmds.length, a.st.cmds.length);
  assert.equal(E.load(lb).cmds.length, b.st.cmds.length);
  assert.notEqual(digDataKey(a.l.site, a.l.seed), digDataKey(b.l.site, b.l.seed));
  assert.equal(loadDigSave(mem, 'opendorf-fen', 'myrealm-1--2'), null, 'another kind of ruin on the same tile is another dig');
  // The title's list: newest first, with names, realm and the way back.
  assert.deepEqual(listDigs(mem).map((d) => [d.site, d.seed, d.kind, d.name, d.realmName, d.back, d.updated]), [
    ['opendorf-wreck', 'myrealm-2--2', 'wreck', 'Rovine myrealm-2--2', 'Vallombrosa', base.back, at(2)],
    ['opendorf-harbour', 'myrealm-1--2', 'harbour', 'Rovine myrealm-1--2', 'Vallombrosa', base.back, at(1)],
  ]);
  // Saving the same dig again replaces its slot.
  saveDig(mem, a.save, at(3));
  assert.equal(Object.keys(readDigIndex(mem).digs).length, 2);
  assert.equal(listDigs(mem)[0].seed, 'myrealm-1--2');
  // Only OpenDorf's digs go there.
  assert.equal(saveDig(mem, JSON.parse(ownText)).ok, false);
  dropDig(mem, a.l.site, a.l.seed);
  assert.equal(loadDigSave(mem, a.l.site, a.l.seed), null);
  assert.equal(listDigs(mem).length, 1);
});

test('the OpenDorf slots are bounded: the oldest dig goes, its finds in the hand-off stay; a full storage never drops the player\'s dig', () => {
  const mem = budget();
  mem.setItem(OWN_SAVE_KEY, '{"own":true}');
  const { save } = odDig('fen', 'r-0-0', 1);
  const as = (seed, name) => ({ ...save, seed, meta: { ...save.meta, name } });
  writeDig(mem, entry(base.realm, 'r-0-0'), at(0));
  for (let i = 0; i < DIG_SLOTS + 2; i++) assert.equal(saveDig(mem, as(`r-${i}-0`, `D${i}`), at(i)).ok, true);
  const seeds = listDigs(mem).map((d) => d.seed);
  assert.equal(seeds.length, DIG_SLOTS);
  assert.ok(!seeds.includes('r-0-0') && !seeds.includes('r-1-0') && seeds.includes(`r-${DIG_SLOTS + 1}-0`), seeds.join());
  assert.equal(mem.getItem(digDataKey(save.site, 'r-0-0')), null, 'its save removed');
  assert.ok(readHandoff(mem).realms[base.realm].digs['r-0-0'], 'its finds still handed on');
  assert.equal(mem.getItem(OWN_SAVE_KEY), '{"own":true}');
  // A storage that is full: the oldest OpenDorf dig goes, once; the player's dig stays.
  const one = JSON.stringify(as('q-0-0', 'Q')).length;
  const tight = budget(one * 2 + 1500);
  tight.setItem(OWN_SAVE_KEY, 'x'.repeat(one));
  assert.equal(saveDig(tight, as('q-0-0', 'Q0'), at(1)).ok, true);
  const r = saveDig(tight, as('q-1-0', 'Q1'), at(2));
  assert.equal(r.ok, true);
  assert.deepEqual(r.dropped, [`${save.site}|q-0-0`]);
  assert.deepEqual(listDigs(tight).map((d) => d.seed), ['q-1-0']);
  assert.equal(tight.getItem(OWN_SAVE_KEY).length, one);
  // Nothing to drop and no room: it says so, and the player's dig stays.
  const none = budget(one + 10);
  none.setItem(OWN_SAVE_KEY, 'x'.repeat(20));
  assert.deepEqual(saveDig(none, as('z-0-0', 'Z'), at(1)), { ok: false, error: 'quota' });
  assert.equal(none.getItem(OWN_SAVE_KEY), 'x'.repeat(20));
});

test('an OpenDorf dig left in the player\'s slot by an older version moves to its own slot, freeing the player\'s', () => {
  const mem = budget();
  const { l, save } = odDig('wreck', 'old-1-1', 4);
  mem.setItem(OWN_SAVE_KEY, JSON.stringify(save));
  assert.equal(migrateOwnSave(mem, at(5)), true);
  assert.equal(mem.getItem(OWN_SAVE_KEY), null);
  assert.deepEqual(loadDigSave(mem, l.site, l.seed), save);
  assert.equal(listDigs(mem)[0].updated, at(5));
  // The player's own dig stays where it is; nothing, nothing.
  const own = JSON.stringify(E.save(E.newDig({ place: 'bologna', seed: 'b', preset: 'light' })));
  mem.setItem(OWN_SAVE_KEY, own);
  assert.equal(migrateOwnSave(mem), false);
  assert.equal(mem.getItem(OWN_SAVE_KEY), own);
  mem.removeItem(OWN_SAVE_KEY);
  assert.equal(migrateOwnSave(mem), false);
  mem.setItem(OWN_SAVE_KEY, '{broken');
  assert.equal(migrateOwnSave(mem), false);
  // No room for it: it stays in the player's slot rather than be lost.
  const full = budget(JSON.stringify(save).length + 5);
  full.setItem(OWN_SAVE_KEY, JSON.stringify(save));
  assert.equal(migrateOwnSave(full), false);
  assert.deepEqual(JSON.parse(full.getItem(OWN_SAVE_KEY)), save);
  assert.equal(DIG_INDEX_KEY, 'opendorf.digs');
});
