// The ground sensors, the machines and the missions on ArchaeoDig's own sites and data: anomalies
// over the right features, a strip of the ploughsoil, every mission's data sound, the presets, saves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { engine, digBlock } from './load.mjs';

const E = await engine();
const G = E.G;
const median = (a) => { const b = a.filter((x) => !Number.isNaN(x)).sort((p, q) => p - q); return b[b.length >> 1]; };
/** A survey's reading over voxel columns. */
function readings(st, n, cols, o) {
  const S = E.site(st); const v = S.voxel; const d = E.geo.data(st, n);
  const p = o ? E.geo.processSurvey(d, ['destripe'], o) : { values: d.values, nx: d.nx };
  return cols.map(([x, y]) => p.values[Math.min(d.ny - 1, Math.floor(((y + 0.5) * v - d.box[1]) / d.interval)) * p.nx + Math.min(p.nx - 1, Math.floor(((x + 0.5) * v - d.box[0]) / d.spacing))]);
}
function columns(S, test) {
  const out = []; const nxy = S.nx * S.ny;
  for (let c = 0; c < nxy; c++) for (let z = S.top[c] - 1; z >= 0; z--) { const u = S.units[S.unit[c + nxy * z]]; if (u && test(u)) { out.push([c % S.nx, Math.floor(c / S.nx), z]); break; } if (u && u.kind === 'structure' && !test(u)) break; }
  return out;
}

test('Marzabotto: the hearths are magnetic highs, the walls radar reflectors at their depth', () => {
  const st = E.newDig({ place: 'marzabotto', seed: 'geo-a', preset: 'stratigraphy' });
  const S = E.site(st); const v = S.voxel;
  const hearth = columns(S, (u) => u.interp === 'hearth');
  const walls = columns(S, (u) => u.interp === 'wall');
  const rest = columns(S, (u) => u.interp === 'topsoil').filter(([x, y]) => !walls.concat(hearth).some((w) => Math.abs(w[0] - x) < 10 && Math.abs(w[1] - y) < 10));
  assert.ok(hearth.length && walls.length && rest.length);
  assert.ok(E.act(st, { t: 'survey', inst: 'gradiometer', spacing: 0.25 }).ok);
  const m = readings(st, 1, hearth); const mr = readings(st, 1, rest);
  assert.ok(median(m) > median(mr) + 2, `hearth ${median(m).toFixed(1)} nT against ${median(mr).toFixed(1)}`);
  // Earth resistance with 0.5 m probes reads the top 0.75 m or so: these footings lie deeper, under
  // the melted earthen walls (the engine's own tests show walls near the surface reading high).
  assert.ok(E.act(st, { t: 'survey', inst: 'twin-probe', spacing: 0.5 }).ok);
  assert.ok(E.act(st, { t: 'survey', inst: 'gpr', spacing: 0.25 }).ok);
  const surf = E.geo.surfaces(st);
  const depth = median(walls.map(([x, y, z]) => (surf[x + S.nx * y] - z - 0.5) * v));
  const at = (d) => ({ w: median(readings(st, 3, walls, { depth: d, velocity: 0.1 })), r: median(readings(st, 3, rest, { depth: d, velocity: 0.1 })) });
  const ok = [0.7, 0.85, 1, 1.15, 1.3].map((k) => at(depth * k)).some((x) => x.w > x.r * 1.4);
  assert.ok(ok, `the walls (top ${depth.toFixed(2)} m) show in a slice near their depth`);
});

test('the terramare: the machine strips the ploughsoil and the alluvium to the horizon, the spoil off the site', () => {
  const st = E.newDig({ place: 'terramare', seed: 'strip-a', preset: 'light' });
  const S = E.site(st);
  let r; let n = 0;
  do { r = E.act(st, { t: 'strip', machine: 'excavator', a: [14, 30], b: [80, 30], assist: 1 }); n++; } while (r.ok && !r.stop && n < 20);
  assert.ok(r.stop, 'stopped by the assist');
  const sc = E.score(st);
  assert.ok(sc.machining.overburden > 2 && sc.machining.truncation < 0.2, JSON.stringify(sc.machining));
  const hp = st.mach.heaps[0];
  assert.ok(hp.x < 0 || hp.y < 0 || hp.x > S.nx * S.voxel || hp.y > S.ny * S.voxel);
  // The report says how it went, plainly.
  assert.match(E.paperMarkdown(st, { lang: 'en' }), /toothless ditching bucket under archaeological supervision/);
});

