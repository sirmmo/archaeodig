// ArchaeoDig's achievements: what a player's own digging earns. achievements.json (at the root)
// lists them; the openachievements library (vendor/openachievements) keeps the progress and reports
// it (to Wavedash, when the game runs there). This module only decides what to report, from the
// dig's state after the player's commands and at its end: replays and tests earn nothing, and it
// never changes the dig.

/** What a dig has earned so far for player `seat`: { unlock: [ids], add: {}, set: {} }. ctx: { score, order, ended, exported, sitesDug }. */
export function earned(st, seat = 0, ctx = {}) {
  const out = { unlock: [], add: {}, set: {} };
  const p = st.players[seat];
  if (!p) return out;
  const mine = st.finds.filter((f) => f.by === seat && !f.human);
  if (p.dug > 0) out.unlock.push('PRIMO_COLPO');
  if (mine.length) out.unlock.push('PRIMO_REPERTO');
  if (mine.filter((f) => f.how === 'in-situ' && st.toggles.recording).length >= 10) out.unlock.push('IN_POSTO');
  if (mine.filter((f) => f.how === 'sieve').length >= 10) out.unlock.push('SETACCIO');
  // 4.7 m³ (300 voxels of the first grid's 25 cm), whatever the grid.
  if (st.toggles.recording && p.dug * (st.voxel ?? 0.25) ** 3 >= 4.6875 && p.mixed / p.dug <= 0.05) out.unlock.push('PULITO');
  if (st.burials.some((b) => b.lifted)) out.unlock.push('RISPETTO');
  if (st.meta?.kind === 'osm' || /^(gobekli|saqqara)$/.test(st.place || '') ) { if (p.dug > 0) out.unlock.push('OSM'); }
  if (ctx.exported) out.unlock.push('ARCHIVIO');
  if (ctx.sitesDug && ['terramare', 'marzabotto', 'bologna'].every((s) => ctx.sitesDug.includes(s))) out.unlock.push('TRE_SITI');
  if (ctx.ended && ctx.score) {
    const sc = ctx.score;
    out.add.seasons = 1;
    out.add.finds = mine.length;
    out.set.best_score = sc.total;
    if (sc.matrix && sc.matrix.f >= 0.8 && st.edges.length >= 3) out.unlock.push('MATRICE');
    if (sc.phases?.some((x) => x.score >= 0.5)) out.unlock.push('TPQ');
    if (ctx.order && st.players.length > 1 && ctx.order.authors[0]?.i === seat) out.unlock.push('PRIMO_AUTORE');
  }
  return out;
}

export function trackAchievements(sink) {
  const done = new Set();
  const report = (fn) => {
    const oa = sink();
    if (!oa) return;
    try { fn(oa); } catch (e) { console.warn('achievements:', e); }
  };
  return {
    check(st, seat, ctx = {}) {
      const e = earned(st, seat, ctx);
      for (const id of e.unlock) if (!done.has(id)) { done.add(id); report((oa) => oa.unlock(id)); }
      if (ctx.ended) {
        for (const [k, v] of Object.entries(e.add)) if (v) report((oa) => oa.add(k, v));
        for (const [k, v] of Object.entries(e.set)) report((oa) => oa.set(k, v));
      }
      return e.unlock;
    },
    reset() { done.clear(); },
  };
}
