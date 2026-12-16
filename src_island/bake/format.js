// The finished island as one file: pack() on the bake page, unpack() on the
// visitor's page. Nothing is rebuilt on the visitor's side except the ground's
// own shader and height function (terrain.js).
//
// File: [u32 header length][gzip header JSON][gzip arrays ...]
// Arrays are stored as per-component differences split into byte planes, which
// is what makes them compress. Positions: whole numbers of 1/POS metres.
// Normals: signed bytes. Vertex colours: 16 bit. Equal vertices are joined.
import * as THREE from 'three';

const POS = 500;                                        // 2 mm steps

const gzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const gunzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

function encode(vals, comps, w) {
  const n = vals.length / comps, out = new Uint8Array(vals.length * w), shift = 32 - 8 * w;
  for (let c = 0; c < comps; c++) {
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const v = vals[i * comps + c] | 0, d = ((v - prev) << shift) >> shift, z = (d << 1) ^ (d >> 31);
      for (let b = 0; b < w; b++) out[(c * w + b) * n + i] = (z >>> (8 * b)) & 255;
      prev = v;
    }
  }
  return out;
}
// writes into `out` (a typed array, `stride` slots per element), so the width wraps by itself
function decode(u8, comps, w, out, stride = comps) {
  const n = u8.length / (comps * w);
  for (let c = 0; c < comps; c++) {
    let prev = 0;
    const p0 = c * w * n, p1 = p0 + n, p2 = p1 + n, p3 = p2 + n;
    for (let i = 0, o = c; i < n; i++, o += stride) {
      let z = u8[p0 + i];
      if (w > 1) { z |= u8[p1 + i] << 8; if (w > 2) z |= (u8[p2 + i] << 16) | (u8[p3 + i] << 24); }
      prev = (prev + ((z >>> 1) ^ -(z & 1))) | 0;
      out[o] = prev;
    }
  }
  return out;
}

export async function pack(scene, extra, skip) {
  const blobs = [], meta = { textures: {}, images: {} }, mats = [], matId = new Map(), geos = [], geoId = new Map();
  const blob = async (u8) => { blobs.push(await gzip(u8)); return blobs.length - 1; };

  async function geometry(g) {
    if (geoId.has(g.uuid)) return geoId.get(g.uuid);
    const names = Object.keys(g.attributes), n = g.attributes.position.count;
    const cols = names.map((name) => {
      const a = g.attributes[name], k = a.itemSize, kind = name === 'position' ? 'pos' : name === 'normal' ? 'nor' : name === 'color' ? 'col' : 'f32';
      const v = new Int32Array(n * k), bits = new Int32Array(1), f = new Float32Array(bits.buffer);
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < k; c++) {
          const x = c === 0 ? a.getX(i) : c === 1 ? a.getY(i) : c === 2 ? a.getZ(i) : a.getW(i);
          if (kind === 'pos') v[i * k + c] = Math.round(x * POS);
          else if (kind === 'nor') v[i * k + c] = Math.round(Math.max(-1, Math.min(1, x)) * 127);
          else if (kind === 'col') v[i * k + c] = Math.round(Math.max(0, Math.min(1, x)) * 65535);
          else { f[0] = x; v[i * k + c] = bits[0]; }
        }
      }
      return { name, k, kind, v };
    });
    // join equal vertices
    const map = new Map(), remap = new Uint32Array(n), first = [];
    for (let i = 0; i < n; i++) {
      let key = '';
      for (const { k, v } of cols) for (let c = 0; c < k; c++) key += v[i * k + c] + ',';
      let j = map.get(key);
      if (j === undefined) { j = first.length; first.push(i); map.set(key, j); }
      remap[i] = j;
    }
    const m = first.length, I = g.index, ni = I ? I.count : n, idx = new Uint32Array(ni);
    for (let i = 0; i < ni; i++) idx[i] = remap[I ? I.getX(i) : i];
    const attrs = [];
    for (const { name, k, kind, v } of cols) {
      const u = new Int32Array(m * k);
      for (let j = 0; j < m; j++) for (let c = 0; c < k; c++) u[j * k + c] = v[first[j] * k + c];
      attrs.push({ name, k, kind, b: await blob(encode(u, k, kind === 'nor' ? 1 : kind === 'col' ? 2 : 4)) });
    }
    geos.push({ n: m, ni, attrs, idx: await blob(encode(idx, 1, 4)), groups: g.groups });
    geoId.set(g.uuid, geos.length - 1);
    return geos.length - 1;
  }
  function material(x) {
    if (Array.isArray(x)) return x.map(material);
    if (!matId.has(x.uuid)) { matId.set(x.uuid, mats.length); mats.push(x.toJSON(meta)); }
    return matId.get(x.uuid);
  }
  async function node(o) {
    o.updateMatrix();
    const d = { t: o.isInstancedMesh ? 'inst' : o.isMesh ? 'mesh' : 'group', n: o.name, m: o.matrix.toArray(), v: o.visible, cs: o.castShadow, rs: o.receiveShadow, ro: o.renderOrder, fc: o.frustumCulled, ud: JSON.parse(JSON.stringify(o.userData)), ch: [] };
    if (o.isMesh) { d.g = await geometry(o.geometry); d.mt = material(o.material); }
    else if (o.isLine || o.isPoints || o.isSprite) throw new Error('bake: cannot store ' + o.type);
    if (o.isInstancedMesh) {
      d.count = o.count;
      d.im = await blob(new Uint8Array(o.instanceMatrix.array.buffer, o.instanceMatrix.array.byteOffset, o.count * 64));
      if (o.instanceColor) d.ic = await blob(new Uint8Array(o.instanceColor.array.buffer, o.instanceColor.array.byteOffset, o.count * 12));
    }
    for (const c of o.children) d.ch.push(await node(c));
    return d;
  }

  const objects = [], ground = [];
  for (const o of scene.children) {
    if (skip(o)) continue;
    if (o.name === 'terrain') {
      for (const m of o.children) ground.push({ slot: m.userData.slot, g: await geometry(m.geometry) });
      continue;
    }
    objects.push(await node(o));
  }
  let off = 0;
  const table = blobs.map((b) => { const r = [off, b.length]; off += b.length; return r; });
  const head = await gzip(new TextEncoder().encode(JSON.stringify({ v: 1, pos: POS, table, geos, mats, textures: Object.values(meta.textures), images: Object.values(meta.images), objects, ground, extra })));
  const out = new Uint8Array(4 + head.length + off);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let p = 4 + head.length;
  for (const b of blobs) { out.set(b, p); p += b.length; }
  return out;
}

