// OpenDorf (https://ingmmo.com/opendorf/), a sibling game of hex tiles, sends its players here to
// dig the ruins on a tile of their realm, with a link:
//
//   ?from=opendorf&site=<kind>&seed=<dig seed>&name=<site name>&realm=<realm seed>&realmName=<realm name>&back=<url>
//
// and ArchaeoDig hands the finds of those digs on to Wunderkammer (the museum game, on the same
// origin) through localStorage, under `opendorf.finds`. This module is the rules of both, with no
// page in it, so that the tests run it in Node: reading the link (what is accepted, what is
// ignored), the kinds of site and the scripts that make them, the dig's metadata, and the hand-off
// store with its bounds. js/main.js is the page's side of it.

/** OpenDorf's kinds of ruin and the site scripts that make them: the one place this is decided. */
export const SITE_OF = Object.freeze({
  villa: 'roman',                 // a Roman villa (sites/generic.sfp)
  village: 'medieval',            // a medieval village (sites/generic.sfp)
  settlement: 'prehistoric',      // a prehistoric settlement (sites/generic.sfp)
  harbour: 'opendorf-harbour',    // a harbour (sites/opendorf.sfp)
  fen: 'opendorf-fen',            // a waterlogged fen (sites/opendorf.sfp)
  wreck: 'opendorf-wreck',        // a wreck on the shore, dug at low tide (sites/opendorf.sfp)
});
export const KINDS = Object.keys(SITE_OF);
/** An unknown or missing kind is a villa. */
export const DEFAULT_KIND = 'villa';
export const kindOf = (k) => (typeof k === 'string' && Object.hasOwn(SITE_OF, k) ? k : DEFAULT_KIND);
export const siteOf = (k) => SITE_OF[kindOf(k)];

/** How long a name (a site's, a realm's) and a seed may be. */
export const TEXT_MAX = 60;
export const SEED_MAX = 120;
const URL_MAX = 2000;

/** A line of plain text from a link: no control characters, spaces collapsed, at most `n` characters. */
export function cleanText(s, n = TEXT_MAX) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
}

/** The way back to the realm: an http(s) URL (normalised), or '' for anything else. */
export function safeBack(s) {
  if (typeof s !== 'string' || !s || s.length > URL_MAX) return '';
  try {
    const u = new URL(s);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return '';
    return u.href;
  } catch { return ''; }
}

/**
 * The link from OpenDorf (a query string, or URLSearchParams), read: null when it is not one (no
 * `from=opendorf`, or no seed), else { kind, site, seed, name, realm, realmName, back }. An unknown
 * kind is a villa; names are plain text, cut to TEXT_MAX; `back` only an http(s) URL, else ''.
 */
export function parseLink(search) {
  const q = search instanceof URLSearchParams ? search : new URLSearchParams(String(search || ''));
  if (q.get('from') !== 'opendorf') return null;
  const seed = cleanText(q.get('seed'), SEED_MAX);
  if (!seed) return null;
  const kind = kindOf(q.get('site'));
  return {
    kind, site: SITE_OF[kind], seed,
    name: cleanText(q.get('name')), realm: cleanText(q.get('realm'), SEED_MAX), realmName: cleanText(q.get('realmName')),
    back: safeBack(q.get('back')),
  };
}

