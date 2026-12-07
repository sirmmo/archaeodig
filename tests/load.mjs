// Shared by the tests: the game folder loaded on the vendored engine.
import { fileURLToPath } from 'node:url';
import { engineFromDir } from '../vendor/openstrata/src/node.js';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const engine = () => engineFromDir(`${root}game`);

/** Digs a box top down, column by column, `passes` voxels deep, one US per unit (or none). */
export function digBlock(E, st, box, tool = 'trowel', passes = 4, by = 0) {
  const S = E.site(st);
  const [x0, y0, x1, y1] = box;
  for (let k = 0; k < passes; k++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    let z = S.nz - 1;
    while (z > 0 && !E.exposed(st, x, y, z)) z--;
    if (z <= 0) continue;
    const u = S.unit[x + S.nx * (y + S.ny * z)];
    const c = { t: 'dig', tool, x, y, z };
    if (st.toggles.recording) { const q = st.us.find((v) => v.anchor === u); c.us = q ? q.n : 'new'; }
    E.act(st, c, by);
    for (const e of st.exposed.slice()) E.act(st, { t: 'lift', find: e.find }, by);
  }
}

/** A perfect recorder: sheets and relations from the truth (what a careful eye would see). */
export function recordPerfectly(E, st, by = 0) {
  const S = E.site(st);
  for (const u of st.us) {
    const t = S.units[E.trueUnitOf(st, u)];
    const soil = E.G.soils[t.soil];
    E.act(st, { t: 'sheet', us: u.n, fields: { kind: t.kind, colour: soil ? `${soil.colour.hue} ${soil.colour.value}/${soil.colour.chroma}` : '', texture: soil?.texture || '', compaction: soil?.compaction || '', inclusions: soil ? soil.inclusions.map((x) => x.id) : [], interp: t.interp, description: 'come vista' } }, by);
  }
  for (const a of st.us) for (const b of st.us) {
    const r = S.relations.find((e) => e.a === E.trueUnitOf(st, a) && e.b === E.trueUnitOf(st, b));
    if (r) E.act(st, { t: 'rel', a: a.n, rel: r.rel, b: b.n }, by);
  }
}
