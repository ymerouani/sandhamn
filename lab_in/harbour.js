// Harbour of Sandhamn — present-day summer, grey-clay world.
// createHarbour({height, isWater, area, ship2, ferry=false}) -> Promise<THREE.Group>
// in scene coordinates (metres, +Y up, sea y=0, x east, z south / water to the north).
//
// Inputs it reads at runtime (all local, no network):
//   ../assets/lines.json       250 jetties ("Brygga") + piers ("Pir"), pts [x,y,z]
//   ../assets/QUAYS_TRUE.json  the director's measured quay data: polygons,
//                              shore bands, wide-pier widths. NOTHING else is a
//                              quay, slab or deck (director 22:40: hand-traced
//                              QUAYS.json is deleted — nothing may float free).
//   ../assets/boats.json       81 boats outside the marina basin: {x,z,length,
//                              width,heading,color,onLand}; heading = plane angle
//                              (rad), bow = (cos h, sin h) in (x,z). Marina boats
//                              are generated at the aerial's true berth spacing.
//   ../models/*.glb            yacht / daycruiser / openboat / rib (bow +Z, y=0)
//
// Marina pontoons: 2.2-3.6 m deck (widths from QUAYS_TRUE wide_piers), 0.15 m
// slab, 0.5 m freeboard, side floats, Y-booms at berth gaps, electricity posts,
// ladders, gangways where a pontoon head touches a quay. Private jetties:
// narrow (1.2-2 m) wooden decks on poles, 0.22-0.28 m planks every ~0.36 m.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SimplifyModifier } from 'three/addons/modifiers/SimplifyModifier.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  rng, C, lerp, clamp, vnoise3, paint, M, worldUV, Bag,
  lam, grainTexture, canvasTexture, weatherCol,
} from '../util.js';

// ------------------------------------------------------------- palette ----
// Light clay colours only; every hue lives in vertex colours of the merged
// keys below so the static harbour draws in a handful of meshes. Round 6:
// lifted toward the director's light bar (sea 0x8fa9ad, ground 0xc9c5b8).
const COL = {
  woodGrey: C(0xa9a295), woodWarm: C(0xaa9679), woodRed: C(0x95624e),
  plank: C(0xaba69a), kaj: C(0xa2a19c), paved: C(0xb0aaa1), concrete: C(0xacaa9f),
  pale: C(0xb8b5aa), // worn pale concrete of the steamboat quay apron
  dark: C(0x4a4d50), wet: C(0x363b3c), steel: C(0x9aa0a5), alu: C(0xb9bec2),
  iron: C(0x303336), float: C(0x3a3f42), red: C(0xb03a2e), orange: C(0xd9722c),
  lampFace: C(0xffe3b0), canvas: C(0xd8d3c6), rock: C(0x9b978f), green: C(0x4f6f4a),
  white: C(0xe9eae6), glass: C(0x2c3136), gold: C(0xc0a25a),
};
const UVS = { wood: 0.34, dark: 0.3, kaj: 0.5, paved: 0.6, concrete: 0.55, metal: 1.0, paint: 0.8, canvas: 0.45, rock: 0.6 };

function harbourMaterials() {
  const speckle = (seed, a) => canvasTexture(128, 128, (ctx, w, h) => {
    const R = rng(seed);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = `rgba(105,100,92,${(R() * a).toFixed(3)})`;
      ctx.fillRect(R() * w, R() * h, 1 + R() * 2, 1 + R() * 2);
    }
  });
  return {
    wood: lam({ map: grainTexture(90, 5, 0.12) }),
    dark: lam({ map: grainTexture(70, 9, 0.16) }),
    kaj: lam({ map: speckle(31, 0.10) }),
    paved: lam({ map: speckle(44, 0.07) }),
    concrete: lam({ map: speckle(17, 0.12) }),
    metal: lam({}),
    paint: lam({ map: grainTexture(40, 27, 0.07) }),
    canvas: lam({ map: grainTexture(30, 13, 0.06) }),
    lamp: lam({ emissive: 0x30281a }),
    rock: lam({ flatShading: true }),
  };
}

// -------------------------------------------------------------- helpers ----
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(rT, rB, h, seg = 8) { return new THREE.CylinderGeometry(rT, rB, h, seg); }

function put(bag, key, geo, m4, col) {
  const g = bag.add(key, geo, m4);
  worldUV(g, UVS[key] || 1);
  if (col !== undefined) paint(g, col);
  return g;
}

// pipe/beam between two 3D points
function beam(bag, key, p0, p1, w, h, col, seg) {
  const A = new THREE.Vector3(...p0), B = new THREE.Vector3(...p1);
  const d = B.clone().sub(A);
  const len = d.length();
  if (len < 1e-4) return null;
  d.multiplyScalar(1 / len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2), q, new THREE.Vector3(1, 1, 1));
  const geo = seg ? cyl(w, w, len, seg) : box(w, h, len);
  if (seg) geo.rotateX(Math.PI / 2);
  return put(bag, key, geo, m, col);
}

function frameOf(path) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const dx = path[i + 1][0] - path[i][0], dz = path[i + 1][1] - path[i][1];
    const L = Math.hypot(dx, dz);
    if (L < 1e-4) continue;
    segs.push({ x: path[i][0], z: path[i][1], dx: dx / L, dz: dz / L, L, s0: total, th: Math.atan2(dx, dz) });
    total += L;
  }
  return { segs, total };
}
// resample a polyline at ~step-metre scale: lines.json jetties arrive with
// 2-15 vertices ~3 m apart, so the deck CHORD between two vertices floated
// over swales and the dry-tail trim only ever saw those vertices — the s3/s5
// "tail parked in mid-air over the beach" heads. After densifying, the trim
// and the ground-following are metre-exact.
function densify(path, step) {
  if (path.length < 2) return path;
  const out = [path[0]];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 1; k <= n; k++)
      out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  return out;
}

function at(S, s) {
  s = clamp(s, 0, Math.max(S.total - 1e-4, 0));
  let sg = S.segs[S.segs.length - 1];
  for (const g of S.segs) if (s <= g.s0 + g.L) { sg = g; break; }
  const t = s - sg.s0;
  return { x: sg.x + sg.dx * t, z: sg.z + sg.dz * t, dx: sg.dx, dz: sg.dz, th: sg.th };
}
const edgeOf = (f, w, sgn) => [f.x + f.dz * w * sgn, f.z - f.dx * w * sgn];

function ptInPoly(x, z, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function distSegSq(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az;
  const L2 = vx * vx + vz * vz;
  let t = L2 > 0 ? ((px - ax) * vx + (pz - az) * vz) / L2 : 0;
  t = clamp(t, 0, 1);
  const dx = px - (ax + vx * t), dz = pz - (az + vz * t);
  return dx * dx + dz * dz;
}
function segDist(x, z, a, b) { return Math.sqrt(distSegSq(x, z, a[0], a[1], b[0], b[1])); }

// ------------------------------------------------- furniture primitives ----
function bollard(bag, x, z, y, R) {
  const c = COL.iron.clone().multiplyScalar(0.9 + R() * 0.2);
  put(bag, 'metal', box(0.2, 0.024, 0.2), M({ pos: [x, y + 0.012, z] }), COL.iron);
  put(bag, 'metal', cyl(0.066, 0.082, 0.24, 8), M({ pos: [x, y + 0.15, z] }), c);
  put(bag, 'metal', new THREE.SphereGeometry(0.082, 8, 5), M({ pos: [x, y + 0.28, z] }), c);
}

function ladder(bag, x, z, th, yDeck, R, hang = 0.55) {
  const c = COL.alu.clone().multiplyScalar(0.92 + R() * 0.1);
  const y0 = -0.45, y1 = yDeck + 0.8, cy = (y0 + y1) / 2;
  const ox = Math.cos(th), oz = -Math.sin(th); // outward normal of the deck edge
  const sx = Math.sin(th), sz = Math.cos(th); // along-deck direction
  for (const s of [-0.22, 0.22]) {
    const px = x + sx * s, pz = z + sz * s;
    put(bag, 'metal', box(0.045, y1 - y0, 0.045), M({ pos: [px + ox * 0.13, cy, pz + oz * 0.13] }), c);
  }
  for (let y = y0 + 0.25; y < yDeck + 0.55; y += 0.28)
    put(bag, 'metal', box(0.44, 0.035, 0.04), M({ pos: [x + ox * 0.13, y, z + oz * 0.13], rotY: th }), c);
}

function lampPost(bag, x, z, yDeck, R, yaw = 0) {
  const steel = COL.steel.clone().multiplyScalar(0.42 + R() * 0.06);
  put(bag, 'metal', cyl(0.09, 0.12, 0.09, 8), M({ pos: [x, yDeck + 0.045, z] }), COL.iron);
  put(bag, 'metal', cyl(0.036, 0.048, 3.5, 8), M({ pos: [x, yDeck + 1.84, z] }), steel); // 4 m overall
  const ox = Math.sin(yaw), oz = Math.cos(yaw);
  put(bag, 'metal', cyl(0.024, 0.024, 0.36, 6), M({ pos: [x + ox * 0.18, yDeck + 3.58, z + oz * 0.18], rot: [Math.PI / 2, yaw, 0] }), steel);
  const hx = x + ox * 0.36, hz = z + oz * 0.36;
  put(bag, 'metal', box(0.1, 0.07, 0.22), M({ pos: [hx, yDeck + 3.55, hz], rot: [(yDeck > 1.2 ? 0.5 : 0.35) * (R() - 0.5), yaw, 0] }), steel);
  put(bag, 'lamp', box(0.07, 0.045, 0.16), M({ pos: [hx, yDeck + 3.49, hz], rotY: yaw }), COL.lampFace);
}

// black twin-arm harbour lamp (photos quay__Sandhamns_brygga_2025_juli /
// _och_båten: one black post, two trumpet-arm bell heads at two heights)
function twinArmLamp(bag, x, z, yDeck, R, yaw = 0) {
  const black = COL.iron.clone().multiplyScalar(0.75 + R() * 0.1);
  put(bag, 'metal', cyl(0.13, 0.16, 0.1, 8), M({ pos: [x, yDeck + 0.05, z] }), black);
  put(bag, 'metal', cyl(0.05, 0.07, 4.1, 8), M({ pos: [x, yDeck + 2.15, z] }), black);
  for (const [hh, arm] of [[4.12, 0.5], [3.35, 0.42]]) {
    const ax = x + Math.sin(yaw) * arm * 0.55, az = z + Math.cos(yaw) * arm * 0.55;
    beam(bag, 'metal', [x, yDeck + hh, z], [ax, yDeck + hh + 0.28, az], 0.045, 0.045, black, true);
    beam(bag, 'metal', [ax, yDeck + hh + 0.28, az], [x + Math.sin(yaw) * arm, yDeck + hh + 0.1, z + Math.cos(yaw) * arm], 0.04, 0.04, black, true);
    const hx = x + Math.sin(yaw) * arm, hz = z + Math.cos(yaw) * arm;
    put(bag, 'metal', new THREE.ConeGeometry(0.16, 0.2, 8), M({ pos: [hx, yDeck + hh - 0.06, hz] }), black);
    put(bag, 'metal', cyl(0.05, 0.03, 0.22, 6), M({ pos: [hx, yDeck + hh + 0.13, hz] }), black);
    put(bag, 'lamp', new THREE.SphereGeometry(0.11, 8, 6, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55),
      M({ pos: [hx, yDeck + hh - 0.16, hz], scale: [1, 0.8, 1] }), COL.lampFace);
  }
}

// ferry-stop pole: galvanized pipe, one blank sign plate (no text, no logos)
function signPole(bag, x, z, yDeck, R) {
  const gal = COL.steel.clone().multiplyScalar(0.85 + R() * 0.1);
  put(bag, 'metal', cyl(0.045, 0.05, 2.7, 8), M({ pos: [x, yDeck + 1.35, z] }), gal);
  put(bag, 'paint', box(0.95, 0.72, 0.04), M({ pos: [x, yDeck + 2.25, z] }), C(0x3c3f42));
  put(bag, 'paint', box(0.78, 0.2, 0.05), M({ pos: [x, yDeck + 2.05, z] }), C(0xd8d5cc));
  put(bag, 'paint', box(0.2, 0.2, 0.055), M({ pos: [x - 0.32, yDeck + 2.44, z] }), C(0x5c86a0));
}

// blank signboard on two posts (quay__Sandhamns_brygga_och_båten: red/white
// general-quay notice; kept as plain colour fields — no text)
function twoPostSign(bag, x, z, yDeck, yaw, R) {
  const gal = COL.steel.clone().multiplyScalar(0.82 + R() * 0.12);
  const fx = Math.sin(yaw), fz = Math.cos(yaw); // board faces
  const lx = Math.cos(yaw), lz = -Math.sin(yaw); // board width axis
  for (const s of [-0.55, 0.55])
    put(bag, 'metal', cyl(0.045, 0.05, 2.5, 8), M({ pos: [x + lx * s, yDeck + 1.25, z + lz * s] }), gal);
  put(bag, 'paint', box(1.7, 0.55, 0.06), M({ pos: [x, yDeck + 2.42, z], rotY: yaw }), C(0xe4e1d8));
  put(bag, 'paint', box(1.7, 0.75, 0.07), M({ pos: [x, yDeck + 1.78, z], rotY: yaw }), COL.red);
  const disc = new THREE.CylinderGeometry(0.16, 0.16, 0.06, 10);
  disc.rotateX(Math.PI / 2); // logo coin lying flat in the board plane
  put(bag, 'paint', disc, M({ pos: [x + lx * -0.55 + fx * 0.05, yDeck + 2.42, z + lz * -0.55 + fz * 0.05], rotY: yaw }), C(0xe4e1d8));
}

// information-board shelter: dark frame, flat canopy, blank map panel
function infoShelter(bag, x, z, yDeck, yaw, R) {
  const frame = C(0x43474b).multiplyScalar(0.9 + R() * 0.15);
  const lx = Math.cos(yaw), lz = -Math.sin(yaw);
  for (const s of [-0.95, 0.95])
    put(bag, 'metal', box(0.09, 2.45, 0.09), M({ pos: [x + lx * s, yDeck + 1.22, z + lz * s] }), frame);
  put(bag, 'metal', box(2.5, 0.12, 0.34), M({ pos: [x, yDeck + 2.5, z], rotY: yaw }), frame);
  put(bag, 'metal', box(2.18, 0.3, 0.1), M({ pos: [x, yDeck + 2.16, z], rotY: yaw }), frame);
  put(bag, 'paint', box(2.0, 1.25, 0.05), M({ pos: [x, yDeck + 1.4, z], rotY: yaw }), C(0x565b60));
  put(bag, 'paint', box(1.84, 1.08, 0.06), M({ pos: [x, yDeck + 1.34, z], rotY: yaw }), C(0x30353a));
}

function bench(bag, x, z, yaw, R, y0 = 0) {
  const w = COL.woodGrey.clone().multiplyScalar(0.8 + R() * 0.3);
  const lx = Math.cos(yaw), lz = -Math.sin(yaw); // bench local X'
  const fx = Math.sin(yaw), fz = Math.cos(yaw); // bench facing (local +Z')
  for (const s of [-0.6, 0.6])
    put(bag, 'dark', box(0.1, 0.42, 0.1), M({ pos: [x + lx * s, y0 + 0.21, z + lz * s] }), COL.iron);
  put(bag, 'wood', box(1.5, 0.06, 0.42), M({ pos: [x, y0 + 0.45, z], rotY: yaw }), w);
  for (const y of [0.62, 0.78]) // backrest slats, tilted back
    put(bag, 'wood', box(1.5, 0.11, 0.05),
      M({ pos: [x - fx * 0.2, y0 + y, z - fz * 0.2], rot: [-0.18, yaw, 0] }), w);
}

function crate(bag, x, z, yaw, s, R, y0 = 0) {
  const c = COL.woodWarm.clone().multiplyScalar(0.72 + R() * 0.36);
  put(bag, 'wood', box(s, s * 0.8, s), M({ pos: [x, y0 + s * 0.4, z], rotY: yaw }), c);
  put(bag, 'dark', box(s * 1.02, 0.03, s * 1.02), M({ pos: [x, y0 + s * 0.8, z], rotY: yaw }), c.clone().multiplyScalar(0.62));
}

// pallets (quay__Sandhamn_June_2019_04: stack of EUR pallets + one leaning)
function palletStack(bag, x, z, yaw, R, y0 = 0) {
  const c = COL.woodWarm.clone().multiplyScalar(0.8 + R() * 0.25);
  const n = 4 + (R() * 2) | 0;
  for (let k = 0; k < n; k++) {
    const py = y0 + 0.09 + k * 0.145, jr = (R() - 0.5) * 0.06;
    for (const sx of [-0.56, 0, 0.56])
      put(bag, 'wood', box(0.12, 0.1, 1.2), M({ pos: [x + sx + jr, py, z], rotY: yaw }), c);
    for (const sz of [-0.52, 0, 0.52])
      put(bag, 'wood', box(1.24, 0.022, 0.14), M({ pos: [x + jr, py + 0.065, z + sz], rotY: yaw }), c);
  }
  // one leaning against the stack
  const jx = x + Math.sin(yaw) * 0.9, jz = z + Math.cos(yaw) * 0.9;
  put(bag, 'wood', box(1.2, 0.05, 0.8), M({ pos: [jx, y0 + 0.55, jz], rot: [0.85, yaw, 0] }), c.clone().multiplyScalar(0.9));
}

// hand cargo trolley: frame, two wheels, handle
function cargoTrolley(bag, x, z, yaw, R, y0 = 0) {
  const c = C(0x6a6f74).multiplyScalar(0.9 + R() * 0.2);
  put(bag, 'metal', box(0.62, 0.05, 0.85), M({ pos: [x, y0 + 0.22, z], rotY: yaw }), c);
  const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = Math.cos(yaw), lz = -Math.sin(yaw);
  for (const s of [-1, 1]) {
    put(bag, 'dark', new THREE.TorusGeometry(0.14, 0.045, 4, 8), M({ pos: [x + lx * s * 0.34 - fx * 0.3, y0 + 0.15, z + lz * s * 0.34 - fz * 0.3], rotY: yaw }), C(0x24272a));
    put(bag, 'metal', box(0.05, 0.95, 0.05), M({ pos: [x + lx * s * 0.28 + fx * 0.38, y0 + 0.62, z + lz * s * 0.28 + fz * 0.38], rot: [-0.25, yaw, 0] }), c);
  }
  beam(bag, 'metal', [x - lx * 0.28 + fx * 0.38, y0 + 1.08, z - lz * 0.28 + fz * 0.38], [x + lx * 0.28 + fx * 0.38, y0 + 1.08, z + lz * 0.28 + fz * 0.38], 0.04, 0.04, c, true);
}

// small red kiosk hut (quay photos: Falu-red timber hut behind the quay)
function kioskHut(bag, x, z, yaw, R, y0 = 0) {
  const red = C(0x8e3b2e).multiplyScalar(0.9 + R() * 0.12);
  const w = 3.4, d = 2.6, h = 2.5;
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  put(bag, 'paint', box(w, h, d), M({ pos: [x, y0 + h / 2, z], rotY: yaw }), red);
  put(bag, 'dark', box(w + 0.3, 0.14, d + 0.3), M({ pos: [x, y0 + h + 0.05, z], rotY: yaw }), C(0x4a4d4f));
  const lx = Math.cos(yaw), lz = -Math.sin(yaw); // local width axis
  put(bag, 'paint', box(0.85, 1.9, 0.08), M({ pos: [x + lx * -0.9 + fx * (d / 2 + 0.05), y0 + 0.95, z + lz * -0.9 + fz * (d / 2 + 0.05)], rotY: yaw }), C(0xdcd8cc)); // door on the front face
  put(bag, 'dark', box(1.3, 0.9, 0.07), M({ pos: [x + fx * (d / 2 + 0.02), y0 + 1.5, z + fz * (d / 2 + 0.02)], rotY: yaw }), COL.glass); // hatch to the quay
  put(bag, 'dark', box(0.7, 0.9, 0.07), M({ pos: [x + lx * 1.15 + fx * (d / 2 + 0.02), y0 + 1.5, z + lz * 1.15 + fz * (d / 2 + 0.02)], rotY: yaw }), COL.glass);
}

function flagpole(bag, x, z, h, yaw, R, pennant, y0 = 0) {
  put(bag, 'paint', cyl(0.035, 0.05, h, 6), M({ pos: [x, y0 + h / 2, z] }), C(0xe6e2d8));
  const g = new THREE.PlaneGeometry(0.85, 0.42, 4, 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) * 3) * 0.05);
  g.computeVertexNormals();
  const ox = Math.cos(yaw) * 0.44, oz = -Math.sin(yaw) * 0.44;
  put(bag, 'canvas', g, M({ pos: [x + ox, y0 + h - 0.32, z + oz], rotY: yaw }), pennant);
}

