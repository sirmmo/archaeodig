// The dig in three.js: the site as voxels in chunks of 16, only the faces that touch air, each
// face a box of a texture atlas (Kenney's CC0 block textures, made grey so a unit's soil colour
// tints it), coloured by its unit with a little variation per voxel, its inclusions as specks,
// shaded per face and with ambient occlusion baked into the vertices, so trench walls read as a
// section: the layers in their colours, and their boundaries dark where two units meet (an
// option: real soils rarely draw their own lines).
//
// The camera orbits the trench (drag), pans (right drag, two fingers), zooms (wheel, pinch); a tap
// or click that did not move is a dig. Picking walks the voxel grid along the ray (no meshes
// involved). Finds lie where they were seen; a burst of dirt flies at each dig.
//
//   const view = createView(THREE, canvas, { atlas: img, slots: ['soil', 'sand', ...] });
//   view.setDig(engine, st);   view.update(result.removed);   view.pick(x, y);
//
// Engine coordinates are x east, y north, z up, in voxels; three.js has y up, so a voxel (x, y, z)
// is the box x..x+1, z..z+1, -(y+1)..-y.
import { findModel } from './models.js';

const CHUNK = 16;
const FACES = [
  // normal, the 4 corners (unit cube), shade
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], s: 1.0 },      // up (z+)
  { n: [0, 0, -1], c: [[0, 1, 0], [1, 1, 0], [1, 0, 0], [0, 0, 0]], s: 0.55 },    // down
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], s: 0.82 },     // east
  { n: [-1, 0, 0], c: [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]], s: 0.74 },    // west
  { n: [0, 1, 0], c: [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]], s: 0.68 },     // north
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], s: 0.9 },     // south
];
const AO = [1, 0.84, 0.7, 0.58];

