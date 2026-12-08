// ArchaeoDig on the finer grid: 12.5 cm voxels (the sites as big as before in metres, 8 times the
// voxels), tools in metres, a light dig as quick as before, and saves of the old grid refused with
// a message.
import test from 'node:test';
import assert from 'node:assert/strict';
import { engine } from './load.mjs';

const E = await engine();

test('the voxel is a parameter: 12.5 cm, the sites keep their size in metres', () => {
  assert.equal(E.G.game.voxel, 0.125);
  assert.equal(E.G.game.unit, 0.25);
  const S = E.generate('terramare', 'g');
  assert.deepEqual([S.nx, S.ny, S.nz], [96, 96, 52]);
  assert.equal(S.nx * S.voxel, 12);
  // The game's voxel can be set back, for comparison: the same site in metres.
  const st = E.newDig({ place: 'terramare', seed: 'g', preset: 'light', voxel: 0.25 });
  assert.equal(E.site(st).nx, 48);
});

test('tools in metres: the shovel and mattock move as much soil a stroke, the trowel scrapes finer', () => {
  const st = E.newDig({ place: 'terramare', seed: 'tools', preset: 'light' });
  assert.deepEqual(E.footprint(st, 'mattock'), [6, 6, 2]);
  assert.deepEqual(E.footprint(st, 'shovel'), [4, 4, 2]);
  assert.deepEqual(E.footprint(st, 'trowel'), [6, 6, 1]);
  assert.deepEqual(E.footprint(st, 'brush'), [2, 2, 1]);
  // A light dig: taps of the shovel over a 2 m square, a quarter metre down.
  const S = E.site(st);
  let taps = 0; let m3 = 0;
  for (let pass = 0; pass < 2; pass++) for (let y = 40; y < 56; y += 4) for (let x = 40; x < 56; x += 4) {
    let z = S.nz - 1; while (z > 0 && !E.exposed(st, x, y, z)) z--;
    const r = E.act(st, { t: 'dig', tool: 'shovel', x, y, z });
    if (r.ok) { taps++; m3 += r.removed.length * S.voxel ** 3; }
  }
  // About 0.06 m³ a tap, as on the old grid (2×2×1 voxels of 25 cm): 64 taps, not 8 times as many.
  assert.ok(m3 / taps > 0.045, `${(m3 / taps).toFixed(3)} m³ a tap`);
});

test('a save of the old grid is refused, with words for it', () => {
  const old = { v: 1, game: 'archaeodig', site: 'terramare', place: 'terramare', seed: 'x', preset: 'light', toggles: {}, cmds: [{ by: 0, c: { t: 'dig', tool: 'shovel', x: 20, y: 20, z: 14 } }], players: [{ name: 'A' }] };
  assert.equal(E.canLoad(old), 'old-grid');
  assert.throws(() => E.load(old), /older grid/);
  for (const lang of ['it', 'en']) for (const k of ['ui.save_old_grid', 'ui.save_unreadable', 'ui.online_old_room']) assert.ok(E.texts(lang).has(k), `${lang}: ${k}`);
  // A save of this grid loads, on its own grid.
  const st = E.newDig({ place: 'bologna', seed: 'y', preset: 'recording' });
  E.act(st, { t: 'dig', tool: 'trowel', x: 40, y: 40, z: E.site(st).top[40 + 96 * 40] - 1, us: 'new' });
  const s = JSON.parse(JSON.stringify(E.save(st)));
  assert.equal(s.voxel, 0.125);
  assert.equal(E.fingerprint(E.load(s)), E.fingerprint(st));
});
