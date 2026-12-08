// The dig in three.js: the site as voxels in chunks of 32, only the faces that touch air, each
// face a piece of a texture atlas (Kenney's CC0 block textures, made grey so a unit's soil colour
// tints it; a texture tile spans `tile` metres, 25 cm by default, whatever the voxel), coloured by
// its unit with a little variation per voxel and its tone (courses, joints, tip lines, burning:
// src/formation.js), its inclusions as specks, shaded per face and with ambient occlusion baked
// into the vertices, so trench walls read as a section: the layers in their colours, and their
// boundaries drawn as crisp dark lines where two units meet (an option: real soils rarely draw
// their own lines). The lines are drawn by the fragment shader, a pixel or two wide whatever the
// voxel, from each face's sides that border another unit; they fade out where faces get too
// small on screen to carry them.
//
// Meshing: each chunk is built from a padded copy of its voxels and their neighbours (solid or
// not, which unit), so every face, corner and boundary test is an array lookup; a dig rebuilds
// only the chunks it touched (and their neighbours across a boundary); three.js culls chunks out
// of view by their bounding spheres. Faces are not merged (greedy meshing): each carries its own
// shade, occlusion and boundary darkening, which merging would lose.
//
// The camera orbits the trench (drag), pans (right drag, two fingers), zooms (wheel, pinch); a tap
// or click that did not move is a dig. Picking walks the voxel grid along the ray (no meshes
// involved). Finds lie where they were seen, as they lay; a burst of dirt flies at each dig.
//
//   const view = createView(THREE, canvas, { atlas: img, slots: ['soil', 'sand', ...] });
//   view.setDig(engine, st);   view.update(result.removed);   view.pick(x, y);
//
// Fieldwork on top of the ground: a survey's map draped over the up faces (setOverlay: drawn by
// the same shader, so it follows the trenches), guides on the ground (survey grids, strips,
// swing radii, marks: setGuides), pins (marks, cores, signals: setPins), the machines (setMachines,
// with their arm's work animated: animateMachine), spoil heaps (setHeaps), a field around the site
// (setApron) and picking the ground beyond the voxels (pickGround). All in metres.
//
// Engine coordinates are x east, y north, z up, in voxels; three.js has y up and metres: the
// voxels sit in a group scaled by the voxel's edge, a voxel (x, y, z) the box x..x+1, z..z+1,
// -(y+1)..-y in it. The view's own API (view(), camState) is in metres: { target: [east, north,
// up], dist }.
import { findModel, machineModel, poseMachine } from './models.js';

const CHUNK = 32;
const P = CHUNK + 2;   // a chunk with a voxel of its neighbours on every side
const FACES = [
  // normal, the 4 corners (unit cube), shade, the axes of the texture (u, v)
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], s: 1.0, uv: [0, 1] },      // up (z+)
  { n: [0, 0, -1], c: [[0, 1, 0], [1, 1, 0], [1, 0, 0], [0, 0, 0]], s: 0.55, uv: [0, 1] },    // down
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], s: 0.82, uv: [1, 2] },     // east
  { n: [-1, 0, 0], c: [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]], s: 0.74, uv: [1, 2] },    // west
  { n: [0, 1, 0], c: [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]], s: 0.68, uv: [0, 2] },     // north
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], s: 0.9, uv: [0, 2] },     // south
];
const AO = [1, 0.84, 0.7, 0.58];
const pd = (x, y, z) => x + P * (y + P * z);   // an offset in the padded block
// For each face and corner: the padded offsets of the two side neighbours and the corner one of
// the air voxel in front (ambient occlusion).
const CORNERS = FACES.map((F) => {
  const ax = F.n[0] ? [[0, 1, 0], [0, 0, 1]] : F.n[1] ? [[1, 0, 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0]];
  const front = pd(...F.n);
  return F.c.map((c) => {
    const sa = ax[0].map((a, k) => a * (c[k] ? 1 : -1) * (F.n[k] ? 0 : 1));
    const sb = ax[1].map((a, k) => a * (c[k] ? 1 : -1) * (F.n[k] ? 0 : 1));
    return { s1: front + pd(...sa), s2: front + pd(...sb), s3: front + pd(sa[0] + sb[0], sa[1] + sb[1], sa[2] + sb[2]) };
  });
});
const NEIGH = FACES.map((F) => pd(...F.n));

function hash3(x, y, z) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Scratch buffers for one chunk's mesh (grown when a chunk needs more), shared by every view.
let cap = 0; let POS; let COL; let UV; let EDG;
function ensure(faces) {
  if (faces <= cap) return;
  cap = Math.max(faces, cap * 2, 4096);
  POS = new Float32Array(cap * 12); COL = new Float32Array(cap * 12); UV = new Float32Array(cap * 8); EDG = new Float32Array(cap * 12);
}
// The padded offsets of a voxel's neighbours along x, y, z.
const AXIS = [1, P, P * P];

// The padded block of a chunk: which voxels are solid (and not dug), and their units.
const occ = new Uint8Array(P * P * P);
const uid = new Uint16Array(P * P * P);
function fillPadded(S, dug, truth, slice, cx, cy, cz) {
  const { nx, ny, nz } = S;
  const bx = cx * CHUNK - 1; const by = cy * CHUNK - 1; const bz = cz * CHUNK - 1;
  let any = 0;
  for (let z = 0; z < P; z++) {
    const Z = bz + z;
    for (let y = 0; y < P; y++) {
      const Y = by + y;
      let o = P * (y + P * z);
      for (let x = 0; x < P; x++, o++) {
        const X = bx + x;
        let s = 0; let u = 0;
        if (X >= 0 && Y >= 0 && Z >= 0 && X < nx && Y < ny && Z < nz && !(slice && (slice.axis === 'y' ? Y > slice.at : X > slice.at))) {
          const i = X + nx * (Y + ny * Z);
          u = S.unit[i];
          s = u && (truth || !dug[i]) ? 1 : 0;
        }
        occ[o] = s; uid[o] = s ? u : 0; any |= s;
      }
    }
  }
  return any;
}

