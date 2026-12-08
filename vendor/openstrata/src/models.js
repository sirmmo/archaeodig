// Finds as small three.js models, made from primitives (no files to load): a sherd is a curved
// shell, a coin a disc, a bone a shaft with knobs, a blade a thin flake, a pin a needle, a bead a
// ball, a seed a grain... Each find in a game names its `model` and `color`. The same models are
// drawn in the trench and rendered into the thumbnails exported with the find register.
//
// `THREE` is passed in (the game vendors three.js); nothing here imports it.

const tint = (THREE, hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);

/** A THREE.Group for a find's model, about one unit across (a voxel). */
export function findModel(THREE, model, color = '#8a7560') {
  const g = new THREE.Group();
  const mat = (k = 1, extra = {}) => new THREE.MeshLambertMaterial({ color: tint(THREE, color, k), ...extra });
  const add = (geo, m, f) => { const mesh = new THREE.Mesh(geo, m); if (f) f(mesh); g.add(mesh); return mesh; };
  switch (model) {
    case 'sherd': case 'pottery': {
      const geo = new THREE.CylinderGeometry(0.55, 0.5, 0.42, 14, 1, true, 0, Math.PI * 0.55);
      add(geo, mat(1, { side: THREE.DoubleSide }), (m) => { m.rotation.z = Math.PI / 2; m.rotation.y = 0.4; });
      add(new THREE.TorusGeometry(0.53, 0.04, 4, 12, Math.PI * 0.55), mat(0.8), (m) => { m.rotation.y = Math.PI / 2; m.position.x = 0.2; m.rotation.x = 0.4; });
      break;
    }
    case 'vessel': {
      const pts = [[0, -0.4], [0.28, -0.4], [0.4, -0.15], [0.42, 0.05], [0.3, 0.25], [0.22, 0.35], [0.28, 0.42]].map(([x, y]) => new THREE.Vector2(x, y));
      add(new THREE.LatheGeometry(pts, 16), mat(1, { side: THREE.DoubleSide }));
      break;
    }
    case 'handle': {
      add(new THREE.TorusGeometry(0.3, 0.09, 6, 12, Math.PI * 1.2), mat());
      add(new THREE.BoxGeometry(0.7, 0.08, 0.4), mat(0.85), (m) => { m.position.y = -0.05; });
      break;
    }
    case 'coin': {
      add(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 18), mat(1), (m) => { m.rotation.x = 0.25; });
      add(new THREE.TorusGeometry(0.26, 0.025, 4, 18), mat(0.75), (m) => { m.rotation.x = Math.PI / 2 + 0.25; m.position.y = 0.03; });
      break;
    }
    case 'bone': {
      add(new THREE.CylinderGeometry(0.07, 0.07, 0.75, 8), mat(), (m) => { m.rotation.z = Math.PI / 2; });
      for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.13, 8, 6), mat(0.95), (m) => { m.position.x = s * 0.38; m.scale.set(1, 0.8, 1.3); });
      break;
    }
    case 'blade': case 'flint': {
      const geo = new THREE.ConeGeometry(0.16, 0.8, 4);
      add(geo, mat(1, { flatShading: true }), (m) => { m.rotation.z = Math.PI / 2; m.scale.set(1, 1, 0.35); });
      break;
    }
    case 'pin': case 'fibula': {
      add(new THREE.CylinderGeometry(0.025, 0.012, 0.8, 6), mat(), (m) => { m.rotation.z = Math.PI / 2; });
      add(new THREE.SphereGeometry(0.07, 8, 6), mat(0.9), (m) => { m.position.x = -0.4; });
      if (model === 'fibula') add(new THREE.TorusGeometry(0.18, 0.035, 5, 10, Math.PI), mat(0.9), (m) => { m.position.y = 0.05; });
      break;
    }
    case 'bead': add(new THREE.TorusGeometry(0.12, 0.07, 6, 10), mat()); break;
    case 'seed': for (let i = 0; i < 3; i++) add(new THREE.SphereGeometry(0.07, 6, 5), mat(1 - i * 0.08), (m) => { m.scale.set(1.6, 0.8, 0.9); m.position.set(i * 0.12 - 0.12, 0, (i % 2) * 0.08); }); break;
    case 'charcoal': for (let i = 0; i < 3; i++) add(new THREE.DodecahedronGeometry(0.09 + i * 0.02), mat(0.9, { flatShading: true }), (m) => { m.position.set(i * 0.14 - 0.14, 0, (i % 2) * 0.1); }); break;
    case 'glass': add(new THREE.CylinderGeometry(0.3, 0.3, 0.3, 12, 1, true, 0, Math.PI * 0.5), mat(1, { transparent: true, opacity: 0.6, side: THREE.DoubleSide })); break;
    case 'tile': add(new THREE.BoxGeometry(0.7, 0.08, 0.5), mat()); break;
    case 'loomweight': add(new THREE.CylinderGeometry(0.16, 0.28, 0.5, 4), mat(1, { flatShading: true })); break;
    case 'figurine': {
      add(new THREE.ConeGeometry(0.18, 0.5, 8), mat());
      add(new THREE.SphereGeometry(0.11, 8, 6), mat(1.05), (m) => { m.position.y = 0.32; });
      break;
    }
    case 'scarab': {
      add(new THREE.SphereGeometry(0.22, 10, 8), mat(), (m) => { m.scale.set(1, 0.5, 1.35); });
      add(new THREE.BoxGeometry(0.02, 0.06, 0.4), mat(0.6), (m) => { m.position.y = 0.11; });
      break;
    }
    case 'vessel-stone': add(new THREE.CylinderGeometry(0.4, 0.32, 0.4, 10, 1, true), mat(1, { side: THREE.DoubleSide })); break;
    case 'grinder': add(new THREE.BoxGeometry(0.7, 0.2, 0.4), mat(1, { flatShading: true }), (m) => { m.geometry.translate(0, 0, 0); }); break;
    case 'shell': add(new THREE.SphereGeometry(0.22, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat(1, { side: THREE.DoubleSide }), (m) => { m.scale.set(1, 0.4, 0.8); }); break;
    case 'human': {
      // Human remains are never drawn in detail: a pale shroud-like outline marks where they lie.
      add(new THREE.CapsuleGeometry ? new THREE.CapsuleGeometry(0.22, 1.4, 4, 8) : new THREE.CylinderGeometry(0.22, 0.22, 1.6, 8), mat(1, { transparent: true, opacity: 0.85 }), (m) => { m.rotation.z = Math.PI / 2; m.scale.set(1, 1, 0.45); });
      break;
    }
    default: add(new THREE.IcosahedronGeometry(0.22, 0), mat(1, { flatShading: true }));
  }
  return g;
}

