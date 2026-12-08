// What a dig earns, from its state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earned } from '../js/achievements.js';

const p = (o = {}) => ({ i: 0, dug: 400, mixed: 10, ...o });
const st = (o = {}) => ({ toggles: { recording: true }, players: [p()], finds: [], burials: [], edges: [], place: 'terramare', ...o });
test('first stroke, first find, clean hands', () => {
  const e = earned(st({ finds: [{ by: 0, how: 'in-situ', type: 'x' }] }), 0);
  for (const id of ['PRIMO_COLPO', 'PRIMO_REPERTO', 'PULITO']) assert.ok(e.unlock.includes(id), id);
});
test('clean hands is a volume, whatever the grid', () => {
  const fine = (dug) => earned(st({ voxel: 0.125, players: [p({ dug, mixed: 0 })] }), 0).unlock.includes('PULITO');
  assert.ok(!fine(400), '400 voxels of 12.5 cm are 0.8 m³');
  assert.ok(fine(2400), '2400 voxels of 12.5 cm are 4.7 m³');
});
test('the end of a season: the matrix, the first author, never for replays of others', () => {
  const s = st({ players: [p(), p({ i: 1 })], edges: [1, 2, 3] });
  const e = earned(s, 0, { ended: true, score: { total: 70, matrix: { f: 0.85 }, phases: [{ score: 0.7 }] }, order: { authors: [{ i: 0 }] } });
  for (const id of ['MATRICE', 'TPQ', 'PRIMO_AUTORE']) assert.ok(e.unlock.includes(id), id);
  assert.equal(e.set.best_score, 70);
  const other = earned(s, 1, { ended: true, score: { total: 70, matrix: { f: 0.85 } }, order: { authors: [{ i: 0 }] } });
  assert.ok(!other.unlock.includes('PRIMO_AUTORE'));
});
test('burials lifted with respect; three sites; OSM', () => {
  const e = earned(st({ burials: [{ lifted: true }], place: 'gobekli' }), 0, { sitesDug: ['terramare', 'marzabotto', 'bologna'] });
  for (const id of ['RISPETTO', 'TRE_SITI', 'OSM']) assert.ok(e.unlock.includes(id), id);
});
