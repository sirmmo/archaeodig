// The store's preview video (about 40 s, 1280 x 720, VP8 WebM, no sound): a dig at Marzabotto in the
// stratigraphy mode, played through the game's hook window.__archaeodig. The title; a ground-penetrating
// radar survey, its depth slice swept down until the house walls show on the ground; the crawler
// excavator stripping the topsoil; trowel strokes, 12.5 cm a stroke, down through the layers beside a
// wall of river pebbles, its section in the trench's sides; a find lifted, with its card; the Harris
// matrix of what was dug. The camera turns slowly all along.
//
// WebGL without a GPU is slow (SwiftShader), so the video is not recorded in real time: the page runs
// on Playwright's fake clock, advanced 1/25 s a frame, and each frame is a screenshot piped into the
// ffmpeg that comes with Playwright. Every frame is a whole frame, smooth however slow the machine.
//
//   python3 -m http.server 8961 --bind 127.0.0.1          (in the repository)
//   docker run --rm --network host -v $PWD:/w -w /w mcr.microsoft.com/playwright:v1.49.1-noble \
//     sh -c 'npm i --no-save playwright@1.49.1 >/dev/null && URL=http://127.0.0.1:8961/ node tools/store/video.mjs'
// writes store/preview.webm. FFMPEG= points at another ffmpeg (it needs libvpx and the mjpeg decoder).
import { createRequire } from 'node:module';
import { readdirSync, existsSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';

const require = createRequire(`${process.env.NODE_PATH || process.cwd()}/`);
const { chromium } = require('playwright');
const base = process.env.URL || 'http://127.0.0.1:8961/';
const out = process.env.OUT || 'store/preview.webm';
const FPS = 25;
const ffmpeg = process.env.FFMPEG || (() => { const root = process.env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright'; const d = existsSync(root) && readdirSync(root).find((x) => x.startsWith('ffmpeg-')); return d ? `${root}/${d}/ffmpeg-linux` : 'ffmpeg'; })();

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'en-GB' });
await ctx.addInitScript(() => { try { localStorage.setItem('archaeodig.lang', '"en"'); } catch {} });
await ctx.clock.install();
const p = await ctx.newPage();
p.on('pageerror', (e) => console.error('page error:', e.message));
await p.goto(base, { waitUntil: 'load' });
await p.waitForFunction(() => window.__archaeodig, null, { timeout: 240000 });
await p.evaluate(() => document.fonts.ready);
// Messages that would sit over the scene: the toasts and the hover label. The finds' card and the
// excavator driver's lines stay.
await p.addStyleTag({ content: '#toast, #hover { display: none !important; }' });
await p.waitForTimeout(1500);
await p.clock.pauseAt(await p.evaluate(() => Date.now() + 100));

const enc = spawn(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0',
  '-c:v', 'libvpx', '-b:v', '1300k', '-crf', '10', '-qmin', '4', '-qmax', '40', '-deadline', 'good', '-cpu-used', '1', '-g', '125', '-pix_fmt', 'yuv420p', '-an', out], { stdio: ['pipe', 'inherit', 'inherit'] });
let frames = 0;
/** n frames of video: the page's clock moved on 1/25 s, then a screenshot; `each(k)` runs in the page before each. */
async function shoot(n, each) {
  for (let k = 0; k < n; k++) {
    if (each) await p.evaluate(each, { k, n, f: frames });
    await p.clock.runFor(1000 / FPS);
    const jpg = await p.screenshot({ type: 'jpeg', quality: 90 });
    if (!enc.stdin.write(jpg)) await new Promise((r) => enc.stdin.once('drain', r));
    frames++;
  }
}
/** Moves the page's clock on without recording (loading, a command's work). */
async function idle(ms) { for (let t = 0; t < ms; t += 50) await p.clock.runFor(50); }

// In the page: a camera that eases from one view to the next while the yaw keeps turning slowly.
await p.evaluate(() => {
  const A = window.__archaeodig;
  const ease = (x) => x * x * (3 - 2 * x);
  const lerp = (a, b, q) => a + (b - a) * q;
  window.__cam = {
    from: null, to: null, yaw: 0, spin: 0.0016,
    go(to) { this.from = { ...A.app.view.camState, yaw: this.yaw }; this.to = to; },
    set(c) { this.yaw = c.yaw; this.from = null; this.to = c; A.app.view.view(c); },
    step(q) {
      this.yaw += this.spin;
      if (this.to?.yaw !== undefined) this.to.yaw += this.spin;
      if (!this.from) { A.app.view.view({ ...this.to, yaw: this.yaw }); return; }
      const e = ease(Math.min(1, q)); const f = this.from; const t = this.to;
      this.yaw = lerp(f.yaw, t.yaw, e);
      A.app.view.view({ yaw: this.yaw, pitch: lerp(f.pitch, t.pitch, e), dist: lerp(f.dist, t.dist, e), target: f.target.map((v, i) => lerp(v, t.target[i], e)) });
      if (q >= 1) this.from = null;
    },
  };
});