/** A thumbnail of a find (a data: URI, PNG), rendered on its own small scene. */
export function renderThumb(THREE, renderer, model, color, size = 96) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f3ead8');
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(2, 3, 2.5);
  scene.add(sun);
  const g = findModel(THREE, model, color);
  g.rotation.set(0.5, -0.6, 0);
  const box = new THREE.Box3().setFromObject(g);
  const c = box.getCenter(new THREE.Vector3());
  g.position.sub(c);
  scene.add(g);
  const r = box.getSize(new THREE.Vector3()).length() * 0.62 || 0.6;
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 20);
  cam.position.set(0, r * 1.2, r * 3.2);
  cam.lookAt(0, 0, 0);
  const old = renderer.getSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size, size);
  renderer.setRenderTarget(target);
  renderer.render(scene, cam);
  const px = new Uint8Array(size * size * 4);
  renderer.readRenderTargetPixels(target, 0, 0, size, size, px);
  renderer.setRenderTarget(null);
  target.dispose();
  void old;
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
  ctx.putImageData(img, 0, 0);
  g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
  return cv.toDataURL('image/png');
}

/**
 * A tracked excavator as a three.js model, in metres, made of primitives: tracks with their pads
 * and rollers, the slewing upper house with its cab and counterweight, the boom, the dipper arm
 * and a toothless ditching bucket (the mini-digger with its dozer blade). It faces +x; its parts
 * pose: `house` turns about the vertical (the slew), `boom`, `arm` and `bucket` pitch.
 * Returns { group, parts, reach } (the reach in metres to the bucket's lip, fully out).
 */