test('every mission is sound: its place, institution, funder, tier; its phases are the site\'s', () => {
  assert.ok(Object.keys(G.missions).length >= 12);
  for (const m of Object.values(G.missions)) {
    const site = G.sites[G.places[m.place].site];
    const phases = new Set(site.body.filter((s) => s.verb === 'phase').map((s) => String(s.pos[0])));
    for (const o of m.objectives) {
      for (const ph of [o.phase, ...(o.phases || [])].filter(Boolean)) assert.ok(phases.has(ph), `${m.id}: no phase ${ph} at ${m.place}`);
      assert.ok(o.text?.it && o.text?.en, `${m.id}: ${o.kind} needs its words`);
    }
    assert.ok(G.institutions[m.institution].tiers.includes(m.tier), `${m.id}: ${m.institution} offers no ${m.tier} grants`);
    assert.ok(G.funders[m.funder].tiers.includes(m.tier), `${m.id}: ${m.funder} pays no ${m.tier} grants`);
    assert.ok(m.question.it && m.question.en && m.brief.it && m.brief.en);
  }
  // The named universities are there, neutrally; others by description.
  for (const id of ['unibo', 'sapienza', 'uchicago', 'stanford']) assert.ok(G.institutions[id]);
  assert.match(G.institutions.dai.name.en, /^A German/);
  // A new career can start somewhere, and the prestigious sites need a record.
  const board = E.missions.offers(E.missions.newCareer());
  assert.ok(board.filter((o) => o.open).length >= 3);
  for (const id of ['saqqara-mastaba', 'gobekli-enclosure']) assert.equal(board.find((o) => o.id === id).open, false);
});

test('the tiers gate the toolkit; presets set the sensors and machines', () => {
  const small = E.newDig({ place: 'terramare', seed: 'tier-a', preset: 'stratigraphy', mission: 'terramare-sequence' });
  assert.equal(E.act(small, { t: 'survey', inst: 'gpr' }).msg, 'not-funded');
  assert.equal(E.act(small, { t: 'strip', machine: 'mini', a: [10, 10], b: [30, 10] }).msg, 'not-funded');
  assert.ok(E.act(small, { t: 'auger', inst: 'auger', x: 40, y: 40 }).ok);
  assert.equal(E.act(small, { t: 'auger', inst: 'corer', x: 42, y: 40 }).msg, 'not-funded');
  const rescue = E.newDig({ place: 'bologna', seed: 'tier-b', preset: 'recording', mission: 'bologna-rescue' });
  assert.ok(E.act(rescue, { t: 'strip', machine: 'excavator', a: [10, 10], b: [60, 10], assist: 1 }).ok);
  // Funding limits off: a sandbox.
  const sandbox = E.newDig({ place: 'terramare', seed: 'tier-a', preset: 'stratigraphy', mission: 'terramare-sequence', toggles: { funding_limits: false } });
  assert.ok(E.act(sandbox, { t: 'survey', inst: 'gpr', spacing: 0.5 }).ok);
  const T = (p) => E.toggles(p);
  assert.ok(T('light').magnetometry && T('light').machines && T('light').machine_assist && !T('light').gpr && !T('light').machine_manual && !T('light').missions);
  assert.ok(T('recording').gpr && T('recording').resistance && T('recording').machine_assist && !T('recording').survey_processing);
  assert.ok(T('stratigraphy').survey_processing && T('stratigraphy').survey_scoring && T('stratigraphy').machine_manual && !T('stratigraphy').machine_assist);
});

test('saves: a season with surveys, a strip and a mission replays; an old save of version 2 loads without them', () => {
  const st = E.newDig({ place: 'marzabotto', seed: 'save-a', preset: 'recording', mission: 'marzabotto-foundation' });
  E.act(st, { t: 'survey', inst: 'gradiometer', spacing: 1 });
  E.act(st, { t: 'mark', kind: 'wall', x: 6, y: 6, r: 1 });
  E.act(st, { t: 'strip', machine: 'mini', a: [20, 20], b: [40, 20], assist: 1 });
  digBlock(E, st, [50, 50, 60, 60], 'trowel', 3);
  const s = JSON.parse(JSON.stringify(E.save(st)));
  assert.equal(s.v, 3); assert.equal(s.mission, 'marzabotto-foundation');
  assert.equal(E.fingerprint(E.load(s)), E.fingerprint(st));
  const old = E.newDig({ place: 'marzabotto', seed: 'save-b', preset: 'recording', v: 2 });
  digBlock(E, old, [50, 50, 60, 60], 'trowel', 3);
  const o = JSON.parse(JSON.stringify(E.save(old)));
  assert.equal(o.v, 2);
  const again = E.load(o);
  assert.equal(E.fingerprint(again), E.fingerprint(old));
  assert.ok(!again.geo && !again.mach && !('machines' in again.toggles));
});