// 1. The title: the cut-away block of Marzabotto turning.
await shoot(60);

// 2. The dig, and the radar: the survey run, its depth slice swept from 10 cm to 80 cm.
await p.evaluate(() => { window.__archaeodig.start({ place: 'marzabotto', seed: 'gpr-1', preset: 'stratigraphy', toggles: { machine_assist: true, machine_manual: false, achievements: false } }); });
await idle(400);
await p.waitForFunction(() => window.__archaeodig.app.st?.place === 'marzabotto' && document.querySelector('#loading').hidden, null, { timeout: 60000 });
const plan = await p.evaluate(() => {
  const A = window.__archaeodig; const E = A.app.E; const st = A.app.st; const S = E.site(st);
  A.act({ t: 'survey', inst: 'gpr', spacing: 0.25 });
  A.fw.palette = 'grey'; A.fw.depth = 0.1; A.fw.opacity = 0.85;
  A.openPanel('survey');
  // The wall for the trowel: a house's footing of river pebbles in the middle of the site, and the side of
  // it best kept (the Romans robbed some out), as a run of 2 m across which the trench is cut.
  let best = null;
  for (const u of S.units.slice(1)) {
    if (u.kind !== 'structure' || u.soil !== 'pebble-foundation' || u.volume < 200) continue;
    const [x0, y0, x1, y1] = u.bbox;
    for (const side of ['s', 'n', 'w', 'e']) {
      const along = side === 's' || side === 'n' ? 'x' : 'y';
      const c = along === 'x' ? Math.round((x0 + x1) / 2) : Math.round((y0 + y1) / 2);
      const at = side === 's' ? y0 : side === 'n' ? y1 - 3 : side === 'w' ? x0 : x1 - 3;
      if (c < 26 || c > S.nx - 26 || at < 20 || at > S.nx - 24) continue;
      let n = 0; let top = 0;
      for (let k = -8; k <= 8; k++) for (let d = 0; d < 4; d++) for (let z = 0; z < S.nz; z++) {
        const x = along === 'x' ? c + k : at + d; const y = along === 'x' ? at + d : c + k;
        if (S.unit[x + S.nx * (y + S.ny * z)] === u.id) { n++; top = Math.max(top, z); }
      }
      if (!best || n > best.n) best = { id: u.id, along, c, at, n, top };
    }
  }
  return { best, nx: S.nx, ny: S.ny, nz: S.nz, v: S.voxel };
});
console.log('wall', JSON.stringify(plan));
await idle(300);
// The panel shows the radar's depth slider, the slice and a radargram; the site sits left of it.
await p.evaluate(() => { const r = [...document.querySelectorAll('#drawer input[type=range]')].find((e) => e.max === '250'); r?.closest('label')?.scrollIntoView({ block: 'center' }); });
await p.evaluate(() => window.__cam.set({ yaw: -0.55, pitch: 1.1, dist: 18, target: [8, 3, 3] }));
await shoot(190, ({ k, n }) => {
  window.__cam.step(1);
  // The depth slider in the survey panel, moved as a player drags it.
  if (k % 3 === 0) {
    const r = [...document.querySelectorAll('#drawer input[type=range]')].find((e) => e.max === '250');
    if (r) { r.value = String(Math.round(10 + 70 * Math.min(1, k / (n - 40)))); r.dispatchEvent(new Event('input', { bubbles: true })); }
  }
});

// 3. The excavator: a strip along the wall's line, spit after spit to the first archaeological horizon.
const w = plan.best;
const v = plan.v;
// The strip runs across the wall; the trowel's box sits in it, 2 m along the wall and 3 m across it.
const lane = w.along === 'x' ? { a: [w.c, w.at - 16], b: [w.c, w.at + 19] } : { a: [w.at - 16, w.c], b: [w.at + 19, w.c] };
const mid = [((lane.a[0] + lane.b[0]) / 2) * v, ((lane.a[1] + lane.b[1]) / 2) * v];
await p.evaluate(({ lane }) => {
  const A = window.__archaeodig;
  A.app.view && document.querySelector('#drawer-close')?.click();
  A.fw.show = null;
  import('/js/fieldwork.js').then((m) => m.syncOverlay());
  A.setTool('machine'); A.fw.machine = 'excavator';
  A.stripLine(lane.a, lane.b, true);
}, { lane });
await p.evaluate(({ mid }) => window.__cam.go({ yaw: window.__cam.yaw + 0.5, pitch: 0.6, dist: 10.5, target: [mid[0], mid[1], 3.6] }), { mid });
await shoot(230, ({ k }) => window.__cam.step(k / 70));

