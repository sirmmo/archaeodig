// Loads a game folder and generates each of its sites once: every error names its file and line.
//   node tools/check.mjs <game folder> [seed]
import { engineFromDir } from '../src/node.js';

const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/check.mjs <game folder> [seed]'); process.exit(2); }
try {
  const E = await engineFromDir(dir);
  for (const w of E.G.warnings) console.warn(`warning: ${w}`);
  for (const site of Object.keys(E.G.sites)) {
    const t0 = Date.now();
    const S = E.generate(site, process.argv[3] || 'check');
    const alive = S.units.slice(1).filter((u) => !u.lost);
    const kinds = {};
    for (const u of alive) kinds[u.kind] = (kinds[u.kind] || 0) + 1;
    console.log(`${site}: ${S.nx}×${S.ny}×${S.nz} voxels, ${alive.length} units ${JSON.stringify(kinds)}, ${S.relations.length} relations, ${S.finds.length} finds, ${S.phases.length} phases (${Date.now() - t0} ms)`);
  }
} catch (e) { console.error(e.message); process.exit(1); }
