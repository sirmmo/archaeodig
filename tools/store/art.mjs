// Store art (cameras in metres): the cover, the itch.io cover and banner, five screenshots, made with Playwright
// against a local server of the game (python3 -m http.server 8000):
//   URL=http://127.0.0.1:8000/ node tools/store/art.mjs      (with Playwright available, as for tools/build-icons.mjs)
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';

const require = createRequire(`${process.env.NODE_PATH || process.cwd()}/`);
const { chromium } = require('playwright');
const base = process.env.URL || 'http://127.0.0.1:8000/';
const out = process.env.OUT || 'store';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function open(width, height, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: opts.scale || 1, locale: 'it-IT', hasTouch: !!opts.phone, isMobile: !!opts.phone });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__archaeodig, null, { timeout: 240000 });
  await page.waitForTimeout(1500);
  return page;
}
/** A dig in a given state: started, dug latest-unit-first over a box, recorded perfectly. */
async function dig(page, place, preset, seed, frac, passes, cam, recordIt = true) {
  await page.evaluate((o) => window.__archaeodig.start({ place: o.place, seed: o.seed, preset: o.preset }), { place, preset, seed });
  await page.waitForTimeout(2000);
  await page.evaluate(({ frac, passes, recordIt }) => {
    const A = window.__archaeodig; const E = A.app.E; const st = A.app.st; const S = E.site(st);
    const [a, b, c, d] = frac;
    const x0 = Math.floor(S.nx * a); const y0 = Math.floor(S.ny * b); const x1 = Math.floor(S.nx * c); const y1 = Math.floor(S.ny * d);
    // Passes of 25 cm: as many voxels deep on a finer grid.
    for (let k = 0; k < passes * Math.max(1, Math.round(0.25 / S.voxel)); k++) {
      const tops = [];
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { let z = S.nz - 1; while (z > 0 && !E.exposed(st, x, y, z)) z--; if (z > 1) tops.push([x, y, z, S.unit[x + S.nx * (y + S.ny * z)]]); }
      const top = Math.max(...tops.map((t) => t[3]));
      for (const [x, y, z, u] of tops) {
        if (u !== top && k % 3 !== 2) continue;
        const q = st.us.find((v) => v.anchor === u);
        A.act({ t: 'dig', tool: 'trowel', x, y, z, ...(st.toggles.recording ? { us: q ? q.n : 'new' } : {}) });
        for (const e of st.exposed.slice()) A.act({ t: 'lift', find: e.find });
        for (const bu of st.burials.filter((x) => !x.lifted)) { if (st.toggles.photo) A.act({ t: 'photo', burial: bu.unit }); A.act({ t: 'lift', burial: bu.unit }); }
      }
    }
    if (recordIt && st.toggles.recording) {
      for (const u of st.us) { const t = S.units[E.trueUnitOf(st, u)]; const so = E.G.soils[t.soil]; A.act({ t: 'sheet', us: u.n, fields: { kind: t.kind, colour: so ? `${so.colour.hue} ${so.colour.value}/${so.colour.chroma}` : '', texture: so?.texture || '', compaction: so?.compaction || '', inclusions: so ? so.inclusions.map((i) => i.id) : [], interp: t.interp, description: 'vista in pianta e in sezione' } }); }
      if (st.toggles.matrix) for (const x of st.us) for (const y of st.us) { const r = S.relations.find((e) => e.a === E.trueUnitOf(st, x) && e.b === E.trueUnitOf(st, y)); if (r) A.act({ t: 'rel', a: x.n, rel: r.rel, b: y.n }); }
    }
  }, { frac, passes, recordIt });
  await page.evaluate((cam) => window.__archaeodig.app.view.view(cam), cam);
  await page.waitForTimeout(1200);
}

// The cover and the banners: the title screen.
let p = await open(1920, 1080);
await p.screenshot({ path: `${out}/cover.png` });
await p.screenshot({ path: `${out}/screenshot-1-title.png` });
await p.close();
p = await open(630, 500);
await p.screenshot({ path: `${out}/itch-cover.png` });
await p.close();
p = await open(1920, 600);
await p.screenshot({ path: `${out}/itch-banner.png` });
await p.close();
p = await open(960, 300);
await p.screenshot({ path: `${out}/itch-banner-960.png` });
await p.close();

