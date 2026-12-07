// From OpenRogue (https://github.com/sirmmo/openrogue, src/i18n.js, GPL-3.0-or-later), with the
// shop's {item}/{actor} names and euros replaced by years ({year} as 350 a.C. / 350 BC).
// Texts: every word a game shows goes through a table per language, `i18n/<lang>.toml` in the game
// folder, read flat ("soil.silt.name" for [soil.silt] name = "..."). A text may hold
// {placeholders}; a list of
// strings is a choice of variants, picked by a stable hash of the arguments (so a replay shows the
// same words). A key missing in a language falls back to the game's default language, then to
// the key itself.

export function makeTexts(G, lang) {
  const table = G.texts[lang] || {};
  const base = G.texts[G.language] || {};
  const raw = (key) => (key in table ? table[key] : key in base ? base[key] : undefined);
  function t(key, args = {}, salt = 0) {
    let v = raw(key);
    if (v === undefined) return key;
    if (Array.isArray(v)) {
      const s = `${key}|${JSON.stringify(args)}|${salt}`;
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
      v = v[h % v.length];
    }
    return String(v).replace(/\{(\w+)(?::(\w+))?\}/g, (m, k, sub) => {
      const x = args[k];
      if (x === undefined) return m;
      if (k === 'year') return yearText(x, lang);
      return String(x);
    });
  }
  t.has = (key) => raw(key) !== undefined;
  t.lang = lang;
  return t;
}

/** A year as people write it: 350 a.C. / 350 BC, 1450. */
export function yearText(y, lang = 'it') {
  if (y === null || y === undefined || y === '') return '—';
  if (y < 0) return lang === 'it' ? `${-y} a.C.` : `${-y} BC`;
  if (y < 1000) return lang === 'it' ? `${y} d.C.` : `AD ${y}`;
  return String(y);
}

/** A name from a game's { it, en } text, in the language or the first there is. */
export const named = (x, lang) => (!x ? '' : typeof x === 'string' ? x : x[lang] || x.en || x.it || Object.values(x)[0] || '');