function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function createView(THREE, canvas, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: opts.antialias ?? true, preserveDrawingBuffer: !!opts.preserve });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio || 2));
  const scene = new THREE.Scene();
  const sky = new THREE.Color(opts.sky || '#cfe0e8');
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 60, 220);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.3, 600);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b5a48, 1.5));
  const sun = new THREE.DirectionalLight(0xfff2dc, 1.1);
  sun.position.set(30, 60, 20);
  scene.add(sun);

  const tex = opts.atlas ? new THREE.Texture(opts.atlas) : null;
  if (tex) { tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestMipmapLinearFilter; tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true; }
  const slots = opts.slots || ['soil'];
  const slotOf = (m) => Math.max(0, slots.indexOf(m));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, map: tex });
  const world = new THREE.Group();
  scene.add(world);
  const findsGroup = new THREE.Group();
  scene.add(findsGroup);

  const state = { engine: null, st: null, rt: null, chunks: new Map(), outline: opts.outline ?? true, truth: null, slice: null, target: new THREE.Vector3(), yaw: -0.7, pitch: 0.75, dist: 60, colours: null };

  // Colours of units and inclusions, in linear space for vertex colours.
  function palette() {
    const { G } = state.engine;
    const S = state.rt.S;
    const lin = (rgb) => rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const units = S.units.map((u) => (u ? lin(G.soils[u.soil]?.rgb || [0.6, 0.55, 0.5]) : null));
    const mats = S.units.map((u) => (u ? slotOf(G.soils[u.soil]?.material || 'soil') : 0));
    const incl = Object.values(G.inclusions).map((x) => lin(x.rgb));
    state.colours = { units, mats, incl, turf: lin([0.36, 0.55, 0.22]), turfSlot: slotOf('turf') };
  }

  function solid(x, y, z) {
    const S = state.rt.S;
    if (x < 0 || y < 0 || z < 0 || x >= S.nx || y >= S.ny || z >= S.nz) return false;
    if (state.slice && (state.slice.axis === 'y' ? y > state.slice.at : x > state.slice.at)) return false;
    const i = x + S.nx * (y + S.ny * z);
    if (!S.unit[i]) return false;
    return state.truth ? true : !state.rt.dug[i];
  }
  const unitAt = (x, y, z) => { const S = state.rt.S; return S.unit[x + S.nx * (y + S.ny * z)]; };

  function buildChunk(cx, cy, cz) {
    const S = state.rt.S;
    const pos = []; const col = []; const uv = []; const idx = [];
    const { units, mats, incl, turf, turfSlot } = state.colours;
    const ns = slots.length;
    const x1 = Math.min(S.nx, (cx + 1) * CHUNK); const y1 = Math.min(S.ny, (cy + 1) * CHUNK); const z1 = Math.min(S.nz, (cz + 1) * CHUNK);
    for (let z = cz * CHUNK; z < z1; z++) for (let y = cy * CHUNK; y < y1; y++) for (let x = cx * CHUNK; x < x1; x++) {
      if (!solid(x, y, z)) continue;
      const i = x + S.nx * (y + S.ny * z);
      const u = S.unit[i];
      const unit = S.units[u];
      const inc = S.incl[i];
      for (let f = 0; f < 6; f++) {
        const F = FACES[f];
        const [nx, ny, nz] = F.n;
        if (solid(x + nx, y + ny, z + nz)) continue;
        const grass = f === 0 && unit.topsoil && !state.truth && !state.rt.dug[i] && !solid(x, y, z + 1);
        let base = grass ? turf : inc ? incl[inc - 1] || units[u] : units[u];
        const v = 0.92 + hash3(x, y, z) * 0.16;
        let slot = grass ? turfSlot : mats[u];
        // Tangent axes of the face, for AO and boundary lines.
        const ax = F.n[0] ? [[0, 1, 0], [0, 0, 1]] : F.n[1] ? [[1, 0, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0]];
        const vi = pos.length / 3;
        for (const c of F.c) {
          const sa = ax[0].map((a, k) => a * (c[k] ? 1 : -1) * (F.n[k] ? 0 : 1));
          const sb = ax[1].map((a, k) => a * (c[k] ? 1 : -1) * (F.n[k] ? 0 : 1));
          const o = [x + nx, y + ny, z + nz];
          const s1 = solid(o[0] + sa[0], o[1] + sa[1], o[2] + sa[2]);
          const s2 = solid(o[0] + sb[0], o[1] + sb[1], o[2] + sb[2]);
          const s3 = solid(o[0] + sa[0] + sb[0], o[1] + sa[1] + sb[1], o[2] + sa[2] + sb[2]);
          const ao = AO[s1 && s2 ? 3 : (s1 ? 1 : 0) + (s2 ? 1 : 0) + (s3 ? 1 : 0)];
          // A unit boundary along this corner: darker, so layers read as drawn.
          let edge = 1;
          if (state.outline && !grass) {
            const p1 = [x + sa[0], y + sa[1], z + sa[2]]; const p2 = [x + sb[0], y + sb[1], z + sb[2]];
            if ((solid(...p1) && unitAt(...p1) !== u) || (solid(...p2) && unitAt(...p2) !== u)) edge = 0.62;
          }
          const k = F.s * ao * v * edge;
          col.push(base[0] * k, base[1] * k, base[2] * k);
          pos.push(x + c[0], z + c[2], -(y + c[1]));
        }
        const u0 = slot / ns; const u1 = (slot + 1) / ns;
        uv.push(u0, 0, u1, 0, u1, 1, u0, 1);
        idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
        void base; void slot;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    return geo;
  }

  function chunkKey(cx, cy, cz) { return `${cx},${cy},${cz}`; }
  function rebuild(cx, cy, cz) {
    const k = chunkKey(cx, cy, cz);
    const old = state.chunks.get(k);
    if (old) { world.remove(old); old.geometry.dispose(); }
    const geo = buildChunk(cx, cy, cz);
    if (!geo.index.count) { state.chunks.delete(k); geo.dispose(); return; }
    const mesh = new THREE.Mesh(geo, material);
    world.add(mesh);
    state.chunks.set(k, mesh);
  }
  function rebuildAll() {
    const S = state.rt.S;
    for (const m of state.chunks.values()) { world.remove(m); m.geometry.dispose(); }
    state.chunks.clear();
    for (let cz = 0; cz * CHUNK < S.nz; cz++) for (let cy = 0; cy * CHUNK < S.ny; cy++) for (let cx = 0; cx * CHUNK < S.nx; cx++) rebuild(cx, cy, cz);
  }

  // ---------------------------------------------------------------------------------------------
  // Camera.
  function place() {
    const t = state.target;
    const cp = Math.cos(state.pitch);
    camera.position.set(t.x + state.dist * cp * Math.sin(state.yaw), t.y + state.dist * Math.sin(state.pitch), t.z + state.dist * cp * Math.cos(state.yaw));
    camera.lookAt(t);
  }
  function resize() {
    const w = canvas.clientWidth || canvas.width; const h = canvas.clientHeight || canvas.height;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }
  const pointers = new Map();
  let drag = null; let pinch = null;
  const tapCb = []; const hoverCb = [];
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), button: e.button, moved: false };
    else if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; drag = null; }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) { for (const cb of hoverCb) cb(e.clientX, e.clientY); return; }
    p.x = e.clientX; p.y = e.clientY;
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      state.dist = Math.max(6, Math.min(200, state.dist * (pinch.d / Math.max(1, d))));
      const mx = (a.x + b.x) / 2; const my = (a.y + b.y) / 2;
      pan(mx - pinch.mx, my - pinch.my);
      pinch = { d, mx, my };
      place();
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
    if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 6) drag.moved = true;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.moved) return;
    if (drag.button === 2 || e.shiftKey) pan(dx, dy);
    else { state.yaw -= dx * 0.008; state.pitch = Math.max(0.05, Math.min(1.5, state.pitch + dy * 0.006)); }
    place();
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag && !drag.moved && pointers.size === 0 && performance.now() - drag.t < 600) for (const cb of tapCb) cb(e.clientX, e.clientY, drag.button);
    if (pointers.size === 0) drag = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); drag = null; pinch = null; });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); state.dist = Math.max(6, Math.min(200, state.dist * Math.exp(e.deltaY * 0.0012))); place(); }, { passive: false });
  function pan(dx, dy) {
    const k = state.dist * 0.0018;
    const right = new THREE.Vector3(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
    const fwd = new THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    state.target.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k);
    const S = state.rt?.S;
    if (S) { state.target.x = Math.max(-10, Math.min(S.nx + 10, state.target.x)); state.target.z = Math.max(-S.ny - 10, Math.min(10, state.target.z)); }
  }

  // ---------------------------------------------------------------------------------------------
  // Picking: the first solid voxel along the ray (Amanatides & Woo).
  const ray = new THREE.Raycaster();
  function pick(clientX, clientY) {
    if (!state.rt) return null;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
    const o = ray.ray.origin; const d = ray.ray.direction;
    // Engine space: e = (X, -Z, Y).
    const p = [o.x, -o.z, o.y]; const v = [d.x, -d.z, d.y];
    const S = state.rt.S;
    let c = p.map(Math.floor);
    const step = v.map((x) => (x > 0 ? 1 : -1));
    const tMax = v.map((x, k) => (x === 0 ? Infinity : ((x > 0 ? c[k] + 1 : c[k]) - p[k]) / x));
    const tDelta = v.map((x) => (x === 0 ? Infinity : Math.abs(1 / x)));
    let face = null;
    for (let n = 0; n < 900; n++) {
      if (c[0] >= 0 && c[1] >= 0 && c[2] >= 0 && c[0] < S.nx && c[1] < S.ny && c[2] < S.nz && solid(c[0], c[1], c[2])) return { x: c[0], y: c[1], z: c[2], face };
      const k = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
      c[k] += step[k];
      tMax[k] += tDelta[k];
      face = [0, 0, 0]; face[k] = -step[k];
      if (c[2] < -2 || tMax[k] > 1000) break;
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // The tool's footprint, finds, bursts of dirt.
  const hl = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xfff3c4, depthTest: false, transparent: true, opacity: 0.95 }));
  hl.visible = false; hl.renderOrder = 10;
  scene.add(hl);
  function highlight(h) {
    if (!h) { hl.visible = false; return; }
    const [bx, by, bz] = h.box || [1, 1, 1];
    const x0 = h.x - Math.floor((bx - 1) / 2); const y0 = h.y - Math.floor((by - 1) / 2);
    hl.scale.set(bx + 0.04, bz + 0.04, by + 0.04);
    hl.position.set(x0 + bx / 2, h.z - bz / 2 + 1, -(y0 + by / 2));
    hl.material.color.set(h.color || 0xfff3c4);
    hl.visible = true;
  }
  const findMeshes = new Map();
  function setFinds(list) {
    const keep = new Set(list.map((f) => f.key));
    for (const [k, m] of findMeshes) if (!keep.has(k)) { findsGroup.remove(m); findMeshes.delete(k); }
    for (const f of list) {
      if (findMeshes.has(f.key)) continue;
      const g = findModel(THREE, f.model, f.color);
      g.scale.setScalar(f.scale || 0.9);
      g.position.set(f.x + 0.5, f.z + 0.35, -(f.y + 0.5));
      g.rotation.y = hash3(f.x, f.y, f.z) * 6.28;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 20), new THREE.MeshBasicMaterial({ color: f.ring || 0xffe08a, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = -0.32;
      g.add(ring);
      g.userData = f;
      findsGroup.add(g);
      findMeshes.set(f.key, g);
    }
  }
  const bursts = [];
  const pg = new THREE.BoxGeometry(0.22, 0.22, 0.22);
  function burst(indices) {
    if (!state.rt || opts.particles === false) return;
    const S = state.rt.S;
    const { units } = state.colours;
    for (const i of indices.slice(0, 18)) {
      const x = i % S.nx; const y = Math.floor(i / S.nx) % S.ny; const z = Math.floor(i / (S.nx * S.ny));
      const c = units[S.unit[i]] || [0.5, 0.4, 0.3];
      for (let k = 0; k < 3; k++) {
        const m = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0], c[1], c[2]), transparent: true }));
        m.position.set(x + 0.5, z + 0.6, -(y + 0.5));
        const a = Math.random() * 6.28;
        m.userData = { v: new THREE.Vector3(Math.cos(a) * 3, 5 + Math.random() * 4, Math.sin(a) * 3), life: 0.7 };
        scene.add(m);
        bursts.push(m);
      }
    }
  }
  const slotGroup = new THREE.Group();
  scene.add(slotGroup);
  /** Trench outlines on the ground: [{ box: [x0, y0, x1, y1], color, z }]. */
  function setSlots(list) {
    for (const c of [...slotGroup.children]) { slotGroup.remove(c); c.geometry.dispose(); c.material.dispose(); }
    const S = state.rt?.S;
    if (!S) return;
    for (const sl of list || []) {
      const [x0, y0, x1, y1] = sl.box;
      let z = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) z = Math.max(z, S.top[x + S.nx * y]);
      const zz = (sl.z ?? z) + 0.06;
      const pts = [[x0, y0], [x1 + 1, y0], [x1 + 1, y1 + 1], [x0, y1 + 1], [x0, y0]].map(([x, y]) => new THREE.Vector3(x, zz, -y));
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: sl.color || 0xffffff, transparent: true, opacity: 0.95, depthTest: false }));
      line.renderOrder = 9;
      slotGroup.add(line);
    }
  }
  const findRay = new THREE.Raycaster();
  /** The find model under a screen point (its key), or null. */
  function pickFind(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    findRay.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = findRay.intersectObjects(findsGroup.children, true)[0];
    if (!hit) return null;
    let o = hit.object;
    while (o && o.parent !== findsGroup) o = o.parent;
    return o?.userData?.key ?? null;
  }
  let last = performance.now();
  let raf = 0;
  function frame() {
    const now = performance.now(); const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (let k = bursts.length - 1; k >= 0; k--) {
      const m = bursts[k];
      m.userData.life -= dt;
      m.userData.v.y -= 22 * dt;
      m.position.addScaledVector(m.userData.v, dt);
      m.material.opacity = Math.max(0, m.userData.life / 0.7);
      if (m.userData.life <= 0) { scene.remove(m); m.material.dispose(); bursts.splice(k, 1); }
    }
    for (const g of findMeshes.values()) g.children[g.children.length - 1].material.opacity = 0.55 + 0.35 * Math.sin(now / 300);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  return {
    renderer, scene, camera, THREE,
    setDig(engine, st, o = {}) {
      state.engine = engine; state.st = st; state.rt = engine.runtime(st);
      palette();
      const S = state.rt.S;
      if (!o.keepCamera) {
        state.target.set(S.nx / 2, S.nz * 0.55, -S.ny / 2);
        state.dist = Math.max(S.nx, S.ny) * 1.25;
      }
      rebuildAll();
      place();
    },
    update(indices) {
      if (!indices?.length) return;
      const S = state.rt.S;
      const touched = new Set();
      for (const i of indices) {
        const x = i % S.nx; const y = Math.floor(i / S.nx) % S.ny; const z = Math.floor(i / (S.nx * S.ny));
        for (const [dx, dy, dz] of [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const X = x + dx; const Y = y + dy; const Z = z + dz;
          if (X < 0 || Y < 0 || Z < 0 || X >= S.nx || Y >= S.ny || Z >= S.nz) continue;
          touched.add(chunkKey(Math.floor(X / CHUNK), Math.floor(Y / CHUNK), Math.floor(Z / CHUNK)));
        }
      }
      for (const k of touched) rebuild(...k.split(',').map(Number));
    },
    refresh: () => rebuildAll(),
    setOutline(on) { state.outline = !!on; if (state.rt) rebuildAll(); },
    setTruth(on, slice = null) { state.truth = !!on; state.slice = slice; if (state.rt) rebuildAll(); },
    pick, pickFind, highlight, setFinds, setSlots, burst,
    onTap(cb) { tapCb.push(cb); }, onHover(cb) { hoverCb.push(cb); },
    view(o) { if (o.yaw !== undefined) state.yaw = o.yaw; if (o.pitch !== undefined) state.pitch = o.pitch; if (o.dist !== undefined) state.dist = o.dist; if (o.target) state.target.set(o.target[0], o.target[2], -o.target[1]); place(); },
    get camState() { return { yaw: state.yaw, pitch: state.pitch, dist: state.dist, target: [state.target.x, -state.target.z, state.target.y] }; },
    resize, start() { resize(); place(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }, stop() { cancelAnimationFrame(raf); },
  };
}
