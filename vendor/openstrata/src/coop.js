// A shared dig on the Lilienstern realtime server (https://ingmmo.com/lilienstern/realtime.html,
// wss://lilienstern.fantasymaps.org/rt): one huge site, each person in their own trench, and
// one record that every browser keeps the same.
//
// The room's `meta` (set by whoever opens it) says what dig it is: the game, the site or place,
// the seed, the preset and toggles, the OSM site's details. Then everything that changes the dig
// goes through the room's ordered events, and every browser applies them in the same order:
//
//   join (the server's)   a person arrives: a seat at the dig (the order of arrival)
//   claim (the server's)  `trench:<slot>`: the first to claim a trench gets it (first come wins,
//                         the server decides), so two people never dig the same ground
//   cmds                  a person's commands (dig, lift, sieve, us, sheet, rel, phase, sample,
//                         photo, note...), batched a few at a time; the sender's fingerprint at a
//                         recent point rides along, so every browser can check it agrees
//   end                   (a command) the season closes: everyone computes the same paper
//
// Nothing is applied before the server has ordered it, not even one's own commands: a moment of
// latency buys a dig every browser agrees on, voxel for voxel.
import { createDig, act, digFingerprint } from './engine.js';

export const GAME = 'archaeodig';
export const SERVER = 'wss://lilienstern.fantasymaps.org/rt';
const FP_EVERY = 10;

export class CoopDig {
  /**
   * @param {object} G the game (loadGame)
   * @param {object} rt a Realtime instance (src/realtime.js), not yet in a room
   * @param {object} opts onApply(result, cmd, seat, event), onChange(), onMismatch(info), batchMs (150)
   */
  constructor(G, rt, opts = {}) {
    this.G = G;
    this.rt = rt;
    this.opts = opts;
    this.st = null;
    this.seats = new Map();       // peer id -> seat
    this.fps = new Map();         // seq -> fingerprint (every FP_EVERY)
    this.out = [];
    this.timer = null;
    this.mismatch = null;
    this.applied = 0;
    rt.on('event', (e) => this._event(e));
    rt.on('gap', () => { this.gap = true; opts.onMismatch?.({ gap: true }); });
  }

  /** Opens a room for a dig: `dig` is { site | place, seed, preset, toggles, size, meta }. Returns the room code. */
  async host(dig) {
    this.rt.opts.meta = { v: 1, game: GAME, dig };
    this.rt.opts.cap = this.rt.opts.cap || 16;
    this.rt.opts.keep = this.rt.opts.keep || 20000;
    const w = await this.rt.join('');
    this._start(w.meta?.dig || dig);
    return w.room;
  }

  /** Joins a room by its code. */
  async join(code) {
    const w = await this.rt.join(code);
    if (!w.meta || w.meta.game !== GAME || !w.meta.dig) throw Object.assign(new Error('not an excavation room'), { code: 'no-room' });
    this._start(w.meta.dig);
    return w.room;
  }

  _start(dig) {
    if (this.st) return;
    this.st = createDig(this.G, { ...dig, shared: true, players: [] });
    this.st.players = [];
    for (const e of this.pending || []) this._event(e);
    this.pending = null;
  }

  /** This browser's seat (null before its join event is applied). */
  get seat() { return this.seats.get(this.rt.you) ?? null; }

  /** Asks for a trench; resolves to { ok, owner }. */
  claimTrench(slot, second = false) { return this.rt.claim(`trench:${slot}`, { second }); }

  /** Sends a command (batched with the next few). */
  send(c) {
    this.out.push(c);
    if (!this.timer) this.timer = setTimeout(() => this.flush(), this.opts.batchMs ?? 150);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    while (this.out.length) {
      const batch = [];
      let size = 40;
      while (this.out.length && size + JSON.stringify(this.out[0]).length < 1800) { const c = this.out.shift(); size += JSON.stringify(c).length + 1; batch.push(c); }
      if (!batch.length) batch.push(this.out.shift());
      const at = Math.floor(this.applied / FP_EVERY) * FP_EVERY;
      this.rt.send('cmds', { cs: batch, at, fp: this.fps.get(at) || null });
    }
  }

  _event(e) {
    if (!this.st) { (this.pending ||= []).push(e); return; }
    const seatOf = (peer) => this.seats.get(peer);
    if (e.type === 'join') {
      const r = act(this.G, this.st, { t: 'join', peer: e.from, name: e.data?.name, color: e.data?.color }, 0);
      if (r.ok) this.seats.set(e.from, r.seat);
      this.opts.onApply?.(r, null, r.seat, e);
    } else if (e.type === 'claim') {
      const m = /^trench:(\d+)$/.exec(e.data?.res || '');
      const seat = seatOf(e.from);
      if (m && seat !== undefined) {
        const c = { t: 'trench', slot: Number(m[1]), second: !!e.data?.data?.second };
        this.opts.onApply?.(act(this.G, this.st, c, seat), c, seat, e);
      }
    } else if (e.type === 'cmds') {
      const seat = seatOf(e.from);
      if (seat !== undefined) {
        const d = e.data || {};
        if (d.fp && this.fps.has(d.at) && this.fps.get(d.at) !== d.fp) {
          this.mismatch = { at: d.at, ours: this.fps.get(d.at), theirs: d.fp, from: e.from };
          this.opts.onMismatch?.(this.mismatch);
        }
        for (const c of Array.isArray(d.cs) ? d.cs : []) {
          if (!c || typeof c !== 'object' || c.t === 'join' || c.t === 'trench') continue;
          this.opts.onApply?.(act(this.G, this.st, c, seat), c, seat, e);
        }
      }
    }
    this.applied = e.seq;
    if (this.applied % FP_EVERY === 0) {
      this.fps.set(this.applied, digFingerprint(this.G, this.st));
      if (this.fps.size > 400) this.fps.delete(Math.min(...this.fps.keys()));
    }
    this.opts.onChange?.();
  }

  fingerprint() { return digFingerprint(this.G, this.st); }
  leave() { this.flush(); this.rt.leave(); }
}