/** FNV-1a over a string, as 8 hex digits. */
export function hash(s) {
  let h = 0x811c9dc5;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/**
 * The dig's metadata (st.meta), as OpenStreetMap's digs have theirs: its id (short, and the dig's
 * own, so its finds' ids in a Wunderkammer collection never meet another dig's), the name, the
 * realm, the way back, and the note shown on the site's card and in the report.
 */
export function metaOf(link, { name = '', note = '' } = {}) {
  return {
    id: `opendorf-${link.kind}-${hash(`${link.site}|${link.seed}`)}`, kind: 'opendorf', from: 'opendorf', site: link.kind,
    name: link.name || name || link.kind, realm: link.realm, realmName: link.realmName, back: link.back, note,
  };
}

/** Whether a save is this link's dig (the same site and seed, from OpenDorf). */
export const sameDig = (save, link) => !!(save && link && save.site === link.site && String(save.seed) === link.seed && save.meta?.from === 'opendorf');

// ---------------------------------------------------------------------------------------------
// The hand-off: { v: 1, realms: { <realm seed>: { name, back, updated, digs: { <dig seed>: { site,
// name, updated, collection } } } } }, the collection exactly as the export builds it.

export const HANDOFF_KEY = 'opendorf.finds';
/**
 * At most 12 digs a realm, 8 realms, and about 1.5 million characters in all: the three games share
 * the origin's storage (some 5 MB), and the hand-off must leave room for ArchaeoDig's own save and
 * Wunderkammer's registers. A find's drawing is some 4,000 characters.
 */
export const HANDOFF_LIMITS = Object.freeze({ digs: 12, realms: 8, chars: 1_500_000 });
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const newest = (a, b) => String(b[1]?.updated || '').localeCompare(String(a[1]?.updated || ''));

/** The hand-off as kept (or an empty one). */
export function readHandoff(storage = globalThis.localStorage) {
  try {
    const d = JSON.parse(storage?.getItem(HANDOFF_KEY) || 'null');
    if (d && d.v === 1 && isObj(d.realms)) return d;
  } catch { /* unreadable: start afresh */ }
  return { v: 1, realms: {} };
}

/**
 * The hand-off with a dig's entry put in (or refreshed), the realm's name and way back updated, and
 * the bounds kept: at most HANDOFF_LIMITS.digs digs a realm and .realms realms, the oldest dropped
 * (never the one just put). Returns a new object; `doc` is not changed.
 */
export function putDig(doc, e, now = new Date().toISOString()) {
  const realms = Object.entries(isObj(doc?.realms) ? doc.realms : {}).filter(([, r]) => isObj(r) && isObj(r.digs));
  const old = realms.find(([k]) => k === e.realm)?.[1];
  let digs = Object.entries(old?.digs || {}).filter(([k, d]) => k !== e.dig && isObj(d));
  digs.sort(newest);
  digs = [[e.dig, { site: e.kind, name: e.name, updated: now, collection: e.collection }], ...digs.slice(0, HANDOFF_LIMITS.digs - 1)];
  const realm = { name: e.realmName || old?.name || '', back: e.back || old?.back || '', updated: now, digs: Object.fromEntries(digs) };
  const others = realms.filter(([k]) => k !== e.realm).sort(newest).slice(0, HANDOFF_LIMITS.realms - 1);
  return { v: 1, realms: Object.fromEntries([[e.realm, realm], ...others]) };
}

/** The hand-off without its oldest dig (other than `keep`'s), or null when there is none to drop. */
export function dropOldest(doc, keep = {}) {
  let oldest = null;
  for (const [rk, r] of Object.entries(doc.realms)) {
    for (const [dk, d] of Object.entries(r.digs || {})) {
      if (rk === keep.realm && dk === keep.dig) continue;
      if (!oldest || String(d?.updated || '') < oldest.updated) oldest = { rk, dk, updated: String(d?.updated || '') };
    }
  }
  if (!oldest) return null;
  const realms = Object.entries(doc.realms).map(([rk, r]) => (rk !== oldest.rk ? [rk, r] : [rk, { ...r, digs: Object.fromEntries(Object.entries(r.digs).filter(([dk]) => dk !== oldest.dk)) }]))
    .filter(([, r]) => Object.keys(r.digs || {}).length);
  return { v: 1, realms: Object.fromEntries(realms) };
}

/**
 * Writes a dig's finds into the hand-off ({ realm, realmName, back, dig, kind, name, collection }),
 * the oldest digs dropped while it is longer than `limits.chars`. When the browser refuses (its
 * storage is full), the oldest dig is dropped and it tries once more. Returns { ok, dropped } (the
 * digs dropped for want of room) or { ok: false, error }.
 */
export function writeDig(storage, e, now = new Date().toISOString(), limits = HANDOFF_LIMITS) {
  if (!e?.realm || !e.dig || !isObj(e.collection)) return { ok: false, error: 'no-realm' };
  let doc = putDig(readHandoff(storage), e, now);
  let text = JSON.stringify(doc);
  let dropped = 0;
  while (text.length > limits.chars) {
    const less = dropOldest(doc, e);
    if (!less) break;
    doc = less; text = JSON.stringify(doc); dropped++;
  }
  for (let attempt = 0; ; attempt++) {
    try {
      storage.setItem(HANDOFF_KEY, text);
      return { ok: true, dropped: dropped + attempt };
    } catch {
      if (attempt >= 1) return { ok: false, error: 'quota' };
      doc = dropOldest(doc, e);
      if (!doc) return { ok: false, error: 'quota' };
      text = JSON.stringify(doc);
    }
  }
}