function lifebuoyStand(bag, x, z, yaw, R, y0 = 0) {
  const lx = Math.cos(yaw), lz = -Math.sin(yaw);
  for (const s of [-0.32, 0.32])
    put(bag, 'paint', box(0.08, 1.1, 0.08), M({ pos: [x + lx * s, y0 + 0.55, z + lz * s] }), C(0xe4e0d6));
  put(bag, 'paint', box(0.72, 0.08, 0.08), M({ pos: [x, y0 + 1.05, z], rotY: yaw }), C(0xe4e0d6));
  put(bag, 'paint', new THREE.TorusGeometry(0.21, 0.055, 5, 10), M({ pos: [x, y0 + 0.78, z], rotY: yaw }), COL.red);
}

function tyreFender(bag, x, y, z, yaw, R) {
  put(bag, 'dark', new THREE.TorusGeometry(0.31, 0.11, 4, 9), M({ pos: [x, y, z], rotY: yaw + Math.PI / 2 }),
    C(0x1f2226).multiplyScalar(0.9 + R() * 0.25));
  beam(bag, 'metal', [x, y + 0.42, z], [x, y + 0.1, z], 0.02, 0.02, COL.steel, true);
}

// ------------------------------------------------------------ pontoons ----
// One marina pontoon: light grey non-skid deck W wide (2.2-3.6 m from the
// QUAYS_TRUE wide_piers table), true 0.15 m slab, 0.5 m freeboard, twin side
// floats, Y-booms at berth gaps, alu electricity posts on the centreline,
// ladders, mooring poles at the ends.
// walk the dry ends off a pontoon line: jetty-family lines are traced from the
// shore, so their quay-side tail stands on land; the pontoon floats at 0.5 m
// freeboard and must end where the ground does
function trimLandHead(path, height) {
  if (!height) return path;
  const d = densify(path, 1.5);
  const land = (q) => height(q[0], q[1]) > 0.42;
  let i0 = 0, i1 = d.length - 1;
  while (i1 - i0 > 2 && land(d[i1])) i1--;
  while (i1 - i0 > 2 && land(d[i0])) i0++;
  // coarse output: a pontoon deck is straight and floats at a FIXED yD, so
  // dense vertices would only multiply its beams — resample the trimmed
  // range every ~6 m; only the trim needed metre resolution
  const out = [];
  for (let k = i0; k < i1; k += 4) out.push(d[k]);
  out.push(d[i1]);
  return out;
}

function buildPontoon(bag, path, R, W) {
  const S = frameOf(path);
  if (!S.segs.length) return null;
  const yD = 0.52, half = (W || 2.2 + R() * 0.3) / 2;
  const tint = () => COL.kaj.clone().multiplyScalar(0.94 + vnoise3(0, 0, S.segs[0].z * 0.1) * 0.07);
  const deckC = tint();

  // deck slab in one piece per segment, true thickness
  for (const sg of S.segs) {
    const a = [sg.x, yD, sg.z], b = [sg.x + sg.dx * sg.L, yD, sg.z + sg.dz * sg.L];
    beam(bag, 'kaj', a, b, half * 2, 0.15, deckC);
    for (const sgn of [-1, 1]) // dark rub edge at the deck corner, not on the face
      beam(bag, 'dark', [b[0] + sg.dz * half * sgn, yD - 0.02, b[2] - sg.dx * half * sgn],
        [a[0] + sg.dz * half * sgn, yD - 0.02, a[2] - sg.dx * half * sgn], 0.05, 0.05, COL.dark);
  }

  // float collars under both deck edges through the waterline (no see-through
  // gaps) and a LIGHT edge band between float and deck: a 0.4 m near-black face
  // made every pontoon in the renders read as a floating raft
  for (const sg of S.segs) {
    for (const sgn of [-1, 1]) {
      const ax = sg.x + sg.dz * (half - 0.24) * sgn, az = sg.z - sg.dx * (half - 0.24) * sgn;
      const bx = sg.x + sg.dx * sg.L + sg.dz * (half - 0.24) * sgn, bz = sg.z + sg.dz * sg.L - sg.dx * (half - 0.24) * sgn;
      beam(bag, 'dark', [ax, -0.02, az], [bx, -0.02, bz], 0.46, 0.62, COL.float);
      beam(bag, 'kaj', [ax, 0.37, az], [bx, 0.37, bz], 0.5, 0.17, deckC);
    }
  }

  // electricity posts on the centreline, aligned to the berth grid
  const pitch = W && W > 2.8 ? 6.8 : 3.4;
  for (let s = 1.7; s < S.total - 1.2; s += pitch) {
    const f = at(S, s);
    electricPost(bag, f.x, f.z, R);
  }
  // ladder at the outer head + mooring poles at both ends
  const f1 = at(S, S.total - 1.2);
  ladder(bag, ...edgeOf(f1, half, 1), f1.th, yD, R);
  for (const se of [0.6, S.total - 0.6]) {
    const f0 = at(S, se);
    for (const sgn of [-1, 1]) {
      const [mx, mz] = edgeOf(f0, half + 0.15, sgn);
      mooringPole(bag, mx, mz, yD, 0.95, 0.055, COL.woodGrey.clone().multiplyScalar(0.8 + R() * 0.2), R);
    }
  }
  return { S, half, yD };
}

// galvanized Y-boom at arc position s on side sgn of a pontoon
function yBoom(bag, S, s, sgn, half, R) {
  const f = at(S, clamp(s, 0.5, S.total - 0.5));
  const [bx, bz] = edgeOf(f, half, sgn);
  const oy = f.dz * sgn, oz = -f.dx * sgn;
  const ax = f.dx, az = f.dz;
  const p0 = [bx, 0.4, bz];
  const p1 = [bx + oy * 0.78, 0.4, bz + oz * 0.78];
  beam(bag, 'metal', p0, p1, 0.1, 0.1, COL.steel, true);
  for (const s2 of [-1, 1])
    beam(bag, 'metal', p1,
      [p1[0] + oy * 0.54 + ax * s2 * 0.38, 0.62, p1[2] + oz * 0.54 + az * s2 * 0.38],
      0.08, 0.08, COL.steel, true);
  put(bag, 'metal', box(0.14, 0.09, 0.3), M({ pos: [bx, 0.56, bz], rotY: f.th }), COL.steel); // deck cleat
}

// the face of a solid concrete quay seen from the water: timber fender piles
// and a rub strake on the water edges, a thin dark waterline stripe, nothing
// else. The old 0.5 m near-black band made a quay read as a raft.
function quayFace(bag, poly, isWater, height, top, R, piles = true) {
  for (const e of waterEdges(poly, isWater, height)) {
    const S = e.n;
    // dark weathered band below the deck line — a real BEAM: polySlab's wall
    // has vertices only at TOP and BOTTOM, so a y-threshold colour rule lands
    // on the bottom vertex alone and the wall renders as a pale gradient
    // (the s3/s4/s6 pale walls and white table skirts)
    beam(bag, 'dark', [e.a[0] + e.ox * 0.09, top - 0.24, e.a[1] + e.oz * 0.09],
      [e.b[0] + e.ox * 0.09, top - 0.24, e.b[1] + e.oz * 0.09], 0.14, 0.34,
      COL.woodGrey.clone().multiplyScalar(0.45));
    beam(bag, 'dark', [e.a[0] + e.ox * 0.11, 0.02, e.a[1] + e.oz * 0.11],
      [e.b[0] + e.ox * 0.11, 0.02, e.b[1] + e.oz * 0.11], 0.07, 0.16, COL.wet);
    if (piles) for (let s = 1.0; s < S.total - 0.4; s += 2.8) {
      const f = at(S, s);
      const px = f.x + e.ox * 0.15, pz = f.z + e.oz * 0.15;
      // a fender pile is driven at the WATERLINE: where the ground under the
      // pile point stands up dry, the edge is beach, not quay front — a pile
      // there reads as a comb stuck in the sand (s1/s3/s5)
      if (height && height(px, pz) > 0.08) continue;
      put(bag, 'dark', box(0.16, top + 0.4, 0.16),
        M({ pos: [px, (top - 0.52) / 2, pz], rotY: f.th + (R() - 0.5) * 0.03 }),
        (x, y, z) => weatherCol(COL.woodGrey.clone().multiplyScalar(0.6), COL.wet, -0.4, 0.3, y));
    }
  }
}

function electricPost(bag, x, z, R) {
  const c = COL.alu.clone().multiplyScalar(0.88 + R() * 0.14);
  put(bag, 'metal', box(0.22, 0.05, 0.22), M({ pos: [x, 0.545, z] }), COL.steel);
  put(bag, 'metal', box(0.17, 0.86, 0.17), M({ pos: [x, 0.52 + 0.48, z] }), c);
  put(bag, 'metal', box(0.2, 0.05, 0.2), M({ pos: [x, 1.4, z] }), COL.steel);
  put(bag, 'paint', box(0.05, 0.08, 0.02), M({ pos: [x + 0.09, 1.1, z] }), COL.red);
}

function mooringPole(bag, x, z, y0, h, rB, col, R) {
  // limit tilt ANGLE so a tall pole on a high deck does not lean visibly
  const tilt = 0.02 * h + 0.005;
  put(bag, 'wood', cyl(rB * 0.65, rB, h, 7), M({ pos: [x, y0 + h / 2, z], rot: [(R() - 0.5) * tilt, 0, (R() - 0.5) * tilt] }), col);
}

function buoy(bag, x, z, R, col) {
  const c = col.clone().multiplyScalar(0.85 + R() * 0.3);
  put(bag, 'paint', new THREE.SphereGeometry(0.24, 7, 5), M({ pos: [x, 0.04, z], scale: [1, 0.85, 1] }), c);
  put(bag, 'metal', cyl(0.02, 0.02, 0.3, 5), M({ pos: [x, 0.3, z] }), COL.steel);
}