// 4. The trowel: a box across the wall, dug a stroke at a time, latest layer first; the wall left standing.
const box = w.along === 'x' ? [w.c - 8, w.at - 10, w.c + 7, w.at + 13] : [w.at - 10, w.c - 8, w.at + 13, w.c + 7];
const bc = [((box[0] + box[2] + 1) / 2) * v, ((box[1] + box[3] + 1) / 2) * v];
await p.evaluate(({ box }) => {
  const A = window.__archaeodig; const st = A.app.st;
  A.fw.running = false; A.fw.line = null;
  A.setTool('trowel');
  // The excavator's work is done: it leaves the scene (it would stand between the camera and the trench).
  const view = A.app.view; const set = view.setMachines; view.setMachines = () => set([]); set([]);
  A.app.view.setGuides('strip', []);
  // The trench's edges for these strokes: the trowel's footprint stays inside the box.
  window.__trenches = st.trenches; st.trenches = [{ slot: 0, by: 0, box }];
  window.__blocked = new Set();
  window.__stroke = () => {
    const E = A.app.E; const S = E.site(st);
    const under = new Set(st.exposed.map((e) => { const f = S.finds[e.find - 1]; return f.x + S.nx * (f.y + S.ny * (f.z - 1)); }));
    let pick = null;
    for (let y = box[1]; y <= box[3]; y++) for (let x = box[0]; x <= box[2]; x++) {
      let z = S.nz - 1; while (z > 0 && !E.exposed(st, x, y, z)) z--;
      if (z < 2) continue;
      const i = x + S.nx * (y + S.ny * z);
      const u = S.units[S.unit[i]];
      if (!u || u.kind === 'structure' || u.human || under.has(i) || window.__blocked.has(i)) continue;
      // Highest first, then nearest the box's middle so the strokes fall on the trench, not its edges.
      const c = Math.abs(x - (box[0] + box[2]) / 2) + Math.abs(y - (box[1] + box[3]) / 2);
      if (!pick || z > pick.z || (z === pick.z && c < pick.c)) pick = { x, y, z, i, c, u: S.unit[i] };
    }
    if (!pick) return false;
    const q = st.us.find((s) => s.anchor === pick.u);
    const r = A.act({ t: 'dig', tool: 'trowel', x: pick.x, y: pick.y, z: pick.z, us: q ? q.n : 'new' });
    if (!r?.ok) window.__blocked.add(pick.i);
    return true;
  };
}, { box });
await p.evaluate(({ bc, w }) => window.__cam.go({ yaw: window.__cam.yaw + 0.35, pitch: 0.78, dist: 7.5, target: [bc[0], bc[1], (w.top + 2) * 0.125] }), { bc, w });
await shoot(300, ({ k }) => { window.__cam.step(k / 60); if (k > 15) { window.__stroke(); if (k % 2) window.__stroke(); } });

// 5. A find lifted, its card.
const lifted = await p.evaluate(() => {
  const A = window.__archaeodig; const st = A.app.st; const S = A.app.E.site(st);
  const G = A.app.E.G; const old = st.exposed.filter((x) => G.finds[S.finds[x.find - 1].type].to < 1800);
  const e = old[old.length - 1] || st.exposed[st.exposed.length - 1];
  if (!e) return null;
  const f = S.finds[e.find - 1];
  A.act({ t: 'lift', find: e.find });
  return [f.x, f.y, f.z];
});
console.log('find lifted', lifted);
await shoot(110, ({ k }) => window.__cam.step(1));

// 6. The record: each US's sheet and its relations, then the Harris matrix in its panel.
await p.evaluate(() => {
  const A = window.__archaeodig; const E = A.app.E; const st = A.app.st; const S = E.site(st);
  st.trenches = window.__trenches;
  for (const u of st.us) { const t = S.units[E.trueUnitOf(st, u)]; const so = E.G.soils[t.soil]; A.act({ t: 'sheet', us: u.n, fields: { kind: t.kind, colour: so ? `${so.colour.hue} ${so.colour.value}/${so.colour.chroma}` : '', texture: so?.texture || '', compaction: so?.compaction || '', inclusions: so ? so.inclusions.map((i) => i.id) : [], interp: t.interp, description: 'seen in plan and in section' } }); }
  for (const x of st.us) for (const y of st.us) { const r = S.relations.find((e) => e.a === E.trueUnitOf(st, x) && e.b === E.trueUnitOf(st, y)); if (r) A.act({ t: 'rel', a: x.n, rel: r.rel, b: y.n }); }
  A.openPanel('matrix');
  // The drawer keeps the survey's scroll: the matrix is shown from its top, the diagram first.
  for (const e of document.querySelectorAll('#drawer, #drawer *')) if (e.scrollTop) e.scrollTop = 0;
});
await shoot(150, () => window.__cam.step(1));

enc.stdin.end();
await new Promise((r) => enc.on('close', r));
await browser.close();
console.log(`${out}: ${frames} frames, ${(frames / FPS).toFixed(1)} s, ${(statSync(out).size / 1e6).toFixed(1)} MB`);
