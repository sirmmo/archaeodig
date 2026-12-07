// Archaeological sites from OpenStreetMap, by way of the Overpass API: a search by name, a search
// around a point (a click on the map), the parse of the answer into sites, and the choice of a
// period profile (a `site` script of the game) from the tags.
//
// The tags read (https://wiki.openstreetmap.org/wiki/Tag:historic%3Darchaeological_site):
//   historic=archaeological_site, name (+ name:it, name:en), archaeological_site=* (settlement,
//   megalith, necropolis, tomb, fortification, city, temple...; site_type=* is its deprecated
//   older form), historic:civilization=* (ancient_egyptian, etruscan, ancient_roman, prehistoric,
//   neolithic, nuragic, medieval...), historic:period=* and historic:era=*, wikidata, wikipedia.
//
// Politeness: Overpass is shared and often busy. One query at a time, a generic User-Agent where
// one can be set (Node; browsers send their own), answers cached by the caller (the game keeps
// them in localStorage; the tests read saved extracts), and when the server is busy (429, 502,
// 503, 504) an exponential backoff from 15 seconds, then the next endpoint. A game should also
// ship the sites it suggests, so most players never query at all.
//
// OSM data is © OpenStreetMap contributors, available under the Open Database Licence (ODbL 1.0).
// What a game makes from it here is a generic, imaginary stratigraphy, never the real one.

export const ATTRIBUTION = '© OpenStreetMap contributors (ODbL 1.0)';
export const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
export const USER_AGENT = 'OpenStrata/0.1 (archaeological site importer)';

