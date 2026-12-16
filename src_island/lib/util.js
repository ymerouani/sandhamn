// Shared plumbing for every procedural model library: RNG, vertex-colour painting,
// geometry bag (merge-by-material), canvas textures, wind shader patch.
// Units: metres, +Y up, origin at ground/waterline.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------- time ----
// Single shared clock uniform. The showroom sets TIME.value each frame;
// every patched material reads it, so wind/wave animation is free to sync.
export const TIME = { value: 0 };

// ------------------------------------------------------------------ rng ----
export function rng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export function C(hex) { return new THREE.Color(hex); }

// ------------------------------------------------------------- noise 3d ----
function hash3(x, y, z) {
  const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return h - Math.floor(h);
}
function smooth(t) { return t * t * (3 - 2 * t); }
// Value noise, lattice at integer points, output 0..1.
export function vnoise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
  const c = (a, b, c2) => hash3(xi + a, yi + b, zi + c2);
  const x00 = lerp(c(0, 0, 0), c(1, 0, 0), xf);
  const x10 = lerp(c(0, 1, 0), c(1, 1, 0), xf);
  const x01 = lerp(c(0, 0, 1), c(1, 0, 1), xf);
  const x11 = lerp(c(0, 1, 1), c(1, 1, 1), xf);
  return lerp(lerp(x00, x10, yf), lerp(x01, x11, yf), zf);
}

// ------------------------------------------------------- vertex colour ----
// Paint a geometry's vertex colours. `col` is a THREE.Color or fn(x,y,z)->Color|[r,g,b]|hex.
// Multiplies into material.diffuse, so materials stay white and mergeable.
export function paint(g, col) {
  const pos = g.attributes.position;
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  const c = new THREE.Color();
  const single = typeof col !== 'function' ? C(col) : null;
  for (let i = 0; i < n; i++) {
    if (single) c.copy(single);
    else { const r = col(pos.getX(i), pos.getY(i), pos.getZ(i), i); c.set(r); }
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

// White fallback colour so every geometry carries `color` for merging.
function ensureColor(g) {
  if (!g.attributes.color) paint(g, 0xffffff);
  return g;
}
// World-space planar UV from the dominant axis; keeps texture scale uniform
// across merged boxes regardless of face orientation.
export function worldUV(g, scale = 1) {
  const pos = g.attributes.position, nor = g.attributes.normal;
  const n = pos.count;
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u, v;
    if (ny >= nx && ny >= nz) { u = pos.getX(i); v = pos.getZ(i); }
    else if (nx >= nz) { u = pos.getZ(i); v = pos.getY(i); }
    else { u = pos.getX(i); v = pos.getY(i); }
    uv[i * 2] = u / scale; uv[i * 2 + 1] = v / scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
function ensureUV(g) {
  if (!g.attributes.uv) worldUV(g, 1);
  return g;
}

// --------------------------------------------------------------- bag ----
// Collects geometries by material key; merge() yields one BufferGeometry per key.
// Every geometry is normalised non-indexed with position/normal/uv/color so
// mergeGeometries never complains.
export class Bag {
  constructor() { this.map = new Map(); }
  add(key, g, m4) {
    if (m4) g.applyMatrix4(m4);
    if (g.index) g = g.toNonIndexed();
    ensureColor(g); ensureUV(g);
    if (!this.map.has(key)) this.map.set(key, []);
    this.map.get(key).push(g);
    return g;
  }
  // paint an already-added geometry list by key (applies now)
  rePaint(key, col) { (this.map.get(key) || []).forEach(g => paint(g, col)); }
  merge() {
    const out = {};
    for (const [k, list] of this.map) out[k] = list.length === 1 ? list[0] : mergeGeometries(list, false);
    return out;
  }
}

// ---------------------------------------------------------------- mat ----
export function M({ pos = [0, 0, 0], rot = [0, 0, 0], rotY = 0, scale = 1 } = {}) {
  const m = new THREE.Matrix4();
  const s = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1] + rotY, rot[2], 'YXZ'));
  m.compose(new THREE.Vector3(...pos), q, s);
  return m;
}

