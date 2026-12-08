// Missions and a career: the board of missions the institutions offer (open ones, and the ones a
// better record would open), a mission's briefing (the question, the season, the grant's toolkit,
// the objectives), the funder's verdict at the season's end, reputation with each institution, and
// the CV of publications. The engine (OpenStrata's missions) judges; the career is kept here, in
// the browser's storage. The institutions are real places of learning named neutrally: none of
// them runs, funds or endorses ArchaeoDig (the screen says so).
import { app, $, t, h, store, toast, ask, named } from './app.js';
import { showScreen } from './main.js';

export const career = {
  get() { return store.get('career') || app.E.missions.newCareer(); },
  set(c) { store.set('career', c); },
};

const nm = (x) => named(x);
const inst = (id) => app.E.G.institutions[id];

export function showCareer() {
  const E = app.E; const G = E.G;
  const c = career.get();
  const body = $('#career-body');
  const offers = E.missions.offers(c);
  const rep = Object.values(G.institutions).map((i) => {
    const v = c.reputation[i.id] || 0;
    return h('div', { class: 'rep' }, h('span', {}, nm(i.name)), h('i', { class: 'bar' }, h('b', { style: { width: `${Math.max(0, Math.min(100, v * 2.5))}%` } })), h('small', {}, String(v)));
  });
  const cards = offers.map((o) => {
    const m = G.missions[o.id];
    const tier = G.tiers[m.tier];
    const why = o.open ? '' : o.why === 'permit' ? t('ui.mission_permit', { n: o.need, h: o.have }) : t('ui.mission_reputation', { n: o.need, h: o.have, i: nm(inst(m.institution)?.name) });
    return h('button', { class: `card mission${o.open ? '' : ' locked'}`, onclick: () => briefing(o.id) },
      h('div', { class: 'body' },
        h('span', { class: 'tag' }, `${nm(inst(m.institution)?.name)} · ${t(`place.${m.place}.name`)}`),
        h('b', {}, nm(m.question)),
        h('span', { class: 'short' }, `${nm(tier.name)} · ${t('ui.mission_days', { d: m.days })}${G.funders[m.funder] ? ` · ${nm(G.funders[m.funder].name)}` : ''}`),
        o.done ? h('span', { class: 'tag ok' }, `✓ ${t('ui.mission_done')}`) : null,
        why ? h('span', { class: 'tag lock' }, `🔒 ${why}`) : null));
  });
  const cv = c.done.length ? c.done.slice().reverse().map((d) => h('li', {}, h('i', {}, d.title || nm(G.missions[d.mission]?.question)), `. ${d.authors?.length ? `${d.authors.join(', ')}. ` : ''}${t('ui.cv_line', { s: d.season, i: nm(inst(d.institution)?.name), g: t(`grade.${d.grade}`), p: Math.round(d.total * 100) })}`)) : [h('li', { class: 'note' }, t('ui.cv_empty'))];
  body.replaceChildren(
    h('p', { class: 'note' }, t('ui.missions_note')),
    h('h3', {}, t('ui.reputation')), h('div', { class: 'reps' }, rep),
    h('h3', {}, t('ui.mission_board')), h('div', { class: 'cards missions' }, cards),
    h('h3', {}, t('ui.cv')), h('ol', { class: 'cv' }, cv),
    h('p', { class: 'affiliation' }, t('ui.not_affiliated')));
  showScreen('career');
}

