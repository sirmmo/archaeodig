// Missions: an institution sends a team to a site with a research question, a season of so many
// days and a grant; the grant's tier decides the toolkit (tools, instruments, machines and their
// days of hire, samples, specialists, the team's size). The objectives are checked against the
// truth the history left and the record the team made; partial success counts. The funder judges
// the report by the objectives, the documentation and what it values; the verdict builds the
// team's reputation with the institution, which opens bigger grants and permits for prestigious
// sites. Institutions, funders, tiers and missions are the game's data (game.toml); the career
// (reputation, missions done, the CV) is a plain object the game keeps.
//
// The institutions a game names are real places of learning, named neutrally: nothing here says
// they endorse, run or fund the game or any real project.
import { runtime, trueUnitOf } from './engine.js';
import { score } from './score.js';
import { rangeScore } from './dating.js';
import { family } from './score.js';
import { unitProps, featureClass } from './geophysics.js';
import { judgeMarks, targeting } from './fieldwork.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** A mission's grant: its tier's toolkit with the mission's season. */
export function grantOf(G, missionId) {
  const m = G.missions[missionId];
  if (!m) return null;
  const t = G.tiers[m.tier];
  return {
    mission: m.id, tier: t.id, institution: m.institution, funder: m.funder, days: m.days, tools: t.tools, instruments: t.instruments, machines: t.machines,
    machine_days: t.machine_days, samples: t.samples, specialists: t.specialists, team: t.team, seats: t.seats, off: t.off, budget: t.budget,
  };
}

const unitsOfPhase = (S, phase) => S.units.filter((u) => u && u.phase === phase && !u.lost && u.volume);
const matches = (u, o) => (o.interp ? u.interp === o.interp : o.class ? featureClass(u) === o.class : false);