// -> { objects: Object3D[], ground: {inner: [16][3], outer: [4][2]}, extra }
export async function unpack(buffer, { skipNear = false } = {}) {
  const file = new Uint8Array(buffer), hlen = new DataView(file.buffer).getUint32(0, true);
  const H = JSON.parse(new TextDecoder().decode(await gunzip(file.subarray(4, 4 + hlen))));
  if (H.v !== 1) throw new Error('bake: unknown version');
  const read = (i) => { const [o, len] = H.table[i]; return gunzip(file.subarray(4 + hlen + o, 4 + hlen + o + len)); };
  const pause = () => globalThis.__yield?.();

  const built = new Map();
  let since = performance.now();
  async function geometry(id) {
    if (built.has(id)) return built.get(id);
    const d = H.geos[id], g = new THREE.BufferGeometry();
    const [idxB, ...attrB] = await Promise.all([read(d.idx), ...d.attrs.map((a) => read(a.b))]);
    d.attrs.forEach(({ name, k, kind }, j) => {
      const u8 = attrB[j];
      if (kind === 'pos') {
        const q = decode(u8, k, 4, new Int32Array(d.n * k)), f = new Float32Array(d.n * k);
        for (let i = 0; i < f.length; i++) f[i] = q[i] / H.pos;
        g.setAttribute(name, new THREE.BufferAttribute(f, k));
      } else if (kind === 'nor') {                       // 4-byte slots: phones' graphics chips want that
        const a = decode(u8, k, 1, new Int8Array(d.n * 4), 4);
        g.setAttribute(name, new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(a, 4), k, 0, true));
      } else if (kind === 'col') {
        const a = decode(u8, k, 2, new Uint16Array(d.n * 4), 4);
        g.setAttribute(name, new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(a, 4), k, 0, true));
      } else {
        const f = new Float32Array(d.n * k);
        decode(u8, k, 4, new Int32Array(f.buffer));
        g.setAttribute(name, new THREE.BufferAttribute(f, k));
      }
    });
    g.setIndex(new THREE.BufferAttribute(decode(idxB, 1, 4, d.n > 65535 ? new Uint32Array(d.ni) : new Uint16Array(d.ni)), 1));
    for (const gr of d.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
    built.set(id, g);
    if (performance.now() - since > 60) { await pause(); since = performance.now(); }
    return g;
  }

  const loader = new THREE.ObjectLoader();
  const images = await loader.parseImagesAsync(H.images);
  const textures = loader.parseTextures(H.textures, images);
  const matLoader = new THREE.MaterialLoader().setTextures(textures);
  const mats = H.mats.map((m) => matLoader.parse(m));
  const mat = (i) => (Array.isArray(i) ? i.map(mat) : mats[i]);

  async function node(d) {
    let o;
    if (d.t === 'mesh') o = new THREE.Mesh(await geometry(d.g), mat(d.mt));
    else if (d.t === 'inst') {
      o = new THREE.InstancedMesh(await geometry(d.g), mat(d.mt), d.count);
      const im = await read(d.im);
      o.instanceMatrix.array.set(new Float32Array(im.buffer, im.byteOffset, d.count * 16));
      o.instanceMatrix.needsUpdate = true;
      if (d.ic !== undefined) { const ic = await read(d.ic); o.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(ic.buffer.slice(ic.byteOffset, ic.byteOffset + d.count * 12)), 3); }
    } else o = new THREE.Group();
    o.name = d.n; o.visible = d.v; o.castShadow = d.cs; o.receiveShadow = d.rs; o.renderOrder = d.ro; o.frustumCulled = d.fc; o.userData = d.ud;
    new THREE.Matrix4().fromArray(d.m).decompose(o.position, o.quaternion, o.scale);
    for (const c of d.ch) o.add(await node(c));
    return o;
  }

  const ground = { inner: Array.from({ length: 16 }, () => [null, null, null]), outer: Array.from({ length: 4 }, () => [null, null]) };
  for (const { slot: [kind, i, lvl], g } of H.ground) {
    if (skipNear && kind === 'i' && lvl === 0) continue;   // phones never draw the 1 m ground
    ground[kind === 'i' ? 'inner' : 'outer'][i][lvl] = await geometry(g);
  }
  const objects = [];
  for (const d of H.objects) objects.push(await node(d));
  return { objects, ground, extra: H.extra };
}