/** A mission's briefing: the question, the institution and funder, the season, the toolkit, the objectives. */
export function briefing(id) {
  const E = app.E; const G = E.G; const m = G.missions[id];
  const c = career.get();
  const o = E.missions.open(c, id);
  const tier = G.tiers[m.tier]; const i = inst(m.institution); const f = G.funders[m.funder];
  const tools = (tier.tools || Object.keys(G.tools)).filter((k) => !G.tools[k].sieve).map((k) => t(`ui.tool_${k}`));
  const insts = (tier.instruments || []).map((k) => nm(G.instruments[k]?.name) || k);
  const machines = tier.machines.map((k) => nm(G.machines[k]?.name) || k);
  const samples = Object.entries(tier.samples || {}).filter(([, n]) => n > 0).map(([k, n]) => `${t(`ui.sample_${k}`)} ×${n}`);
  const html = `<h3>${esc(nm(m.question))}</h3>
<p class="small">${esc(nm(i?.name))} · ${esc(t(`place.${m.place}.name`))} · ${esc(nm(f?.name) || '')}</p>
<p>${esc(nm(m.brief))}</p>
<p><b>${esc(t('ui.mission_season'))}</b>: ${esc(t('ui.mission_days', { d: m.days }))} · <b>${esc(nm(tier.name))}</b> (${tier.budget ? `€ ${tier.budget.toLocaleString(app.lang)}` : ''}) · ${esc(t('ui.mission_team', { n: tier.team }))}</p>
<ul class="kit"><li><b>${esc(t('ui.kit_tools'))}</b>: ${esc(tools.join(', ') || '—')}</li><li><b>${esc(t('ui.kit_instruments'))}</b>: ${esc(insts.join(', ') || '—')}</li><li><b>${esc(t('ui.kit_machines'))}</b>: ${esc(machines.length ? `${machines.join(', ')} (${t('ui.mission_days', { d: tier.machine_days })})` : '—')}</li><li><b>${esc(t('ui.kit_samples'))}</b>: ${esc(samples.join(', ') || '—')}</li><li><b>${esc(t('ui.kit_specialists'))}</b>: ${esc(tier.specialists.map((s) => t(`specialist.${s}`)).join(', ') || '—')}</li></ul>
<p><b>${esc(t('ui.objectives'))}</b></p><ol>${m.objectives.map((x) => `<li>${esc(nm(x.text) || x.kind)}</li>`).join('')}</ol>
<p class="small">${esc(t('ui.mission_values', { v: Object.entries(i?.values || {}).map(([k, w]) => `${t(`value.${k}`)}${w > 1 ? ' ★' : ''}`).join(', ') }))}</p>
${o.open ? '' : `<p class="warnline">🔒 ${esc(o.why === 'permit' ? t('ui.mission_permit', { n: o.need, h: o.have }) : t('ui.mission_reputation', { n: o.need, h: o.have, i: nm(i?.name) }))}</p>`}
<p class="affiliation">${esc(t('ui.not_affiliated'))}</p>
${o.open ? `<p>${esc(t('ui.choose_mode'))}: <select id="mission-preset">${['light', 'recording', 'stratigraphy'].map((p) => `<option value="${p}"${p === 'recording' ? ' selected' : ''}>${esc(t(`ui.mode_${p}`))}</option>`).join('')}</select> <label><input type="checkbox" id="mission-online"> ${esc(t('ui.mission_online'))}</label></p>` : ''}`;
  ask(html).then((ok) => {
    if (!ok || !o.open) return;
    const preset = $('#mission-preset')?.value || 'recording';
    const online = $('#mission-online')?.checked;
    store.set('career', E.missions.accept(career.get(), id));
    app.choice = { ...app.choice, place: m.place, osm: null, preset, toggles: { missions: true }, mission: id };
    if (online) { showScreen('online'); toast(t('ui.mission_online_note'), false, 5000); return; }
    const seed = `${id}-${Math.floor(Math.random() * 900 + 100)}`;
    window.__archaeodig.start({ place: m.place, seed, preset, toggles: { missions: true }, mission: id });
  });
}
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The funder's verdict on a finished mission (once: then it goes into the career and the CV). */
export function verdictCard(st, p) {
  const E = app.E; const G = E.G;
  if (!st.mission || !st.toggles.missions) return null;
  const vd = E.missions.verdict(st);
  if (!vd) return null;
  const m = G.missions[st.mission];
  // Into the career, once a season (a shared dig: everyone's own career).
  const key = `${st.seed}|${st.mission}`;
  const c = career.get();
  if (st.ended && !(c.judged || []).includes(key)) {
    const next = E.missions.complete(c, st.mission, vd, { title: p.title, authors: p.authors });
    next.judged = [...(c.judged || []), key];
    career.set(next);
  }
  return h('div', { class: `verdict grade-${vd.grade}` },
    h('h2', {}, t('ui.verdict_title', { f: nm(G.funders[m.funder]?.name) || nm(inst(m.institution)?.name) })),
    h('p', { class: 'grade' }, h('b', {}, t(`grade.${vd.grade}`)), ` · ${Math.round(vd.total * 100)}/100 · ${t('ui.verdict_rep', { r: vd.reputation > 0 ? `+${vd.reputation}` : vd.reputation, i: nm(inst(m.institution)?.name) })}`),
    h('ul', {}, vd.objectives.map((o) => h('li', {}, h('span', { class: 'meter' }, h('i', { style: { width: `${Math.round(o.value * 100)}%` } })), ` ${nm(o.text) || o.kind}${o.detail ? ` (${o.detail})` : ''}: ${Math.round(o.value * 100)}%`))),
    h('p', { class: 'small' }, t('ui.verdict_parts', { o: Math.round(vd.parts.objective * 100), d: Math.round(vd.parts.documentation * 100), v: Math.round(vd.parts.values * 100) })),
    vd.notes.length ? h('p', { class: 'warnline' }, vd.notes.map((n) => t(`verdict.${n}`)).join(' ')) : null,
    h('p', { class: 'small' }, t(`verdict.say_${vd.grade}`)),
    h('p', { class: 'affiliation' }, t('ui.not_affiliated')));
}

/** The mission's panel in the dig: the question, the days left, the toolkit, the objectives as they stand. */
export function missionPanel() {
  const st = app.st; const E = app.E; const G = E.G;
  const m = G.missions[st.mission];
  if (!m) return [];
  const tier = G.tiers[m.tier];
  const days = st.minutes / 480;
  const obj = E.missions.objectives(st);
  return [
    h('h4', {}, nm(m.question)),
    h('p', { class: 'small' }, `${nm(inst(m.institution)?.name)} · ${nm(G.funders[m.funder]?.name)} · ${nm(tier.name)}`),
    h('p', { class: days > m.days ? 'warnline' : 'stats' }, t('ui.mission_clock', { d: days.toFixed(1), n: m.days })),
    h('ol', { class: 'objectives' }, obj.map((o) => h('li', {}, h('span', { class: 'meter' }, h('i', { style: { width: `${Math.round(o.value * 100)}%` } })), ` ${nm(o.text) || o.kind}${o.detail ? ` (${o.detail})` : ''}`))),
    h('p', { class: 'note' }, t('ui.mission_partial')),
    h('p', { class: 'affiliation' }, t('ui.not_affiliated')),
  ];
}
