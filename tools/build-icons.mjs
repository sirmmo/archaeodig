// Draws ArchaeoDig's icons (the app's, and one per achievement) as SVG and renders them to PNG with
// Playwright (Chromium), so no image of another party is used. Run with Playwright available:
//   node tools/build-icons.mjs          (from the repository root; writes icons/*.png)
// e.g. docker run --rm -v "$PWD":/w -v <a folder with node_modules/playwright>:/pw -w /w \
//   -e NODE_PATH=/pw/node_modules mcr.microsoft.com/playwright:v1.49.1-noble node tools/build-icons.mjs
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';

const require = createRequire(`${process.env.NODE_PATH || process.cwd()}/`);
const { chromium } = require('playwright');

// The section: layers of soil, a pit cutting them, a trowel.
const LAYERS = ['#5c8a3a', '#6b4a33', '#8f6a46', '#3d2e24', '#a77d4f', '#c9a36a', '#8a6d52'];
function appIcon(size, pad = 0) {
  const s = 512; const p = pad;
  const band = (s - 2 * p) / LAYERS.length;
  const layers = LAYERS.map((c, i) => `<rect x="${p}" y="${p + i * band}" width="${s - 2 * p}" height="${band + 1}" fill="${c}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}" width="${size}" height="${size}">
  <rect width="${s}" height="${s}" fill="#2b2118"/>
  <g clip-path="url(#r)"><clipPath id="r"><rect x="${p}" y="${p}" width="${s - 2 * p}" height="${s - 2 * p}" rx="${pad ? 40 : 70}"/></clipPath>${layers}
  <path d="M${150 + p * 0.3} ${p + band} q90 ${band * 3.4} 180 0z" fill="#2f2219" stroke="#1a120c" stroke-width="6"/>
  <path d="M${p} ${p + band * 2} H${s - p}" stroke="#1a120c" stroke-width="4" opacity="0.5"/>
  <path d="M${p} ${p + band * 4} H${s - p}" stroke="#1a120c" stroke-width="4" opacity="0.5"/></g>
  <g transform="translate(${s * 0.58} ${s * 0.2}) rotate(35)">
    <rect x="-18" y="-150" width="36" height="120" rx="14" fill="#7a4b2a" stroke="#1a120c" stroke-width="8"/>
    <rect x="-8" y="-34" width="16" height="40" fill="#b9b2a5" stroke="#1a120c" stroke-width="6"/>
    <path d="M0 0 L95 175 L0 245 L-95 175 Z" fill="#d9d4ca" stroke="#1a120c" stroke-width="10" stroke-linejoin="round"/>
    <path d="M0 18 L0 220" stroke="#9a948a" stroke-width="6"/>
  </g>
  </svg>`;
}

const GLYPHS = {
  'primo-colpo': '<path d="M-40 40 L10 -10 M5 -15 l20 -40 l40 -20 l-20 40 z" fill="none" stroke="#2b2118" stroke-width="12" stroke-linejoin="round" stroke-linecap="round"/>',
  'primo-reperto': '<path d="M-50 10 q50 -70 100 0 l-15 30 q-35 -40 -70 0z" fill="#b5542c" stroke="#2b2118" stroke-width="8"/>',
  'in-posto': '<g fill="none" stroke="#2b2118" stroke-width="10"><circle r="38"/><path d="M-55 0h110M0 -55v110"/></g>',
  setaccio: '<g stroke="#2b2118" stroke-width="7" fill="none"><ellipse rx="58" ry="22"/><path d="M-50 -5 l100 0 M-45 10 l90 0 M-30 -18 l0 36 M0 -22 l0 44 M30 -18 l0 36"/></g>',
  pulito: '<g fill="none" stroke="#2b2118" stroke-width="12" stroke-linecap="round"><path d="M-45 5 l30 30 l60 -70"/></g>',
  matrice: '<g stroke="#2b2118" stroke-width="7" fill="#fff8e8"><path d="M0 -40 V-10 M0 10 V40 M0 10 H-35 V40 M0 10 H35 V40" fill="none"/><rect x="-18" y="-62" width="36" height="22"/><rect x="-18" y="-12" width="36" height="22"/><rect x="-53" y="40" width="36" height="22"/><rect x="17" y="40" width="36" height="22"/></g>',
  tpq: '<text y="18" text-anchor="middle" font-family="Georgia,serif" font-weight="700" font-size="56" fill="#2b2118">TPQ</text>',
  rispetto: '<path d="M0 50 C-60 10 -40 -50 0 -20 C40 -50 60 10 0 50z" fill="#8a9a7a" stroke="#2b2118" stroke-width="7"/>',
  'primo-autore': '<text y="22" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-weight="700" font-size="64" fill="#2b2118">I.</text>',
  osm: '<g fill="none" stroke="#2b2118" stroke-width="8"><circle r="52"/><path d="M-52 0h104M0 -52c-30 30 -30 74 0 104M0 -52c30 30 30 74 0 104"/></g>',
  'tre-siti': '<g fill="#b5542c" stroke="#2b2118" stroke-width="6"><circle cx="-38" cy="20" r="14"/><circle cx="0" cy="-25" r="14"/><circle cx="38" cy="20" r="14"/></g>',
  archivio: '<g stroke="#2b2118" stroke-width="7" fill="#e8dcc0"><rect x="-50" y="-30" width="100" height="70"/><path d="M-60 -30 h120 v-20 h-120z" fill="#c9b48a"/><path d="M-15 -5 h30" stroke-linecap="round"/></g>',
};
function achIcon(glyph, size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200" width="${size}" height="${size}">
  <circle r="96" fill="#2b2118"/><circle r="86" fill="#f4ecdb"/>
  <g clip-path="url(#c)"><clipPath id="c"><circle r="86"/></clipPath>
  <rect x="-90" y="55" width="180" height="12" fill="#8f6a46"/><rect x="-90" y="67" width="180" height="12" fill="#6b4a33"/><rect x="-90" y="79" width="180" height="20" fill="#c9a36a"/></g>
  ${glyph}
  <circle r="86" fill="none" stroke="#b5542c" stroke-width="6"/></svg>`;
}

const browser = await chromium.launch();
const page = await browser.newPage();
async function render(svg, size, file) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
mkdirSync('icons/achievements', { recursive: true });
await render(appIcon(512), 512, 'icons/icon-512.png');
await render(appIcon(192), 192, 'icons/icon-192.png');
await render(appIcon(180), 180, 'icons/apple-touch-icon.png');
await render(appIcon(32), 32, 'icons/favicon-32.png');
await render(appIcon(512, 64), 512, 'icons/maskable-512.png');
for (const [id, g] of Object.entries(GLYPHS)) await render(achIcon(g, 128), 128, `icons/achievements/${id}.png`);
await browser.close();
writeFileSync('icons/README.md', 'Drawn by tools/build-icons.mjs (SVG in code, rendered with Chromium). GPL-3.0-or-later, like the game.\n');
console.log('icons written');
