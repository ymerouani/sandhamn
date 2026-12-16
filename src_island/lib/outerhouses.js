import * as THREE from 'three';
import { COLOUR, summerWall } from '../scene/style.js';
// The 158 houses of the rest of the island ([x, z, length, width, heading,
// business] in assets/houses_outer.json) are built with the SAME kit as the
// village houses: lab_in/homes.js createHome — the kit structures.js runs the
// 276 village homes through. Walls with corner boards, framed windows on
// every exposed side, a door with steps, chimney, eave/rake boards standing
// over the overhang, stone plinth; one or two storeys by footprint size (the
// kit's own 160 m2 pool boundary: eave 3.0 vs 5.2 m against the 2.7 m storey
// rule), roof pitch seeded on each house's true spot. Every house stands on
// its true spot at its true heading: the ring is the true footprint rectangle
// turned by the heading (edge 0 along the length, so the lab's bestFrame tie
// keeps it and the ridge runs long), and createHome places its parts in world
// coordinates. Merged per material key (wall/trim/roof/stone/glass) — five
// draw calls, exactly the village's homes-lab meshes.
// ?look=colour (GREY.md order 4): the village's own bake — wall from the
// summer palette seeded by the true spot, roof sampled from roofs.json
// (veg <= 0.6, fallback dark slate), trim and glass from COLOUR — multiplied
// into the part vertex colours under one white Lambert per key. Grey mode
// keeps the flat clay tones grey.js repaints the village homes with.
// If lab_in/homes.js cannot load, the old simplified instanced shape stands
// in (the scene never loses the outer houses) — the same convention as
// structures.js running without the library.