// The digs.
p = await open(1920, 1080);
await dig(p, 'terramare', 'light', 'montale-7', [0.25, 0.2, 0.75, 0.62], 12, { yaw: 0.55, pitch: 0.6, dist: 11, target: [6, 6.5, 2.25] }, false);
await p.evaluate(() => { const st = window.__archaeodig.app.st; const f = st.finds[st.finds.length - 1]; if (f) import('/js/main.js').then((m) => m.showFind(f)); });
await p.waitForTimeout(1200);
await p.screenshot({ path: `${out}/screenshot-2-terramare.png` });
await dig(p, 'bologna', 'recording', 'portico-3', [0.2, 0.15, 0.8, 0.6], 16, { yaw: 0.35, pitch: 0.55, dist: 11.5, target: [6, 4.5, 2.5] });
await p.evaluate(() => window.__archaeodig.openPanel('us'));
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/screenshot-3-bologna.png` });
await dig(p, 'marzabotto', 'stratigraphy', 'kainua-5', [0.2, 0.2, 0.75, 0.7], 20, { yaw: 0.4, pitch: 0.5, dist: 12, target: [5.75, 5.25, 2.5] });
await p.evaluate(() => window.__archaeodig.openPanel('matrix'));
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/screenshot-4-marzabotto.png` });
await p.close();

// Three phone screens side by side.
const phones = [];
for (const [place, preset, seed, frac, cam] of [['terramare', 'light', 'montale-7', [0.3, 0.3, 0.65, 0.62], { yaw: 0.55, pitch: 0.62, dist: 13, target: [6, 6.5, 2.25] }], ['saqqara', 'recording', 'djoser-2', [0.1, 0.1, 0.9, 0.9], { yaw: 0.8, pitch: 0.5, dist: 16, target: [6, 6, 2.5] }], ['gobekli', 'stratigraphy', 'tepe-1', [0.15, 0.15, 0.85, 0.85], { yaw: 0.6, pitch: 0.5, dist: 15.5, target: [6, 6, 3] }]]) {
  const q = await open(390, 844, { phone: true, scale: 2 });
  await dig(q, place, preset, seed, frac, 14, cam);
  phones.push((await q.screenshot()).toString('base64'));
  await q.close();
}
p = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
await p.setContent(`<body style="margin:0;background:#2b2118;display:flex;gap:60px;align-items:center;justify-content:center;height:1080px">${phones.map((b) => `<img src="data:image/png;base64,${b}" style="height:960px;border-radius:28px;border:6px solid #111;box-shadow:0 20px 60px #0008">`).join('')}</body>`);
await p.waitForTimeout(500);
await p.screenshot({ path: `${out}/screenshot-5-phone.png` });
// The fieldwork: a GPR depth slice at Marzabotto, the excavator stripping the terramare, the mission board.
p = await open(1920, 1080);
await p.evaluate(() => window.__archaeodig.start({ place: 'marzabotto', seed: 'gpr-1', preset: 'stratigraphy' }));
await p.waitForTimeout(2000);
await p.evaluate(() => { const A = window.__archaeodig; A.act({ t: 'survey', inst: 'gpr', spacing: 0.25 }); A.fw.depth = 0.7; A.fw.palette = 'grey'; A.fw.show = 1; A.app.view.view({ yaw: -0.4, pitch: 1.1, dist: 15, target: [6, 6, 3] }); A.openPanel('survey'); });
await p.waitForTimeout(1500);
await p.screenshot({ path: `${out}/screenshot-6-survey.png` });
await p.evaluate(() => window.__archaeodig.start({ place: 'terramare', seed: 'montale-7', preset: 'light' }));
await p.waitForTimeout(2000);
await p.evaluate(() => { const A = window.__archaeodig; A.act({ t: 'survey', inst: 'gradiometer', spacing: 0.5 }); A.setTool('machine'); A.fw.machine = 'excavator'; A.stripLine([14, 30], [80, 30], true); });
await p.waitForTimeout(1500);
await p.evaluate(() => { const A = window.__archaeodig; A.app.view.view({ yaw: -0.25, pitch: 0.55, dist: 15, target: [7, 3, 3] }); A.stripLine([14, 40], [80, 40], true, true); });
await p.waitForTimeout(2500);
await p.screenshot({ path: `${out}/screenshot-7-machine.png` });
await p.evaluate(() => { try { localStorage.removeItem('archaeodig.career'); } catch {} window.__archaeodig.career(); });
await p.waitForTimeout(800);
await p.screenshot({ path: `${out}/screenshot-8-missions.png` });
await p.close();
await browser.close();
console.log('store art written', readFileSync ? '' : '');