function gangway(bag, ax, az, ay, bx, bz, by, R, W = 1.1, key = 'metal', col) {
  // aluminium gangway with two rails from deck (a) down to pontoon (b).
  // W wide: the ferry's dropped bow ramp is the same thing at 3.2 m.
  const dx = bx - ax, dz = bz - az;
  const th = Math.atan2(dx, dz);
  const L = Math.hypot(dx, dz, ay - by);
  const c = col || COL.alu.clone().multiplyScalar(0.92 + R() * 0.1);
  const hW = W / 2 - 0.05;
  put(bag, key, box(W, 0.07, L), M({
    pos: [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2],
    rot: [Math.atan2(ay - by, Math.hypot(dx, dz)), th, 0],
  }), c);
  const hl = Math.hypot(dx, dz);
  const ny = -dz / hl, nz = dx / hl;
  for (const sgn of [-1, 1]) for (const t of [0.15, 0.85]) {
    const px = lerp(ax, bx, t), pz = lerp(az, bz, t), py = lerp(ay, by, t);
    put(bag, 'metal', cyl(0.024, 0.024, 0.95, 6), M({ pos: [px + ny * hW * sgn, py + 0.48, pz + nz * hW * sgn] }), COL.steel);
  }
  for (const sgn of [-1, 1])
    beam(bag, 'metal', [ax + ny * hW * sgn, ay + 0.92, az + nz * hW * sgn],
      [bx + ny * hW * sgn, by + 0.92, bz + nz * hW * sgn], 0.05, 0.05, COL.steel, true);
}

// ------------------------------------------------------- private jetties ----
// Narrow wooden decks on poles; 0.22-0.28 m planks laid every ~0.36 m;
// per-jetty width 1.2-2 m, height, plank colour and pile spacing vary;
// some slab concrete ones as on the west shore aerial. lines.json traces
// jetties from the ROAD: their dry tail stands on the dune and is cut
// before the deck is built — boards do not climb dunes (s2/s3 "planks
// parked on sand" heads).
function buildPrivateJetty(bag, pathIn, R, height) {
  const yD = 0.42 + R() * 0.3;
  let path = height ? densify(pathIn, 1) : pathIn;
  if (height) {
    // trim only where the sand climbs ABOVE the deck cap (yD + 0.5): the old
    // cut at yD + 0.15 ate the land head down to the waterline and CREATED the
    // detached decks of s1/s3/s5. The tail lies ON the sand, as in the aerials.
    const lim = yD + 0.62;
    const p = path.slice();
    const dry = (q) => height(q[0], q[1]) > lim;
    while (p.length > 2 && (dry(p[0]) || dry(p[p.length - 1]))) {
      if (dry(p[p.length - 1])) p.pop(); else p.shift();
    }
    path = p;
    const q0 = path[0], q1 = path[path.length - 1];
    if (height(q0[0], q0[1]) < 0.12 && height(q1[0], q1[1]) < 0.12) return; // a deck that reaches no shore floats free (the s4 stubs)
  }
  const S = frameOf(path);
  if (!S.segs.length || S.total < 3.5) return; // no stub decks in the water
  const concrete = R() < 0.22;
  const W = 1.2 + R() * 0.8;
  // over water the deck floats at yD; over land it lies ON the ground: the
  // seat is the LOWEST height() sample over an EIGHT-sample ±3 m/corner basin
  // with WATER SAMPLES CLAMPED TO 0 and NO yD FLOOR. The page carves its 4 m
  // mesh flat at y = 0 through the wet fringe (harbour.html) and DRAWS that
  // fringe a few cm BELOW the 1 m DEM — the ±2 m basins of rounds 7-8 could
  // not see far enough around it and still hung the s1/s3/s5 tails over the
  // drawn sand.
  const yAt = height
    ? (x, z) => {
      if (height(x, z) < 0.02) return yD; // over water: float at yD
      const m = Math.min(
        Math.max(height(x + 3, z), 0), Math.max(height(x - 3, z), 0),
        Math.max(height(x, z + 3), 0), Math.max(height(x, z - 3), 0),
        Math.max(height(x + 2, z + 2), 0), Math.max(height(x + 2, z - 2), 0),
        Math.max(height(x - 2, z + 2), 0), Math.max(height(x - 2, z - 2), 0));
      return clamp(m - 0.06, -0.02, yD + 0.5);
    }
    : () => yD;
  const half = W / 2;
  const base = R() < 0.05 ? COL.woodRed.clone().multiplyScalar(0.85) : R() < 0.55 ? COL.woodGrey : COL.woodWarm;
  const tint = 0.82 + R() * 0.36;
  const deckC = (x, y, z) => {
    const c = base.clone().multiplyScalar(tint * (0.88 + vnoise3(x * 2.1, y, z * 2.1) * 0.24));
    return weatherCol(c, c.clone().multiplyScalar(0.7), yD - 0.18, yD + 0.05, y);
  };

  if (concrete) {
    for (const sg of S.segs) {
      const cx2 = sg.x + sg.dx * sg.L, cz2 = sg.z + sg.dz * sg.L;
      beam(bag, 'concrete', [sg.x, yAt(sg.x, sg.z), sg.z], [cx2, yAt(cx2, cz2), cz2], W, 0.16,
        COL.concrete.clone().multiplyScalar(0.9 + R() * 0.2));
    }
  } else {
    const pw = 0.22 + R() * 0.06;
    for (let s = pw * 0.55; s < S.total; s += pw + 0.13) {
      const sc = Math.min(s, S.total - pw * 0.5);
      const f = at(S, sc);
      const across = W - 0.03 - R() * 0.04;
      put(bag, 'wood', box(across, 0.13, pw),
        M({ pos: [f.x, yAt(f.x, f.z) + (R() - 0.5) * 0.012, f.z], rotY: f.th + (R() - 0.5) * 0.02 }), deckC);
      if (sc !== s) break;
    }
    // stringers on a coarse (3 m) skeleton: the planks and piles carry the
    // ground-following; a 0.06 m stringer chord does not need 1 m beams
    const sp = [];
    for (let s = 0; s < S.total - 1; s += 3) { const f = at(S, s); sp.push([f.x, f.z]); }
    { const fe = at(S, S.total); sp.push([fe.x, fe.z]); }
    for (const sgn of [-1, 1])
      for (const sg of frameOf(sp).segs) {
        const ax = sg.x + sg.dz * (half - 0.05) * sgn, az = sg.z - sg.dx * (half - 0.05) * sgn;
        const bx = sg.x + sg.dx * sg.L + sg.dz * (half - 0.05) * sgn, bz = sg.z + sg.dz * sg.L - sg.dx * (half - 0.05) * sgn;
        beam(bag, 'wood', [ax, yAt(ax, az) - 0.06, az], [bx, yAt(bx, bz) - 0.06, bz],
          0.06, 0.12, base.clone().multiplyScalar(0.62 * tint));
      }
  }

  // piles, slightly tilted, cut to the waterline
  for (let s = 0.35; s < S.total; s += 1.7 + R() * 0.7) {
    const f = at(S, s);
    for (const sgn of [-1, 1]) {
      const [ex, ez] = edgeOf(f, half - 0.16, sgn);
      const gh = height ? height(ex, ez) : 0;
      const y1 = Math.min(-0.9, gh - 0.4);
      const yy = yAt(ex, ez) - 0.06;
      const h = yy - y1;
      put(bag, 'dark', cyl(0.07, 0.085, h, 7),
        M({ pos: [ex + (R() - 0.5) * 0.05, (yy + y1) / 2, ez + (R() - 0.5) * 0.05], rot: [(R() - 0.5) * 0.05, 0, (R() - 0.5) * 0.05] }),
        (x, y, z) => {
          const t = clamp((0.3 - y) / 0.6, 0, 1);
          return COL.woodGrey.clone().lerp(COL.wet, t * t).multiplyScalar(0.85 + vnoise3(x * 1.9, y * 1.4, z * 1.9) * 0.3);
        });
      // cross tie
      if (sgn > 0) {
        const [ax, az] = edgeOf(f, half - 0.16, -1);
        beam(bag, 'dark', [ax, yAt(f.x, f.z) - 0.28, az], [ex, yAt(f.x, f.z) - 0.28, ez], 0.08, 0.12, COL.dark.clone().multiplyScalar(0.8));
      }
    }
  }
  // a pole or two at the head
  const f1 = at(S, S.total - 0.5);
  mooringPole(bag, ...edgeOf(f1, half + 0.1, R() < 0.5 ? 1 : -1), yAt(f1.x, f1.z), 0.7 + R() * 0.35, 0.05,
    base.clone().multiplyScalar(0.7), R);
}

// -------------------------------------------------------------- quays ----
function polySlab(bag, key, poly, yTop, thick, colFn) {
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2); // top cap ends at y = thick, sides square
  g.translate(0, yTop - thick, 0);
  return put(bag, key, g, null, colFn);
}

// adaptive top: a quay never floats and is never buried — the top follows the
// RIM (ground 1.2 m inside the ring edge) but may NEVER stand more than
// maxLift above the traced deck height: the free rim-p75 lift made the
// customs apron a 2.1 m cake on the beach (s5) and the hotel promenade a 2 m
// pale wall over the water (s4/s6). Where the dune stands above the deck
// inside the ring, sand blows over the back corner — as the aerial itself
// shows. Skirt always reaches the lowest sample / below sea, capped at 3.2 m.
// Returns {top, thick}.
function adaptiveTop(poly, deck, wood, height, maxLift = 0.45) {
  let top = deck, thick = wood ? 0.8 : 1.3;
  if (!height) return { top, thick };
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [x, z] of poly) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const hs = [];
  for (let x = x0; x <= x1; x += 2) for (let z = z0; z <= z1; z += 2)
    if (ptInPoly(x, z, poly)) hs.push(height(x, z));
  if (!hs.length) return { top, thick };
  let cx = 0, cz = 0;
  for (const p of poly) { cx += p[0]; cz += p[1]; }
  cx /= poly.length; cz /= poly.length;
  const rim = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    for (const u of [0.2, 0.5, 0.8]) {
      const px = a[0] + (b[0] - a[0]) * u, pz = a[1] + (b[1] - a[1]) * u;
      const dx = cx - px, dz = cz - pz, dl = Math.hypot(dx, dz) || 1;
      rim.push(height(px + (dx / dl) * 1.2, pz + (dz / dl) * 1.2));
    }
  }
  rim.sort((a, b) => a - b);
  const rimHi = rim[Math.min(rim.length - 1, (rim.length * 0.75) | 0)];
  // the rim may lift the deck at most maxLift above its traced height — a
  // 2.5 m fill behind no longer raises a 1.2 m apron (the s5 cake):
  top = clamp(Math.max(deck, rimHi + 0.04), deck, deck + maxLift);
  hs.sort((a, b) => a - b);
  const bot = Math.min(top - thick, Math.min(hs[0], 0) - 0.4);
  thick = Math.min(top - bot, 3.2);
  return { top, thick };
}

// A quay hugs the yellow line and never floats in a wet strip (the director's
// standing rule). The ±1 m traced ring and the water mask disagree by a metre
// or two, so every EDGE of a solid quay is pushed along its own outward normal
// until the GROUND stands at deck level over the whole edge (target = deck −
// 0.35, not sea level: hugging to "just above 0" left the customs apron on a
// 1.5 m wall over the beach in s5); a landward edge that finds no such ground
// OUTSIDE but stands on dry fill INSIDE is pulled back onto it instead of
// fattening the slab over the beach — this is what makes the raft smaller, not
// bigger. A sea front is wet below sea level: it never moves and stays exactly
// as traced. Reach capped at 5 m, no overshoot; corners re-intersected.
function hugLand(ring, height, reach = 5, target = 0.2, isWater = null) {
  if (!height) return ring;
  const n = ring.length;
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p[0]; cz += p[1]; }
  cx /= n; cz /= n;
  const edges = ring.map((a, i) => {
    const b = ring[(i + 1) % n];
    const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez) || 1;
    let ox = ez / el, oz = -ex / el;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if ((mx - cx) * ox + (mz - cz) * oz < 0) { ox = -ox; oz = -oz; }
    const dryAt = (t) => {
      for (const u of [0.18, 0.5, 0.82])
        if (height(mx + ex * u + ox * t, mz + ez * u + oz * t) < target) return false;
      return true;
    };
    let d = 0;
    // an edge whose outward samples lie IN the water mask is the quay FRONT:
    // it stays exactly as traced. The round-7 "dry fill behind" pull-back
    // walked the customs and ferry apron fronts up the beach and left them
    // as cakes on a sand mound (s3/s5) — the mask, not the height grid,
    // decides what a water front is.
    let seafront = false;
    if (isWater)
      for (const t of [0.6, 1.4, 2.4])
        if (isWater(mx + ox * t, mz + oz * t)) { seafront = true; break; }
    if (!seafront && !dryAt(0)) {
      if (height(mx + ox * 0.3, mz + oz * 0.3) > 0.1) // beach edge, dry fill behind: pull back
        for (let t = -0.6; t >= -2.4; t -= 0.6) if (dryAt(t)) { d = t; break; }
      else for (let t = 0.6; t <= reach; t += 0.6) if (dryAt(t)) { d = t; break; } // reach out to dry ground
    }
    return { ox, oz, d, ex, ez };
  });
  return ring.map((p, i) => {
    const e0 = edges[(i - 1 + n) % n], e1 = edges[i];
    if (e0.d === 0 && e1.d === 0) return p;
    const ax = p[0] + e0.ox * e0.d, az = p[1] + e0.oz * e0.d;
    const bx = p[0] + e1.ox * e1.d, bz = p[1] + e1.oz * e1.d;
    if (e0.d === 0) return [bx, bz];
    if (e1.d === 0) return [ax, az];
    const pv = ring[(i - 1 + n) % n], nx = ring[(i + 1) % n];
    const d0x = p[0] - pv[0], d0z = p[1] - pv[1];
    const d1x = nx[0] - p[0], d1z = nx[1] - p[1];
    const den = d0x * d1z - d1x * d0z;
    let X = (ax + bx) / 2, Z = (az + bz) / 2; // parallel edges: the plain offset
    if (Math.abs(den) > 1e-6) {
      const t = ((bx - ax) * d1z - d1x * (bz - az)) / den;
      X = ax + d0x * t; Z = az + d0z * t;
      const lim = Math.max(e0.d, e1.d) * 3 + 0.5; // a hairpin corner: stay local
      if (Math.hypot(X - p[0], Z - p[1]) > lim) { X = (ax + bx) / 2; Z = (az + bz) / 2; }
    }
    return [X, Z];
  });
}

// The outline edges that face the WATER: the outward samples stand in the water
// mask AND the ground there lies near the sea plane (after hugLand a landward
// edge can be wet in the mask while the ground stands well above it — no fender
// piles belong there).
function waterEdges(poly, isWater, height) {
  let cx = 0, cz = 0;
  for (const p of poly) { cx += p[0]; cz += p[1]; }
  cx /= poly.length; cz /= poly.length;
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    let ox = mx - cx, oz = mz - cz;
    const ol = Math.hypot(ox, oz) || 1;
    ox /= ol; oz /= ol;
    let wet = true;
    if (isWater) {
      wet = false;
      for (const t of [1.0, 2.0, 3.2]) {
        const px = mx + ox * t, pz = mz + oz * t;
        if (isWater(px, pz) && (!height || height(px, pz) < 0.2)) { wet = true; break; }
      }
    }
    if (wet) out.push({ a, b, ox, oz, mx, mz, n: frameOf([a, b]) });
  }
  return out;
}

