// Soil colours, in a notation of OpenStrata's own: "BR 4/3" is a hue family (BR, brown), a value
// (1 dark to 9 light) and a chroma (0 grey to 8 vivid). It reads like the Munsell notation field
// archaeologists use, on purpose, but it is not Munsell's: the families, the steps and the
// conversion to screen colours below are ours, simple and documented, and no chart is copied. A
// game may declare its own families ([[hue]] in game.toml); these are the defaults.

export const HUES = [
  { id: 'RS', h: 8, name: { it: 'rosso', en: 'red' } },
  { id: 'RB', h: 18, name: { it: 'bruno rossastro', en: 'reddish brown' } },
  { id: 'BR', h: 28, name: { it: 'bruno', en: 'brown' } },
  { id: 'GB', h: 38, name: { it: 'bruno giallastro', en: 'yellowish brown' } },
  { id: 'GI', h: 48, name: { it: 'giallo', en: 'yellow' } },
  { id: 'OL', h: 64, name: { it: 'oliva', en: 'olive' } },
  { id: 'VG', h: 140, name: { it: 'verde grigio', en: 'greenish grey' } },
  { id: 'BG', h: 205, name: { it: 'grigio bluastro', en: 'bluish grey' } },
  { id: 'NE', h: 0, name: { it: 'neutro', en: 'neutral' }, neutral: true },
];

/** "BR 4/3" -> { hue: 'BR', value: 4, chroma: 3 }, or null. */
export function parseColour(text) {
  const m = /^\s*([A-Z]{2})\s+(\d(?:\.\d)?)\s*\/\s*(\d(?:\.\d)?)\s*$/.exec(String(text || ''));
  if (!m) return null;
  const value = Number(m[2]);
  const chroma = Number(m[3]);
  if (value < 1 || value > 9 || chroma < 0 || chroma > 8) return null;
  return { hue: m[1], value, chroma };
}

export const formatColour = (c) => `${c.hue} ${c.value}/${c.chroma}`;

function hsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

/** The colour as [r, g, b] in 0..1 (sRGB), for drawing. */
export function colourRgb(c, hues = HUES) {
  const fam = hues.find((x) => x.id === c.hue) || HUES[HUES.length - 1];
  // Lightness follows the value closely; the chroma is a saturation that soils keep low.
  const l = 0.06 + (c.value / 9) * 0.82;
  const s = fam.neutral ? 0 : Math.min(1, (c.chroma / 8) * 0.75);
  return hsl(fam.h, s, l);
}

export function colourHex(c, hues = HUES) {
  return `#${colourRgb(c, hues).map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** How far two notations are (0 the same; about 1 per step of value or chroma, 1.5 per family). */
export function colourDistance(a, b, hues = HUES) {
  if (!a || !b) return Infinity;
  const ia = hues.findIndex((x) => x.id === a.hue);
  const ib = hues.findIndex((x) => x.id === b.hue);
  const neutral = (c) => hues.find((x) => x.id === c.hue)?.neutral || c.chroma === 0;
  const dh = neutral(a) && neutral(b) ? 0 : Math.min(Math.abs(ia - ib), 3) * 1.5;
  return dh + Math.abs(a.value - b.value) + Math.abs(a.chroma - b.chroma) * 0.6;
}