const hash = (x, z, k) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(k | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// TASK_SPEED: index.html may already have roofs.json in flight (window.__dl);
// structures.js reads the same file for the village roofs.
const loadRoofsJson = async () => {
  const dl = window.__dl;
  const pre = dl ? (dl['assets/roofs.json'] !== undefined ? dl['assets/roofs.json'] : dl[new URL('assets/roofs.json', location.href).href]) : undefined;
  if (pre !== undefined) {
    const b = await pre;
    if (!b) throw new Error('assets/roofs.json: unavailable');
    return JSON.parse(new TextDecoder().decode(b));
  }
  return (await fetch('assets/roofs.json')).json();
};

export async function outerHouses(terrain, mat, colour = false) {
  // TASK_SPEED: index.html may already have houses_outer.json in flight
  // (grey.js reads the same file for the far-ring plots); fall back to the
  // plain fetch when the page did not prefetch it.
  let a;
  {
    const dl = window.__dl;
    const pre = dl ? (dl['assets/houses_outer.json'] !== undefined ? dl['assets/houses_outer.json'] : dl[new URL('assets/houses_outer.json', location.href).href]) : undefined;
    if (pre !== undefined) {
      const b = await pre;
      if (!b) throw new Error('assets/houses_outer.json: unavailable');
      a = JSON.parse(new TextDecoder().decode(b));
    } else a = await (await fetch('assets/houses_outer.json')).json();
  }
  const ok = a.filter((h) => terrain.height(h[0], h[1]) > 0.6);
  let lab = null;
  try { lab = await import('../../lab_in/homes.js'); } catch (e) {
    console.warn(`[outer] lab_in/homes.js unavailable: ${e.message} - the simple instanced shape stands in`);
  }
  if (!lab || typeof lab.createHome !== 'function') return simpleHouses(ok, terrain, mat, colour);

  // colour mode: the roof pool the outer houses have always sampled
  let roofPool = null;
  if (colour) {
    try {
      const roofs = (await loadRoofsJson()).roofs;
      if (Array.isArray(roofs)) roofPool = roofs.filter((rr) => rr.veg <= 0.6 && Array.isArray(rr.rgb) && rr.rgb.length === 3);
    } catch (e) { console.warn(`[outer] ${e.message} - outer roofs stay dark`); }
  }

  const homes = [];
  let dropped = 0;
  ok.forEach((h, i) => {
    const [x, z, L, W, hd, biz] = h;
    // the true footprint: the rectangle at its true spot, long side along the
    // heading. Edge 0 runs along the length, so bestFrame keeps that frame
    // (equal-area tie goes to the first edge) and the ridge runs long.
    const ux = Math.cos(hd), uz = Math.sin(hd);      // length direction
    const vx = -Math.sin(hd), vz = Math.cos(hd);     // width direction
    const hl = L / 2, hw = W / 2;
    const ring = [
      [x - hl * ux - hw * vx, z - hl * uz - hw * vz],
      [x + hl * ux - hw * vx, z + hl * uz - hw * vz],
      [x + hl * ux + hw * vx, z + hl * uz + hw * vz],
      [x - hl * ux + hw * vx, z - hl * uz + hw * vz],
    ];
    // the outer houses get no terrain pad, so sample the ground under the
    // footprint and stand on its lowest dry sample: the plinth reaches 0.35 m
    // below the datum and no corner may float. Water cells are not ground.
    let gy = Infinity;
    const nu = Math.max(1, Math.ceil(L / Math.max(1.5, L / 8)));
    const nv = Math.max(1, Math.ceil(W / Math.max(1.5, W / 4)));
    for (let p = 0; p <= nu; p++) {
      const u = -hl + (p / nu) * L;
      for (let q = 0; q <= nv; q++) {
        const v = -hw + (q / nv) * W;
        const y = terrain.height(x + u * ux + v * vx, z + u * uz + v * vz);
        if (y >= 0 && y < gy) gy = y;
      }
    }
    if (!Number.isFinite(gy)) gy = terrain.height(x, z);
    // one or two storeys by footprint size, pitch seeded on the true spot
    const eave = L * W >= 160 ? 5.2 : 3.0;
    const pitch = 0.30 + 0.16 * hash(Math.round(x * 2), Math.round(z * 2), 53);
    try {
      const home = lab.createHome(
        { ring, kind: biz ? 'business' : 'home', k: 1, y: gy, eave, ridge: eave + pitch * W },
        { seed: i * 7 + 13 });
      if (colour) {
        const rr = roofPool && roofPool.length ? roofPool[(hash(Math.round(x * 2), Math.round(z * 2), 43) * roofPool.length) | 0] : null;
        const tints = {
          wall: new THREE.Color(summerWall(hash(Math.round(x * 2), Math.round(z * 2), 41))),
          roof: new THREE.Color(rr ? (rr.rgb[0] << 16) | (rr.rgb[1] << 8) | rr.rgb[2] : 0x565b60),
          trim: new THREE.Color(COLOUR.trim),
          glass: new THREE.Color(COLOUR.glass),
        };
        for (const key in home.parts) {
          const t = tints[key];
          if (!t) continue;
          const ca = home.parts[key].attributes.color.array;
          for (let j = 0; j < ca.length; j += 3) { ca[j] *= t.r; ca[j + 1] *= t.g; ca[j + 2] *= t.b; }
          home.parts[key].attributes.color.needsUpdate = true;
        }
      }
      homes.push(home);
    } catch (e) { dropped++; console.warn(`[outer] dropped the house at ${x}, ${z}: ${e.message}`); }
  });

  // merge per material key - the village's mergeParts, five draw calls
  const group = new THREE.Group();
  group.name = 'outer-houses';
  let tris = 0, meshes = 0;
  for (const k of ['wall', 'trim', 'roof', 'stone', 'glass']) {
    if (globalThis.__lite && k === 'trim') continue;        // PHONES: see index.html
    let n = 0;
    for (const hm of homes) if (hm.parts[k]) n += hm.parts[k].attributes.position.count;
    if (!n) continue;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let o = 0;
    for (const hm of homes) {
      const g = hm.parts[k];
      if (!g) continue;
      pos.set(g.attributes.position.array, o * 3);
      nor.set(g.attributes.normal.array, o * 3);
      col.set(g.attributes.color.array, o * 3);
      o += g.attributes.position.count;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material(k, mat, colour));
    mesh.name = `outer-houses-${k}`;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.pick = k;
    group.add(mesh);
    meshes++;
    tris += n / 3;
  }
  console.log(`[outer] ${homes.length} houses, ${Math.round(tris).toLocaleString()} tris in ${meshes} meshes` + (dropped ? `, ${dropped} dropped` : ''));
  return group;
}

// grey mode: the flat clay tones grey.js repaints the village homes with
// (wall is the passed M.house); colour mode: one white Lambert per key
// carrying the baked vertex colours, exactly like the village's homes-lab.
function material(k, wallMat, colour) {
  if (colour) return new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
  const tone = { roof: '#8f8d89', trim: '#f1efea', stone: '#a5a29c', glass: '#4a5258' }[k];
  if (!tone) return wallMat;
  return new THREE.MeshStandardMaterial({ color: tone, roughness: 1, metalness: 0, side: THREE.DoubleSide });
}

// The old simplified island houses: one instanced gable box with a door and
// window marks on the eave faces. Stands in only when lab_in/homes.js cannot
// load; unchanged from the board it was approved on.
async function simpleHouses(ok, terrain, mat, colour) {
  const VW = [], VR = [], VM = [];
  let V = VW; const P = (p) => V.push(...p);
  const b = (x, y, z) => [x, y, z], L = 0.5, e = 0.62;   // half plan, eave share of the box height; y=0 is the ground line
  const quad = (p, q, r, s) => { P(p); P(q); P(r); P(p); P(r); P(s); };
  const tri = (p, q, r) => { P(p); P(q); P(r); };
  // four walls (y -1..e) and the two gables up to the ridge (y 1, along x)
  quad(b(-L, -1, L), b(L, -1, L), b(L, e, L), b(-L, e, L));
  quad(b(L, -1, -L), b(-L, -1, -L), b(-L, e, -L), b(L, e, -L));
  quad(b(L, -1, L), b(L, -1, -L), b(L, e, -L), b(L, e, L));
  quad(b(-L, -1, -L), b(-L, -1, L), b(-L, e, L), b(-L, e, -L));
  tri(b(L, e, L), b(L, e, -L), b(L, 1, 0));
  tri(b(-L, e, -L), b(-L, e, L), b(-L, 1, 0));
  // the roof overshoots the eave line, so the eaves read as a standing board
  // that shadows the wall and clears the wall marks below it
  const ov = 0.16, ry = e - 0.06;
  V = VR;
  quad(b(-L, ry, L + ov), b(L, ry, L + ov), b(L, 1, 0), b(-L, 1, 0));
  quad(b(L, ry, -L - ov), b(-L, ry, -L - ov), b(-L, 1, 0), b(L, 1, 0));
  // a door and two windows on each eave face, a hair off the wall plane
  const mo = L + 0.008, dw = 0.05, dy = 0.3, ww = 0.06, wy1 = 0.1, wy2 = 0.38;
  V = VM;
  for (const s of [1, -1]) {
    const z = mo * s;
    quad(b(-dw, 0, z), b(dw, 0, z), b(dw, dy, z), b(-dw, dy, z));
    for (const cx of [-0.28, 0.28]) quad(b(cx - ww, wy1, z), b(cx + ww, wy1, z), b(cx + ww, wy2, z), b(cx - ww, wy2, z));
  }
  const geo = (arr) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    g.computeVertexNormals();
    return g;
  };
  const q = new THREE.Object3D();
  const mtx = ok.map((h) => {
    const H = Math.min(9, 3.2 + h[3] * 0.45);
    q.position.set(h[0], terrain.height(h[0], h[1]) - 0.2, h[1]);
    q.rotation.set(0, -h[4], 0);
    q.scale.set(h[2], H, h[3]);
    q.updateMatrix();
    return q.matrix;
  });
  const mesh = (g, material) => {
    const m = new THREE.InstancedMesh(g, material, ok.length);
    mtx.forEach((mx, i) => m.setMatrixAt(i, mx));
    m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
    return m;
  };
  if (!colour) return mesh(geo([...VW, ...VR, ...VM]), mat);
  // colour mode: three meshes under one white clay material (instanceColor
  // carries the tone), per-instance colours seeded by the house's true spot —
  // the same hash and palette weights as the village (structures.js)
  let roofPool = null;
  try {
    const roofs = (await loadRoofsJson()).roofs;
    if (Array.isArray(roofs)) roofPool = roofs.filter((rr) => rr.veg <= 0.6 && Array.isArray(rr.rgb) && rr.rgb.length === 3);
  } catch (e) { console.warn(`[outer] ${e.message} - outer roofs stay dark`); }
  const cm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  const c = new THREE.Color();
  const tint = (m, fn) => {
    ok.forEach((h, i) => { fn(h); m.setColorAt(i, c); });
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    return m;
  };
  const mw = tint(mesh(geo(VW), cm), (h) => c.set(summerWall(hash(Math.round(h[0] * 2), Math.round(h[1] * 2), 41))));
  const mr = tint(mesh(geo(VR), cm), (h) => {
    const rr = roofPool && roofPool.length ? roofPool[(hash(Math.round(h[0] * 2), Math.round(h[1] * 2), 43) * roofPool.length) | 0] : null;
    c.set(rr ? (rr.rgb[0] << 16) | (rr.rgb[1] << 8) | rr.rgb[2] : 0x565b60);
  });
  const mm = tint(mesh(geo(VM), cm), () => c.set(COLOUR.glass));
  const g3 = new THREE.Group();
  g3.add(mw); g3.add(mr); g3.add(mm);
  return g3;
}