// ----------------------------------------------------- steamboat quay ----
// THE FERRY LANDING — the clearest place in the harbour (OWNER top priority).
// Trapezoid apron from QUAYS_TRUE, pale worn concrete with saw joints, flush
// into the village street, ~1.2 m above the water with a low dark edge band
// and two hung tyres at the berth — the quay photos show a PLAIN edge, no
// pile comb — steel bollards along the front, a ladder, and the furniture of
// the quay photos (lamps, signs, shelter, benches, kiosk, pallets, trolley).
// Signs stay blank.
function buildFerryQuay(bag, q, R, height, isWater) {
  const ring = q.ring;
  const { top, thick } = adaptiveTop(ring, q.deck, false, height, 0.1);
  q.top = top;
  const front = frameOf([ring[0], ring[1]]); // the north/water front
  const colFn = (x, y, z) => {
    const c = COL.pale.clone().multiplyScalar(0.87 + vnoise3(x * 1.3, y * 2 + 5, z * 1.3) * 0.14); // worn mid concrete, not paper white
    // worn saw joints on the deck: 2.4 m grid, faint
    if (y > top - 0.05) {
      const u = Math.hypot(x + 17, z) * 0.65, v = Math.hypot(x - 6, z - 6) * 0.65;
      if (Math.abs(((u % 2.4) + 2.4) % 2.4 - 0.03) < 0.045 || Math.abs(((v % 2.4) + 2.4) % 2.4 - 0.03) < 0.045) c.multiplyScalar(0.78);
      if (vnoise3(x * 0.35, 1, z * 0.35) > 0.72) c.multiplyScalar(1.04); // sun-worn patches
    } else if (y < top - 0.15)
      // the wall seen from the water is LOW DARK TIMBER over pale concrete
      // (both quay photos): a pale skirt to the waterline made the apron a
      // white table on the beach (s1/s3)
      c.copy(weatherCol(COL.pale.clone().multiplyScalar(0.5 + vnoise3(x * 2.2, 0, z * 2.2) * 0.14), COL.wet, -0.5, 0.35, y));
    else c.multiplyScalar(0.84);
    return c;
  };
  polySlab(bag, 'concrete', ring, top, thick, colFn);
  // kerb + face coping along the whole outline
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    beam(bag, 'kaj', [a[0], top + 0.03, a[1]], [b[0], top + 0.03, b[1]], 0.14, 0.08, COL.concrete.clone().multiplyScalar(0.96)); // kerb no longer brighter than the apron (the plate rim of s1)
  }

  // fendered vertical face: timber piles + hung tyres on the water edges
  const wet = waterEdges(ring, isWater, height);
  for (const e of wet) {
    // Dark weathered band below the deck line: a real BEAM — the old vertex
    // rule landed on the wall's bottom vertex only, so the face rendered as a
    // pale gradient (the s1/s3 "white table skirt").
    beam(bag, 'dark', [e.a[0] + e.ox * 0.09, top - 0.2, e.a[1] + e.oz * 0.09],
      [e.b[0] + e.ox * 0.09, top - 0.2, e.b[1] + e.oz * 0.09], 0.14, 0.3,
      COL.woodGrey.clone().multiplyScalar(0.45));
    // quay__June_2019 / _SAT_2025_april: PLAIN concrete edge — no pile comb,
    // no even tyre row; two hung tyres at the ferry berth itself.
    if (e.n.total > 20) for (const t of [0.4, 0.62]) {
      const f = at(e.n, e.n.total * t);
      tyreFender(bag, f.x + e.ox * 0.32, -0.12, f.z + e.oz * 0.32, f.th + Math.PI / 2, R);
    }
  }

  // steel mooring bollards along the front edge + the east corner
  for (let s = 4; s < front.total - 1; s += 5.2) {
    const f = at(front, s);
    bollard(bag, f.x - front.segs[0].dz * 0.7, f.z + front.segs[0].dx * 0.7, top, R);
  }
  bollard(bag, ring[1][0] - 0.9, ring[1][1] + 1.1, top, R);
  bollard(bag, ring[1][0] - 2.1, ring[1][1] + 1.3, top, R);
  // ladder on the east face
  const east = frameOf([ring[1], ring[2]]);
  {
    const f = at(east, east.total * 0.35);
    ladder(bag, f.x, f.z, east.segs[0].th, top, R);
  }

  // ---- furniture, west to east (photos quay__*) ----
  // big boulders as edge stones along the west end and front
  const rb = (x, z, r) => rockBlob(bag, x, top - 0.12, z, r, R, true);
  rb(-27.6, 0.6, 0.95); rb(-24.8, 0.4, 0.75); rb(-30.4, 2.6, 0.8); rb(-21.5, 0.9, 0.6);
  // twin-arm harbour lamps
  twinArmLamp(bag, -25.5, 4.4, top, R, 2.9);
  twinArmLamp(bag, -14.5, 7.2, top, R, 2.9);
  twinArmLamp(bag, -6.8, 9.6, top, R, 2.9);
  // benches facing the water
  bench(bag, -22.2, 5.6, 2.97, R, top);
  bench(bag, -12.8, 9.0, 2.97, R, top);
  // ferry-stop pole with blank sign at the east stop end (timetable stop -4,0)
  signPole(bag, -7.6, 4.2, top, R);
  // information-board shelter + blank two-post board behind the apron
  infoShelter(bag, -9.5, 11.4, top, 3.29, R);
  twoPostSign(bag, -18.6, 11.2, top, 3.24, R);
  // red kiosk hut behind the apron's south edge, hatch to the apron (north)
  kioskHut(bag, -24.5, 8.2, 3.26, R, top);
  // pallets + cargo trolley + a tyre pile near the east corner (2019 photo)
  palletStack(bag, -5.8, 6.8, 0.2, R, top);
  cargoTrolley(bag, -6.6, 8.2, 0.5, R, top);
  for (let k = 0; k < 3; k++)
    tyreFender(bag, -8.4 + (R() - 0.5) * 1.2, top + 0.12 + k * 0.24, 5.6 + (R() - 0.5) * 1.0, R() * 3, R);
  // a couple of crates
  crate(bag, -12.5, 12.2, 0.4, 0.6, R, top);
  flagpole(bag, -15.0, 11.6, 7, 0.2, R, C(0x3b5c9e), top);
}

// --------------------------------------------------------- shore bands ----
// A promenade band: the front line is the quay edge; the deck runs `depth`
// metres inland — whichever side of the front the real ground stands higher.
function buildBand(bag, b, R, height) {
  const front = b.front;
  const F = frameOf(front);
  const mid = at(F, F.total / 2);
  let sgn = 1;
  if (height) {
    const [ax, az] = edgeOf(mid, b.depth_inland, 1);
    const [bx, bz] = edgeOf(mid, b.depth_inland, -1);
    if (height(bx, bz) > height(ax, az)) sgn = -1;
  }
  const verts = F.segs.map((sg) => sg.s0);
  verts.push(F.total);
  const inland = front.map((p, i) => edgeOf(at(F, verts[i]), b.depth_inland, sgn));
  // hug the shore: where dry ground stands back of depth_inland (the water mask
  // leaves a wet strip between the band and the land), reach out to it by
  // ELEVATION — the mask is not trusted here, only the height grid.
  if (height) {
    for (let i = 0; i < inland.length; i++) {
      const fx = front[i][0], fz = front[i][1];
      const ix = inland[i][0], iz = inland[i][1];
      if (height(ix, iz) > 0.2) continue;
      const dx = ix - fx, dz = iz - fz;
      const dl = Math.hypot(dx, dz) || 1;
      for (let t = 1; t <= 12; t++) {
        const px = fx + dx * (1 + t / dl), pz = fz + dz * (1 + t / dl);
        if (height(px, pz) > 0.2) { inland[i] = [px, pz]; break; }
      }
    }
  }
  const ring = [...front, ...inland.reverse()];
  const wood = b.surface === 'wood';
  const { top, thick } = adaptiveTop(ring, b.deck, wood, height, 0.1);
  b.top = top;
  b.ring = ring;
  const base = wood ? COL.plank.clone().multiplyScalar(0.9) : COL.concrete;
  const colFn = wood
    ? (x, y, z) => {
        const c = base.clone().multiplyScalar(0.93 + vnoise3(x * 1.6, y * 2 + 1, z * 1.6) * 0.12);
        c.multiplyScalar(0.94 + (Math.abs((x * 0.8 - z * 0.6) % 2.2) < 1.1 ? 1 : 0.92)); // plank bands
        if (y < top - 0.15) c.multiplyScalar(0.42);
        return c;
      }
    : (x, y, z) => {
        const c = base.clone().multiplyScalar(0.93 + vnoise3(x * 1.6, y * 2, z * 1.6) * 0.12);
        if (y < top - 0.15) c.multiplyScalar(0.42);
        return c;
      };
  polySlab(bag, wood ? 'wood' : 'concrete', ring, top, thick, colFn);
  // coping along the water front + spaced mooring rings (small bollards)
  for (let i = 0; i < front.length - 1; i++)
    beam(bag, wood ? 'wood' : 'kaj', [front[i][0], top + 0.03, front[i][1]], [front[i + 1][0], top + 0.03, front[i + 1][1]],
      0.14, 0.08, base.clone().multiplyScalar(1.12));
  for (let s = 3; s < F.total - 2; s += 8.5) {
    const f = at(F, s);
    bollard(bag, f.x - f.dz * 0.55 * 1, f.z + f.dx * 0.55, top, R);
  }
  return { F, top };
}