export function machineModel(THREE, kind = 'excavator', color = '#e8b21c') {
  const mini = kind === 'mini';
  const k = mini ? 0.5 : 1;
  const group = new THREE.Group();
  const lam = (c, extra = {}) => new THREE.MeshLambertMaterial({ color: c, ...extra });
  const yellow = lam(color); const dark = lam('#2b2a28'); const steel = lam('#6f6d68'); const glass = lam('#24323b', { transparent: true, opacity: 0.85 }); const black = lam('#151413');
  const box = (w, h, d, m, x, y, z, parent = group) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); parent.add(o); return o; };
  const L = 3.6 * k + (mini ? 0.2 : 0); const W = (mini ? 1.0 : 2.4); const tw = mini ? 0.25 : 0.55; const th = 0.75 * k + (mini ? 0.1 : 0);
  // Undercarriage: two tracks, pads in stripes, rollers, the centre frame.
  for (const s of [-1, 1]) {
    const z = s * (W / 2 - tw / 2);
    box(L, th, tw, black, 0, th / 2, z);
    for (let i = 0; i < Math.round(L / 0.22); i++) box(0.08, th + 0.02, tw + 0.03, dark, -L / 2 + 0.12 + i * 0.22, th / 2, z);
    for (const e of [-1, 1]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(th / 2, th / 2, tw + 0.01, 14), black); c.rotation.x = Math.PI / 2; c.position.set(e * (L / 2), th / 2, z); group.add(c); }
    for (let i = 0; i < 4; i++) { const r = new THREE.Mesh(new THREE.CylinderGeometry(th * 0.18, th * 0.18, tw + 0.05, 8), steel); r.rotation.x = Math.PI / 2; r.position.set(-L * 0.3 + i * L * 0.2, th * 0.3, z); group.add(r); }
  }
  box(L * 0.7, th * 0.5, W - 2 * tw, dark, 0, th * 0.55, 0);
  if (mini) { const blade = box(0.15, 0.32, W + 0.1, yellow, L / 2 + 0.25, 0.2, 0); blade.rotation.z = -0.15; box(0.35, 0.08, 0.1, steel, L / 2 + 0.08, 0.3, 0.3); box(0.35, 0.08, 0.1, steel, L / 2 + 0.08, 0.3, -0.3); }
  // The upper house, slewing on its ring.
  const house = new THREE.Group(); house.position.set(0, th + 0.12 * k, 0); group.add(house);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.75 * k + 0.1, 0.75 * k + 0.1, 0.12, 20), dark); ring.position.y = -0.06; house.add(ring);
  const HL = mini ? 1.5 : 2.9; const HW = mini ? 1.05 : 2.4; const HH = mini ? 0.55 : 1.0;
  box(HL, HH, HW, yellow, -0.15 * k, HH / 2, 0, house);
  const cw = new THREE.Mesh(new THREE.CylinderGeometry(HW / 2, HW / 2, HH * 0.9, 20, 1, false, Math.PI, Math.PI), yellow); cw.rotation.x = Math.PI / 2; cw.rotation.z = Math.PI / 2; cw.scale.set(1, 1, 0.55); cw.position.set(-0.15 * k - HL / 2, HH * 0.5, 0); house.add(cw);
  box(0.06, 0.08, HW * 0.9, dark, -0.15 * k - HL / 2 - HW * 0.27, HH * 0.75, 0, house);
  // The cab, front left (the operator looks along the boom), with its glass and frame.
  const cab = new THREE.Group(); cab.position.set(HL / 2 - (mini ? 0.45 : 0.6) - 0.15 * k, HH, (mini ? 0.12 : 0.55)); house.add(cab);
  const CW = mini ? 0.75 : 0.95; const CH = mini ? 1.0 : 1.45; const CD = mini ? 0.8 : 1.0;
  box(CD, CH, CW, glass, 0, CH / 2, 0, cab);
  for (const [x, z] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) box(0.06, CH, 0.06, yellow, (x * CD) / 2, CH / 2, (z * CW) / 2, cab);
  box(CD + 0.08, 0.07, CW + 0.08, yellow, 0, CH, 0, cab);
  if (mini) { box(0.05, 0.05, 0.05, dark, 0, CH + 0.05, 0, cab); }
  else { box(0.5, 0.35, 0.5, steel, -HL * 0.35, HH + 0.18, -HW * 0.25, house); const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8), dark); ex.position.set(-HL * 0.35, HH + 0.5, -HW * 0.25); house.add(ex); }
  // Boom, arm, bucket: each a group pivoting at its root (about z), pointing along +x.
  const pivot = [HL / 2 - 0.15 * k - 0.1, HH * 0.55, mini ? -0.2 : -0.35];
  const boomL = mini ? 1.75 : 3.6; const armL = mini ? 1.15 : 2.5; const bw = mini ? 0.75 : 1.5;
  const boom = new THREE.Group(); boom.position.set(...pivot); house.add(boom);
  const bm = box(boomL, 0.32 * k + 0.08, 0.3 * k + 0.08, yellow, boomL / 2, 0, 0, boom);
  bm.geometry.translate(0, 0, 0);
  const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * k + 0.03, 0.06 * k + 0.03, boomL * 0.55, 8), steel); cyl.rotation.z = Math.PI / 2 + 0.2; cyl.position.set(boomL * 0.3, -0.25 * k, 0); boom.add(cyl);
  const arm = new THREE.Group(); arm.position.set(boomL, 0, 0); boom.add(arm);
  box(armL, 0.24 * k + 0.06, 0.22 * k + 0.06, yellow, armL / 2, 0, 0, arm);
  const ac = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * k + 0.02, 0.05 * k + 0.02, armL * 0.6, 8), steel); ac.rotation.z = Math.PI / 2; ac.position.set(armL * 0.35, 0.2 * k + 0.05, 0); arm.add(ac);
  const bucket = new THREE.Group(); bucket.position.set(armL, 0, 0); arm.add(bucket);
  // A toothless ditching bucket: wide, shallow, a straight lip.
  const bk = mini ? 0.45 : 0.75;
  const back = box(bk * 0.9, 0.06, bw, steel, bk * 0.45, -bk * 0.35, 0, bucket); back.rotation.z = -0.5;
  box(bk * 0.75, 0.06, bw, steel, bk * 0.55, -bk * 0.05, 0, bucket).rotation.z = 0.35;
  for (const s of [-1, 1]) box(bk * 0.9, bk * 0.6, 0.05, steel, bk * 0.45, -bk * 0.2, (s * bw) / 2, bucket);
  box(0.06, 0.05, bw + 0.02, lam('#9a978f'), bk * 0.85, -bk * 0.55, 0, bucket);
  group.traverse((o) => { if (o.isMesh) { o.castShadow = false; } });
  return { group, parts: { house, boom, arm, bucket }, reach: boomL + armL + bk, height: th + HH + CH, sizes: { boomL, armL, bucket: bk, pivot } };
}

/** Poses an excavator's arm to put its bucket's lip `dist` metres out and `drop` metres below the tracks' base. */
export function poseMachine(m, dist, drop = 0, curl = 0) {
  const { boomL, armL, pivot } = m.sizes;
  const px = pivot[0]; const py = pivot[1] + m.parts.house.position.y;
  const tx = Math.max(0.4, dist - px); const ty = -drop - py + 0.1;
  // Two links (boom, arm) reaching (tx, ty): the elbow up.
  const d = Math.min(boomL + armL - 0.01, Math.max(Math.abs(boomL - armL) + 0.01, Math.hypot(tx, ty)));
  const a = Math.atan2(ty, tx);
  const cb = (boomL * boomL + d * d - armL * armL) / (2 * boomL * d);
  const boomA = a + Math.acos(Math.max(-1, Math.min(1, cb)));
  const ca = (boomL * boomL + armL * armL - d * d) / (2 * boomL * armL);
  const armA = -(Math.PI - Math.acos(Math.max(-1, Math.min(1, ca))));
  m.parts.boom.rotation.z = boomA;
  m.parts.arm.rotation.z = armA;
  m.parts.bucket.rotation.z = -(boomA + armA) - 0.6 + curl;
}