// ------------------------------------------------------------- canvas ----
export function canvasTexture(w, h, draw, { srgb = true, wrap = THREE.RepeatWrapping, aniso = 8 } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = wrap;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

// Near-white grain used on wood/plaster materials; vertex colour does the tinting.
export function grainTexture(streaks = 90, seed = 7, contrast = 0.10) {
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    const R = rng(seed);
    for (let i = 0; i < streaks; i++) {
      const x = R() * w, lw = 0.6 + R() * 2.4, a = R() * contrast;
      ctx.strokeStyle = `rgba(90,80,70,${a.toFixed(3)})`;
      ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(x, 0);
      for (let y = 0; y <= h; y += 16) ctx.lineTo(x + (R() - 0.5) * 4, y);
      ctx.stroke();
    }
  });
}

// Vertical falloff helper for weathering: dark 0 at y<=y0, 1 at y>=y1.
export function weatherCol(base, dark, y0, y1, y) {
  const t = clamp((y - y0) / (y1 - y0), 0, 1);
  return base.clone().lerp(dark, (1 - t) * (1 - t) * 0.55 + (t < 0.02 ? 0 : 0));
}

// ------------------------------------------------------------ shader ----
// Wind sway for vegetation: per-vertex attribute `aSway` (metres, baked with
// height weight) + instance-position phase. Patch to begin_vertex so the same
// code runs in colour materials AND the custom depth material (shadows sway too).
export function applyWind(shader) {
  shader.uniforms.uTime = TIME;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute float aSway;
uniform float uTime;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      float wp = 0.0;
      #ifdef USE_INSTANCING
        wp = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.51;
      #endif
      float gust = 0.62 + 0.38 * sin(uTime * 0.21 + wp * 1.7);
      float amp = aSway * gust;
      transformed.x += (sin(uTime * 1.7 + wp + position.y * 0.33) * 0.55
                      + sin(uTime * 3.3 + wp * 1.9) * 0.18) * amp;
      transformed.z += (sin(uTime * 1.3 + wp * 1.4 + position.y * 0.27) * 0.45
                      + sin(uTime * 2.9 + wp * 0.7) * 0.14) * amp;`);
}

// Bake `aSway` from height. stiff = tip amplitude in metres.
export function swayAttr(g, h, stiff, pow = 1.9, baseY = 0) {
  const pos = g.attributes.position, n = pos.count;
  const arr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = clamp((pos.getY(i) - baseY) / h, 0, 1);
    arr[i] = Math.pow(t, pow) * stiff;
  }
  g.setAttribute('aSway', new THREE.BufferAttribute(arr, 1));
  return g;
}

// Bend card normals outward from a crown centre so clusters read as soft volume.
export function bendNormals(g, center, k) {
  const pos = g.attributes.position, nor = g.attributes.normal;
  const v = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).sub(center);
    if (v.lengthSq() < 1e-6) continue;
    v.normalize();
    nn.set(nor.getX(i), nor.getY(i), nor.getZ(i)).lerp(v, k).normalize();
    nor.setXYZ(i, nn.x, nn.y, nn.z);
  }
  nor.needsUpdate = true;
  return g;
}

// Merge a list of {parts:{key:geom}} dicts into one {key:geom}.
export function mergeBags(list) {
  const acc = new Map();
  for (const p of list) for (const k in p) {
    if (!acc.has(k)) acc.set(k, []);
    acc.get(k).push(p[k]);
  }
  const out = {};
  for (const [k, geos] of acc) out[k] = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  return out;
}

// Lambert with vertex colours, the workhorse material of this library.
export function lam(opts = {}) {
  return new THREE.MeshLambertMaterial(Object.assign({ color: 0xffffff, vertexColors: true }, opts));
}