// ------------------------------------------------------------ shore rock ----
// Rounded granite slabs half buried around the harbour basins, long axis
// along the contour, T = 0.3-0.45 x L (no pancakes), never in the sea, never
// on a deck or a jetty. Callers pass the GROUND level; the slab is sunk so
// only a rounded crown shows — no igloos.
function rockBlob(bag, x, gy, z, r, R, wet = false) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.attributes.position;
  const kx = Math.round(x * 61) | 0, kz = Math.round(z * 83) | 0;
  for (let i = 0; i < pos.count; i++) {
    // keyed jitter: duplicated shell corners carry equal rounded locals and
    // must move alike or the slab tears
    const vx = Math.round(pos.getX(i) * 8) + kx;
    const vy = Math.round(pos.getY(i) * 8);
    const vz = Math.round(pos.getZ(i) * 8) + kz;
    pos.setXYZ(i,
      pos.getX(i) * (1 + (hashN(vx, vz, 101) - 0.5) * 0.4),
      pos.getY(i) * (1 + (hashN(vy + vx, vz, 102) - 0.5) * 0.3),
      pos.getZ(i) * (1 + (hashN(vx, vy + vz, 103) - 0.5) * 0.4));
  }
  g.computeVertexNormals();
  const T = r * (0.46 + R() * 0.22); // true slab: 0.23-0.34 of the length, never a pancake
  const yaw = R() * Math.PI;
  put(bag, 'rock', g, M({ pos: [x, gy - T * 0.64, z], rotY: yaw, scale: [r, T, r * (0.7 + R() * 0.4)] }),
    (px, py, pz) => {
      const shade = 0.66 + hashN(Math.round(px), Math.round(pz), 7) * 0.3;
      const c = COL.rock.clone().multiplyScalar(shade);
      if (wet && py < 0.12) c.multiplyScalar(1 - clamp((0.12 - py) / 0.45, 0, 1) * 0.55); // wet granite foot stays dark grey
      return c;
    });
}
function hashN(x, z, k) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(k | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// --------------------------------------------------------------- ships ----
// The passenger ferry SANDHAMN (photo quay__SAT_Sandhamn_2025_april*): 38 m,
// WHITE topsides with a dark blue-grey boot top and red below, three STEPPED
// white decks (saloon / aft house + forward bridge with an open range between
// them), a raked bridge with wings, a high bow with a black bow DOOR whose
// ramp drops onto the apron, stanchion rails on the open ranges fore and aft,
// mast with radar, rounded stern. Moored BOW-FIRST at the middle of the
// steamboat quay front, stern out to the north-east.
function buildFerry(bag, R) {
  const white = COL.white, glass = COL.glass;
  const red = C(0x8d3226), black = C(0x1e2124), blue = C(0x39424b);
  const L = 38, W = 8.6, SH = 2.75, WL = -1.6, TB = 1.1;
  const stem = L * 0.462;
  // hull: narrow below the turn of the bilge, full beam above = flare
  put(bag, 'paint', box(W - 1.0, TB - WL, L * 0.84), M({ pos: [0, (TB + WL) / 2, -L * 0.05] }), red);
  put(bag, 'paint', box(W - 0.86, 0.62, L * 0.85), M({ pos: [0, 0.28, -L * 0.05] }), blue); // boot top
  put(bag, 'paint', box(W, SH - TB, L * 0.78), M({ pos: [0, (SH + TB) / 2, -L * 0.07] }), white);
  for (const s of [-1, 1]) // raked bow sides to a high stem
    beam(bag, 'paint', [s * (W / 2), (SH + TB) / 2, L * 0.3], [s * 0.8, (SH + TB) / 2 + 0.4, stem - 0.3], 0.6, SH - TB - 0.25, white);
  put(bag, 'paint', cyl(0.34, 0.34, SH + 0.6 - WL, 10), M({ pos: [0, (SH + 0.6 + WL) / 2, stem] }), white);
  put(bag, 'paint', box(W + 0.1, 0.14, L * 0.8), M({ pos: [0, SH - 0.07, -L * 0.06] }), C(0xdedfd9)); // sheer cap
  for (const s of [-1, 1]) // rounded stern: two round corners + a transom plate
    put(bag, 'paint', cyl(0.95, 0.95, SH - TB, 10), M({ pos: [s * (W / 2 - 0.95), (SH + TB) / 2, -L * 0.46 + 0.95] }), white);
  put(bag, 'paint', box(W - 1.9, SH - TB, 0.12), M({ pos: [0, (SH + TB) / 2, -L * 0.46] }), white);
  for (const s of [-1, 1]) // small deck-level windows on the hull sides, aft
    for (let z = -L * 0.4; z < -L * 0.08; z += 2.5)
      put(bag, 'dark', box(0.06, 0.42, 0.56), M({ pos: [s * (W / 2 + 0.02), 1.95, z] }), glass);
  // BOW DOOR: black recess in the stem; its ramp is built world-side by the caller
  put(bag, 'dark', box(3.3, 2.0, 0.3), M({ pos: [0, 1.05, stem - 0.45] }), black);
  // foredeck: grey plate + stanchion rails either side of the open range
  put(bag, 'paint', box(W - 0.7, 0.05, L * 0.13), M({ pos: [0, SH + 0.03, L * 0.37] }), C(0xbfc1bb));
  for (const s of [-1, 1]) {
    for (let z = L * 0.31; z < stem - 0.3; z += 1.5)
      put(bag, 'metal', cyl(0.03, 0.03, 0.9, 5), M({ pos: [s * (W / 2 - 0.18), SH + 0.45, z] }), COL.alu);
    beam(bag, 'metal', [s * (W / 2 - 0.18), SH + 0.88, L * 0.31], [s * (W / 2 - 0.18), SH + 0.88, stem - 0.2], 0.05, 0.05, COL.alu, true);
  }
  // ---- deck 1 saloon, inset from the hull; window band split by white mullions
  const h1 = 2.6, y1 = SH + h1;
  put(bag, 'paint', box(W - 1.2, h1, L * 0.6), M({ pos: [0, SH + h1 / 2, -L * 0.02] }), white);
  {
    const mx = (W - 1.2) / 2 + 0.04;
    for (const s of [-1, 1]) {
      put(bag, 'dark', box(0.07, 1.35, L * 0.6 - 1.6), M({ pos: [s * mx, SH + 1.35, -L * 0.02] }), glass);
      for (let z = -L * 0.3 + 1.2; z < L * 0.27; z += 2.4)
        put(bag, 'paint', box(0.13, 1.55, 0.17), M({ pos: [s * (mx + 0.02), SH + 1.35, z] }), white);
    }
    put(bag, 'dark', box(W - 2.2, 1.3, 0.08), M({ pos: [0, SH + 1.45, L * 0.28 + 0.08], rot: [-0.24, 0, 0] }), glass); // raked saloon front
    put(bag, 'dark', box(W - 1.9, 1.2, 0.07), M({ pos: [0, SH + 1.4, -L * 0.32 - 0.04] }), glass); // aft wall
  }
  put(bag, 'paint', box(W - 1.1, 0.08, L * 0.6 + 0.06), M({ pos: [0, y1 + 0.02, -L * 0.02] }), COL.gold); // paint stripe
  // ---- deck 2: aft house, then an OPEN range, then the bridge forward —
  // the step is what makes the ship read as three decks, not one white block
  const y2 = y1 + 0.08;
  {
    const hz = -L * 0.185, hl = L * 0.27, hw = W - 2.0, mx = hw / 2 + 0.04;
    put(bag, 'paint', box(hw, 2.35, hl), M({ pos: [0, y2 + 1.175, hz] }), white);
    for (const s of [-1, 1]) {
      put(bag, 'dark', box(0.06, 1.1, hl - 1.5), M({ pos: [s * mx, y2 + 1.25, hz] }), glass);
      for (let z = hz - hl / 2 + 1.1; z < hz + hl / 2 - 0.4; z += 2.7)
        put(bag, 'paint', box(0.12, 1.3, 0.16), M({ pos: [s * (mx + 0.02), y2 + 1.25, z] }), white);
    }
    put(bag, 'dark', box(hw - 0.6, 1.05, 0.07), M({ pos: [0, y2 + 1.25, hz - hl / 2 - 0.04] }), glass);
    put(bag, 'paint', box(hw + 0.2, 0.16, hl + 0.1), M({ pos: [0, y2 + 2.43, hz] }), white); // roof
  }
  put(bag, 'paint', box(W - 1.3, 0.05, L * 0.08), M({ pos: [0, y2 - 0.02, L * 0.03] }), C(0xbfc1bb)); // open range deck
  for (const s of [-1, 1]) {
    for (let z = -L * 0.02; z < L * 0.11; z += 1.4)
      put(bag, 'metal', cyl(0.025, 0.025, 0.9, 5), M({ pos: [s * (W / 2 - 0.75), y2 + 0.43, z] }), COL.alu);
    beam(bag, 'metal', [s * (W / 2 - 0.75), y2 + 0.86, -L * 0.02], [s * (W / 2 - 0.75), y2 + 0.86, L * 0.11], 0.045, 0.045, COL.alu, true);
  }
  // ---- bridge: overhangs the saloon front, raked face, wings either side
  const bh = 2.25, bz0 = L * 0.21, bl = L * 0.16, bw = W - 2.2;
  put(bag, 'paint', box(bw, bh, bl), M({ pos: [0, y2 + bh / 2, bz0] }), white);
  {
    const mx = bw / 2 + 0.04;
    for (const s of [-1, 1]) {
      put(bag, 'dark', box(0.06, 1.05, bl - 1.1), M({ pos: [s * mx, y2 + 1.25, bz0] }), glass);
      put(bag, 'paint', box(1.7, 0.12, 1.35), M({ pos: [s * (W / 2 - 0.35), y2 + 0.42, bz0 + bl * 0.3] }), white); // wing deck
      for (const t of [-0.55, 0.55])
        put(bag, 'metal', cyl(0.025, 0.025, 0.85, 5), M({ pos: [s * (W / 2 + 0.4), y2 + 0.9, bz0 + bl * 0.3 + t] }), COL.alu);
      beam(bag, 'metal', [s * (W / 2 + 0.4), y2 + 1.3, bz0 + bl * 0.3 - 0.6], [s * (W / 2 + 0.4), y2 + 1.3, bz0 + bl * 0.3 + 0.6], 0.045, 0.045, COL.alu, true);
    }
    put(bag, 'dark', box(bw - 0.6, 1.15, 0.08), M({ pos: [0, y2 + 1.3, bz0 + bl / 2 + 0.07], rot: [-0.3, 0, 0] }), glass); // raked bridge front
    for (const s of [-1, 1])
      put(bag, 'paint', box(0.13, 1.3, 0.14), M({ pos: [s * (bw - 0.6) * 0.28, y2 + 1.3, bz0 + bl / 2 + 0.12] }), white);
    put(bag, 'paint', box(bw + 0.2, 0.15, bl + 0.12), M({ pos: [0, y2 + bh + 0.075, bz0] }), white); // bridge roof
  }
  // ---- mast on the bridge roof: dark mast, radar bar, whips, stays
  put(bag, 'metal', cyl(0.08, 0.11, 3.5, 6), M({ pos: [0, y2 + bh + 1.83, bz0 - 0.4] }), black);
  put(bag, 'metal', box(1.9, 0.14, 0.28), M({ pos: [0, y2 + bh + 3.2, bz0 - 0.4] }), COL.white);
  put(bag, 'dark', box(0.42, 0.16, 0.2), M({ pos: [0, y2 + bh + 3.45, bz0 - 0.4] }), black);
  for (const s of [-1, 1]) {
    put(bag, 'metal', cyl(0.02, 0.022, 1.4, 4), M({ pos: [s * 0.85, y2 + bh + 0.85, bz0 - 1.2] }), COL.alu);
    beam(bag, 'metal', [s * (W / 2 - 1.0), y2 + bh, bz0 + 0.6], [0, y2 + bh + 3.3, bz0 - 0.4], 0.015, 0.015, COL.steel, true);
  }
  // ---- roof fittings aft + a plain pennant on the stern staff
  for (const s of [-1, 1])
    put(bag, 'canvas', box(1.3, 0.5, 0.95), M({ pos: [s * 1.5, 8.2, -L * 0.26] }), C(0xdedbd2));
  put(bag, 'paint', box(0.9, 0.45, 1.4), M({ pos: [0, 8.16, -L * 0.09] }), white);
  flagpole(bag, 0, -L * 0.47, 2.4, 0, R, C(0x3b5c9e), SH);
  return { L, W, stem };
}

// The second, larger white ship (about 45 m) that lay off the customs point
// in the aerial, from (-14,-138) to (21,-117): a two-masted white motor
// yacht. Only when ?ship2=1, so the ferry alone marks the landing.
function buildShip2(bag, R) {
  const white = COL.white, glass = COL.glass;
  const L = 45, W = 9;
  put(bag, 'paint', box(W, 3.6, L * 0.78), M({ pos: [0, 0.3, -L * 0.05] }), white);
  for (const s of [-1, 1])
    beam(bag, 'paint', [s * W / 2, 0.3, L * 0.34], [s * 0.4, 0.3, L * 0.48], 0.5, 3.6, white);
  put(bag, 'paint', cyl(0.3, 0.3, 3.6, 8), M({ pos: [0, 0.3, L * 0.475] }), white);
  put(bag, 'paint', box(W + 0.06, 0.6, L * 0.82), M({ pos: [0, -1.15, -L * 0.05] }), C(0x2b2e33));
  put(bag, 'paint', box(W - 1.2, 2.4, L * 0.44), M({ pos: [0, 3.3, -L * 0.12] }), white);
  put(bag, 'dark', box(W - 1.12, 0.95, L * 0.4), M({ pos: [0, 3.75, -L * 0.12] }), glass);
  put(bag, 'paint', box(W - 2.4, 2.2, L * 0.2), M({ pos: [0, 5.6, -L * 0.02] }), white);
  put(bag, 'dark', box(W - 2.32, 0.9, L * 0.16), M({ pos: [0, 6.0, -L * 0.02] }), glass);
  put(bag, 'paint', box(W - 3.2, 0.14, L * 0.6), M({ pos: [0, 6.75, -L * 0.1] }), white);
  for (const mz of [L * 0.16, -L * 0.3])
    put(bag, 'metal', cyl(0.09, 0.12, 6.5, 6), M({ pos: [0, 10, mz] }), COL.alu);
  beam(bag, 'metal', [0, 12.6, L * 0.16], [0, 12.6, -L * 0.3], 0.04, 0.04, COL.steel, true);
  put(bag, 'metal', box(2.4, 0.16, 0.3), M({ pos: [0, 12.0, L * 0.16] }), COL.alu);
  flagpole(bag, 0, 0, 2.0, 0, R, C(0xb0402e), 6.85);
  return { L, W };
}

// orange pilot boat, the PAGAD type (photos Sandhamn_customs_house__Pilot116*,
// Pilot755*). The HULL is a plan-shape solid — transom, full-bilge curve,
// fine tapered bow, 1.55 m visible freeboard — NOT a box. Black boot band,
// green bulwark band and black rub strake; inset green deck; the big full-beam
// orange wheelhouse MID-AFT with the long open green foredeck FORWARD (the
// round-6 build had the house at the bow — the Pilot 755 photo is the other
// way round); the raked A-mast from the foredeck, radar bar over the bridge,
// searchlights on the roof front, black exhaust at the house corner; the
// Pilot 755 fender line: a slack chain, a tyre CLUSTER at the bow third and
// square hung timber blocks between (no more even porthole row); timber
// fender bunch and boarding A-frame on the transom, raft canister abaft it.
function pilotBoat(bag, x, z, yaw, R) {
  const o = (f, s) => [x + Math.sin(yaw) * f + Math.cos(yaw) * s, z + Math.cos(yaw) * f - Math.sin(yaw) * s];
  const O = (f, s, y) => { const p = o(f, s); return [p[0], y, p[1]]; };
  const pose = (f, s, y, w, h, d, col, key = 'paint') => {
    const p = o(f, s);
    put(bag, key, box(w, h, d), M({ pos: [p[0], y, p[1]], rotY: yaw }), col);
  };
  const TOP = 1.55; // sheer over sea — the photos show ~1.5 m of orange side
  const hullC = COL.orange.clone().multiplyScalar(0.9 + R() * 0.16);
  const black = C(0x22262a), glass = C(0x2c3136), tyre = C(0x1f2226);
  const [cx, cz] = o(0.1, 0);
  // boat frame pre-yaw: +z = forward, +x = starboard; shape coords are
  // (starboard, -forward) so rotateX(-PI/2) lays it flat like polySlab
  const P = (f, s, k) => [s * k, -f * k];
  const hullShape = (k) => {
    const sh = new THREE.Shape();
    let p = P(-6.25, -1.62, k); sh.moveTo(p[0], p[1]);
    p = P(-6.25, 1.62, k); sh.lineTo(p[0], p[1]); // transom
    let c = P(-2.0, 1.95, k), e = P(1.0, 2.02, k); sh.quadraticCurveTo(c[0], c[1], e[0], e[1]);
    c = P(4.2, 1.78, k); e = P(6.8, 0.03, k); sh.quadraticCurveTo(c[0], c[1], e[0], e[1]); // fine bow
    c = P(4.2, -1.78, k); e = P(1.0, -2.02, k); sh.quadraticCurveTo(c[0], c[1], e[0], e[1]);
    c = P(-2.0, -1.95, k); e = P(-6.25, -1.62, k); sh.quadraticCurveTo(c[0], c[1], e[0], e[1]);
    return sh;
  };
  const hullBand = (k, y0, y1, key, col) => {
    const g = new THREE.ExtrudeGeometry(hullShape(k), { depth: y1 - y0, bevelEnabled: false, curveSegments: 5, steps: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, y0, 0);
    put(bag, key, g, M({ pos: [cx, 0, cz], rotY: yaw }), col);
  };
  hullBand(1, -1.35, TOP, 'paint', hullC); // topsides + full keel body
  hullBand(1.035, -0.34, 0.2, 'dark', black); // boot band at the waterline
  hullBand(1.008, TOP - 0.37, TOP - 0.15, 'paint', COL.green.clone().multiplyScalar(0.8)); // green bulwark band under the black strake (photo)
  hullBand(1.02, TOP - 0.17, TOP + 0.02, 'dark', black); // rub strake at the sheer
  hullBand(0.88, TOP - 0.08, TOP + 0.05, 'paint', COL.green.clone().multiplyScalar(0.85)); // inset green deck
  // Sheer (Pilot 755): the sheer rises ~0.5 m to the stem; a constant TOP read
  // as a bathtub (s5 "two stacked orange boxes"). A dark rub-rail follows the
  // sheer line with orange hull fillers under it where the band is still at TOP.
  const sheer = (f) => TOP + 0.5 * Math.pow(clamp((f - 1) / 5.8, 0, 1), 1.15);
  const hbAt = (f) => {
    const c = [[-6.25, 1.62], [-2, 1.95], [1, 2.02], [4.2, 1.78], [6.8, 0.4]];
    for (let i = 0; i < c.length - 1; i++)
      if (f <= c[i + 1][0]) return lerp(c[i][1], c[i + 1][1], clamp((f - c[i][0]) / (c[i + 1][0] - c[i][0]), 0, 1));
    return c[c.length - 1][1];
  };
  for (const s of [-1, 1]) {
    beam(bag, 'dark', O(-6.25, s * 1.62, TOP + 0.06), O(1, s * 2.02, TOP + 0.04), 0.075, 0.11, black, true);
    beam(bag, 'dark', O(1, s * 2.02, TOP + 0.04), O(4.2, s * 1.78, sheer(4.2) - 0.03), 0.075, 0.11, black, true);
    beam(bag, 'dark', O(4.2, s * 1.78, sheer(4.2) - 0.03), O(6.6, s * 0.55, sheer(6.6) - 0.03), 0.07, 0.1, black, true);
    for (const f of [2.0, 3.2, 4.4, 5.6]) {
      const h = sheer(f) - TOP;
      pose(f, s * (hbAt(f) - 0.13), (TOP + sheer(f)) / 2 - 0.02, 0.26, h, 1.35, hullC);
    }
    put(bag, 'dark', cyl(0.075, 0.075, 0.5, 6), M({ pos: O(6.5, 0, TOP + 0.3) }), black); // stem head
  }
  // Pilot 755 layout: full-beam wheelhouse MID-AFT, long open green foredeck
  // FORWARD, raked mast over the bridge front (round 6 had this mirrored).
  pose(-2.1, 0, 2.42, 3.5, 1.75, 3.9, hullC.clone().multiplyScalar(1.04));
  for (const s of [-1, 1]) pose(-2.1, s * 1.74, 2.76, 0.06, 0.64, 3.35, glass, 'dark');
  pose(-0.14, 0, 2.76, 0.06, 0.64, 3.3, glass, 'dark'); // bridge front band
  pose(-2.1, 0, 3.36, 3.7, 0.12, 4.1, hullC.clone().multiplyScalar(1.08)); // roof
  for (const s of [-1, 1]) pose(-0.05, s * 0.85, 3.62, 0.3, 0.26, 0.34, COL.white); // searchlights
  { const p = o(0.3, -1.15); // short black exhaust at the house front corner
    put(bag, 'dark', cyl(0.1, 0.13, 1.5, 8), M({ pos: [p[0], TOP + 0.75, p[1]] }), C(0x2b2f33)); }
  // raked A-mast rising from the foredeck, radar bar over the bridge
  for (const s of [-1, 1])
    beam(bag, 'paint', O(1.55, s * 1.05, TOP + 0.02), O(0.25, 0, 5.55), 0.12, 0.12, hullC, true);
  beam(bag, 'paint', O(0.25, -1.0, 4.9), O(0.25, 1.0, 4.9), 0.08, 0.08, hullC, true);
  pose(0.25, 0, 5.02, 0.18, 0.1, 1.3, COL.white); // radar scanner
  // Pilot 755: the tyres are BIG (~0.7 m) and hung LOW over the black strake
  // in a bow-third cluster, dark timber fender logs hanging VERTICAL between
  // them on a slack chain; small circles high on the hull read as portholes.
  for (const s of [-1, 1]) {
    beam(bag, 'dark', O(5.7, s * 1.2, 1.2), O(0.6, s * 2.02, 0.84), 0.05, 0.05, tyre, true);
    beam(bag, 'dark', O(0.6, s * 2.02, 0.84), O(-4.4, s * 1.9, 1.18), 0.05, 0.05, tyre, true);
    for (const [f, hb] of [[5.3, 1.18], [4.6, 1.44], [3.9, 1.66]])
      put(bag, 'dark', new THREE.TorusGeometry(0.4, 0.125, 5, 12),
        M({ pos: O(f, s * hb, 0.78), rotY: yaw + Math.PI / 2 }), tyre);
    for (const [f, hb] of [[2.7, 1.95], [1.3, 2.04], [-1.6, 2.0], [-4.55, 1.86]])
      put(bag, 'dark', box(0.22, 0.82, 0.22), M({ pos: O(f, s * hb, 0.8), rotY: yaw + (R() - 0.5) * 0.4 }), tyre);
    put(bag, 'dark', new THREE.TorusGeometry(0.34, 0.11, 5, 12),
      M({ pos: O(-5.5, s * 1.72, 0.84), rotY: yaw + Math.PI / 2 }), tyre);
  }
  // timber fender bunch hung on the transom
  for (const s of [-1, 1])
    beam(bag, 'dark', O(-5.6, s * 1.15, 0.35), O(-4.6, s * 0.5, 1.7), 0.16, 0.16,
      COL.woodGrey.clone().multiplyScalar(0.55), true);
  // boarding A-frame on the transom + the white raft canister abaft the house
  for (const s of [-1.05, 1.05])
    beam(bag, 'metal', O(-5.85, s, TOP - 0.1), O(-6.15, 0, 3.15), 0.08, 0.08, COL.alu, true);
  beam(bag, 'metal', O(-6.1, -0.7, 2.6), O(-6.1, 0.7, 2.6), 0.06, 0.06, COL.alu, true);
  { const p = o(-5.35, 0);
    put(bag, 'paint', cyl(0.22, 0.22, 0.9, 8), M({ pos: [p[0], TOP + 0.3, p[1]], rot: [0, -yaw, Math.PI / 2] }), COL.white); }
  // the open foredeck: stanchions + wire along the bulwarks (photo)
  for (const s of [-1, 1]) {
    for (const [f, hb] of [[1.7, 1.78], [3.1, 1.7], [4.5, 1.42], [5.7, 1.0]])
      put(bag, 'paint', cyl(0.024, 0.024, 0.72, 5), M({ pos: O(f, s * hb, TOP + 0.36) }), hullC);
    beam(bag, 'paint', O(1.7, s * 1.78, TOP + 0.68), O(5.7, s * 1.0, TOP + 0.68), 0.035, 0.035, hullC, true);
  }
}

// ------------------------------------------------------- quay strips ----
// Concrete quays that exist as traced lines in lines.json: the "Pir" piers.
function quayStrip(bag, path, W, yD, col, R, bollards = true, splash = true, rocks = true) {
  const S = frameOf(path);
  if (!S.segs.length) return;
  for (const sg of S.segs)
    beam(bag, 'concrete', [sg.x, yD - 0.45, sg.z], [sg.x + sg.dx * sg.L, yD - 0.45, sg.z + sg.dz * sg.L], W, 0.9, col);
  if (splash)
    for (const sgn of [-1, 1])
      for (const sg of S.segs)
        beam(bag, 'dark',
          [sg.x + sg.dz * (W / 2) * sgn, yD - 0.52, sg.z - sg.dx * (W / 2) * sgn],
          [sg.x + sg.dx * sg.L + sg.dz * (W / 2) * sgn, yD - 0.52, sg.z + sg.dz * sg.L - sg.dx * (W / 2) * sgn],
          0.34, 0.95, COL.dark.clone().multiplyScalar(0.72)); // splash face carried below the waterline
  if (bollards)
    for (let s = 3; s < S.total - 1; s += 7.5) {
      const f = at(S, s);
      const [ex, ez] = edgeOf(f, W / 2 - 0.35, Math.floor(s / 7.5) % 2 ? 1 : -1);
      bollard(bag, ex, ez, yD, R);
    }
  if (rocks)
    for (let s = 1.5; s < S.total; s += 2.3 + R() * 1.5) {
      const f = at(S, s);
      for (const sgn of [-1, 1]) {
        const [ex, ez] = edgeOf(f, W / 2 + 0.55, sgn);
        rockBlob(bag, ex, 0.05, ez, 0.45 + R() * 0.5, R, true);
      }
    }
}

// ------------------------------------------------------------ life ----
// The modest set of harbour furniture, placed on the QUAYS_TRUE bands and
// polygons where the photos show it. No fuel pump: none is clearly visible.
function buildLife(bag, TRUE, R, isWater, height) {
  const pennants = [C(0x3b5c9e), C(0xb0402e), C(0xe8e5da)];
  const pc = (arr, i) => arr[i % arr.length];
  // mooring buoys belong in water — never strand one on the beach edge (s3)
  const wetBuoy = (x, z) => {
    if (isWater && !isWater(x, z)) return;
    if (height && height(x, z) > -0.2) return;
    buoy(bag, x, z, R, C(0xb23a2c));
  };

  // ---- hotel promenade frontage: lamps, bollards, benches, lifebuoys, flags
  const hp = TRUE.bands.find((b) => b.id === 'hotel_promenade');
  if (hp) {
    const F = frameOf(hp.front), hY = hp.top || 0.9;
    for (let s = 6; s < F.total - 4; s += 12) {
      const f = at(F, s);
      lampPost(bag, f.x - f.dz * 2.4, f.z + f.dx * 2.4, hY, R, Math.atan2(-f.dz, f.dx));
    }
    for (const s of [16, 44, 72]) {
      const f = at(F, s);
      bench(bag, f.x - f.dz * 3.2, f.z + f.dx * 3.2, Math.atan2(f.dz, -f.dx), R, hY);
    }
    {
      const f = at(F, 30);
      lifebuoyStand(bag, f.x - f.dz * 2.0, f.z + f.dx * 2.0, Math.atan2(f.dz, -f.dx), R, hY);
    }
    for (let i = 0; i < 3; i++) {
      const f = at(F, 14 + i * 34);
      flagpole(bag, f.x - f.dz * 4.2, f.z + f.dx * 4.2, 7, Math.atan2(f.dx, f.dz), R, pc(pennants, i), hY);
    }
    for (let s = 5; s < F.total - 2; s += 9.5) { // mooring buoys off the edge
      const f = at(F, s);
      wetBuoy(f.x + f.dz * 4.6, f.z - f.dx * 4.6);
    }
  }
  // parasol deck furniture lives in buildParasolDeck (it owns the polygon)

  // ---- pilot pier (customs): lamps, bollards, buoys, the travel lift, flag
  {
    const pp = TRUE.polygons.find((p) => p.id === 'pilot_pier');
    const cY = pp && pp.top || 1.0;
    const edgeB = frameOf([[-51.5, -78.2], [-27, -81.4], [-0.5, -84.4], [1.5, -86.5]]);
    for (let s = 3; s < edgeB.total - 2; s += 11) {
      const f = at(edgeB, s);
      lampPost(bag, f.x + f.dz * 1.9, f.z - f.dx * 1.9, cY, R, Math.atan2(f.dz, -f.dx));
      bollard(bag, f.x + f.dz * 0.5, f.z - f.dx * 0.5, cY, R);
    }
    for (let s = 4; s < edgeB.total - 2; s += 9.5) {
      const f = at(edgeB, s);
      wetBuoy(f.x - f.dz * 4.4, f.z + f.dx * 4.4);
    }
    // low red travel lift on the hard standing, as in the customs-house photo
    const gx = -45, gz = -78.3, gy = cY; // centred on the pilot-pier strip
    for (const fx of [-1.2, 1.2])
      for (const s of [-1, 1])
        beam(bag, 'paint', [gx + fx, gy, gz + s * 1.9], [gx + fx, gy + 2.3, gz + s * 0.16], 0.09, 0.09, COL.red, true);
    for (const s of [-0.16, 0.16])
      beam(bag, 'paint', [gx - 1.2, gy + 2.3, gz + s], [gx + 1.2, gy + 2.3, gz + s], 0.1, 0.1, COL.red, true);
    put(bag, 'metal', box(0.55, 0.28, 0.65), M({ pos: [gx, gy + 2.08, gz] }), COL.iron);
    flagpole(bag, -24.5, -82.2, 7.5, 0, R, pc(pennants, 0), cY);
    // pilot boats afloat alongside the pier's north face: walk north from the
    // traced edge and take the first hull-box-wide all-water spot
    const atWater = (px, zStart) => {
      if (!isWater) return zStart - 5;
      for (let z = zStart; z > zStart - 18; z -= 0.4) {
        let ok = true;
        for (const ox of [-6.5, -3.2, 0, 3.2, 6.5]) for (const oz of [2.2, 0, -2.2])
          if (ok && !isWater(px + ox, z + oz)) ok = false;
        if (ok) return z - 1.4; // + clearance off the traced pier edge (s5 corner crowd)
      }
      return zStart - 7;
    };
    pilotBoat(bag, -19, atWater(-19, -85), 1.69, R);
    pilotBoat(bag, -34.0, atWater(-34.0, -82), 1.66, R);
  }

  // ---- east quay by the cabins: a few bollards, two lamps
  {
    const eq = TRUE.polygons.find((p) => p.id === 'east_quay');
    if (eq) {
      const y = eq.top || 1.2;
      for (const [x, z] of [[244, 52], [249, 47], [252, 58], [256, 52]]) bollard(bag, x, z, y, R);
      lampPost(bag, 250, 54, y, R, 1.2);
    }
  }
}

// restaurant deck with tables + parasols on the pier head (parasol_deck
// polygon, tables kept strictly inside it)
function buildParasolDeck(bag, deck, R) {
  const dY = deck.top || 1.0;
  let n = 0;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) {
    const x = 169.5 + i * 3.4, z = 10.5 + j * 4.0;
    if (!ptInPoly(x, z, deck.ring)) continue;
    n++;
    put(bag, 'wood', box(0.92, 0.06, 0.92), M({ pos: [x, dY + 0.75, z] }), COL.plank);
    put(bag, 'metal', box(0.09, 0.72, 0.09), M({ pos: [x, dY + 0.4, z] }), COL.steel);
    for (const s2 of [-1, 1])
      put(bag, 'wood', box(0.85, 0.06, 0.3), M({ pos: [x, dY + 0.45, z + s2 * 0.72] }), COL.woodWarm);
    put(bag, 'metal', cyl(0.03, 0.035, 2.2, 6), M({ pos: [x + 0.5, dY + 1.1, z] }), COL.alu);
    put(bag, 'canvas', new THREE.ConeGeometry(1.35, 0.34, 8), M({ pos: [x + 0.5, dY + 2.25, z] }),
      C(n % 3 ? 0xd8d2c4 : 0xcfc9bb)); // the aerial deck is cream parasols, no red (s2/s4)
  }
  for (const [cx, cz] of [[184, 28], [172, 22]])
    for (let k = 0; k < 3; k++) {
      const x = cx + (R() - 0.5) * 1.4, z = cz + (R() - 0.5) * 1.4;
      if (ptInPoly(x, z, deck.ring)) crate(bag, x, z, R() * Math.PI, 0.55 + R() * 0.3, R, dY);
    }
  return n;
}

// -------------------------------------------------------------- boats ----
// models/*.glb: yacht (sloop with rig), daycruiser, openboat, rib. The bow
// end is detected from the hull geometry (narrow end), size is measured per
// type, and the per-boat colour rides in via instanceColor.
// One InstancedMesh per (variant, glb material) keeps the fleet to ~20 draws.
async function loadBoatModels() {
  const loader = new GLTFLoader();
  const files = { yacht: 'yacht.glb', daycruiser: 'daycruiser.glb', open: 'openboat.glb', rib: 'rib.glb' };
  const out = {};
  await Promise.all(Object.entries(files).map(async ([type, f]) => {
    const url = new URL(`../models/${f}`, import.meta.url).href;
    // TASK_SPEED: index.html may already have the fleet in flight; a failed
    // prefetch rejects here exactly like a failed loadAsync did (the harbour
    // catch in structures.js keeps its old behaviour).
    const pre = window.__dl ? window.__dl[url] : undefined;
    let gltf;
    if (pre !== undefined) {
      const b = await pre;
      if (!b) throw new Error(`${url}: prefetch failed`);
      gltf = await loader.parseAsync(b, '');
    } else gltf = await loader.loadAsync(url);
    const root = gltf.scene;
    const byMat = new Map(), mats = {};
    const hull = [];
    const simp = new SimplifyModifier();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const key = (o.material && o.material.name) || 'm';
      if (/sail/i.test(key)) return; // yacht.glb draws a big flat set-sail TRIANGLE
      // (y_sail) from masthead to bow — the aerial shows bare masts and the task
      // says furled sails, so the sail parts never load.
      if (!mats[key]) {
        const mm = o.material.clone();
        mm.flatShading = false;
        if (mm.map && mm.map.colorSpace !== THREE.SRGBColorSpace) mm.map.colorSpace = THREE.SRGBColorSpace;
        // glb base colours ride into every instance: rib_hull is ~0.04 BLACK
        // and instanceColor only MULTIPLIES, so a white instance colour on a
        // black base ate the hull (the s6 toy-RIB fleet). Reset near-black
        // hull/house/deck materials to white so the per-boat colour rules;
        // inflatable tubes become mid grey.
        const lum = mm.color.r + mm.color.g + mm.color.b;
        if (lum < 0.9) {
          if (/hull|house|deck/i.test(key)) mm.color.setHex(0xd8dad6);
          else if (/tube|collar/i.test(key)) mm.color.setHex(0x5b6066);
        }
        mats[key] = mm;
      }
      let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
      if (g.index) g = g.toNonIndexed();
      for (const a of Object.keys(g.attributes))
        if (!['position', 'normal', 'color'].includes(a)) g.deleteAttribute(a);
      const ca = g.attributes.color;
      if (ca) { // any source format -> plain vec3 float, mergeable. The glb meshes
        // carry dark VERTEX colours (rib_collar's COLOR_0 is near-black) and
        // three MULTIPLIES material x instanceColor x vertexColor, so the
        // round-8 base-colour reset never reached the black RIB of s6 or the
        // dark hulls of s4: repaint any dark colour block white.
        const n = ca.count, arr = new Float32Array(n * 3);
        let lum = 0;
        for (let i = 0; i < n; i++) {
          const r = ca.getX(i), cg = ca.getY(i), cb = ca.getZ(i);
          arr[i * 3] = r; arr[i * 3 + 1] = cg; arr[i * 3 + 2] = cb; lum += r + cg + cb;
        }
        if (lum < n * 1.86) paint(g, 0xffffff);
        else g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      } else paint(g, 0xffffff);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!byMat.has(key)) byMat.set(key, []);
      byMat.get(key).push(g);
      if (/hull/i.test(o.name || '')) hull.push(g);
    });
    const parts = {};
    for (const [k, list] of byMat) {
      let g = list.length === 1 ? list[0] : mergeGeometries(list, false);
      // ~230 hull instances: glb parts run 400-4800 tris each (yacht alone
      // 6626) and the doubled big-pier fleet must stay under the 1.2 M scene
      // budget. SLOOPS and DAYCRUISERS are the close-up hulls (the s4 melt:
      // the 45 % daycruiser cut turned cabins and cushions into beige
      // pillows): yacht keeps ~70 %, daycruiser ~65 %, small craft 55 %
      const ntri = g.attributes.position.count / 3;
      const cut = type === 'yacht' ? 0.3 : type === 'daycruiser' ? 0.35 : 0.45;
      if (ntri > 800) {
        try { g = await simp.modify(g, Math.floor(ntri * cut)); } catch (e) { /* keep full res */ }
      }
      parts[k] = g;
    }

    // measure and orient on the hull mesh(es)
    const hg = hull.length ? (hull.length === 1 ? hull[0] : mergeGeometries(hull, false)) : Object.values(parts)[0];
    hg.computeBoundingBox();
    const bb = hg.boundingBox;
    const len = bb.max.z - bb.min.z, wid = bb.max.x - bb.min.x;
    let bowZ = 1;
    {
      const p = hg.attributes.position, e = Math.max(len * 0.06, 0.1);
      let eF = 0, eA = 0;
      for (let i = 0; i < p.count; i++) {
        const z = p.getZ(i), ax = Math.abs(p.getX(i));
        if (z > bb.max.z - e) eF = Math.max(eF, ax);
        if (z < bb.min.z + e) eA = Math.max(eA, ax);
      }
      if (eA < eF - 0.05) bowZ = -1; // narrower transom end = stern
    }
    if (bowZ < 0) for (const k in parts) parts[k].rotateY(Math.PI);
    out[type] = {
      parts, mats, len, wid,
      tintKeys: Object.keys(parts).filter((k) => /hull|house/i.test(k)),
    };
  }));
  return out;
}

