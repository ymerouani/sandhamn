// src_work/scene/hero.js — the hero GLB models of TASK_HERO.md / GREY.md
// night orders: assets/models/hero/manifest.json lists Blender models
// (buildings and the ferry) that replace their old versions on the board.
// The page works with any number of entries: a manifest that fails to fetch,
// is not a list or lists nothing leaves the island exactly as it was, and an
// entry whose GLB fails keeps its old object (TASK_HERO 6).
import * as THREE from 'three';

// The island's clay tones (TASK_HERO 5), the same values grey.js paints with:
// glass/dark 0x4a5258, light 0xd9d6cf, mid 0x8f8d89.
const TONE = { dark: 0x4a5258, light: 0xd9d6cf, mid: 0x8f8d89 };

// Replaces every material by the clay tone its BRIGHTNESS picks; glass reads
// dark by its authored name or its transparency exactly like the dalaro's
// window glass in boats.js. Shapes and vertex colours are kept untouched.
// With ?look=colour the file's own materials stay as loaded.
function dress(node, colour) {
  const tones = {};
  const toneOf = (m) => {
    if (/glass|window|ruta|f.onster|dark/i.test(String((m && m.name) || ''))) return 'dark';
    if (m && m.transparent === true && m.opacity < 0.95) return 'dark';
    const c = (m && m.color) ? m.color.getHex(THREE.SRGBColorSpace) : 0x8f8d89;
    const l = (0.2126 * ((c >> 16) & 255) + 0.7152 * ((c >> 8) & 255) + 0.0722 * (c & 255)) / 255;
    return l <= 0.35 ? 'dark' : l >= 0.72 ? 'light' : 'mid';
  };
  node.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    if (colour) return;
    const vc = !!(o.geometry && o.geometry.attributes.color);
    const clayOf = (m) => {
      const key = `${toneOf(m)}:${vc}`;
      return tones[key] || (tones[key] = new THREE.MeshStandardMaterial({
        color: TONE[toneOf(m)], roughness: 1, metalness: 0,
        side: THREE.DoubleSide, vertexColors: vc,
      }));
    };
    o.material = Array.isArray(o.material) ? o.material.map(clayOf) : clayOf(o.material);
  });
}

export async function loadHero() {
  const colour = new URLSearchParams(location.search).get('look') !== 'grey';
  let manifest = [];
  try {
    const res = await fetch('assets/models/hero/manifest.json');
    if (res.ok) manifest = await res.json();
  } catch (e) {
    console.warn(`[hero] assets/models/hero/manifest.json: ${e.message} — no hero models`);
  }
  const entries = Array.isArray(manifest) ? manifest : [];
  const models = [];
  // TASK_SPEED: the GLBs used to download one after another, each parse
  // blocking the next fetch. All of them now download in parallel (index.html
  // may already have them in flight via window.__dl); parsing stays in
  // manifest order on the main thread, with a yield between models so the
  // browser breathes. A model whose download or parse fails keeps its old
  // object exactly as before (TASK_HERO 3 + 6).
  const bufs = await Promise.all(entries.map(async (entry) => {
    if (!entry || typeof entry.file !== 'string') return null;
    try {
      const dl = window.__dl;
      const pre = dl ? (dl[entry.file] !== undefined ? dl[entry.file] : dl[new URL(entry.file, location.href).href]) : undefined;
      if (pre !== undefined) {
        const b = await pre;
        if (!b) throw new Error('prefetch failed');
        return b;
      }
      const res = await fetch(entry.file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.arrayBuffer();
    } catch (e) {
      console.warn(`[hero] ${entry.file} failed (${e.message}) — ${entry.name || 'the old object'} stays as it was`);
      return null;
    }
  }));
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i], buf = bufs[i];
    if (!entry || typeof entry.file !== 'string' || !buf) continue;
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const node = (await new GLTFLoader().parseAsync(buf, '')).scene;
      dress(node, colour);
      models.push({ entry, node });
      await globalThis.__yield?.();          // yield between parses
    } catch (e) {
      console.warn(`[hero] ${entry.file} failed (${e.message}) — ${entry.name || 'the old object'} stays as it was`);
    }
  }
  // The old buildings vanish BEFORE the village merges (structures.js): only
  // an index whose GLB actually loaded is skipped, a failed one keeps its old
  // house standing (TASK_HERO 3 + 6).
  const skipIndices = new Set();
  for (const { entry } of models) {
    if (entry.kind === 'building' && Number.isInteger(entry.building_index)) skipIndices.add(entry.building_index);
  }
  console.log(`[hero] ${models.length}/${entries.length} hero models loaded` +
    (skipIndices.size ? `, old building ${[...skipIndices].join(', ')} dropped` : ''));

  return { skipIndices, mount };

  // Called from grey.js once the buildings and the boats exist. Buildings
  // ride at the manifest's own x,y,z (the levelled ground of the building)
  // with the uniform scale and yaw the manifest gives; the ferry takes the
  // berth of the old standing ship: same position, same heading, bow to the
  // quay, waterline y = 0 — it mounts as a child of the old ship's berth
  // group, whose own hull is then hidden.
  function mount({ scene, boatsGroup }) {
    const hero = new THREE.Group();
    hero.name = 'hero-models';
    for (const { entry, node } of models) {
      if (entry.kind === 'ferry') {
        const berth = boatsGroup && boatsGroup.getObjectByName('standing-ferry');
        if (!berth) { console.warn('[hero] ferry: no standing ferry at the berth — the model is not drawn'); continue; }
        node.scale.setScalar(entry.scale || 1);
        node.rotation.y = THREE.MathUtils.degToRad(entry.yaw_deg || 0);
        node.updateMatrixWorld(true);            // parentless: the box below is the placed hull
        const box = new THREE.Box3().setFromObject(node);
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        // the dalaro waterline rule (boats.js): a hull that straddles y = 0
        // carries its origin AT the waterline — keep it; only a model whose
        // origin lies outside the hull gets the 30 % rule.
        const straddle = box.min.y < -0.1 && box.max.y > 0.1;
        node.position.set(-c.x, straddle ? 0 : -(box.min.y + 0.3 * s.y), -c.z);
        for (const child of berth.children) child.visible = false;   // old ship off the board
        berth.add(node);
        console.log(`[hero] ${entry.name || entry.file} on the old ship's berth `
          + `(${berth.position.x.toFixed(1)}, ${berth.position.z.toFixed(1)}) yaw `
          + `${(THREE.MathUtils.radToDeg(berth.rotation.y)).toFixed(0)}°, bow to the quay, waterline y = 0`);
        continue;
      }
      node.position.set(entry.x || 0, entry.y || 0, entry.z || 0);
      node.scale.setScalar(entry.scale || 1);
      node.rotation.y = THREE.MathUtils.degToRad(entry.yaw_deg || 0);
      hero.add(node);
      console.log(`[hero] ${entry.name || entry.file} at (${entry.x}, ${entry.y}, ${entry.z}) `
        + `scale ${entry.scale}, yaw ${entry.yaw_deg}° — old building ${entry.building_index} not drawn`);
    }
    if (hero.children.length) scene.add(hero);
  }
}