/**
 * The mesh of one chunk, as typed arrays: { faces, pos, col, uv, edge } (4 vertices a face), or
 * null when nothing in it shows. `o`: { colours: { units, mats, topsoil, incl, turf, turfSlot },
 * slots (how many textures in the atlas), tile (metres a texture tile spans), truth, slice }.
 * Pure: the view and the tests both call it.
 */
export function meshChunk(S, dug, cx, cy, cz, o) {
  if (!fillPadded(S, dug, o.truth, o.slice, cx, cy, cz)) return null;
  const { units, mats, topsoil, incl, turf, turfSlot } = o.colours;
  const T = Math.max(1, Math.round((o.tile || 0.25) / S.voxel));   // voxels a texture tile spans
  const { nx, ny } = S;
  const x0 = cx * CHUNK; const y0 = cy * CHUNK; const z0 = cz * CHUNK;
  const x1 = Math.min(S.nx, x0 + CHUNK); const y1 = Math.min(S.ny, y0 + CHUNK); const z1 = Math.min(S.nz, z0 + CHUNK);
  const truth = o.truth;
  const greedy = o.greedy !== false;
  let nf = 0;
  ensure(4096);
  const grow = () => { const pp = POS; const cc = COL; const uu = UV; const ee = EDG; const old = cap; ensure(cap * 2); POS.set(pp.subarray(0, old * 12)); COL.set(cc.subarray(0, old * 12)); UV.set(uu.subarray(0, old * 8)); EDG.set(ee.subarray(0, old * 12)); };
  // A quad: face f of the voxel at p, spanning w voxels along the face's first axis and h along
  // its second; ao the 4 corners' occlusion (1 when merged), mask its sides on a boundary.
  const quad = (f, p, w, h, base, slot, k0, ao, mask) => {
    if (nf >= cap) grow();
    const F = FACES[f];
    const ua = F.uv[0]; const va = F.uv[1];
    for (let c = 0; c < 4; c++) {
      const cc = F.c[c];
      const q = [p[0] + cc[0], p[1] + cc[1], p[2] + cc[2]];
      if (cc[ua]) q[ua] += w - 1;
      if (cc[va]) q[va] += h - 1;
      const b = nf * 12 + c * 3;
      const kk = k0 * ao[c];
      COL[b] = base[0] * kk; COL[b + 1] = base[1] * kk; COL[b + 2] = base[2] * kk;
      // The corner within the quad (in voxels), its boundary sides and face, the texture's slot.
      EDG[b] = cc[ua] * w; EDG[b + 1] = cc[va] * h; EDG[b + 2] = mask + 16 * f + 128 * slot;
      POS[b] = q[0]; POS[b + 1] = q[2]; POS[b + 2] = -q[1];
      // Texture coordinates in tiles: the shader repeats the tile across a merged quad.
      const t = nf * 8 + c * 2;
      UV[t] = q[ua] / T; UV[t + 1] = q[va] / T;
    }
    nf++;
  };
  // Faces that can merge (no occlusion at any corner, no boundary on any side): a key a slice of
  // each direction, merged greedily below; the others are drawn at once, a voxel each.
  const keys = greedy ? (KEYS ||= new Float64Array(6 * CHUNK * CHUNK * CHUNK)) : null;
  if (keys) keys.fill(0);
  const looks = new Map(); const lookOf = [];
  const ONE = [1, 1, 1, 1];
  const aoc = [1, 1, 1, 1];
  for (let z = z0; z < z1; z++) for (let y = y0; y < y1; y++) {
    let o = pd(1, y - y0 + 1, z - z0 + 1);
    for (let x = x0; x < x1; x++, o++) {
      if (!occ[o]) continue;
      // Wholly buried: nothing to draw.
      if (occ[o + 1] && occ[o - 1] && occ[o + P] && occ[o - P] && occ[o + P * P] && occ[o - P * P]) continue;
      const i = x + nx * (y + ny * z);
      const u = uid[o];
      const inc = S.incl[i];
      const tone = S.tone ? S.tone[i] : 0;
      const p = [x, y, z];
      for (let f = 0; f < 6; f++) {
        if (occ[o + NEIGH[f]]) continue;
        const F = FACES[f];
        const grass = f === 0 && topsoil[u] && !truth && !dug[i];
        const ua = F.uv[0]; const va = F.uv[1];
        // Which sides of the face border another unit (in the face's plane).
        let mask = 0;
        if (!grass) {
          const du = AXIS[ua]; const dv = AXIS[va];
          if (occ[o - du] && uid[o - du] !== u) mask |= 1;
          if (occ[o + du] && uid[o + du] !== u) mask |= 2;
          if (occ[o - dv] && uid[o - dv] !== u) mask |= 4;
          if (occ[o + dv] && uid[o + dv] !== u) mask |= 8;
        }
        const C = CORNERS[f];
        let open = true;
        for (let c = 0; c < 4; c++) {
          const q = C[c];
          const s1 = occ[o + q.s1]; const s2 = occ[o + q.s2]; const s3 = occ[o + q.s3];
          aoc[c] = AO[s1 && s2 ? 3 : s1 + s2 + s3];
          if (aoc[c] !== 1) open = false;
        }
        const look = grass ? -1 : (u * 16 + inc) * 256 + tone + 128;
        if (keys && open && !mask) {
          let id = looks.get(look);
          if (id === undefined) { id = lookOf.length + 1; looks.set(look, id); lookOf.push(look); }
          const l = [x - x0, y - y0, z - z0];
          keys[f * C3 + l[F.n[0] ? 0 : F.n[1] ? 1 : 2] * C2 + l[va] * CHUNK + l[ua]] = id;
          continue;
        }
        const base = grass ? turf : inc ? incl[inc - 1] || units[u] : units[u];
        quad(f, p, 1, 1, base, grass ? turfSlot : mats[u], F.s * (grass ? 1 : 1 + tone / 100), aoc, mask);
      }
    }
  }
  if (keys) {
    // Greedy: in each slice of each direction, the widest run, then as many rows of it as match.
    const org = [x0, y0, z0];
    for (let f = 0; f < 6; f++) {
      const F = FACES[f];
      const na = F.n[0] ? 0 : F.n[1] ? 1 : 2; const ua = F.uv[0]; const va = F.uv[1];
      for (let s = 0; s < CHUNK; s++) {
        const base0 = f * C3 + s * C2;
        for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) {
          const id = keys[base0 + j * CHUNK + i];
          if (!id) continue;
          let w = 1; while (i + w < CHUNK && keys[base0 + j * CHUNK + i + w] === id) w++;
          let h = 1;
          grow: while (j + h < CHUNK) { for (let q = 0; q < w; q++) if (keys[base0 + (j + h) * CHUNK + i + q] !== id) break grow; h++; }
          for (let jj = 0; jj < h; jj++) for (let q = 0; q < w; q++) keys[base0 + (j + jj) * CHUNK + i + q] = 0;
          const p = [0, 0, 0]; p[na] = org[na] + s; p[ua] = org[ua] + i; p[va] = org[va] + j;
          const look = lookOf[id - 1];
          if (look === -1) { quad(f, p, w, h, turf, turfSlot, F.s, ONE, 0); continue; }
          const tone = (look % 256) - 128; const rest = Math.floor(look / 256); const inc = rest % 16; const u = Math.floor(rest / 16);
          const base = inc ? incl[inc - 1] || units[u] : units[u];
          quad(f, p, w, h, base, mats[u], F.s * (1 + tone / 100), ONE, 0);
        }
      }
    }
  }
  if (!nf) return null;
  return { faces: nf, pos: POS.slice(0, nf * 12), col: COL.slice(0, nf * 12), uv: UV.slice(0, nf * 8), edge: EDG.slice(0, nf * 12) };
}
let KEYS = null;
const C2 = CHUNK * CHUNK; const C3 = C2 * CHUNK;