// Six instanced boat variants built from the four glb models (director:
// "about 130 boats in all by instancing 5-6 variants"). The two big-motor
// looks share the daycruiser body at different length/beam/colour.
const VARIANTS = [
  { key: 'sloop', model: 'yacht', L: [10.5, 13.5], beam: 0.31, kind: 'sail' },
  { key: 'coastercruiser', model: 'daycruiser', L: [8.5, 11.0], beam: 0.34, kind: 'motor' },
  { key: 'motoryacht', model: 'daycruiser', L: [11.0, 14.0], beam: 0.375, kind: 'motor' },
  { key: 'daybreaker', model: 'daycruiser', L: [5.2, 7.0], beam: 0.345, kind: 'motor' },
  { key: 'openboat', model: 'open', L: [4.0, 5.8], beam: 0.34, kind: 'motor' },
  { key: 'rib', model: 'rib', L: [3.4, 5.0], beam: 0.33, kind: 'motor' },
];
// the marina_hotel aerial is an all-white fleet: red is kept to about one
// hull in twenty and muted (the s2/s6 toy-shop field was one saturated red
// in nine)
const HULLS = ['#e9eae6', '#e6e8e6', '#dfe2e3', '#d3d8da', '#c8ccd0', '#e4e1d6', '#b9c3cb', '#ccd3ce'];
const hullPick = (R) => (R() < 0.05 ? '#a87465' : HULLS[(R() * HULLS.length) | 0]);