/** Each objective of the dig's mission: [{ kind, text, value (0..1), detail }]. */
export function objectives(G, st, sc = score(G, st)) {
  const m = G.missions[st.mission];
  if (!m) return [];
  const rt = runtime(G, st); const S = rt.S; const v3 = S.voxel ** 3;
  const dugOf = new Map();
  for (const i of rt.dugList) dugOf.set(S.unit[i], (dugOf.get(S.unit[i]) || 0) + 1);
  const recorded = new Map();   // true unit -> its best US
  for (const u of st.us) { const t = trueUnitOf(st, u); if (!recorded.has(t) || (u.sheet.interp && !recorded.get(t).sheet.interp)) recorded.set(t, u); }
  return m.objectives.map((o) => {
    let value = 0; let detail = '';
    switch (o.kind) {
      case 'phase-date': {
        const tp = S.phases.find((x) => x.id === o.phase);
        for (const ph of st.phases) {
          if (ph.from === null || ph.to === null || !tp) continue;
          const own = ph.us.map((n) => st.us.find((x) => x.n === n)).filter(Boolean).map((u) => S.units[trueUnitOf(st, u)]?.phase);
          const purity = own.length ? own.filter((x) => x === o.phase).length / own.length : 0;
          value = Math.max(value, rangeScore({ from: ph.from, to: ph.to }, tp) * (0.4 + 0.6 * purity));
        }
        if (!value && tp) { const us = unitsOfPhase(S, o.phase); const got = us.filter((u) => recorded.has(u.id)).length; value = us.length ? 0.3 * got / us.length : 0; }
        detail = tp ? `${tp.from}..${tp.to}` : '';
        break;
      }
      case 'sequence': {
        const us = (o.phases || []).flatMap((p) => unitsOfPhase(S, p));
        const cov = us.length ? us.filter((u) => recorded.has(u.id)).length / us.length : 0;
        const mat = sc.matrix ? sc.matrix.f : cov;
        value = 0.5 * Math.min(1, cov * 1.5) + 0.5 * mat * Math.min(1, cov * 2);
        detail = `${Math.round(cov * 100)}%`;
        break;
      }
      case 'feature': {
        for (const u of S.units) {
          if (!u || u.lost || !matches(u, o)) continue;
          const q = recorded.get(u.id);
          let x = 0;
          if (q) x = q.sheet.interp && family(q.sheet.interp) === family(u.interp) ? 1 : 0.7;
          else if (dugOf.get(u.id)) x = 0.4;
          value = Math.max(value, x);
        }
        break;
      }
      case 'locate': {
        const judged = judgeMarks(G, st, rt);
        for (const j of judged) if (j.kind === o.class) value = Math.max(value, j.tested ? (j.right ? 1 : 0) : (j.truth.includes(o.class) ? 0.35 : 0));
        if (value < 0.6) {
          const P = unitProps(G, S);
          for (const [u] of dugOf) if (P.feature[u] === o.class) value = Math.max(value, 0.6);
        }
        break;
      }
      case 'finds': {
        const n = st.finds.filter((f) => !f.human && (!o.category || f.category === o.category) && (!o.insitu || f.how === 'in-situ')).length;
        value = Math.min(1, n / (o.n || 1));
        detail = `${n}/${o.n || 1}`;
        break;
      }
      case 'strip': {
        const area = (st.mach?.area.length || 0) * S.voxel ** 2;
        const tr = st.mach ? (st.mach.stats.trunc * v3) / Math.max(1, area) : 0;
        value = Math.min(1, area / (o.m2 || 1)) * (1 - Math.min(1, tr / 0.03));
        detail = `${area.toFixed(0)} m²`;
        break;
      }
      case 'survey': {
        let area = 0;
        for (const s of st.geo?.surveys || []) if (!o.instrument || s.kind === o.instrument || s.inst === o.instrument) area += (s.box[2] - s.box[0]) * (s.box[3] - s.box[1]);
        value = Math.min(1, area / (o.m2 || 1));
        detail = `${area.toFixed(0)} m²`;
        break;
      }
      case 'deadline': {
        const days = st.minutes / 480;
        value = !st.ended ? 0 : days <= (o.days || m.days) ? 1 : clamp01(1 - (days - (o.days || m.days)) / (o.days || m.days));
        detail = `${days.toFixed(1)}/${o.days || m.days}`;
        break;
      }
      case 'score': {
        value = clamp01(sc.total / (o.min || 60));
        detail = `${sc.total}/${o.min || 60}`;
        break;
      }
      default: break;
    }
    return { kind: o.kind, text: o.text, weight: o.weight ?? 1, value: +clamp01(value).toFixed(2), detail };
  });
}

/**
 * The funder's verdict on the season: the objectives (weighted), the documentation (the score) and
 * what the institution values (stratigraphy, digital documentation, speed, finds, survey, careful
 * machining). { objectives, parts, total (0..1), grade, reputation (the change), notes }.
 */