/** The chunks a dig's removed voxels change: their own, and the ones beside them across a chunk's edge. [[cx, cy, cz]...]. */
export function touchedChunks(S, indices) {
  const touched = new Set();
  const key = (cx, cy, cz) => cx + 1024 * (cy + 1024 * cz);
  for (const i of indices) {
    const x = i % S.nx; const y = Math.floor(i / S.nx) % S.ny; const z = Math.floor(i / (S.nx * S.ny));
    const cx = Math.floor(x / CHUNK); const cy = Math.floor(y / CHUNK); const cz = Math.floor(z / CHUNK);
    touched.add(key(cx, cy, cz));
    // A voxel on a chunk's edge changes the faces (and corners) of the chunk beside it.
    const lx = x - cx * CHUNK; const ly = y - cy * CHUNK; const lz = z - cz * CHUNK;
    const dxs = lx === 0 ? [-1, 0] : lx === CHUNK - 1 ? [0, 1] : [0];
    const dys = ly === 0 ? [-1, 0] : ly === CHUNK - 1 ? [0, 1] : [0];
    const dzs = lz === 0 ? [-1, 0] : lz === CHUNK - 1 ? [0, 1] : [0];
    if (dxs.length + dys.length + dzs.length === 3) continue;
    for (const dx of dxs) for (const dy of dys) for (const dz of dzs) {
      const X = cx + dx; const Y = cy + dy; const Z = cz + dz;
      if (X < 0 || Y < 0 || Z < 0 || X * CHUNK >= S.nx || Y * CHUNK >= S.ny || Z * CHUNK >= S.nz) continue;
      touched.add(key(X, Y, Z));
    }
  }
  return [...touched].map((k) => [k % 1024, Math.floor(k / 1024) % 1024, Math.floor(k / 1048576)]);
}

