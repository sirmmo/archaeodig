// The excavation report at the end of the season: its authors in the order of their
// documentation (best archaeologist first; the fastest digger with no notes in the
// acknowledgements; who neither dug nor wrote, et al.), the scores, the matrix against the truth,
// the plan and a section, and the way into "the site as it really was".
import { app, $, t, h, download, store } from './app.js';
import { showScreen } from './main.js';
import { closePanel } from './panels.js';
import { verdictCard } from './career.js';
import { surveyCanvas } from './fieldwork.js';

const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}`);

export function showPaper() {
  const st = app.st;
  const E = app.E;
  const p = E.paper(st, { lang: app.lang });
  const rec = p.rec;
  const S = E.site(st);
  const body = $('#paper-body');
  const sc = p.score;
  const card = h('div', { class: 'scorecard' },
    h('div', { class: 'total' }, h('b', {}, sc.total), t('ui.score')),
    ...Object.entries(sc.parts).filter(([, v]) => v !== null).map(([k, v]) => h('div', {}, h('b', {}, pct(v)), t(`ui.part_${k}`))));
  const authors = h('p', { class: 'authors' }, p.order.authors.map((a, i) => [i ? ', ' : '', h('b', {}, a.name)]).flat(), p.order.etAl.length ? [p.order.authors.length ? ', ' : '', 'et al.'] : '');
  const parts = [verdictCard(st, p), h('h1', {}, p.title), authors, card].filter(Boolean);
  for (const s of p.sections) {
    parts.push(h('h2', {}, s.h), h('div', { html: E.X ? mdHtml(s.md) : s.md }));
    if (s.svg === 'matrix') parts.push(h('figure', { html: E.D.matrixSvg(rec, { judged: sc.matrix?.judged }) }));
    if (s.svg === 'survey') for (const x of st.geo.surveys) { const c = surveyCanvas(x.n, { palette: 'grey' }); if (c) parts.push(h('figure', {}, h('img', { class: 'survey-map', alt: '', src: c.canvas.toDataURL() }), h('figcaption', {}, `${x.n}. ${E.G.instruments[x.inst]?.name?.[app.lang] || x.inst}`))); }
  }
  parts.push(h('h2', {}, app.lang === 'it' ? 'Tavole' : 'Plates'),
    h('figure', { html: E.D.planSvg(E.G, st, rec, { pxm: 28 }) }),
    h('figure', { html: E.D.sectionSvg(E.G, st, rec, { axis: 'x', pxm: 28 }) }));
  if (st.toggles.truth_reveal !== false) {
    const truth = E.record(st, { lang: app.lang, truth: true });
    parts.push(h('h2', {}, t('ui.truth')), h('figure', { html: E.D.sectionSvg(E.G, st, truth, { axis: 'x', at: E.D.bestSection(E.G, st, 'x'), pxm: 28, truth: true }) }));
  }
  body.replaceChildren(...parts);
  $('#paper-back').onclick = () => { showScreen('dig'); app.view.setTruth(false); };
  $('#paper-md').onclick = () => download(`${rec.site.id}-report.md`, E.paperMarkdown(st, { lang: app.lang }), 'text/markdown');
  $('#paper-html').onclick = () => download(`${rec.site.id}-report.html`, E.paperHtml(st, { lang: app.lang }), 'text/html');
  $('#paper-truth').hidden = st.toggles.truth_reveal === false;
  $('#paper-truth').onclick = () => truthView();
  showScreen('paper');
  if (st.toggles.achievements !== false) app.ach.check(st, app.seat, { ended: true, score: sc, order: p.order, sitesDug: store.get('sites', []) });
}

/** The 3D view of the site as it was made, cut by a plane the player moves. */
function truthView() {
  showScreen('dig');
  closePanel();
  const S = app.E.site(app.st);
  let at = Math.floor(S.ny / 2);
  app.view.setTruth(true, { axis: 'y', at });
  app.view.view({ pitch: 0.3, yaw: Math.PI });   // from the north, facing the cut
  const box = $('#hint');
  const slider = h('input', { type: 'range', min: 0, max: S.ny - 1, value: at, oninput: (e) => { at = Number(e.target.value); app.view.setTruth(true, { axis: 'y', at }); } });
  box.replaceChildren(h('b', {}, t('ui.truth')), h('span', { class: 'truthbar' }, t('ui.truth_slice'), slider), h('button', { onclick: () => { box.hidden = true; app.view.setTruth(false); } }, t('ui.close')));
  box.hidden = false;
}

function mdHtml(md) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return md.split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => l.startsWith('- '))) return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
    return `<p>${inline(block).replace(/\n/g, '<br>')}</p>`;
  }).join('');
}