function classifyBoat(b, i) {
  const lr = b.width / b.length;
  if (lr < 0.30) return 'openboat';                  // rowing eka, dinghy, canoe
  if (lr >= 0.415 && b.length <= 9.8) return 'sloop'; // sailing yacht (beam + mast band)
  if (b.length <= 5.6) return 'openboat';
  if (b.length <= 7.6 && lr >= 0.36 && hashN(i, 3, 77) < 0.5) return 'rib';
  return b.length > 7 ? 'coastercruiser' : 'daybreaker';
}
const VINDEX = Object.fromEntries(VARIANTS.map((v, i) => [v.key, i]));

// one InstancedMesh per (variant, glb material); the placement list decides
// the pose, colour and true length of every hull
function instanceBoats(models, list) {
  const Y = new THREE.Vector3(0, 1, 0);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
  const white = C(0xffffff), col = new THREE.Color();
  const meshes = [], counts = {};
  for (let vi = 0; vi < VARIANTS.length; vi++) {
    const items = list.filter((b) => b.v === vi);
    counts[VARIANTS[vi].key] = items.length;
    if (!items.length) continue;
    const m = models[VARIANTS[vi].model];
    for (const key of Object.keys(m.parts)) {
      const im = new THREE.InstancedMesh(m.parts[key], m.mats[key], items.length);
      const tint = m.tintKeys.includes(key);
      items.forEach((b, i) => {
        const sz = b.len / m.len;
        const sx = Math.max(b.wid / m.wid, 0.62);
        q.setFromAxisAngle(Y, Math.PI / 2 - b.h); // bow +Z onto (cos h, sin h) in (x,z)
        pv.set(b.x, b.y ?? 0.02, b.z);
        sv.set(sx, sz, sz);
        im.setMatrixAt(i, mtx.compose(pv, q, sv));
        im.setColorAt(i, tint ? col.set(b.color || '#e6e7e4') : white);
      });
      im.castShadow = true;
      im.receiveShadow = true;
      meshes.push(im);
    }
  }
  return { meshes, counts };
}

// Marina fleet per the director: piers x 68 / x 99 — small motor boats close
// together on BOTH sides between Y-booms, every 3.4 m; piers x 140 / 188 /
// 229 — larger motor yachts and sailing yachts STERN-TO every 6-8 m with a
// few alongside. Booms go up at every berth boundary. Returns the placement
// list and adds the booms to the bag.
function generateMarinaBoats(bag, pontoons, R) {
  const list = [];
  let n = 0;
  for (const { P, kind } of pontoons) {
    if (!kind || kind === 'none') continue;
    const { S, half } = P;
    if (kind === 'small') {
      for (const sgn of [-1, 1]) {
        let s = 2.2, k = 0, lastB = 1.0;
        while (s < S.total - 2.0) {
          const pitch = 3.4 + (R() - 0.5) * 0.5;
          if (R() > 0.08) {
            const roll = R();
            const v = roll < 0.52 ? 4 : roll < 0.93 ? 3 : 5; // open boats, day
            const vr = VARIANTS[v];                          // cruisers and RIBs
            const len = vr.L[0] + R() * (vr.L[1] - vr.L[0]);
            const wid = len * vr.beam;
            const f = at(S, s);
            // as in AERIAL_SHORE__marina_hotel: hulls ACROSS the pontoon, both
            // sides, 3.4 m apart, alternately bow-in and stern-in, and a Y-boom
            // in every gap (the old code laid them ALONG the deck: a knot of
            // interpenetrating hulls in the s6 render)
            const [cx, cz] = edgeOf(f, half + len / 2 + 0.3, sgn);
            const th = Math.atan2(f.dz, f.dx) + sgn * Math.PI / 2;
            list.push({ v, x: cx, z: cz, h: th + (k % 2 ? Math.PI : 0), len, wid, color: hullPick(R) });
            n++; k++;
            yBoom(bag, S, (lastB + s) / 2, sgn, half, R);
            lastB = s;
          }
          s += pitch;
        }
        yBoom(bag, S, Math.min(lastB + 1.5, S.total - 0.5), sgn, half, R);
      }
    } else if (kind === 'big') {
      const along = { 1: R() >= 0.55, '-1': R() >= 0.55 };
      // the aerial shows a few yachts ALONGSIDE at the outer head; they own the
      // last 16 m of their side and the crossing berths must stop short of them
      // EVERY side runs its own chain of berths from 8 m after the land end to
      // the tip every 6-8 m (23:05/23:50): the old side-to-side alternation put
      // one boat every 13-16 m per side — the sparse x 140 in s2, third time.
      for (const sgn of [-1, 1]) {
        let s = 8, lastB = 1.5;
        const lim = S.total - (along[sgn] ? 16.5 : 3);
        while (s < lim) {
          if (R() > 0.06) {
            const roll = R();
            const v = roll < 0.45 ? 0 : roll < 0.75 ? 1 : 2;
            const vr = VARIANTS[v];
            const len = vr.L[0] + R() * (vr.L[1] - vr.L[0]);
            const wid = len * vr.beam;
            const f = at(S, s);
            const ox = f.dz * sgn, oz = -f.dx * sgn;
            const d = half + len / 2 + 0.5;
            list.push({ v, x: f.x + ox * d, z: f.z + oz * d, h: Math.atan2(oz, ox), len, wid, color: hullPick(R) });
            n++;
            yBoom(bag, S, (lastB + s) / 2, sgn, half, R);
            lastB = s;
          }
          s += 6 + R() * 2;
        }
        yBoom(bag, S, Math.min(lastB + 1.5, S.total - 0.5), sgn, half, R);
      }
      // the alongside yachts themselves, centred len/2 + 0.6 in from the outer tip
      for (const sg of [-1, 1]) {
        if (!along[sg]) continue;
        const vr = VARIANTS[1];
        const len = vr.L[0] + R() * 1.5, wid = len * vr.beam;
        const f = at(S, S.total - len / 2 - 0.6);
        const [cx, cz] = edgeOf(f, half + wid / 2 + 0.2, sg);
        list.push({ v: 1, x: cx, z: cz, h: Math.atan2(f.dz, f.dx), len, wid, color: hullPick(R) });
        n++;
      }
    }
  }
  return { list, n };
}

// a vessel built into its own bag, merged, and posed as a Group in the scene
function shipGroup(buildFn, R, mats, pos, yaw) {
  const b = new Bag();
  buildFn(b, R);
  const g = new THREE.Group();
  const parts = b.merge();
  for (const key of Object.keys(parts)) {
    const mesh = new THREE.Mesh(parts[key], mats[key] || mats.dark);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
  }
  g.position.set(pos[0], pos[1], pos[2]);
  g.rotation.y = yaw;
  return g;
}

// ------------------------------------------------------------- shore ----
// Half-buried rounded granite slabs in the coastal band of the harbour,
// rejected off decks, jetties and the sea, spaced, chunky (never pancakes).
function buildShore(bag, height, isWater, blocks, R) {
  const X0 = -352, X1 = 432, Z0 = -242, Z1 = 282, CELL = 2;
  const gw = Math.round((X1 - X0) / CELL), gh = Math.round((Z1 - Z0) / CELL);
  const sea = new Uint8Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++)
    sea[j * gw + i] = isWater(X0 + i * CELL, Z0 + j * CELL) ? 1 : 0;
  const d = new Float32Array(gw * gh).fill(1e9);
  for (let k = 0; k < d.length; k++) if (sea[k]) d[k] = 0;
  const SQ = Math.SQRT2;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const k = j * gw + i;
    let v = d[k];
    if (i > 0) v = Math.min(v, d[k - 1] + 1);
    if (j > 0) {
      v = Math.min(v, d[k - gw] + 1);
      if (i > 0) v = Math.min(v, d[k - gw - 1] + SQ);
      if (i < gw - 1) v = Math.min(v, d[k - gw + 1] + SQ);
    }
    d[k] = v;
  }
  for (let j = gh - 1; j >= 0; j--) for (let i = gw - 1; i >= 0; i--) {
    const k = j * gw + i;
    let v = d[k];
    if (i < gw - 1) v = Math.min(v, d[k + 1] + 1);
    if (j < gh - 1) {
      v = Math.min(v, d[k + gw] + 1);
      if (i < gw - 1) v = Math.min(v, d[k + gw + 1] + SQ);
      if (i > 0) v = Math.min(v, d[k + gw - 1] + SQ);
    }
    d[k] = v;
  }
  const distAt = (x, z) => {
    const fx = clamp((x - X0) / CELL, 0, gw - 1.001), fz = clamp((z - Z0) / CELL, 0, gh - 1.001);
    const i = fx | 0, j = fz | 0, u = fx - i, w = fz - j;
    return ((d[j * gw + i] * (1 - u) + d[j * gw + i + 1] * u) * (1 - w) +
      (d[(j + 1) * gw + i] * (1 - u) + d[(j + 1) * gw + i + 1] * u) * w) * CELL;
  };
  const blocked = (x, z) => {
    for (const poly of blocks.polys) if (ptInPoly(x, z, poly)) return true;
    for (const seg of blocks.segs) if (distSegSq(x, z, seg[0], seg[1], seg[2], seg[3]) < seg[4]) return true;
    return false;
  };
  const buckets = new Map();
  let count = 0;
  for (let gi = 0; gi * 2.6 < X1 - X0 - 4; gi++) {
    for (let gj = 0; gj * 2.6 < Z1 - Z0 - 4; gj++) {
      const x = X0 + 2 + gi * 2.6 + (hashN(gi, gj, 92) - 0.5) * 2.1;
      const z = Z0 + 2 + gj * 2.6 + (hashN(gi, gj, 93) - 0.5) * 2.1;
      const dd = distAt(x, z);
      if (dd < 0.25 || dd > 4.4) continue; // the wet foot of the shore, a little wider
      const h = height(x, z);
      if (h < 0.12 || h > 1.8) continue;
      if (blocked(x, z)) continue;
      const gx = (height(x + 1.5, z) - height(x - 1.5, z)) / 3;
      const gz = (height(x, z + 1.5) - height(x, z - 1.5)) / 3;
      const slope = Math.hypot(gx, gz);
      const flat = slope < 0.13;
      if (flat && dd > 2.2) continue;
      const pr = hashN(gi, gj, 94);
      if (pr > (flat ? 0.5 : 0.7)) continue; // denser rock foot (50 slabs left the shore a bare cliff, s1-s6)
      const L = 2.2 + hashN(gi, gj, 95) * 2.6;
      const r = L / 2;
      // rim may not hang into the sea or over a deck
      let ok = true, wetRim = 0; // one rim sample may stand in water: half-buried
      for (let k = 0; k < 6 && ok; k++) { // slabs must be able to LINE the shore
        const t = k * 1.0472 + hashN(gi, gj, 96) * 3;
        const px = x + Math.cos(t) * r * 0.85, pz = z + Math.sin(t) * r * 0.85;
        if (isWater(px, pz) || height(px, pz) < 0.06) { if (++wetRim > 1) ok = false; continue; }
        if (blocked(px, pz)) ok = false;
      }
      if (!ok) continue;
      const bi = (x / 9) | 0, bj = (z / 9) | 0;
      for (let di = -1; di <= 1 && ok; di++) for (let dj = -1; dj <= 1 && ok; dj++) {
        const list = buckets.get(`${bi + di}:${bj + dj}`);
        if (!list) continue;
        for (const p of list)
          if (Math.hypot(p.x - x, p.z - z) < (p.r + r) * 0.9 + 0.5) { ok = false; break; }
      }
      if (!ok) continue;
      rockBlob(bag, x, h, z, r, R, dd < 2.8);
      let list = buckets.get(`${bi}:${bj}`);
      if (!list) buckets.set(`${bi}:${bj}`, list = []);
      list.push({ x, z, r });
      if (++count > 1500) return count;
    }
  }
  return count;
}