const esc = (s) => String(s).replace(/[\\"]/g, '').replace(/[.*+?^${}()|[\]]/g, '\\$&').trim();

/** The query for archaeological sites by name (a few results, for a search box). */
export function searchQuery(name, limit = 25) {
  const n = esc(name);
  return `[out:json][timeout:40];
(
  nwr["historic"="archaeological_site"]["name"~"${n}",i];
  nwr["historic"="archaeological_site"]["name:en"~"${n}",i];
  nwr["historic"="archaeological_site"]["name:it"~"${n}",i];
);
out center tags ${limit};`;
}

/** The query for archaeological sites around a point. */
export function aroundQuery(lat, lon, radius = 15000, limit = 40) {
  return `[out:json][timeout:40];
nwr["historic"="archaeological_site"](around:${Math.round(radius)},${(+lat).toFixed(5)},${(+lon).toFixed(5)});
out center tags ${limit};`;
}

/**
 * Runs a query. `opts`: fetch (default globalThis.fetch), cache ({ get(k), set(k, v) }),
 * endpoints, tries (default 4), sleep (ms => promise), log.
 */
let queue = Promise.resolve();
export function overpass(query, opts = {}) {
  const run = async () => {
    const key = `overpass:${hash(query)}`;
    const hit = opts.cache?.get(key);
    if (hit) return typeof hit === 'string' ? JSON.parse(hit) : hit;
    const f = opts.fetch || globalThis.fetch;
    const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const endpoints = opts.endpoints || ENDPOINTS;
    let wait = opts.wait ?? 15000;
    let lastErr = null;
    for (let t = 0; t < (opts.tries ?? 4); t++) {
      for (const ep of endpoints) {
        try {
          const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
          if (typeof window === 'undefined') headers['User-Agent'] = USER_AGENT;
          const res = await f(ep, { method: 'POST', headers, body: `data=${encodeURIComponent(query)}` });
          if ([429, 502, 503, 504].includes(res.status)) { lastErr = new Error(`busy (${res.status})`); lastErr.busy = true; continue; }
          if (!res.ok) throw new Error(`Overpass ${res.status}`);
          const json = await res.json();
          opts.cache?.set(key, JSON.stringify(json));
          return json;
        } catch (e) { lastErr = e; }
      }
      opts.log?.(`Overpass busy; trying again in ${Math.round(wait / 1000)} s`);
      await sleep(wait);
      wait *= 2;
    }
    throw lastErr || new Error('Overpass unreachable');
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

function hash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16); }

/** Overpass JSON -> sites: { id, osm, name, lat, lon, tags, wikidata, wikipedia, civilization, type, period }. */
export function parseSites(json, lang = 'it') {
  const out = [];
  for (const el of json?.elements || []) {
    const t = el.tags || {};
    if (t.historic !== 'archaeological_site') continue;
    const lat = el.lat ?? el.center?.lat; const lon = el.lon ?? el.center?.lon;
    if (lat === undefined || lon === undefined) continue;
    // The name in the player's language, else the local one when it is in Latin letters, else English.
    const latin = (x) => x && /^[\p{Script=Latin}\p{N}\p{P}\p{Zs}]+$/u.test(x);
    const name = t[`name:${lang}`] || (latin(t.name) ? t.name : t['name:en'] || t.name) || '';
    if (!name) continue;
    out.push({
      id: `osm-${el.type}-${el.id}`, osm: `${el.type}/${el.id}`, name, lat: +lat.toFixed(6), lon: +lon.toFixed(6), tags: t,
      wikidata: /^Q\d+$/.test(t.wikidata || '') ? t.wikidata : '', wikipedia: t.wikipedia || '',
      civilization: (t['historic:civilization'] || '').toLowerCase(), type: (t.archaeological_site || t.site_type || '').toLowerCase(),
      period: [t['historic:period'], t['historic:era']].filter(Boolean).join(';').toLowerCase(),
    });
  }
  // Ways and relations first (an outlined site over a stray node), then by name.
  return out.sort((a, b) => (a.osm.startsWith('node') - b.osm.startsWith('node')) || a.name.localeCompare(b.name));
}

/** The period profile for a site: { profile, score, reasons }. Profiles come from game.toml's [[profile]]. */
export function chooseProfile(G, site) {
  const words = `${site.name} ${site.tags?.description || ''} ${site.tags?.['name:en'] || ''}`.toLowerCase();
  let best = null;
  for (const p of Object.values(G.profiles)) {
    let s = 0; const reasons = [];
    if (site.wikidata && p.wikidata.includes(site.wikidata)) { s += 100; reasons.push(`wikidata=${site.wikidata}`); }
    const civ = site.civilization.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
    for (const c of civ) if (p.civilization.includes(c)) { s += 10; reasons.push(`historic:civilization=${c}`); }
    for (const tp of site.type.split(/[;,]/).map((x) => x.trim()).filter(Boolean)) if (p.site_type.includes(tp)) { s += 5; reasons.push(`archaeological_site=${tp}`); }
    for (const pe of site.period.split(/[;,]/).map((x) => x.trim()).filter(Boolean)) if (p.period.includes(pe)) { s += 5; reasons.push(`historic:period=${pe}`); }
    for (const w of p.words) if (w && words.includes(w.toLowerCase())) { s += 3; reasons.push(`name: ${w}`); }
    for (const b of p.bbox) {
      const [south, west, north, east] = b;
      if (site.lat >= south && site.lat <= north && site.lon >= west && site.lon <= east) { s += 4; reasons.push('region'); break; }
    }
    if (p.fallback) { s += 0.5; if (!reasons.length) reasons.push('fallback'); }
    s *= p.weight;
    if (!best || s > best.score) best = { profile: p.id, site: p.site, score: s, reasons };
  }
  return best;
}

/** What a dig on an OSM site keeps of it (st.meta): name, ids, links, the profile and why. */
export function siteMeta(site, choice) {
  const wp = site.wikipedia && /^[a-z-]{2,12}:.+/.test(site.wikipedia) ? `https://${site.wikipedia.split(':')[0]}.wikipedia.org/wiki/${encodeURIComponent(site.wikipedia.slice(site.wikipedia.indexOf(':') + 1).replace(/ /g, '_'))}` : '';
  return {
    id: site.id, name: site.name, kind: 'osm', osm: site.osm, wikidata: site.wikidata, wikipedia: wp, lat: site.lat, lon: site.lon,
    profile: choice?.profile || null, reasons: choice?.reasons || [], tags: Object.fromEntries(Object.entries(site.tags).filter(([k]) => /^(name|archaeological_site|site_type|historic|wikidata|wikipedia|heritage)/.test(k)).slice(0, 20)),
    refs: [wp ? `Wikipedia: ${wp}` : null, site.wikidata ? `Wikidata: https://www.wikidata.org/wiki/${site.wikidata}` : null, `OpenStreetMap: https://www.openstreetmap.org/${site.osm} (${ATTRIBUTION})`].filter(Boolean),
  };
}