export function createView(THREE, canvas, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: opts.antialias ?? true, preserveDrawingBuffer: !!opts.preserve });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxPixelRatio || 2));
  const scene = new THREE.Scene();
  const sky = new THREE.Color(opts.sky || '#cfe0e8');
  scene.background = sky;
  scene.fog = new THREE.Fog(sky, 15, 55);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 160);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b5a48, 1.5));
  const sun = new THREE.DirectionalLight(0xfff2dc, 1.1);
  sun.position.set(30, 60, 20);
  scene.add(sun);

  // The atlas, cut into its tiles as the layers of an array texture, each repeating: a merged
  // face repeats its tile across itself, with the hardware's own wrapping and mipmaps.
  const slots = opts.slots || ['soil'];
  const slotOf = (m) => Math.max(0, slots.indexOf(m));
  let tiles = null;
  if (opts.atlas && typeof document !== 'undefined') {
    const img = opts.atlas; const ns = slots.length;
    const tw = Math.floor(img.width / ns); const th = img.height;
    const cv = document.createElement('canvas'); cv.width = tw; cv.height = th;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const data = new Uint8Array(tw * th * 4 * ns);
    for (let k = 0; k < ns; k++) { g.clearRect(0, 0, tw, th); g.drawImage(img, k * tw, 0, tw, th, 0, 0, tw, th); data.set(g.getImageData(0, 0, tw, th).data, k * tw * th * 4); }
    tiles = new THREE.DataArrayTexture(data, tw, th, ns);
    tiles.format = THREE.RGBAFormat; tiles.type = THREE.UnsignedByteType;
    tiles.wrapS = THREE.RepeatWrapping; tiles.wrapT = THREE.RepeatWrapping;
    tiles.magFilter = THREE.NearestFilter; tiles.minFilter = THREE.NearestMipmapLinearFilter;
    tiles.generateMipmaps = true; tiles.colorSpace = THREE.SRGBColorSpace; tiles.needsUpdate = true;
  }
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  // Unit boundaries: each vertex carries its corner of the face (0 or 1 along the face's two
  // axes) and which of the face's four sides border another unit (a mask, 1 2 4 8).
  const edgeU = { value: opts.outline ?? true ? 1 : 0 };
  // The survey map draped on the ground: its texture, its box in voxels, its opacity.
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true;
  const ovTex = { value: blank }; const ovBox = { value: new THREE.Vector4(0, 0, 1, 1) }; const ovOn = { value: 0 };
  // The ground as the history left it (a column's top, in voxels / 255): the map drapes over the
  // sides of furrows and small steps of the surface too, not down the trenches' walls.
  const topTex = { value: blank }; const topSize = { value: new THREE.Vector2(1, 1) };
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uEdges = edgeU;
    sh.uniforms.uOv = ovTex; sh.uniforms.uOvBox = ovBox; sh.uniforms.uOvOn = ovOn; sh.uniforms.uTop = topTex; sh.uniforms.uTopSize = topSize;
    sh.uniforms.uTiles = { value: tiles };
    if (tiles) sh.defines = { ...(sh.defines || {}), USE_TILES: '' };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 edge;\nattribute vec2 tuv;\nvarying vec3 vEdge;\nvarying vec3 vVox;\nvarying vec2 vTuv;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = edge;\nvVox = position;\nvTuv = tuv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vEdge;\nvarying vec3 vVox;\nvarying vec2 vTuv;\nuniform float uEdges;\nuniform sampler2D uOv;\nuniform vec4 uOvBox;\nuniform float uOvOn;\nuniform sampler2D uTop;\nuniform vec2 uTopSize;\n#ifdef USE_TILES\nuniform highp sampler2DArray uTiles;\n#endif')
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        float em = floor(vEdge.z + 0.5);
        float face = floor(mod(em, 128.0) / 16.0);
        em = mod(em, 16.0);
        // A little variation a voxel, as each voxel of a merged face had it.
        vec3 nrm = face < 0.5 ? vec3(0.0, 1.0, 0.0) : face < 1.5 ? vec3(0.0, -1.0, 0.0) : face < 2.5 ? vec3(1.0, 0.0, 0.0) : face < 3.5 ? vec3(-1.0, 0.0, 0.0) : face < 4.5 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 0.0, 1.0);
        vec3 cell = floor(vVox - nrm * 0.5);
        float hv = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        diffuseColor.rgb *= 0.93 + hv * 0.14;
        // Unit boundaries: crisp lines on the quad's sides that border another unit.
        float d = 2.0;
        if (mod(em, 2.0) > 0.5) d = min(d, vEdge.x);
        if (mod(floor(em * 0.5), 2.0) > 0.5) d = min(d, 1.0 - vEdge.x);
        if (mod(floor(em * 0.25), 2.0) > 0.5) d = min(d, vEdge.y);
        if (floor(em * 0.125) > 0.5) d = min(d, 1.0 - vEdge.y);
        vec2 fw = fwidth(vEdge.xy);
        float w = max(max(fw.x, fw.y), 1e-4);
        float line = (1.0 - smoothstep(w * 0.8, w * 1.8, d)) * (1.0 - smoothstep(0.22, 0.5, w)) * uEdges;
        diffuseColor.rgb *= 1.0 - 0.6 * line;
        #ifdef USE_TILES
          // The texture: its tile (the slot rides on the vertex), repeating across the quad.
          diffuseColor.rgb *= texture(uTiles, vec3(vTuv.x, -vTuv.y, floor((vEdge.z + 0.5) / 128.0))).rgb;
        #endif
        if (uOvOn > 0.0) {
          vec2 ov = vec2((vVox.x - uOvBox.x) / (uOvBox.z - uOvBox.x), (-vVox.z - uOvBox.y) / (uOvBox.w - uOvBox.y));
          vec2 cellXY = vec2(cell.x + 0.5, -cell.z - 0.5);
          float top = texture2D(uTop, cellXY / uTopSize).r * 255.0;
          bool near = face < 0.5 || vVox.y > top - 2.01;
          if (near && ov.x >= 0.0 && ov.y >= 0.0 && ov.x <= 1.0 && ov.y <= 1.0) {
            vec4 oc = texture2D(uOv, ov);
            // The ground under it greyed as the map is laid on, so its colours are the map's.
            vec3 base = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), oc.a * uOvOn);
            diffuseColor.rgb = mix(base, pow(oc.rgb, vec3(2.2)) * 0.9, oc.a * uOvOn);
          }
        }
      }`);
  };
  material.customProgramCacheKey = () => 'openstrata-edges';
  // Everything in voxels, in a group scaled to metres.
  const root = new THREE.Group();
  scene.add(root);
  const world = new THREE.Group();
  root.add(world);
  const findsGroup = new THREE.Group();
  root.add(findsGroup);

  const state = { engine: null, st: null, rt: null, chunks: new Map(), outline: opts.outline ?? true, truth: null, slice: null, target: new THREE.Vector3(), yaw: -0.7, pitch: 0.75, dist: 15, colours: null, voxel: 0.25 };

  // Colours of units and inclusions, in linear space for vertex colours.
  function palette() {
    const { G } = state.engine;
    const S = state.rt.S;
    const lin = (rgb) => rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const units = S.units.map((u) => (u ? lin(G.soils[u.soil]?.rgb || [0.6, 0.55, 0.5]) : null));
    const mats = S.units.map((u) => (u ? slotOf(G.soils[u.soil]?.material || 'soil') : 0));
    const topsoil = S.units.map((u) => !!u?.topsoil);
    const incl = Object.values(G.inclusions).map((x) => lin(x.rgb));
    state.colours = { units, mats, topsoil, incl, turf: lin([0.36, 0.55, 0.22]), turfSlot: slotOf('turf') };
  }

  function solid(x, y, z) {
    const S = state.rt.S;
    if (x < 0 || y < 0 || z < 0 || x >= S.nx || y >= S.ny || z >= S.nz) return false;
    if (state.slice && (state.slice.axis === 'y' ? y > state.slice.at : x > state.slice.at)) return false;
    const i = x + S.nx * (y + S.ny * z);
    if (!S.unit[i]) return false;
    return state.truth ? true : !state.rt.dug[i];
  }

  function buildChunk(cx, cy, cz) {
    const m = meshChunk(state.rt.S, state.rt.dug, cx, cy, cz, { colours: state.colours, slots: slots.length, tile: opts.tile, truth: state.truth, slice: state.slice });
    if (!m) return null;
    const nf = m.faces;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(m.col, 3));
    geo.setAttribute('tuv', new THREE.BufferAttribute(m.uv, 2));
    geo.setAttribute('edge', new THREE.BufferAttribute(m.edge, 3));
    const idx = nf * 4 > 65535 ? new Uint32Array(nf * 6) : new Uint16Array(nf * 6);
    for (let f = 0, vi = 0, j = 0; f < nf; f++, vi += 4) { idx[j++] = vi; idx[j++] = vi + 1; idx[j++] = vi + 2; idx[j++] = vi; idx[j++] = vi + 2; idx[j++] = vi + 3; }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  const chunkKey = (cx, cy, cz) => cx + 1024 * (cy + 1024 * cz);
  function rebuild(cx, cy, cz) {
    const k = chunkKey(cx, cy, cz);
    const old = state.chunks.get(k);
    const geo = buildChunk(cx, cy, cz);
    if (old) {
      if (geo) { old.geometry.dispose(); old.geometry = geo; return; }
      world.remove(old); old.geometry.dispose(); state.chunks.delete(k); return;
    }
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, material);
    mesh.matrixAutoUpdate = false;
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
  // Camera (in metres).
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
  const MIN_DIST = 1.2; const MAX_DIST = 60;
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
      state.dist = Math.max(MIN_DIST, Math.min(MAX_DIST, state.dist * (pinch.d / Math.max(1, d))));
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
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); state.dist = Math.max(MIN_DIST, Math.min(MAX_DIST, state.dist * Math.exp(e.deltaY * 0.0012))); place(); }, { passive: false });
  function pan(dx, dy) {
    const k = state.dist * 0.0018;
    const right = new THREE.Vector3(Math.cos(state.yaw), 0, -Math.sin(state.yaw));
    const fwd = new THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    state.target.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k);
    const S = state.rt?.S;
    if (S) { const v = S.voxel; state.target.x = Math.max(-2.5, Math.min(S.nx * v + 2.5, state.target.x)); state.target.z = Math.max(-S.ny * v - 2.5, Math.min(2.5, state.target.z)); }
  }

  // ---------------------------------------------------------------------------------------------
  // Picking: the first solid voxel along the ray (Amanatides & Woo), in voxels.
  const ray = new THREE.Raycaster();
  function pick(clientX, clientY) {
    if (!state.rt) return null;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
    const o = ray.ray.origin; const d = ray.ray.direction;
    // Engine space: e = (X, -Z, Y) / voxel.
    const S = state.rt.S; const vx = S.voxel;
    const p = [o.x / vx, -o.z / vx, o.y / vx]; const v = [d.x, -d.z, d.y];
    const c = p.map(Math.floor);
    const step = v.map((x) => (x > 0 ? 1 : -1));
    const tMax = v.map((x, k) => (x === 0 ? Infinity : ((x > 0 ? c[k] + 1 : c[k]) - p[k]) / x));
    const tDelta = v.map((x) => (x === 0 ? Infinity : Math.abs(1 / x)));
    const lim = 4 * (S.nx + S.ny + S.nz) + Math.ceil(state.dist / vx) * 2;
    let face = null;
    for (let n = 0; n < lim; n++) {
      if (c[0] >= 0 && c[1] >= 0 && c[2] >= 0 && c[0] < S.nx && c[1] < S.ny && c[2] < S.nz && solid(c[0], c[1], c[2])) return { x: c[0], y: c[1], z: c[2], face };
      const k = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : (tMax[1] < tMax[2] ? 1 : 2);
      c[k] += step[k];
      tMax[k] += tDelta[k];
      face = [0, 0, 0]; face[k] = -step[k];
      if (c[2] < -2 || tMax[k] > lim) break;
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // The tool's footprint, finds, bursts of dirt.
  const hl = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0xfff3c4, depthTest: false, transparent: true, opacity: 0.95 }));
  hl.visible = false; hl.renderOrder = 10;
  root.add(hl);
  /** The footprint of a stroke at a voxel: { x, y, z, box: [east, north, down] voxels, color }. */
  function highlight(h) {
    if (!h) { hl.visible = false; return; }
    const [bx, by, bz] = h.box || [1, 1, 1];
    const x0 = h.x - Math.floor((bx - 1) / 2); const y0 = h.y - Math.floor((by - 1) / 2);
    const e = 0.04 / Math.max(0.25, state.voxel * 4);
    hl.scale.set(bx + e, bz + e, by + e);
    hl.position.set(x0 + bx / 2, h.z - bz / 2 + 1, -(y0 + by / 2));
    hl.material.color.set(h.color || 0xfff3c4);
    hl.visible = true;
  }
  const findMeshes = new Map();
  const up3 = new THREE.Vector3(0, 1, 0);
  /** Finds lying in place: [{ key, x, y, z, model, color, dip, az, spin, size (metres) }]. */
  function setFinds(list) {
    const keep = new Set(list.map((f) => f.key));
    for (const [k, m] of findMeshes) if (!keep.has(k)) { findsGroup.remove(m); findMeshes.delete(k); }
    const vx = state.voxel;
    for (const f of list) {
      if (findMeshes.has(f.key)) continue;
      const g = new THREE.Group();
      const m = findModel(THREE, f.model, f.color);
      const size = (f.size || 0.22) / vx;
      m.scale.setScalar(size);
      // As it lay: a sherd on its back (the model stands up), turned about the vertical, then
      // tipped with the surface it lay on.
      const holder = new THREE.Group();
      if (f.model === 'sherd' || f.model === 'pottery') { m.rotation.x = 2.44; m.position.y = 0.22 * size; }
      holder.add(m);
      holder.quaternion.setFromAxisAngle(up3, f.spin ?? hash3(f.x, f.y, f.z) * 6.28);
      g.add(holder);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.47 * size, 0.56 * size, 24), new THREE.MeshBasicMaterial({ color: f.ring || 0xffe08a, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = -0.36 * size;
      g.add(ring);
      const dip = f.dip || 0; const az = f.az || 0;
      if (dip) g.quaternion.setFromAxisAngle(new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az)).normalize(), dip);
      g.position.set(f.x + 0.5, f.z + 0.38 * size, -(f.y + 0.5));
      g.userData = f;
      findsGroup.add(g);
      findMeshes.set(f.key, g);
    }
  }
  const bursts = [];
  const pg = new THREE.BoxGeometry(1, 1, 1);
  function burst(indices) {
    if (!state.rt || opts.particles === false || !indices?.length) return;
    const S = state.rt.S; const vx = S.voxel;
    const { units } = state.colours;
    const n = Math.min(18, indices.length);
    for (let j = 0; j < n; j++) {
      const i = indices[Math.floor((j * indices.length) / n)];
      const x = i % S.nx; const y = Math.floor(i / S.nx) % S.ny; const z = Math.floor(i / (S.nx * S.ny));
      const c = units[S.unit[i]] || [0.5, 0.4, 0.3];
      for (let k = 0; k < 3; k++) {
        const m = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0], c[1], c[2]), transparent: true }));
        m.scale.setScalar(0.055 / vx);
        m.position.set(x + 0.5, z + 0.6, -(y + 0.5));
        const a = Math.random() * 6.28;
        // Metres a second, in voxels.
        m.userData = { v: new THREE.Vector3(Math.cos(a) * 0.75, 1.25 + Math.random(), Math.sin(a) * 0.75).multiplyScalar(1 / vx), life: 0.7 };
        root.add(m);
        bursts.push(m);
      }
    }
  }
  const slotGroup = new THREE.Group();
  root.add(slotGroup);
  /** Trench outlines on the ground: [{ box: [x0, y0, x1, y1] voxels, color, z }]. */
  function setSlots(list) {
    for (const c of [...slotGroup.children]) { slotGroup.remove(c); c.geometry.dispose(); c.material.dispose(); }
    const S = state.rt?.S;
    if (!S) return;
    for (const sl of list || []) {
      const [x0, y0, x1, y1] = sl.box;
      let z = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) z = Math.max(z, S.top[x + S.nx * y]);
      const zz = (sl.z ?? z) + 0.015 / S.voxel;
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
    const g = 5.5 / state.voxel;
    for (let k = bursts.length - 1; k >= 0; k--) {
      const m = bursts[k];
      m.userData.life -= dt;
      m.userData.v.y -= g * dt;
      m.position.addScaledVector(m.userData.v, dt);
      m.material.opacity = Math.max(0, m.userData.life / 0.7);
      if (m.userData.life <= 0) { root.remove(m); m.material.dispose(); bursts.splice(k, 1); }
    }
    for (const gr of findMeshes.values()) gr.children[gr.children.length - 1].material.opacity = 0.55 + 0.35 * Math.sin(now / 300);
    if (anims.length) stepMachines(dt);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------------------------------
  // Fieldwork: in metres, in a group of its own (x east, y up, -north).
  const field = new THREE.Group();
  scene.add(field);
  const groundAt = (xm, ym) => {
    const S = state.rt?.S; if (!S) return 0;
    const v = S.voxel; const x = Math.floor(xm / v); const y = Math.floor(ym / v);
    if (x < 0 || y < 0 || x >= S.nx || y >= S.ny) return apronZ();
    return S.top[x + S.nx * y] * v;
  };
  const apronZ = () => { const S = state.rt?.S; if (!S) return 0; let m = Infinity; for (let x = 0; x < S.nx; x++) { m = Math.min(m, S.top[x], S.top[x + S.nx * (S.ny - 1)]); } for (let y = 0; y < S.ny; y++) m = Math.min(m, S.top[S.nx * y], S.top[S.nx - 1 + S.nx * y]); return m * S.voxel - 0.02; };
  function dispose(o) { o.traverse((q) => { q.geometry?.dispose(); if (q.material && !q.material.shared) q.material.dispose?.(); }); }
  const guideGroups = new Map();
  /** Lines on the ground: setGuides(name, [{ pts: [[x, y] m...], color, closed, dashed, opacity, lift }]). */
  function setGuides(name, list) {
    let g = guideGroups.get(name);
    if (g) { field.remove(g); dispose(g); }
    g = new THREE.Group(); guideGroups.set(name, g); field.add(g);
    for (const ln of list || []) {
      const pts = [];
      const raw = ln.closed ? [...ln.pts, ln.pts[0]] : ln.pts;
      for (let k = 0; k < raw.length - 1; k++) {
        const [ax, ay] = raw[k]; const [bx, by] = raw[k + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.25));
        for (let q = 0; q < n; q++) { const x = ax + ((bx - ax) * q) / n; const y = ay + ((by - ay) * q) / n; pts.push(new THREE.Vector3(x, groundAt(x, y) + (ln.lift ?? 0.03), -y)); }
      }
      const [lx, ly] = raw[raw.length - 1]; pts.push(new THREE.Vector3(lx, groundAt(lx, ly) + (ln.lift ?? 0.03), -ly));
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = ln.dashed ? new THREE.LineDashedMaterial({ color: ln.color || 0xffffff, dashSize: 0.25, gapSize: 0.15, transparent: true, opacity: ln.opacity ?? 0.9, depthTest: false }) : new THREE.LineBasicMaterial({ color: ln.color || 0xffffff, transparent: true, opacity: ln.opacity ?? 0.9, depthTest: false });
      const line = new THREE.Line(geo, mat);
      if (ln.dashed) line.computeLineDistances();
      line.renderOrder = 11;
      g.add(line);
      if (ln.fill) {
        // A translucent band (a strip to be machined): its corners as a flat quad on the ground.
        const shape = new THREE.Shape(ln.pts.map(([x, y]) => new THREE.Vector2(x, y)));
        const fg = new THREE.ShapeGeometry(shape);
        fg.rotateX(-Math.PI / 2);
        const fm = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: ln.fill, transparent: true, opacity: ln.fillOpacity ?? 0.25, depthTest: false, side: THREE.DoubleSide }));
        let top = 0; for (const [x, y] of ln.pts) top = Math.max(top, groundAt(x, y));
        fm.position.y = top + 0.02; fm.renderOrder = 10;
        g.add(fm);
      }
    }
  }
  /** Pins on the ground: [{ x, y (m), color, h (m), r }]: marks, cores, detector signals. */
  function setPins(name, list) {
    setGuides(`pins:${name}`, []);
    const g = guideGroups.get(`pins:${name}`);
    for (const p of list || []) {
      const h = p.h ?? 0.45; const z = groundAt(p.x, p.y);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, h, 5), new THREE.MeshBasicMaterial({ color: 0xf6efe0 }));
      stick.position.set(p.x, z + h / 2, -p.y);
      const head = new THREE.Mesh(p.shape === 'flag' ? new THREE.BoxGeometry(0.16, 0.1, 0.01) : new THREE.SphereGeometry(p.r ?? 0.05, 10, 8), new THREE.MeshBasicMaterial({ color: p.color || 0xff5533 }));
      head.position.set(p.x + (p.shape === 'flag' ? 0.08 : 0), z + h, -p.y);
      g.add(stick, head);
    }
  }
  /** A survey map draped on the ground: { canvas, box: [x0, y0, x1, y1] metres, opacity, smooth } or null. */
  function setOverlay(o) {
    if (!o) { ovOn.value = 0; return; }
    const v = state.voxel;
    if (ovTex.value !== blank) ovTex.value.dispose();
    const tx = new THREE.CanvasTexture(o.canvas);
    tx.magFilter = o.smooth ? THREE.LinearFilter : THREE.NearestFilter; tx.minFilter = THREE.LinearFilter; tx.generateMipmaps = false;
    ovTex.value = tx;
    ovBox.value.set(o.box[0] / v, o.box[1] / v, o.box[2] / v, o.box[3] / v);
    const S = state.rt.S;
    if (topTex.site !== S) {
      topTex.site = S;
      const data = new Uint8Array(S.nx * S.ny * 4);
      for (let i = 0; i < S.nx * S.ny; i++) data[i * 4] = Math.min(255, S.top[i]);
      if (topTex.value !== blank) topTex.value.dispose();
      const tt = new THREE.DataTexture(data, S.nx, S.ny); tt.magFilter = THREE.NearestFilter; tt.minFilter = THREE.NearestFilter; tt.needsUpdate = true;
      topTex.value = tt; topSize.value.set(S.nx, S.ny);
    }
    ovOn.value = o.opacity ?? 0.8;
  }
  const setOverlayOpacity = (x) => { if (ovTex.value !== blank) ovOn.value = x; };
  // The machines.
  const machines = new Map();
  const anims = [];
  /** [{ id, model, x, y (m), h (rad: the way it faces, from east), color, ring (m: the swing radius drawn), pose: { dist, drop } }]. */
  function setMachines(list) {
    const keep = new Set((list || []).map((m) => m.id));
    for (const [id, m] of machines) if (!keep.has(id)) { field.remove(m.model.group); dispose(m.model.group); if (m.ring) { field.remove(m.ring); dispose(m.ring); } machines.delete(id); }
    for (const it of list || []) {
      let m = machines.get(it.id);
      if (!m) { m = { model: machineModel(THREE, it.model, it.color), ring: null }; machines.set(it.id, m); field.add(m.model.group); poseMachine(m.model, m.model.reach * 0.55, -0.2); }
      const g = m.model.group;
      let z = groundAt(it.x, it.y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) z = Math.max(z, groundAt(it.x + dx, it.y + dy));
      g.position.set(it.x, z, -it.y);
      g.rotation.y = it.h ?? 0;
      m.home = { x: it.x, y: it.y, z, h: it.h ?? 0 };
      if (m.ring) { field.remove(m.ring); dispose(m.ring); m.ring = null; }
      if (it.ring) {
        const pts = []; for (let k = 0; k <= 48; k++) { const a = (k / 48) * Math.PI * 2; const x = it.x + it.ring * Math.cos(a); const y = it.y + it.ring * Math.sin(a); pts.push(new THREE.Vector3(x, groundAt(x, y) + 0.04, -y)); }
        m.ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: it.ringColor || 0xff3b2f, dashSize: 0.3, gapSize: 0.2, transparent: true, opacity: 0.85, depthTest: false }));
        m.ring.computeLineDistances(); m.ring.renderOrder = 11; field.add(m.ring);
      }
    }
  }
  /** The arm's work for a stroke: reach out to the far end, pull the bucket back along the line, slew to the heap, dump. */
  function animateMachine(id, o) {
    const m = machines.get(id); if (!m) return;
    const H = m.home; const reach = m.model.reach;
    const rel = (x, y) => { const dx = x - H.x; const dy = y - H.y; const ang = Math.atan2(dy, dx) - H.h; return { d: Math.hypot(dx, dy), a: Math.atan2(Math.sin(ang), Math.cos(ang)) }; };
    const A = rel(...o.a); const B = rel(...o.b); const P = o.heap ? rel(...o.heap) : { d: reach * 0.6, a: 1.4 };
    anims.push({ m, t: 0, dur: o.ms ? o.ms / 1000 : 1.6, A, B, P, drop: o.drop ?? 0.3, reach });
  }
  function stepMachines(dt) {
    for (let k = anims.length - 1; k >= 0; k--) {
      const an = anims[k]; an.t += dt;
      const f = Math.min(1, an.t / an.dur);
      const mm = an.m.model;
      const ease = (x) => x * x * (3 - 2 * x);
      let d; let a; let drop; let curl = 0;
      if (f < 0.2) { const q = ease(f / 0.2); a = an.A.a * q; d = an.reach * 0.55 + (Math.min(an.reach * 0.95, an.A.d) - an.reach * 0.55) * q; drop = -0.3 + (an.drop + 0.3) * q; }
      else if (f < 0.55) { const q = ease((f - 0.2) / 0.35); a = an.A.a + (an.B.a - an.A.a) * q; d = Math.min(an.reach * 0.95, an.A.d + (an.B.d - an.A.d) * q); drop = an.drop; curl = q * 0.9; }
      else if (f < 0.8) { const q = ease((f - 0.55) / 0.25); a = an.B.a + (an.P.a - an.B.a) * q; d = an.B.d + (Math.min(an.reach * 0.9, an.P.d) - an.B.d) * q; drop = an.drop - (an.drop + 0.8) * q; curl = 0.9; }
      else { const q = ease((f - 0.8) / 0.2); a = an.P.a * (1 - q); d = Math.min(an.reach * 0.9, an.P.d) + (an.reach * 0.55 - Math.min(an.reach * 0.9, an.P.d)) * q; drop = -0.8 + 0.5 * q; curl = 0.9 - 1.6 * Math.sin(q * Math.PI); }
      mm.parts.house.rotation.y = a;
      poseMachine(mm, d, drop, curl);
      if (f >= 1) anims.splice(k, 1);
    }
  }
  // Spoil heaps.
  const heapGroup = new THREE.Group(); field.add(heapGroup);
  /** [{ x, y (m), r (m), h (m), color }]. */
  function setHeaps(list) {
    for (const c of [...heapGroup.children]) { heapGroup.remove(c); dispose(c); }
    for (const hp of list || []) {
      const geo = new THREE.ConeGeometry(hp.r, hp.h, 28, 4);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (y > -hp.h / 2 + 1e-3) { const n = hash3(Math.round(pos.getX(i) * 50), Math.round(pos.getZ(i) * 50), i % 7) - 0.5; pos.setX(i, pos.getX(i) * (1 + n * 0.12)); pos.setZ(i, pos.getZ(i) * (1 + n * 0.12)); pos.setY(i, y + n * 0.05); } }
      pos.needsUpdate = true; geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: hp.color || '#5b4632', flatShading: true }));
      mesh.position.set(hp.x, groundAt(hp.x, hp.y) + hp.h / 2 - 0.02, -hp.y);
      heapGroup.add(mesh);
    }
  }
  // A field around the site: grass at the ground's level, out to the fog.
  let apron = null;
  function setApron(on, color = '#6f8f4a') {
    if (apron) { field.remove(apron); dispose(apron); apron = null; }
    const S = state.rt?.S;
    if (!on || !S) return;
    const W = S.nx * S.voxel; const H = S.ny * S.voxel; const F = 40;
    const shape = new THREE.Shape([new THREE.Vector2(-F, -F), new THREE.Vector2(W + F, -F), new THREE.Vector2(W + F, H + F), new THREE.Vector2(-F, H + F)]);
    shape.holes.push(new THREE.Path([new THREE.Vector2(0, 0), new THREE.Vector2(0, H), new THREE.Vector2(W, H), new THREE.Vector2(W, 0)]));
    const geo = new THREE.ShapeGeometry(shape); geo.rotateX(-Math.PI / 2);
    apron = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }));
    apron.position.y = apronZ();
    field.add(apron);
  }
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  /** The point on the ground's level under a screen point, in metres [x, y] (anywhere, on the site or off it). */
  function pickGround(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), camera);
    const p = pick(clientX, clientY);
    if (p) { const v = state.voxel; return [(p.x + 0.5) * v, (p.y + 0.5) * v]; }
    plane.constant = -apronZ();
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    return [hit.x, -hit.z];
  }
  /** Screen coordinates of a point in metres (for labels), or null behind the camera. */
  function toScreen(x, y, z = null) {
    const r = canvas.getBoundingClientRect();
    const p = new THREE.Vector3(x, z ?? groundAt(x, y), -y).project(camera);
    if (p.z > 1) return null;
    return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
  }

  return {
    renderer, scene, camera, THREE,
    setOverlay, setOverlayOpacity, setGuides, setPins, setMachines, animateMachine, setHeaps, setApron, pickGround, toScreen,
    /** The units of view(), camState and the target: metres. */
    units: 'm',
    setDig(engine, st, o = {}) {
      state.engine = engine; state.st = st; state.rt = engine.runtime(st);
      const S = state.rt.S;
      state.voxel = S.voxel;
      root.scale.setScalar(S.voxel);
      root.updateMatrixWorld(true);
      palette();
      for (const [k, m] of findMeshes) { findsGroup.remove(m); findMeshes.delete(k); }
      if (!o.keepCamera) {
        const v = S.voxel;
        state.target.set(S.nx * v / 2, S.nz * v * 0.55, -S.ny * v / 2);
        state.dist = Math.max(S.nx, S.ny) * v * 1.25;
      }
      rebuildAll();
      place();
    },
    update(indices) {
      if (!indices?.length) return;
      for (const [cx, cy, cz] of touchedChunks(state.rt.S, indices)) rebuild(cx, cy, cz);
    },
    refresh: () => rebuildAll(),
    setOutline(on) { state.outline = !!on; edgeU.value = on ? 1 : 0; },
    setTruth(on, slice = null) { state.truth = !!on; state.slice = slice; if (state.rt) rebuildAll(); },
    pick, pickFind, highlight, setFinds, setSlots, burst,
    onTap(cb) { tapCb.push(cb); }, onHover(cb) { hoverCb.push(cb); },
    /** The camera: { yaw, pitch, dist (metres), target: [east, north, up] (metres) }. */
    view(o) { if (o.yaw !== undefined) state.yaw = o.yaw; if (o.pitch !== undefined) state.pitch = o.pitch; if (o.dist !== undefined) state.dist = Math.max(MIN_DIST, Math.min(MAX_DIST, o.dist)); if (o.target) state.target.set(o.target[0], o.target[2], -o.target[1]); place(); },
    get camState() { return { yaw: state.yaw, pitch: state.pitch, dist: state.dist, target: [state.target.x, -state.target.z, state.target.y] }; },
    /** Faces and chunks drawn (for measuring). */
    get stats() { let faces = 0; for (const m of state.chunks.values()) faces += m.geometry.index.count / 6; return { chunks: state.chunks.size, faces }; },
    resize, start() { resize(); place(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }, stop() { cancelAnimationFrame(raf); },
  };
}

export { CHUNK };