// -------------------------------------------------------- createHarbour ----
export async function createHarbour({ height, isWater, area, ship2 = false, ferry = false } = {}) {
  const t0 = performance.now();
  const A = area || { x0: -480, z0: -420, x1: 480, z1: 340 };
  // TASK_SPEED round 2: the three data files may already be in flight
  // (window.__dl); a failed prefetch rejects exactly like a failed fetch did
  // (the harbour catch in structures.js keeps its old behaviour).
  const dataJSON = (rel) => {
    const url = new URL(rel, import.meta.url).href;
    const dl = window.__dl;
    const pre = dl ? dl[url] : undefined;
    if (pre !== undefined) return pre.then((b) => {
      if (!b) throw new Error(`${url}: prefetch failed`);
      return JSON.parse(new TextDecoder().decode(b));
    });
    return fetch(url).then((r) => r.json());
  };
  const [lines, boats, TRUE] = await Promise.all([
    dataJSON('../assets/lines.json'),
    dataJSON('../assets/boats.json'),
    dataJSON('../assets/QUAYS_TRUE.json'),
  ]);
  const models = await loadBoatModels();
  await globalThis.__yield?.();   // TASK_SPEED: fleet parsed; yield before the quay build
  const R = rng(0x5ad1c);
  const bag = new Bag();
  const inA = (x, z) => x >= A.x0 - 10 && x <= A.x1 + 10 && z >= A.z0 - 10 && z <= A.z1 + 10;

  const pts2 = (f) => f.pts.map((p) => [p[0], p[2]]);
  const lenOf = (p) => frameOf(p).total;
  const BASIN = { x0: 35, x1: 260, z0: -72, z1: 45 };

  const blocks = { polys: [], segs: [] };
  const quayTops = []; // {ring, top} — gangway targets and boat seats
  const addBlockLine = (path, w) => {
    const rr = (w / 2 + 1.4) ** 2;
    for (let i = 0; i < path.length - 1; i++) blocks.segs.push([path[i][0], path[i][1], path[i + 1][0], path[i + 1][1], rr]);
  };
  const addQuayRing = (ring, top) => {
    blocks.polys.push(ring);
    quayTops.push({ ring, top });
    addBlockLine([...ring, ring[0]], 0.5);
  };

  // ---- the ONLY quays, slabs and decks in the scene: QUAYS_TRUE polygons.
  // Everything else is a pontoon, band or jetty from the data lines.
  const buildQuayPoly = (p) => {
    const wood = p.surface === 'wood';
    if (!wood) p.ring = hugLand(p.ring, height, 3.5, (p.deck || 1.2) - 0.35, isWater); // solid quay: hug at DECK level; sea fronts stay traced
    const { top, thick } = adaptiveTop(p.ring, p.deck, wood, height, 0.1);
    p.top = top;
    const base = wood ? COL.plank.clone().multiplyScalar(0.9) : COL.concrete.clone().multiplyScalar(0.86); // worn dark slab top (the s5 cake was lighter than its own shadow)
    const colFn = (x, y, z) => {
      const c = base.clone().multiplyScalar(0.93 + vnoise3(x * 1.7, y * 2 + 3, z * 1.7) * 0.12);
      if (wood) c.multiplyScalar(0.94 + (Math.abs((x * 0.9 + z * 0.4) % 2.4) < 1.2 ? 1 : 0.93)); // plank bands
      else if (y < top - 0.12) // vertical face: stone under the deck, not a pale wall
        c.multiplyScalar(0.62 - clamp((top - 0.1 - y) / 1.6, 0, 1) * 0.18);
      return c;
    };
    polySlab(bag, wood ? 'wood' : 'concrete', p.ring, top, thick, colFn);
    for (let i = 0; i < p.ring.length; i++) {
      const a = p.ring[i], b = p.ring[(i + 1) % p.ring.length];
      beam(bag, wood ? 'wood' : 'kaj', [a[0], top + 0.03, a[1]], [b[0], top + 0.03, b[1]],
        0.14, 0.08, base.clone().multiplyScalar(1.1));
    }
    quayFace(bag, p.ring, isWater, height, top, R, p.id === 'pilot_pier'); // dark fascia band + timber fender piles only on pier-type edges; self-standing small slabs show a plain edge (customs aerial)
    addQuayRing(p.ring, top);
  };
  const quayById = {};
  let quayN = 0;
  for (const p of TRUE.polygons) {
    if (++quayN % 3 === 0) await globalThis.__yield?.();   // TASK_SPEED: yield inside the quay build
    quayById[p.id] = p;
    if (p.id === 'steamboat_quay') {
      buildFerryQuay(bag, p, R, height, isWater);
      addQuayRing(p.ring, p.top);
    } else buildQuayPoly(p);
  }
  for (const b of TRUE.bands) {
    buildBand(bag, b, R, height);
    addQuayRing(b.ring, b.top);
  }

  // ---- wide-pier anchors: the lines.json jetty that BEGINS or ENDS nearest
  // each point gets that deck width and the boats the aerial shows on it. Many
  // jetties start at the same shore point — the LONGEST is the pier, the short
  // ones are shore links — and some lines are traced from the OUTER end, so the
  // path is turned round to start at the anchor (that is where the land head,
  // the gangway and the berth numbering all hang from).
  const wideKind = (x, z) =>
    (Math.abs(x - 47) < 6 || Math.abs(x - 68) < 7 || Math.abs(x - 99) < 7) ? 'small'
      : (Math.abs(x - 140) < 7 || Math.abs(x - 188) < 7 || Math.abs(x - 229) < 7) ? 'big' : 'none';
  const endsOf = lines.jetties.map((j) => {
    const p = j.pts;
    return { a: [p[0][0], p[0][2]], b: [p[p.length - 1][0], p[p.length - 1][2]], L: lenOf(pts2(j)) };
  });
  // OWNER 23:50 puts the x≈47 pier on the fleet list, but assets/ is read-only
  // and QUAYS_TRUE has no anchor for it: the lines.json jetty whose head sits at
  // (40.7, 22.0) runs north like x 68/99, and the left edge of
  // AERIAL_SHORE__marina_hotel shows the small dense fleet on it — anchor, 2.4 m.
  TRUE.wide_piers.items.push([[43, 21], 2.4]);
  const anchorJetty = new Map();
  for (const [a, w] of TRUE.wide_piers.items) {
    if (!inA(a[0], a[1])) continue;
    let bi = -1, best = 0, bflip = false;
    lines.jetties.forEach((j, id) => {
      if (anchorJetty.has(id)) return;
      const e = endsOf[id];
      const da = Math.hypot(e.a[0] - a[0], e.a[1] - a[1]);
      const db = Math.hypot(e.b[0] - a[0], e.b[1] - a[1]);
      const d = Math.min(da, db);
      if (d > 10) return;
      const score = e.L - d * 2; // longest line wins, ties go to the nearer head
      if (score > best) { best = score; bi = id; bflip = db < da; }
    });
    if (bi >= 0) anchorJetty.set(bi, { w, kind: wideKind(a[0], a[1]), flip: bflip });
  }

  // ---- jetties: marina pontoons (wide ones carry the fleet) or private
  const pontoons = [];
  let nPrivate = 0, nPont = 0;
  const inQuay = (x, z) => blocks.polys.some((poly) => ptInPoly(x, z, poly));
  lines.jetties.forEach((j, id) => {
    const wide = anchorJetty.get(id);
    const path = wide && wide.flip ? pts2(j).reverse() : pts2(j);
    if (path.every((p) => !inA(p[0], p[1]))) return;
    const mid = path[path.length >> 1];
    if (inQuay(mid[0], mid[1])) return; // absorbed by its quay polygon
    let nin = 0;
    for (const p of path) if (inQuay(p[0], p[1])) nin++;
    if (nin * 3 > path.length) return; // lies mostly UNDER a deck: not a second deck (the s4 edge mess)
    const L = lenOf(path);
    const ends = Math.hypot(path[path.length - 1][0] - path[0][0], path[path.length - 1][1] - path[0][1]) / Math.max(L, 1e-3);
    addBlockLine(path, j.width || 2.2);
    const isPontoon = !!wide ||
      (L > 25 && ends > 0.86 && mid[0] > BASIN.x0 && mid[0] < BASIN.x1 && mid[1] > BASIN.z0 && mid[1] < BASIN.z1);
    if (isPontoon) {
      const wpath = trimLandHead(path, height); // a floating deck must end at
      const P = buildPontoon(bag, wpath, R, wide ? wide.w : undefined); // the shoreline
      if (P) { pontoons.push({ P, start: wpath[0], kind: wide ? wide.kind : 'none' }); nPont++; }
    } else {
      buildPrivateJetty(bag, path, R, height);
      nPrivate++;
    }
  });
  lines.piers.forEach((p) => {
    const path = pts2(p);
    if (path.every((q) => !inA(q[0], q[1]))) return;
    if (inQuay(path[0][0], path[0][1])) return;
    quayStrip(bag, path, 2.6, 0.6, COL.concrete.clone().multiplyScalar(0.96), R, false, false, false);
    addBlockLine(path, 3);
  });

  await globalThis.__yield?.();   // TASK_SPEED: yield between harbour build steps
  // ---- gangways from land (quay/band edge) to each pontoon head
  for (const pn of pontoons) {
    if (quayTops.some(({ ring }) => ptInPoly(pn.start[0], pn.start[1], ring))) continue;
    let bd = 1e9, bp = null, bt = 1.0;
    for (const { ring, top } of quayTops) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const d = distSegSq(pn.start[0], pn.start[1], a[0], a[1], b[0], b[1]);
        if (d < bd) {
          bd = d;
          const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
          const t = clamp(((pn.start[0] - a[0]) * (b[0] - a[0]) + (pn.start[1] - a[1]) * (b[1] - a[1])) / l2, 0, 1);
          bp = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          bt = top;
        }
      }
    }
    if (bd < 8 * 8 && bp) gangway(bag, bp[0], bp[1], bt, pn.start[0], pn.start[1], pn.P.yD, R);
  }

  await globalThis.__yield?.();   // TASK_SPEED: yield between harbour build steps
  // ---- harbour life on the TRUE quays + the parasol deck tables
  buildLife(bag, TRUE, R, isWater, height);
  const deckPoly = quayById.parasol_deck;
  let nTables = 0;
  if (deckPoly && deckPoly.top) nTables = buildParasolDeck(bag, deckPoly, R);

  // booms and shore rock are bag geometry: they must be built BEFORE the merge
  const gen = generateMarinaBoats(bag, pontoons, R);
  let nShore = 0;
  if (typeof height === 'function' && typeof isWater === 'function')
    nShore = buildShore(bag, height, isWater, blocks, R);

  const group = new THREE.Group();
  group.name = 'sandhamn-harbour';
  const mats = harbourMaterials();

  // ---- the ferry BERTH (OWNER 23:50): the ship itself is a separate model, so
  // createHarbour builds no hull by default — only the berth, exported for the
  // model to stand in; the water in front of it stays clear. ferry:true shows
  // the rebuilt ship; gangway and bow ramp only exist together with the ship.
  const sq = quayById.steamboat_quay;
  const qTop = (sq && sq.top) || 1.2;
  const F0 = sq.ring[0], F1 = sq.ring[1];
  let fdx = F1[0] - F0[0], fdz = F1[1] - F0[1];
  const fl = Math.hypot(fdx, fdz); fdx /= fl; fdz /= fl;
  const nIn = [-fdz, fdx]; // land-side normal of the front
  if (height && height((F0[0] + F1[0]) / 2 + nIn[0] * 3, (F0[1] + F1[1]) / 2 + nIn[1] * 3) <
               height((F0[0] + F1[0]) / 2 - nIn[0] * 3, (F0[1] + F1[1]) / 2 - nIn[1] * 3)) { nIn[0] = -nIn[0]; nIn[1] = -nIn[1]; }
  const bowX = (F0[0] + F1[0]) / 2 - nIn[0] * 1.1, bowZc = (F0[1] + F1[1]) / 2 - nIn[1] * 1.1;
  const nX = nIn[0], nZ = nIn[1]; // bow-first berth: the bow points AT the quay
  const yawF = Math.atan2(nX, nZ);
  const back = 18.1; // stem L*0.462 = 17.6: the bow stands 0.5 m off the quay face
  const fx0 = bowX - nX * back, fz0 = bowZc - nZ * back;
  group.userData.berth = { x: fx0, z: fz0, yaw: yawF };

  // ---- boats: the data boats outside the basin, BEFORE the merge so the
  // mooring buoys land in the bag: never within 12 m of the ferry hull, never
  // on a generated berth, never buried, never free in the fairway.
  const list = gen.list;
  const hullA = [bowX, bowZc], hullB = [fx0 - nX * 18.15, fz0 - nZ * 18.15];
  await globalThis.__yield?.();   // TASK_SPEED: yield between harbour build steps
  boats.forEach((b, i) => {
    if (b.onLand || !inA(b.x, b.z)) return;
    if (segDist(b.x, b.z, hullA, hullB) < 16.2) return; // clear water for the ferry
    let nearPont = false;
    outer: for (const { P } of pontoons)
      for (const sg of P.S.segs)
        if (distSegSq(b.x, b.z, sg.x, sg.z, sg.x + sg.dx * sg.L, sg.z + sg.dz * sg.L) < 14 * 14) { nearPont = true; break outer; }
    if (nearPont) return;
    const key = classifyBoat(b, i);
    const vi = VINDEX[key] ?? 3;
    const cbh = Math.cos(b.heading), sbh = Math.sin(b.heading);
    let y = 0.02;
    if (height) {
      // a hauled-up hull stands on the HIGHEST ground under it, never half-buried (the s1 yacht)
      const g = Math.max(height(b.x, b.z),
        height(b.x + cbh * b.length * 0.45, b.z + sbh * b.length * 0.45),
        height(b.x - cbh * b.length * 0.45, b.z - sbh * b.length * 0.45));
      if (g > 0.4) y = g + 0.02; // clearly hauled boats lie ON the sand — a 0.1 stand-off reads as a gap on the page's smoothed mesh (s3)
    }
    let nearAny = false;
    for (const sgm of blocks.segs) {
      const r = Math.sqrt(sgm[4]) + 2.5;
      if (distSegSq(b.x, b.z, sgm[0], sgm[1], sgm[2], sgm[3]) < r * r) { nearAny = true; break; }
    }
    if (!nearAny && y <= 0.05 && isWater && isWater(b.x, b.z) && (!height || height(b.x, b.z) < 0.1))
      buoy(bag, b.x + cbh * (b.length * 0.5 + 0.9), b.z + sbh * (b.length * 0.5 + 0.9), R, C(0xb23a2c)); // moor it: no lone hulls in the fairway (s6)
    // a hull never stands on a quay deck: inside a quay ring a data boat stays
    // only where the mask really says water (a basin moored inside an L pier)
    for (const { ring } of quayTops)
      if (ptInPoly(b.x, b.z, ring) && !(isWater && isWater(b.x, b.z))) return;
    list.push({ v: vi, x: b.x, z: b.z, h: b.heading, len: b.length, wid: Math.max(b.width, b.length * 0.24), color: b.color || '#e6e7e4', y });
  });

  const parts = bag.merge();
  let tri = 0;
  for (const key of Object.keys(parts)) {
    const mesh = new THREE.Mesh(parts[key], mats[key] || mats.dark);
    mesh.name = 'harbour:' + key;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    tri += (parts[key].attributes.position.count / 3) | 0;
    group.add(mesh);
  }
  if (ferry) group.add(shipGroup(buildFerry, R, mats, [fx0, 0, fz0], yawF));
  // the bow door RAMP dropped onto the apron, plus a pedestrian gangway on the
  // port bow — both in world space because they end on the real quay deck
  if (ferry) {
    const gb = new Bag();
    const ct = Math.cos(yawF), st = Math.sin(yawF);
    const wpt = (lx, lz) => [fx0 + lx * ct + lz * st, fz0 - lx * st + lz * ct];
    const [rx, rz] = wpt(0, 17.0); // door sill on the centreline
    gangway(gb, rx, rz, 1.45, bowX + nIn[0] * 2.6, bowZc + nIn[1] * 2.6, qTop + 0.06, R, 3.2, 'dark', C(0x4a4d50));
    const [px, pz] = wpt(-4.1, 12.6); // port-bow deck edge
    gangway(gb, px, pz, 2.85, bowX + nIn[0] * 2.0 - fdx * 6.2, bowZc + nIn[1] * 2.0 - fdz * 6.2, qTop + 0.05, R);
    const gparts = gb.merge();
    for (const key of Object.keys(gparts)) {
      const mesh = new THREE.Mesh(gparts[key], mats[key] || mats.dark);
      mesh.castShadow = true; mesh.receiveShadow = true;
      tri += (gparts[key].attributes.position.count / 3) | 0;
      group.add(mesh);
    }
  }
  // the second ship, off the customs point, only with ?ship2=1
  if (ship2) group.add(shipGroup(buildShip2, R, mats, [1.6, 0, -130.05], 0.993));
  const boatObjs = instanceBoats(models, list);
  for (const m of boatObjs.meshes) group.add(m);


  const boatTri = boatObjs.meshes.reduce((a, im) => a + (im.geometry.index ? im.geometry.index.count : im.geometry.attributes.position.count) / 3 * im.count, 0) | 0;
  group.userData.stats = {
    pontoons: nPont, privateJetties: nPrivate, shoreSlabs: nShore, marinaBoats: gen.n, tables: nTables,
    boats: boatObjs.counts, meshes: group.children.length,
    tris: tri + boatTri, ms: (performance.now() - t0) | 0,
  };
  console.log('[harbour]', JSON.stringify(group.userData.stats));
  return group;
}
