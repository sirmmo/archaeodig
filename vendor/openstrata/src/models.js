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