export function verdict(G, st) {
  const m = G.missions[st.mission];
  if (!m) return null;
  const sc = score(G, st);
  const obj = objectives(G, st, sc);
  const ow = obj.reduce((a, o) => a + o.weight, 0) || 1;
  const objective = obj.reduce((a, o) => a + o.value * o.weight, 0) / ow;
  const inst = G.institutions[m.institution];
  const p = sc.parts;
  const T = st.toggles;
  const rt = runtime(G, st);
  const val = {
    stratigraphy: p.boundary !== null ? (p.boundary + (p.matrix ?? p.recording ?? p.boundary)) / 2 : 0.5,
    digital: ((T.total_station ? 1 : 0.3) + ((st.geo?.surveys.length || 0) ? 1 : 0.2) + (T.plans ? 1 : 0.3)) / 3,
    speed: clamp01(1.2 - st.minutes / (m.days * 480)),
    finds: p.finds ?? 0,
    survey: p.survey ?? ((st.geo?.surveys.length || 0) ? 0.6 : 0.2),
    machining: p.machining ?? 1,
    targeting: clamp01((targeting(G, st, rt).efficiency - 0.5) / 1.5),
  };
  let vs = 0; let vw = 0;
  for (const [k, w] of Object.entries(inst?.values || {})) if (k in val) { vs += val[k] * w; vw += w; }
  const values = vw ? vs / vw : 0.5;
  const doc = sc.total / 100;
  const total = clamp01(0.55 * objective + 0.25 * doc + 0.2 * values);
  const grade = total >= 0.8 ? 'excellent' : total >= 0.6 ? 'good' : total >= 0.4 ? 'fair' : 'poor';
  const rank = G.tiers[m.tier]?.rank ?? 0;
  const reputation = Math.round((total - 0.4) * 25 * (1 + rank * 0.25));
  const notes = [];
  if (st.mach && st.mach.stats.trunc * rt.S.voxel ** 3 > 0.05) notes.push('truncation');
  if (!st.ended) notes.push('unfinished');
  if (st.minutes > m.days * 480) notes.push('overrun');
  return { mission: m.id, institution: m.institution, funder: m.funder, tier: m.tier, objectives: obj, parts: { objective: +objective.toFixed(2), documentation: +doc.toFixed(2), values: +values.toFixed(2) }, values: val, total: +total.toFixed(2), grade, reputation, notes, score: sc.total };
}

// --- The career ---------------------------------------------------------------------------------
/** A new career: no reputation yet, nothing done. */
export const newCareer = () => ({ v: 1, reputation: {}, accepted: [], done: [], seasons: 0 });
const standing = (c) => Object.values(c.reputation).reduce((a, b) => a + Math.max(0, b), 0);

/** Whether a mission is open to a career: reputation with its institution, and a permit's record for prestigious sites. */
export function missionOpen(G, career, id) {
  const m = G.missions[id];
  if (!m) return { open: false, why: 'no-mission' };
  if ((career.reputation[m.institution] || 0) < m.reputation) return { open: false, why: 'reputation', need: m.reputation, have: career.reputation[m.institution] || 0 };
  if (standing(career) < m.permit) return { open: false, why: 'permit', need: m.permit, have: standing(career) };
  return { open: true };
}
/** The missions on the board: open ones first, then the ones a better record would open. */
export function offers(G, career) {
  return Object.values(G.missions).map((m) => ({ id: m.id, ...missionOpen(G, career, m.id), done: career.done.some((d) => d.mission === m.id) }))
    .sort((a, b) => Number(b.open) - Number(a.open) || (G.tiers[G.missions[a.id].tier].rank - G.tiers[G.missions[b.id].tier].rank));
}
/** Takes a mission on (it must be open). Returns a new career. */
export function accept(G, career, id) {
  const o = missionOpen(G, career, id);
  if (!o.open) throw Object.assign(new Error(`mission ${id} is not open: ${o.why}`), { code: o.why });
  return { ...career, accepted: [...career.accepted.filter((x) => x !== id), id] };
}
/** A season done: the verdict's reputation with the institution, an entry in the CV. Returns a new career. */
export function complete(G, career, id, vd, paper = {}) {
  const m = G.missions[id];
  const rep = { ...career.reputation };
  rep[m.institution] = Math.max(-20, (rep[m.institution] || 0) + vd.reputation);
  // A good report is read beyond its funder: a little reputation with the others of the same kind.
  if (vd.reputation > 0) for (const i of Object.values(G.institutions)) if (i.id !== m.institution && i.kind === G.institutions[m.institution].kind) rep[i.id] = (rep[i.id] || 0) + Math.floor(vd.reputation / 4);
  const entry = { mission: id, season: career.seasons + 1, institution: m.institution, funder: m.funder, tier: m.tier, place: m.place, grade: vd.grade, total: vd.total, title: paper.title || '', authors: paper.authors || [] };
  return { ...career, reputation: rep, accepted: career.accepted.filter((x) => x !== id), done: [...career.done, entry], seasons: career.seasons + 1 };
}
