// The builds: the service worker's files exist, the assembled build has them, and the Wavedash
// and itch.io dry runs pass (files, size, links); the manifest and the achievements.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root } from './load.mjs';

test('every file the service worker keeps exists', () => {
  const sw = readFileSync(`${root}sw.js`, 'utf8');
  const lists = {};
  for (const name of ['ENGINE', 'GAME', 'ACHIEVEMENTS']) {
    const m = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\]\\.map\\(\\(\\w\\) => \`([^\`]*)\\$\\{\\w\\}([^\`]*)\`\\)`).exec(sw);
    assert.ok(m, name);
    lists[name] = [...m[1].matchAll(/'([^']+)'/g)].map((x) => `${m[2]}${x[1]}${m[3]}`);
  }
  const core = [...(/const CORE = \[([\s\S]*?)\];/.exec(sw)[1]).matchAll(/'([^']+)'/g)].map((x) => x[1]).filter((f) => f !== './');
  for (const f of [...core, ...lists.ENGINE, ...lists.GAME, ...lists.ACHIEVEMENTS]) assert.ok(existsSync(join(root, f)), f);
  assert.ok(sw.includes("const BUILD = '__BUILD__'") && sw.includes("const PREFIX = 'archaeodig-'"));
  assert.ok(sw.includes('key.startsWith(PREFIX)'), 'only our own caches are deleted');
});

test('the build is assembled, and passes the Wavedash and itch.io checks', () => {
  const out = mkdtempSync(join(tmpdir(), 'ad-'));
  execSync(`sh tools/assemble.sh ${out}`, { cwd: root });
  for (const f of ['index.html', 'game/game.toml', 'game/sites/terramare.sfp', 'vendor/openstrata/src/formation.js', 'vendor/three/three.module.min.js', 'vendor/openachievements/openachievements.wasm', 'textures/atlas.png', 'data/world/world-110m.json']) assert.ok(existsSync(join(out, f)), f);
  assert.ok(!existsSync(join(out, 'sw.js')), 'no service worker in a platform build');
  rmSync(out, { recursive: true });
  const log = execSync('WAVEDASH_DRY_RUN=1 sh tools/wavedash.sh && ITCH_DRY_RUN=1 sh tools/itch.sh', { cwd: root, encoding: 'utf8' });
  assert.match(log, /would push _wavedash/);
  assert.match(log, /sirmmo\/archaeodig:html5/);
  const files = Number(/_wavedash: (\d+) files/.exec(log)[1]);
  assert.ok(files < 900, `${files} files`);
  rmSync(join(root, '_wavedash'), { recursive: true, force: true });
});

test('the manifest, the achievements and their texts agree with the files', () => {
  const man = JSON.parse(readFileSync(`${root}manifest.webmanifest`, 'utf8'));
  for (const i of man.icons) assert.ok(existsSync(join(root, i.src)), i.src);
  const ach = JSON.parse(readFileSync(`${root}achievements.json`, 'utf8'));
  assert.equal(ach.game, 'archaeodig');
  const it = readFileSync(`${root}game/i18n/it.toml`, 'utf8');
  for (const a of ach.achievements) { assert.ok(existsSync(join(root, a.icon)), a.icon); assert.ok(it.includes(`[ach.${a.id}]`), a.id); }
  const toml = readFileSync(`${root}wavedash.toml`, 'utf8');
  assert.match(toml, /^game_id = "[^"]*"$/m);
});
