// A shared dig on the Lilienstern realtime server (https://ingmmo.com/lilienstern/realtime.html,
// wss://lilienstern.fantasymaps.org/rt): one huge site, each person in their own trench, and
// one record that every browser keeps the same.
//
// The room's `meta` (set by whoever opens it) says what dig it is: the game, the version of the
// grid (the formation simulator's GRID), and the excavation: the site or place, the seed, the
// voxel size, the preset and toggles, the OSM site's details. (Rooms of the first grid had their
// dig under `meta.dig`, with no version: browsers of either kind see the other's rooms as no
// excavation of theirs, and say so, rather than dig two different sites.) Then everything that
// changes the dig goes through the room's ordered events, and every browser applies them in the
// same order:
//
//   join (the server's)   a person arrives: a seat at the dig (the order of arrival)
//   claim (the server's)  `trench:<slot>`: the first to claim a trench gets it (first come wins,
//                         the server decides), so two people never dig the same ground
//   cmds                  a person's commands (dig, lift, sieve, us, sheet, rel, phase, sample,
//                         photo, note...), batched a few at a time; the sender's fingerprint at a
//                         recent point rides along, so every browser can check it agrees. A stroke
//                         is its tool, voxel and context, never the voxels it took (each browser
//                         works those out), and travels as an array: [x, y, z, tool, us]
//   claim, release        `machine:<id>`: one operator at a time for a machine (first come wins;
//                         the operator gives it back, or the host takes it back, or leaving does)
//   end                   (a command) the season closes: everyone computes the same paper
//
// A machine's stroke travels packed too, like a hand stroke: ['s', machine, ax, ay, bx, by, assist]
// (a line of voxels, a spit along it; its width is the machine's bucket).
//
// Nothing is applied before the server has ordered it, not even one's own commands: a moment of
// latency buys a dig every browser agrees on, voxel for voxel.
import { createDig, act, digFingerprint } from './engine.js';
import { GRID } from './formation.js';

export const GAME = 'archaeodig';
export const SERVER = 'wss://lilienstern.fantasymaps.org/rt';
const FP_EVERY = 10;
/** 3: rooms with surveys, machines and missions; a browser of this version joins a room of version 2 as it was, without them. */
export const ROOM_VERSION = 3;

/** A command as it travels: a stroke as [x, y, z, tool, us?], anything else as it is. */
export function pack(c) {
  if (c && c.t === 'strip' && Object.keys(c).every((k) => ['t', 'machine', 'a', 'b', 'assist'].includes(k)) && Array.isArray(c.a) && Array.isArray(c.b)) return ['s', c.machine, c.a[0], c.a[1], c.b[0], c.b[1], c.assist ? 1 : 0];
  if (c && c.t === 'dig' && Object.keys(c).every((k) => ['t', 'tool', 'x', 'y', 'z', 'us'].includes(k))) return c.us === undefined ? [c.x, c.y, c.z, c.tool] : [c.x, c.y, c.z, c.tool, c.us];
  return c;
}
/** A command as it arrived. */
export function unpack(c) {
  if (Array.isArray(c) && c[0] === 's') {
    if (c.length !== 7 || typeof c[1] !== 'string' || !c.slice(2, 6).every(Number.isInteger)) return null;
    return { t: 'strip', machine: c[1], a: [c[2], c[3]], b: [c[4], c[5]], ...(c[6] ? { assist: 1 } : {}) };
  }
  if (Array.isArray(c)) {
    if (c.length < 4 || c.length > 5 || !c.slice(0, 3).every(Number.isInteger) || typeof c[3] !== 'string') return null;
    return c.length === 5 ? { t: 'dig', tool: c[3], x: c[0], y: c[1], z: c[2], us: c[4] } : { t: 'dig', tool: c[3], x: c[0], y: c[1], z: c[2] };
  }
  return c && typeof c === 'object' ? c : null;
}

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

  /** Opens a room for a dig: `dig` is { site | place, seed, preset, toggles, size, meta, voxel }. Returns the room code. */
  async host(dig) {
    const exc = { ...dig, voxel: dig.voxel ?? this.G.game.voxel };
    this.rt.opts.meta = { v: ROOM_VERSION, game: GAME, grid: GRID, excavation: exc };
    // A mission's grant pays for so many seats.
    const grant = dig.mission ? this.G.missions?.[dig.mission] && this.G.tiers?.[this.G.missions[dig.mission].tier] : null;
    this.rt.opts.cap = grant ? Math.min(16, grant.seats || 4) : this.rt.opts.cap || 16;
    this.rt.opts.keep = this.rt.opts.keep || 20000;
    const w = await this.rt.join('');
    this._start(w.meta?.excavation || exc);
    return w.room;
  }

  /** Joins a room by its code. A room of another grid is refused ('old-room'), not misread. */
  async join(code) {
    const w = await this.rt.join(code);
    const m = w.meta;
    if (!m || m.game !== GAME || !(m.excavation || m.dig)) { this.rt.leave(); throw Object.assign(new Error('not an excavation room'), { code: 'no-room' }); }
    if (!m.excavation || ![2, ROOM_VERSION].includes(m.v ?? 1) || m.grid !== GRID) { this.rt.leave(); throw Object.assign(new Error('a dig on an older grid: it cannot be joined from this version'), { code: 'old-room' }); }
    // A room of version 2 is dug as version 2 dug it (no surveys, machines or missions), so its
    // older browsers and this one agree voxel for voxel.
    this._start(m.v === 2 ? { ...m.excavation, v: 2 } : m.excavation);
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
  /** Asks to operate a machine; resolves to { ok, owner }. */
  claimMachine(id) { return this.rt.claim(`machine:${id}`); }
  /** Gives the machine back (its operator; the host may take it from anyone). */
  releaseMachine(id) { this.rt.release(`machine:${id}`); }

  /** Sends a command (batched with the next few). */
  send(c) {
    this.out.push(pack(c));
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
      const mm = /^machine:([\w-]+)$/.exec(e.data?.res || '');
      const seat = seatOf(e.from);
      if (m && seat !== undefined) {
        const c = { t: 'trench', slot: Number(m[1]), second: !!e.data?.data?.second };
        this.opts.onApply?.(act(this.G, this.st, c, seat), c, seat, e);
      } else if (mm && seat !== undefined) {
        const c = { t: 'operate', machine: mm[1], on: true };
        this.opts.onApply?.(act(this.G, this.st, c, seat), c, seat, e);
      }
    } else if (e.type === 'release') {
      // A machine given back: by its operator, by the host, or because its operator left (from 0).
      const mm = /^machine:([\w-]+)$/.exec(e.data?.res || '');
      const seat = seatOf(e.data?.owner ?? e.from);
      if (mm && seat !== undefined) {
        const c = { t: 'operate', machine: mm[1], on: false };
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
        for (const raw of Array.isArray(d.cs) ? d.cs : []) {
          const c = unpack(raw);
          if (!c || c.t === 'join' || c.t === 'trench' || c.t === 'operate') continue;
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
