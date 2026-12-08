// Shared digs on the Lilienstern realtime server (wss://lilienstern.fantasymaps.org/rt; `?rt=` in
// the address points elsewhere, for tests): open a room with the site and the way of digging
// chosen on the setup screen, or join one by its code. OpenStrata's CoopDig (vendor/openstrata/
// src/coop.js) does the rest: seats in order of arrival, trenches claimed first come first served,
// every command applied in the room's order in every browser.
import { Realtime, randomToken } from '../vendor/openstrata/src/realtime.js';
import { CoopDig, SERVER, GAME } from '../vendor/openstrata/src/coop.js';
import { app, $, t, store, toast } from './app.js';

const COLORS = ['#e07a3a', '#2a9d8f', '#e9c46a', '#8e5cc2', '#3a86ff', '#d1495b', '#5c9e3a', '#c06bb0'];

export function setupOnline({ startShared, onSharedChange }) {
  const name = $('#on-name');
  name.value = store.get('name', '');
  const status = $('#on-status');
  const url = new URLSearchParams(location.search).get('rt') || SERVER;
  const make = () => {
    const token = store.get('token') || randomToken();
    store.set('token', token);
    store.set('name', name.value.trim());
    const color = store.get('color') || COLORS[Math.floor(Math.random() * COLORS.length)];
    store.set('color', color);
    const rt = new Realtime(url, { game: GAME, token, name: name.value.trim() || 'Archeologo', color, cap: 16, keep: 20000 });
    const coop = new CoopDig(app.E.G, rt, {
      onApply: (r, c, seat) => onSharedChange(r, c, seat),
      onMismatch: (m) => toast(m.gap ? t('ui.online_lost') : t('ui.online_mismatch'), true, 6000),
    });
    rt.on('lost', () => toast(t('ui.online_lost'), true));
    rt.on('back', () => toast('✓'));
    return coop;
  };
  $('#on-host').onclick = async () => {
    status.textContent = t('ui.online_connecting');
    const c = app.choice;
    const G = app.E.G;
    const site = c.osm ? c.osm.site : G.places[c.place].site;
    const nz = G.sites[site].size[2];
    const dig = { place: c.osm ? null : c.place, site, meta: c.osm?.meta || null, seed: `${c.osm ? c.osm.meta.id : c.place}|${c.seed || Math.random().toString(36).slice(2, 8)}`, preset: c.preset === 'custom' ? null : c.preset, toggles: c.toggles, size: [76, 76, nz], ...(c.mission ? { mission: c.mission } : {}) };
    try {
      const coop = make();
      const room = await coop.host(dig);
      status.textContent = t('ui.online_code_share', { c: room });
      history.replaceState(null, '', `?room=${room}${url !== SERVER ? `&rt=${encodeURIComponent(url)}` : ''}`);
      await startShared(coop);
      $('#room-chip').hidden = false;
      $('#room-chip').textContent = room;
    } catch (e) { status.textContent = t('ui.online_error', { e: e.code || e.message }); }
  };
  $('#on-join').onclick = async () => {
    const code = $('#on-code').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) return;
    status.textContent = t('ui.online_connecting');
    try {
      const coop = make();
      const room = await coop.join(code);
      await startShared(coop);
      $('#room-chip').hidden = false;
      $('#room-chip').textContent = room;
    } catch (e) { status.textContent = e.code === 'old-room' ? t('ui.online_old_room') : t('ui.online_error', { e: e.code || e.message }); }
  };
}
