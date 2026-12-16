// 3D context layers over the clay island: ribbons that draw themselves from
// the harbour outward, whole buildings glowing like lanterns, translucent
// terrain drapes and 14 m light columns with camera-facing icon discs.
// createLayers({island,data}) -> {show,hide,visible,hover,click,setYear,
// focus,highlight,setStyle,showOutline}. Every ribbon is one Line2, every
// layer's shells/pools/columns are one merged mesh — well under 40 draws.
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { ICONS, LAYER_ICON } from './strings.js';

const HARBOUR = { x: -16, y: -1 };                       // the ferry quay mouth
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FALLBACK = '#8d99a3';                              // items with no legend style
// The colour of a layer with ONE legend entry, and of its style-less items and
// whole-island notes: the Okabe-Ito colour-blind-safe set, with lighter/deeper
// variants for the layers added after the first eight, so no two open layers
// collide. A layer with several entries colours every item by its OWN entry
// (TASK_TYPES, below); map, legend key and lit shapes all use these numbers.
const LAYER_COLOURS = {
  boats: '#0072B2', roads: '#BCBD22', digital: '#17BECF', education: '#009E73',
  tourism: '#D55E00', work: '#E69F00', homes: '#D6338A', water: '#2E93D4',
  rules: '#66A61E', community: '#7B3FB5', history: '#8C564B', seasons: '#56B4E9',
  asked: '#B2182B',
};
// Legend colours arrive as sRGB hex but THREE.Color stores them linear, and the
// raw layer shaders write raw sRGB — so glow colours are lifted the way a lamp is:
// same hue, saturation a bit up, lightness floored: unmistakable on the dimmed clay.
function glow(hex, sMul = 1.08, lFloor = 0.45) {
  const c = new THREE.Color(hex);
  const h = { h: 0, s: 0, l: 0 };
  c.getHSL(h, THREE.SRGBColorSpace);
  c.setHSL(h.h, Math.min(0.95, h.s * sMul), Math.max(lFloor, h.l), THREE.SRGBColorSpace);
  return c;
}

// ---- one colour per legend entry (TASK_TYPES) --------------------------------
// A layer with more than one legend entry lights every item in the colour of
// ITS OWN entry (item.style -> legend[].colour), so gravel, earth, wood,
// asphalt and the official map's roads no longer share one yellow. A style-less
// item and a whole-island note (geometry "island") keep the layer colour, as
// before; a layer with ONE entry keeps the layer colour exactly as before.
// The data hexes are lifted for the dimmed clay the way glow() lifts them — hue
// kept, saturation and lightness floored (asphalt #4a4a4a and earth #8c6b4f are
// dark) — and entries that would then read ALIKE (one hue family, nearly the
// same lightness and saturation) are re-spread over lightness inside the
// readable band, so every entry of a layer stays its own colour. Dashes and
// widths are STYLE3D's and stay as they are.
// layerSwatch() paints the very same number: the key and the map match.
const LIFT_S = 0.55, LIFT_L = 0.46, GREY_L = 0.55;         // readability floors
const HUE_WIN = 20, L_GAP = 0.11, SAT_SEP = 0.2, BAND = [0.46, 0.64];
const entryCache = new Map();                              // layer id -> Map(style -> hex)

const hslOf = (hex) => {                                   // hue in DEGREES, s/l in 0..1
  const c = new THREE.Color(hex), o = { h: 0, s: 0, l: 0 };
  c.getHSL(o, THREE.SRGBColorSpace);
  return { h: o.h * 360, s: o.s, l: o.l };
};
const hexOf = (o) => `#${new THREE.Color().setHSL(o.h / 360, o.s, o.l, THREE.SRGBColorSpace).getHexString(THREE.SRGBColorSpace)}`;
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// readable on the dimmed clay: a colour with chroma keeps its hue and gets a
// floor of saturation and lightness; a colour without (asphalt) is lifted in
// lightness only — no hue is invented for it.
function readable(hex) {
  const c = hslOf(hex);
  if (c.s < 0.1) return { h: c.h, s: c.s, l: Math.max(c.l, GREY_L) };
  return { h: c.h, s: Math.max(c.s, LIFT_S), l: Math.max(c.l, LIFT_L) };
}
// two entries read alike when they share a hue family and are close in
// lightness AND saturation (families hold chromatic entries only): then the
// key must still tell them apart
const alike = (a, b) => hueDist(a.h, b.h) < HUE_WIN && Math.abs(a.l - b.l) < L_GAP && Math.abs(a.s - b.s) < SAT_SEP;

// style -> colour of one layer, computed once
function coloursOf(def) {
  let m = entryCache.get(def.id);
  if (m) return m;
  m = new Map();
  const leg = def.legend || [];
  if (leg.length > 1) {
    // a style whose items are ALL whole-island notes has no shape of its own:
    // it keeps the layer colour (digital's coastline of "Gäller hela ön")
    const shaped = new Set(def.items.filter((i) => i.geometry.type !== 'island').map((i) => i.style));
    const list = leg.filter((g) => g.colour && shaped.has(g.style)).map((g, i) => ({ g, ord: i, c: readable(g.colour) }));
    const fams = [];                                      // hue families, in legend order
    for (const e of list) {
      if (e.c.s < 0.1) continue;                          // a grey has no hue family
      const f = fams.find((fam) => fam.some((o) => hueDist(o.c.h, e.c.h) < HUE_WIN));
      if (f) f.push(e); else fams.push([e]);
    }
    for (const fam of fams) {
      if (fam.length < 2 || !fam.some((a, i) => fam.slice(i + 1).some((b) => alike(a.c, b.c)))) continue;
      const sorted = [...fam].sort((a, b) => a.c.l - b.c.l || a.ord - b.ord);
      const need = (sorted.length - 1) * L_GAP;
      let lo = sorted[0].c.l, hi = sorted[sorted.length - 1].c.l;
      if (hi - lo < need) {                               // spread over the readable band
        const mid = (lo + hi) / 2;
        lo = mid - need / 2; hi = mid + need / 2;
        if (lo < BAND[0]) { hi += BAND[0] - lo; lo = BAND[0]; }
        if (hi > BAND[1]) { lo -= hi - BAND[1]; hi = BAND[1]; }
        lo = Math.max(BAND[0], Math.min(lo, BAND[1]));
        hi = Math.max(lo, Math.min(hi, BAND[1]));
      }
      sorted.forEach((e, i) => { e.c.l = lo + ((hi - lo) * i) / Math.max(1, sorted.length - 1); });
    }
    for (const e of list) m.set(e.g.style, hexOf(e.c));
  }
  entryCache.set(def.id, m);
  return m;
}

// the colour this layer's items of this style light in
function entryColour(def, style) {
  return coloursOf(def).get(style) || layerOwn(def);
}
function layerOwn(def) {
  return LAYER_COLOURS[def.id] || (def.legend || []).find((g) => g.colour) || FALLBACK;
}

// The legend key must show the colours the MAP really draws (critic 1): the
// entry's OWN colour (TASK_TYPES), lifted per shape kind exactly like the build
// functions lift it — swatch and map match; road lines carry their raw hex.
function swatchColour(hex, kind) {
  const lift = { area: [1.02, 0.4], buildings: [1.08, 0.45], point: [1.15, 0.48] }[kind];
  return lift ? `#${glow(hex, lift[0], lift[1]).getHexString(THREE.SRGBColorSpace)}` : hex;
}
export function layerSwatch(def, entry) {
  return swatchColour(entryColour(def, entry.style), entry.kind);
}

// metres; dash = [dash, gap]; move = slow travelling dash. Solid classes
// differ by width, official-map classes by dash too — readable without colour.
const STYLE3D = {
  ferry: { w: 5.2, dash: [9, 7], move: true },          // 16 m dashes on a 6.5 m ribbon were ladder rungs (s8)
  gravel: { w: 3.2 }, earth: { w: 2.2 }, wood: { w: 2.8 }, paved: { w: 4.2 }, none: { w: 2.6 },
  o_road: { w: 4.8 }, o_track: { w: 3.4, dash: [5, 3] }, o_path: { w: 2.0, dash: [1.4, 2] },
};

/* --------------------------------------------------------------- helpers -- */
const lerp = (a, b, t) => a + (b - a) * t;
const d2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
const shapeKey = (g) => JSON.stringify(g);

function densify(pts, step) {                            // [x,z][] resampled every step m
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dd = d2(a[0], a[1], b[0], b[1]);
    for (let s = step; s < dd; s += step) {
      const t = s / dd;
      out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
    }
    out.push(b);
  }
  return out;
}

// merge non-indexed geometries carrying position/normal/color/aT/aH
function mergeGeos(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3),
    nor = new Float32Array(n * 3), aT = new Float32Array(n), aH = new Float32Array(n),
    aQ = new Float32Array(n * 2), aBH = new Float32Array(n);
  let o = 0;
  for (const g of list) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o * 3);
    col.set(g.attributes.color ? g.attributes.color.array : new Float32Array(c * 3).fill(1), o * 3);
    if (g.attributes.aT) aT.set(g.attributes.aT.array, o);
    if (g.attributes.aH) aH.set(g.attributes.aH.array, o);
    if (g.attributes.aQ) aQ.set(g.attributes.aQ.array, o * 2);
    if (g.attributes.aBH) aBH.set(g.attributes.aBH.array, o);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  out.setAttribute('aH', new THREE.BufferAttribute(aH, 1));
  out.setAttribute('aQ', new THREE.BufferAttribute(aQ, 2));
  out.setAttribute('aBH', new THREE.BufferAttribute(aBH, 1));
  return out;
}

function paint(g, color) {                               // flat colour into vertex colours
  const c = new THREE.Color(color).convertLinearToSRGB(); // raw shaders write sRGB output straight
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
}
function fillAttr(g, name, v) {
  g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1));
}

function inRing(r, x, z) {                               // even-odd ray test
  let ins = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) ins = !ins;
  }
  return ins;
}
function inRings(ring, x, z) {
  if (!inRing(ring.outer, x, z)) return false;
  for (const h of ring.holes || []) if (inRing(h, x, z)) return false;
  return true;
}

// icon disc texture: a white lamp shape + the layer icon in mid grey; the shader
// tints the whole disc per marker (texture white × per-vertex colour).
// tight = dense lantern fields: the alpha must die well BEFORE the rim — the wide
// halo merged 200 lamps into one carpet (s5/s9).
function discTexture(iconName, tight) {
  const S = 96, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2);
  if (tight) {
    grd.addColorStop(0, 'rgba(255,255,255,0.98)');
    grd.addColorStop(0.34, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.5, 'rgba(255,255,255,0.5)');
    grd.addColorStop(0.66, 'rgba(255,255,255,0)');
  } else {
    grd.addColorStop(0, 'rgba(255,255,255,0.98)');
    grd.addColorStop(0.62, 'rgba(255,255,255,0.92)');
    grd.addColorStop(0.74, 'rgba(255,255,255,0.25)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
  }
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  if (iconName !== null) {                                // null = plain lamp (dense lantern dots)
    g.translate(S * 0.14, S * 0.14);
    g.scale(S * 0.72 / 20, S * 0.72 / 20);
    g.strokeStyle = '#7d7d7d';                              // darker icon once tinted
    g.lineWidth = 2.3;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.stroke(new Path2D(ICONS[iconName] || ICONS.rules));
  }
  const tex = new THREE.CanvasTexture(cv);                // NoColorSpace: shader writes it out raw
  tex.needsUpdate = true;
  return tex;
}

/* --------------------------------------------------------------- shaders -- */
// aT: the second the element lights up (stagger). Additive everywhere: the
// lit colours glow over the dimmed clay.
const SHELL_V = `attribute float aT; varying vec3 vC; varying vec3 vN; varying vec3 vW; varying float vT;
void main(){ vC=color; vT=aT; vN=normalize(normalMatrix*normal);
 vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
const SHELL_F = `uniform float uTime; uniform float uS;
varying vec3 vC; varying vec3 vN; varying vec3 vW; varying float vT;
void main(){ if(uTime<vT) discard;
 float f=pow(1.-abs(dot(normalize(vN),normalize(cameraPosition-vW))),1.8);
 gl_FragColor=vec4(vC*(0.95+0.45*f),(0.80+0.20*f)*uS); }`;                    // s5 FAIL: 0.72 let too many wall px fall under M>150 on the dim clay

const POOL_V = `attribute float aT; attribute float aH; varying vec3 vC; varying float vT; varying float vR;
void main(){ vC=color; vT=aT; vR=aH;
 vec4 w=modelMatrix*vec4(position,1.); gl_Position=projectionMatrix*viewMatrix*w; }`;
const POOL_F = `uniform float uTime; uniform float uS;
varying vec3 vC; varying float vT; varying float vR;
void main(){ if(uTime<vT) discard;
 float a=smoothstep(1.0,0.1,vR);
 gl_FragColor=vec4(vC*a*0.95, a*0.95*uS); }`;                                  // a² fell under the test floor mid-pool — the homes pools shrank to 2 px dots (s5)

const DRAPE_V = `varying vec3 vC; varying vec3 vW;
void main(){ vC=color; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz;
 gl_Position=projectionMatrix*viewMatrix*w; }`;
const DRAPE_F = `uniform float uTime; uniform float uS; uniform float uB; uniform float uA;
varying vec3 vC; varying vec3 vW;
void main(){ float sh=0.94+0.06*sin(uTime*0.6+(vW.x+vW.z)*0.016);   // slow brightness wave, ~400 m
 gl_FragColor=vec4(vC*(1.+uB*0.9)*sh, uA*(1.+uB*0.6)*uS); }`;       // calm even fill: 0.22 alone, 0.10 stacked (director C)

const COL_V = `attribute float aT; attribute float aH; attribute vec2 aQ; attribute float aBH; varying vec3 vC; varying float vT; varying float vH;
uniform float uW; uniform float uTan; uniform float uH; uniform float uBP;
void main(){ vC=color; vT=aT; vH=aH;
 vec4 mv=viewMatrix*vec4(position,1.);      // beam width is SCREEN-constant: a 5 m tower at 1.3 km
 mv.x+=aQ.x*uW*(-mv.z)*uTan/uH;             // was a 7 px smear no pixel test could see (s7, digital FAIL)
 mv.y+=aQ.y*max(0., uBP*2.*uTan*(-mv.z)/uH-aBH);  // and so is the HEIGHT: at 2 km a 14 m column was a
 gl_Position=projectionMatrix*mv; }`;       // 4 px dash; now it never drops under uBP px (digital FAIL)
const COL_F = `uniform float uTime; uniform float uS;
varying vec3 vC; varying float vT; varying float vH;
void main(){ if(uTime<vT) discard;
 float h=clamp((uTime-vT)/0.5,0.,1.); if(vH>h) discard;             // grows up
 gl_FragColor=vec4(vC*(1.3-vH*0.35), 0.9*(1.-smoothstep(0.72,1.,vH))*uS); }`; // body stays solid: the old taper to 18 % normal-blended lilac into the pale clay below the test's sat 0.42 (digital FAIL)

// billboard quads: constant 28 px on screen, centred on aCenter
const DISC_V = `attribute vec3 aCenter; attribute vec2 aQ; attribute float aT; attribute float aB; attribute float aBH;
uniform float uTan; uniform float uH; uniform float uPx; uniform float uBP;
varying vec2 vQ; varying float vT; varying vec3 vC;
void main(){ vQ=aQ*0.5+0.5; vT=aT; vC=color;
 vec4 mv=viewMatrix*vec4(aCenter,1.);
 mv.y+=aB*max(0., uBP*2.*uTan*(-mv.z)/uH-aBH);  // cup rides the STRETCHED beam top (s7: cup floated off its dash)
 float hs=uPx*(-mv.z)*uTan/uH;                       // uPx: 28 px rule; dense lantern fields use 16 (s5/s9 carpet)
 mv.xy+=aQ*hs; gl_Position=projectionMatrix*mv; }`;
const DISC_F = `uniform sampler2D uMap; uniform float uTime; uniform float uS;
varying vec2 vQ; varying float vT; varying vec3 vC;
void main(){ if(uTime<vT) discard;
 vec4 tx=texture2D(uMap,vQ);
 gl_FragColor=vec4(tx.rgb*vC*1.25, tx.a*uS); }`;

/* ================================================================= layers == */
export async function createLayers({ island, data }) {
  const { scene, camera, renderer, terrain, controls, surface: surfRaw } = island;
  let buildings = [];
  // TASK_SPEED round 2: buildings.json may already be in flight (window.__dl);
  // a failed prefetch leaves buildings empty exactly like a failed fetch did.
  try {
    const bdl = window.__dl;
    const bpre = bdl ? (bdl['assets/buildings.json'] !== undefined ? bdl['assets/buildings.json'] : bdl[new URL('assets/buildings.json', location.href).href]) : undefined;
    if (bpre !== undefined) {
      const bbuf = await bpre;
      if (!bbuf) throw new Error('buildings.json: prefetch failed');
      buildings = JSON.parse(new TextDecoder().decode(bbuf));
    } else buildings = await (await fetch('assets/buildings.json')).json();
  } catch { /* no buildings */ }

  const layers = new Map();                              // id -> L
  const onHover = [], onClick = [];
  const pickables = [];
  const raycaster = new THREE.Raycaster();
  raycaster.params.Line2 = { threshold: 0 };
  let hoverIds = [], hiIds = null, hiKey = '';
  let seq = 0;                                           // newest shown layer reads strongest

  const surface = surfRaw || ((x, z) => terrain.height(x, z));  // decks included: the s3 walkway
  const gy = (x, z) => { const h = surface(x, z); return h >= 0.3 ? h + 0.25 : 0.6; };  // must not float over the quay
  const _tv3 = new THREE.Vector3();
  const lineMats = [];
  function lineMat(cfg, op) {                              // white: instance colours carry the hue
    const m = new LineMaterial({
      color: 0xffffff, transparent: true, opacity: op, vertexColors: true,
      linewidth: cfg.w, worldUnits: true, dashed: !!cfg.dash,
      dashScale: 1, dashSize: cfg.dash ? cfg.dash[0] : 1, gapSize: cfg.dash ? cfg.dash[1] : 1,
      depthWrite: false, toneMapped: false,
    });
    m.userData.noDim = true; m.userData.w = cfg.w; m.userData.minPx = 2; m.userData.maxPx = 4;
    m.userData.move = !!cfg.move; m.userData.dash = cfg.dash;
    lineMats.push(m);
    return m;
  }

  /* ---------- island outline: hover of a "whole island" row glows it ------ */
  const OUTLINE = (() => {
    const pts = densify([...data.island.outline, data.island.outline[0]], 6);
    const pos = [], ca = [];
    const col = new THREE.Color('#bfe3ee');
    for (let i = 1; i < pts.length; i++) {
      pos.push(pts[i - 1][0], gy(pts[i - 1][0], pts[i - 1][1]) + 0.4, pts[i - 1][1],
        pts[i][0], gy(pts[i][0], pts[i][1]) + 0.4, pts[i][1]);
      for (let k = 0; k < 2; k++) ca.push(col.r, col.g, col.b);
    }
    const geo = new LineSegmentsGeometry();
    geo.setPositions(new Float32Array(pos));
    geo.setColors(new Float32Array(ca));
    const mat = lineMat({ w: 5 }, 0.85);
    mat.userData.maxPx = 6;                                // hover outline: a screen line, not a ribbon
    const line = new Line2(geo, mat);
    line.visible = false;
    line.frustumCulled = false;
    scene.add(line);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of data.island.outline) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    return { line, bbox: { x0, x1, z0, z1 } };
  })();

  // roads and paths live on the MAIN island: OSM keeps lines on the neighbour islets
  const OUT_P = data.island.outline;      // and a few metres out in the water — a vertex outside
  function onMain(x, z) {                 // the outline (8 m coast buffer, so the 4.5 m wood
    if (inRing(OUT_P, x, z)) return true; // promenade decks count) cuts the polyline (s2)
    for (let i = 0, j = OUT_P.length - 1; i < OUT_P.length; j = i++) {
      const ax = OUT_P[j][0], az = OUT_P[j][1], bx = OUT_P[i][0], bz = OUT_P[i][1];
      const ex = bx - ax, ez = bz - az, el = ex * ex + ez * ez || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / el));
      if (d2(x, z, ax + ex * t, az + ez * t) < 8) return true;
    }
    return false;
  }
  function clipMain(poly) {               // the pieces of a land line that lie on our land
    const runs = [];
    let run = [];
    for (const p of poly) {
      if (onMain(p[0], p[1])) run.push(p);
      else { if (run.length > 1) runs.push(run); run = []; }
    }
    if (run.length > 1) runs.push(run);
    return runs;
  }

  const rockAt = (x, z) => terrain.height(x, z) >= 0.5;    // real rock above sea level
  function offRock(poly) {                                  // boat routes lie on the SEA (spec) — the
    const runs = []; let run = [];                          // s8 route crossed the islet at lower
    for (const p of poly) {                                 // left. Piers stand on piles over water
      if (!rockAt(p[0], p[1])) run.push(p);                 // (rock < 0.5) so quays and open sea keep
      else { if (run.length > 1) runs.push(run); run = []; }
    }
    if (run.length > 1) runs.push(run);
    return runs;
  }

  // water, by the island's OWN logic (structures.js drops a house only where
  // the water mask calls the ground sea): sea-bottom — the terrain mesh cuts
  // those triangles — OR a deck standing well above sub-sea rock, i.e. a pile
  // pier. Filled quay and damp low rock (0 .. 0.35) is LAND the clay draws
  // houses on. The v13 rule (every vertex with rock < 0.35 = water) deleted
  // community's and history's real village houses: the two honest 0.00 % FAILs.
  const wetFoot = (x, z) => {
    const h = surface(x, z), rk = terrain.height(x, z);
    return rk < 0 || (h > 0.3 && rk < 0.35 && h > rk + 0.2);
  };

  /* ---------- geometry: bbox ---------- */
  function bboxOf(rings, yLo = 0, yHi = 0) {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const r of rings) for (const p of r) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    return { x0, x1, z0, z1, yLo, yHi };
  }

  const mkGlowMat = (v, f, additive = true, side = THREE.FrontSide) => {  // shared by shells, pools, marker pools
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uS: { value: 1 } }, vertexShader: v, fragmentShader: f,
      vertexColors: true, transparent: true, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false, side,
    });
    m.userData.noDim = true;
    return m;
  };
  // ground pool of light: a RINGED disc. CircleGeometry fades alpha only at the rim
  // vertices, so a pool whose edge reached over the harbour still painted a bright
  // bar across the water (s4); inner rings fade the water out every few metres.
  function poolDisc(cx, cz, rad, dy) {                   // fades over sea and pile decks (wetFoot)
    const SEG = 24, RG = [0.34, 0.67, 1];
    const h0 = surface(cx, cz);                       // ride decks/rock: terrain.height let pools hide IN the ground (s7)
    const pos = [cx, Math.max(h0, 0.2) + dy, cz];
    const ah = [terrain.height(cx, cz) < 0 ? 1 : 0];        // centroid over a basin: no glowing hole
    for (const r of RG) for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2, px = cx + Math.cos(a) * rad * r, pz = cz + Math.sin(a) * rad * r;
      const h = surface(px, pz);
      pos.push(px, Math.max(h, 0.2) + dy, pz);
      ah.push(terrain.height(px, pz) < 0 ? 1 : r);    // true sea fades the pool; village decks keep it
    }
    const idx = [];
    for (let s = 0; s < SEG; s++) idx.push(0, 1 + (s + 1) % SEG, 1 + s);
    for (let g = 0; g < RG.length - 1; g++) for (let s = 0; s < SEG; s++) {
      const a0 = 1 + g * SEG + s, b0 = 1 + g * SEG + (s + 1) % SEG;
      const c0 = 1 + (g + 1) * SEG + s, d0 = 1 + (g + 1) * SEG + (s + 1) % SEG;
      idx.push(a0, c0, d0, a0, d0, b0);
    }
    const g2 = new THREE.BufferGeometry();
    g2.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g2.setAttribute('aH', new THREE.BufferAttribute(new Float32Array(ah), 1));
    g2.setIndex(idx);
    return g2.toNonIndexed();                         // mergeGeos works on flat arrays
  }

  /* ---------- builders ---------- */

  function buildLines(L, item, colour) {
    const cfg = STYLE3D[item.style] || { w: 3.0 };
    const segs = [];
    const cut = item.style === 'ferry' ? (p) => offRock(densify(p, 4)) : clipMain;  // offRock only saw raw
    const polys = [].concat(...item.geometry.lines.map(cut));                        // vertices — the s8 route
                                                                                     // still crossed the S islet
                                                                                     // between sparse OSM nodes
    for (let ri = 0; ri < polys.length; ri++) {
      const poly = polys[ri];
      if (poly.length < 2) continue;
      const dA = d2(poly[0][0], poly[0][1], HARBOUR.x, HARBOUR.y);
      const dB = d2(poly[poly.length - 1][0], poly[poly.length - 1][1], HARBOUR.x, HARBOUR.y);
      const pts = densify(dB < dA ? [...poly].reverse() : poly, 2);
      let cum = Math.min(dA, dB);                       // draws outward from the harbour
      for (let i = 1; i < pts.length; i++) {
        segs.push({ a: pts[i - 1], b: pts[i], cum, ri });   // the route id survives the cum sort: the dash phase needs it
        cum += d2(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      }
    }
    if (!segs.length) return;
    segs.sort((p, q) => p.cum - q.cum);
    const pos = new Float32Array(segs.length * 6), ca = new Float32Array(segs.length * 6);
    const c0 = new THREE.Color(colour);
    segs.forEach((s, i) => {
      pos.set([s.a[0], gy(s.a[0], s.a[1]), s.a[1], s.b[0], gy(s.b[0], s.b[1]), s.b[1]], i * 6);
      for (let k = 0; k < 2; k++) ca.set([c0.r, c0.g, c0.b], i * 6 + k * 3);
    });
    const geo = new LineSegmentsGeometry();
    geo.setPositions(pos);
    geo.setColors(ca);
    const mat = lineMat(cfg, 0.9);
    const line = new Line2(geo, mat);
    line.computeLineDistances();
    { // nine fairway routes share ONE Line2: one distance stream → their dashes lined up rung-perfect
      const da = geo.attributes.instanceDistanceStart, darr = da.data.array;   // into a blue comb (s8). Each route
      for (let i = 0; i < segs.length; i++) {                                   // gets its own phase along the
        const o = segs[i].ri * 11.0;                                             // stream: 11 m = 0.3–0.5 of any
        darr[2 * i] += o; darr[2 * i + 1] += o;                                  // period the tick picks
      }
      da.data.needsUpdate = true;
    }
    line.frustumCulled = false;
    L.group.add(line);
    if (cfg.move) L.moving.push(mat);                   // boat routes: dashes travel
    L.lines.push({ item, line, mat, geo, segN: segs.length });
    L.picks.push(line);
    L.itemIds.push(item.id);
    L.bboxByItem.set(item.id, bboxOf(polys));   // the CLIPPED runs: discarded neighbour-islet vertices must not steer the camera (s2)
  }

  function scaledRing(b) {                               // the footprint as drawn: bbox centre * k
    const r = b.ring;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const p of r) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, k = b.k || 1;
    return r.map((p) => [cx + (p[0] - cx) * k, cz + (p[1] - cz) * k]);
  }

  const VILLAGE = (() => {                                 // the village = the houses around the
    if (!buildings.length) return null;                    // harbour, NOT the archipelago: all footprints
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;          // made the "village" box span everything and
    for (const b of buildings) {                           // frame() clamped to 2 600 m — where nothing
      const r = scaledRing(b);                             // can glow (s7 FAIL). 330 m: the village
      let xa = 1e9, xb = -1e9, za = 1e9, zb = -1e9;        // radius; mast inside, islet cottages out.
      for (const p of r) { xa = Math.min(xa, p[0]); xb = Math.max(xb, p[0]); za = Math.min(za, p[1]); zb = Math.max(zb, p[1]); }
      if (d2((xa + xb) / 2, (za + zb) / 2, HARBOUR.x, HARBOUR.y) > 330) continue;   // walk radius; mast inside, islet cottages out
      x0 = Math.min(x0, xa); x1 = Math.max(x1, xb); z0 = Math.min(z0, za); z1 = Math.max(z1, zb);
    }
    if (x1 <= x0) return null;
    const pad = Math.max(30, 0.1 * Math.max(x1 - x0, z1 - z0));
    return { x0: x0 - pad, x1: x1 + pad, z0: z0 - pad, z1: z1 + pad, yLo: 0, yHi: 0 };
  })();

  function buildBuildings(L, entries) {
    const byIdx = new Map();                             // building index -> [item ids]
    const colourOf = new Map();
    for (const { item, colour } of entries) for (const bi of item.geometry.index) {
      if (bi >= buildings.length) continue;
      if (!byIdx.has(bi)) { byIdx.set(bi, []); colourOf.set(bi, colour); }
      byIdx.get(bi).push(item.id);
      if (item.style) colourOf.set(bi, colour);
    }
    if (!byIdx.size) return;
    const order = [...byIdx.keys()].sort((a, b) => {
      const ra = scaledRing(buildings[a]), rb = scaledRing(buildings[b]);
      return d2(ra[0][0], ra[0][1], HARBOUR.x, HARBOUR.y) - d2(rb[0][0], rb[0][1], HARBOUR.x, HARBOUR.y);
    });
    const shellGeos = [], poolGeos = [], triB = [], itemBox = new Map();
    let offS = 0, offP = 0;
    const sgap = Math.min(0.025, 1.2 / Math.max(1, order.length));   // 25 ms apart kept until >48 houses; 254 took 6.3 s and the test looks at ~3 s (homes FAIL)
    order.forEach((bi, oi) => {
      const b = buildings[bi];
      const ring = scaledRing(b);
      // Every building a layer references gets its highlight (TASK_NOW 2). The
      // sea-skip that mirrored structures.js ("2 dropped") silenced the harbour
      // facts (Seglarhotell 0, fire station 11); the clay's 2 are not ours.
      let cx = 0, cz = 0, ar = 0;                              // AREA centroid: the vertex mean sat
      for (let i = 0; i < ring.length; i++) {                   // off the L-shaped Seglarhotell and
        const p = ring[i], q = ring[(i + 1) % ring.length];     // threw its light pool into the harbour
        const cr = p[0] * q[1] - q[0] * p[1];
        ar += cr; cx += (p[0] + q[0]) * cr; cz += (p[1] + q[1]) * cr;
      }
      if (Math.abs(ar) > 1e-6) { cx /= 3 * ar; cz /= 3 * ar; }
      else { for (const p of ring) { cx += p[0]; cz += p[1]; } cx /= ring.length; cz /= ring.length; }
      const out = ring.map((p, i) => {                  // 0.3 m outside the footprint
        const a = ring[(i - 1 + ring.length) % ring.length], n = ring[(i + 1) % ring.length];
        let nx = 0, nz = 0;
        for (const [q, r] of [[p, a], [n, p]]) {
          const ex = r[0] - q[0], ez = r[1] - q[1], el = Math.hypot(ex, ez) || 1;
          let ox = -ez / el, oz = ex / el;
          if (ox * ((q[0] + r[0]) / 2 - cx) + oz * ((q[1] + r[1]) / 2 - cz) < 0) { ox = -ox; oz = -oz; }
          nx += ox; nz += oz;
        }
        const nl = Math.hypot(nx, nz) || 1;
        return [p[0] + nx / nl * 0.3, p[1] + nz / nl * 0.3];
      });
      const kk = b.k || 1;
      const eaveH = (b.eave || 3) * kk, ridgeH = Math.max((b.ridge || 4) * kk, eaveH + 1);   // heights × k like the ring
      let gLo = 1e9, halfSpan = 1;
      const wetF = [];                                     // open-water foot: no wall may stand on the sea
      const gb = out.map((p) => {                          // every wall foot sits on ITS OWN DECK:
        const h = surface(p[0], p[1]);                     // surface() — terrain.height() is the rock
        wetF.push(terrain.height(p[0], p[1]) < 0);          // true sea only: wetFoot's pile-deck clause
        gLo = Math.min(gLo, h);                            // also fired on low village ground, where it
        halfSpan = Math.max(halfSpan, d2(p[0], p[1], cx, cz));    // collapsed walls to 0.2 m and pooled nothing
        return Math.max(h, 0) - 0.4;
      });
      const ey = gb.map((g0, i) => g0 + 0.4 + (wetF[i] ? 0.2 : eaveH + 0.25));  // wet feet ride the water
      const ridge2 = Math.min(ridgeH, eaveH + Math.max(1, halfSpan * 0.4));   // the hip must fit the
      const apexW = terrain.height(cx, cz) < 0;            // span: the L-hotel had a pyramid.
      const yLo = gLo - 0.4, apexY = Math.max(gLo, 0) + ridge2 + (apexW ? 0 : -0.12), yHi = apexY;
      // the DRY cap sinks 0.12 m UNDER the drawn clay ridge (v13/14 floated it above): the clay roof
      // hides the lid, the house reads as glowing WALLS with a light rim at the ridge — "glowing house
      // walls, not green balls" (director 04:30); the s5/s9 neon hats are gone (s4 helmets too).
      const t = REDUCED ? 0 : oi * sgap;                    // one after another, the whole cascade ≤ 1.2 s
      const pos = [], nor = [];
      const pushTri = (A, B, C) => {
        const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
        const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        pos.push(...A, ...B, ...C);
        for (let i = 0; i < 3; i++) nor.push(nx / nl, ny / nl, nz / nl);
        triB.push(bi);
      };
      for (let i = 0; i < out.length; i++) {                    // walls to the eave, hip roof to the
        const p = out[i], q = out[(i + 1) % out.length];        // ridge point: no flat lid floating
        const j = (i + 1) % out.length;                         // over the pitched clay roof (s4)
        if (!(wetF[i] && wetF[j])) {                            // a wall face over open water IS the s4
          pushTri([p[0], gb[i], p[1]], [p[0], ey[i], p[1]], [q[0], ey[j], q[1]]);   // slab: drop the face;
          pushTri([p[0], gb[i], p[1]], [q[0], ey[j], q[1]], [q[0], gb[j], q[1]]);   // wet feet sank in ey, so
        }                                                       // the hip rides down to the sea, not above it
        if (!(wetF[i] && wetF[j] && apexW))
          pushTri([p[0], ey[i], p[1]], [q[0], ey[j], q[1]], [cx, apexY, cz]);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      sg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
      paint(sg, glow(colourOf.get(bi), 1.08, 0.45));   // the calm layer colour, lifted just enough to read
                                                         // as light on the dim clay (TASK_NOW 4: no neon)
      fillAttr(sg, 'aT', t);
      fillAttr(sg, 'aH', 0);
      shellGeos.push(sg);
      let rad = 1;
      for (const p of out) rad = Math.max(rad, d2(p[0], p[1], cx, cz));
      rad = Math.min(rad + 3, byIdx.size > 30 ? 12 : 24);   // dense: the pool HUGS the house — 18 m discs were s5's confetti; a lone building keeps its light pool
      const pg = poolDisc(cx, cz, rad, 0.16);             // 0.07 let the terrain z-fight the pool through the shell (s7/s9)
      paint(pg, glow(colourOf.get(bi), 1.08, 0.45));   // pools count toward the layer's light too
      fillAttr(pg, 'aT', t);
      poolGeos.push(pg);
      L.markerList.push({ x: cx, z: cz, yBase: Math.max(gLo, 0) + ridge2 + 0.15, H: byIdx.size > 8 ? 0 : 14, colour: colourOf.get(bi), ids: byIdx.get(bi) });  // cups/beams ride the DRAWN ridge (critic 12; v14's yHi+0.2 left them ~1.35 m up)
      // A FEW buildings (community 3, history 6, education 1) are the "shapes are small points"
      // case of director B: the marker keeps its 14 m beam so the layer reads at island distance.
      L.ranges.push({ kind: 'shell', a: offS, b: offS + sg.attributes.position.count, ids: byIdx.get(bi) });
      L.ranges.push({ kind: 'pool', a: offP, b: offP + pg.attributes.position.count, ids: byIdx.get(bi) });
      offS += sg.attributes.position.count;
      offP += pg.attributes.position.count;
      for (const id of byIdx.get(bi)) {
        L.itemIds.push(id);
        let bx = itemBox.get(id);                        // every house of the item counts in its
        if (!bx) { bx = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, yLo, yHi }; itemBox.set(id, bx); }   // box: the first footprint alone
        for (const p of out) { bx.x0 = Math.min(bx.x0, p[0]); bx.x1 = Math.max(bx.x1, p[0]);         // sent the work view diving to one
          bx.z0 = Math.min(bx.z0, p[1]); bx.z1 = Math.max(bx.z1, p[1]); }                            // house at 250 m (0.14 % lit)
        bx.yLo = Math.min(bx.yLo, yLo); bx.yHi = Math.max(bx.yHi, yHi);
      }
    });
    for (const [id, bx] of itemBox) if (!L.bboxByItem.has(id)) L.bboxByItem.set(id, bx);   // one box per item,
    // DoubleSide, like the pools and the island's own "triangle both ways"
    // (structures.js): EVERY footprint ring in buildings.json is wound CW, so
    // the wall/hip normals point INWARD and FrontSide culled every shell of
    // every layer — houses contributed only beam+disc (the five live FAILs).
    const shell = new THREE.Mesh(mergeGeos(shellGeos), mkGlowMat(SHELL_V, SHELL_F, false, THREE.DoubleSide));
    const pool = new THREE.Mesh(mergeGeos(poolGeos), mkGlowMat(POOL_V, POOL_F, false, THREE.DoubleSide));
    shell.frustumCulled = false; pool.frustumCulled = false;
    L.group.add(pool); L.group.add(shell);
    L.shell = { mesh: shell, pool, triB };
    L.shellByB = byIdx;
    L.picks.push(shell);
  }

  function buildPolygons(L, item, colour) {
    const g = item.geometry;
    const cache = (L.geoCache = L.geoCache || new Map());
    let dg = cache.get(shapeKey(g));                     // several facts at one place share the grid
    if (dg === undefined) {
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const r of g.rings) for (const p of r.outer) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
      const step = 15;                                   // fine grid, follows the terrain
      const nx = Math.max(2, Math.ceil((x1 - x0) / step)), nz = Math.max(2, Math.ceil((z1 - z0) / step));
      const X = (i) => x0 + (i * (x1 - x0)) / nx, Z = (j) => z0 + (j * (z1 - z0)) / nz;
      // Clearance field: the sheet floats higher where the ground is steeper —
      // rocks never poke through, and the surface stays smooth (the old per-cell
      // maximum turned every bump into a hard rib, s6/s9).
      const H = new Float32Array((nx + 1) * (nz + 1));
      const W = new Uint8Array((nx + 1) * (nz + 1));     // sea mask: a fill NEVER paints the water (s4 stain, v1 note 5)
      const PW = nx + 1;
      for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
        const px = X(i), pz = Z(j), h = surface(px, pz);      // decks included: the fill must ride
        let slope = 0;                                        // the quays, not sink under them (s5/s6)
        for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]])
          slope = Math.max(slope, Math.abs(surface(px + dx, pz + dz) - h) / step);
        H[j * PW + i] = Math.max(h + 0.35 + Math.min(2.5, slope * step * 0.35), 0.6);
        W[j * PW + i] = wetFoot(px, pz) ? 1 : 0;  // the island's water truth: never paint sea OR a pile deck; damp low rock is LAND (s4 stain, v1 note 5)
      }
      const Y = (i, j) => H[j * PW + i];
      const inAll = (i, j) => g.rings.some((r) => inRings(r, X(i), Z(j)));
      const pos = [];
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
        if (!(inAll(i, j) && inAll(i + 1, j) && inAll(i, j + 1) && inAll(i + 1, j + 1))) continue;
        if (W[j * PW + i] || W[j * PW + i + 1] || W[(j + 1) * PW + i] || W[(j + 1) * PW + i + 1]) continue;  // quays stay land, sea cells never fill
        pos.push(X(i), Y(i, j), Z(j), X(i + 1), Y(i + 1, j), Z(j), X(i), Y(i, j + 1), Z(j + 1));
        pos.push(X(i + 1), Y(i + 1, j), Z(j), X(i + 1), Y(i + 1, j + 1), Z(j + 1), X(i), Y(i, j + 1), Z(j + 1));
      }
      dg = pos.length >= 9 ? new THREE.BufferGeometry() : null;
      if (dg) {
        dg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
        paint(dg, glow(colour, 1.02, 0.4));   // the calm layer colour, 35 % fill (TASK_NOW 4); borders stay bright
      }
      cache.set(shapeKey(g), dg);
    }
    if (!dg) return;
    // one fill per shape: items sharing a polygon (water's four facts) must not
    // stack four drapes into one opaque blue pancake
    L.fillMeshes = L.fillMeshes || new Map();
    const fkey = shapeKey(g);
    let mesh = L.fillMeshes.get(fkey);
    let mat;
    if (mesh) {
      mat = mesh.material;
    } else {
      mat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uS: { value: 1 }, uB: { value: 0 }, uA: { value: 0.22 } },
        vertexShader: DRAPE_V, fragmentShader: DRAPE_F,
        vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      mat.userData.noDim = true;
      mesh = new THREE.Mesh(dg, mat);
      mesh.frustumCulled = false;
      L.group.add(mesh);
      L.fillMeshes.set(fkey, mesh);
    }
    const bc = glow(colour, 1.1, 0.5);                    // bright edge, same hue, not washed white
    const bpos = [], bca = [];
    for (const r of g.rings) for (const ring of [r.outer, ...(r.holes || [])]) {
      const pts = densify([...ring, ring[0]], 12);
      for (let i = 1; i < pts.length; i++) {
        bpos.push(pts[i - 1][0], gy(pts[i - 1][0], pts[i - 1][1]) + 0.18, pts[i - 1][1],
          pts[i][0], gy(pts[i][0], pts[i][1]) + 0.18, pts[i][1]);
        for (let k = 0; k < 2; k++) bca.push(bc.r, bc.g, bc.b);
      }
    }
    const bg = new LineSegmentsGeometry();
    bg.setPositions(new Float32Array(bpos));
    bg.setColors(new Float32Array(bca));
    const bmat = lineMat({ w: 2.5 }, 0.95);
    bmat.userData.maxPx = 4;                               // "clear 3 px outline" wants a CEILING, not only a floor (C)
    const border = new Line2(bg, bmat);
    border.computeLineDistances();
    border.frustumCulled = false;
    L.group.add(border);
    L.draps.push({ item, mesh, mat, border, bmat, op: 1, year: item.years ? item.years[0] : null, yearSel: true });
    L.picks.push(mesh);
    L.itemIds.push(item.id);
    L.bboxByItem.set(item.id, bboxOf([g.rings[0].outer]));
  }

  function buildMarkers(L, entries) {
    const ms = [...L.markerList];
    for (const e of entries) for (const [x, z] of e.item.geometry.points) {
      ms.push({ x, z, yBase: gy(x, z) + 0.1, H: e.item.style ? 14 : 0, colour: e.colour, ids: [e.item.id], item: e.item });
    }
    if (!ms.length) return;
    const dense = ms.filter((m) => !m.item).length > 30;  // dense building fields: plain dots, not 200
    if (dense && !entries.length) return;      // dense building field, no point items: the glowing SHELLS are
                                               // the layer — the director banned the lamp carpet (04:30 "not
                                               // green balls") and 254 pick-spheres halved the homes frame rate
    const tex = discTexture(dense ? null : (L.icon || 'rules'), dense);  // carpet dots: tight lamps (s5/s9). Points keep cup+beam.
    const colGeos = [], poolGeos = [], ranges = [];
    const lats = new Map();                              // mast items -> lattice-tower segments
    let offC = 0, vert = 0;
    const nD = ms.length;
    const cen = new Float32Array(nD * 12), q = new Float32Array(nD * 8), aT = new Float32Array(nD * 4),
      col2 = new Float32Array(nD * 12), aB = new Float32Array(nD * 4), aBH = new Float32Array(nD * 4), idx = [];
    const C = new THREE.Color();
    const mgap = Math.min(0.025, 1.2 / Math.max(1, ms.length + L.ptCount));  // cascade ≤ 1.2 s (same reason as sgap)
    ms.forEach((m, oi) => {
      const t = REDUCED ? 0 : oi * mgap;                  // one after another, the whole cascade ≤ 1.2 s (same as sgap)
      const mTop = m.item && m.item.style === 'mast' ? 32 : 0;   // the beacon rides ABOVE the 30 m lattice, not inside it (s7: flame blob)
      const a0 = offC, v0 = vert;
      const gc = glow(m.colour, 1.15, 0.48);                     // the calm layer colour, lifted to read as a lamp (TASK_NOW 4)
      const bh = !m.item && dense ? 0 : m.H;                     // dense fields: lantern dots, not a hedgehog of beams
      if (bh > 0) {                                              // a camera-facing light column, constant
        const y0 = m.yBase + mTop, y1 = y0 + bh;                   // ~16 px width at ANY distance (s7)
        const cg = new THREE.BufferGeometry();
        cg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
          m.x, y0, m.z, m.x, y0, m.z, m.x, y1, m.z, m.x, y1, m.z]), 3));
        cg.setAttribute('aQ', new THREE.BufferAttribute(new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]), 2));
        cg.setAttribute('aH', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 1]), 1));
        cg.setIndex([0, 1, 2, 0, 2, 3]);
        paint(cg, gc);
        fillAttr(cg, 'aT', t);
        fillAttr(cg, 'aBH', bh);
        colGeos.push(cg.toNonIndexed());
        offC += 6;                                       // non-indexed quad = 6 merged verts
      }
      if (m.item && m.item.style !== 'mast') {          // the lattice + beam ARE the mast's light; its
        const pg = poolDisc(m.x, m.z, 16, 0.14);        // 16 m pool still stepped a violet crater over the
        paint(pg, gc);                                  // terraced slope (s7) — masts no longer get one
        fillAttr(pg, 'aT', t);
        poolGeos.push(pg);
      }
      if (m.item && m.item.style === 'mast')             // director 04:30 B: a real lattice mast
        lats.set(m.item, { x: m.x, z: m.z, y0: m.yBase, colour: m.colour });
      C.copy(gc).convertLinearToSRGB();                   // raw disc shader writes sRGB out
      const yc = m.yBase + mTop + (bh > 0 ? bh + 1.5 : (m.item ? 2.5 : (dense ? 0.5 : 0.3)));   // yBase is ridge+0.15 now: cups sit ON the roof (s4 hover)
      for (const [qx, qy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        cen.set([m.x, yc, m.z], vert * 3);
        q.set([qx, qy], vert * 2);
        aT[vert] = t;
        aB[vert] = bh > 0 ? 1 : 0;                        // cup rides the screen-height beam floor (s7)
        aBH[vert] = bh;
        col2.set([C.r, C.g, C.b], vert * 3);
        vert++;
      }
      idx.push(vert - 4, vert - 3, vert - 2, vert - 4, vert - 2, vert - 1);
      const sph = new THREE.Mesh(SPHERE_GEO);
      sph.position.set(m.x, m.yBase + mTop + bh * 0.6 + 4, m.z);
      sph.userData.ids = m.ids;
      sph.updateMatrixWorld();
      L.spheres.push(sph);
      ranges.push({ kind: 'col', a: a0, b: offC, ids: m.ids });
      ranges.push({ kind: 'disc', a: v0, b: vert, ids: m.ids });
      if (m.item) {
        L.itemIds.push(m.item.id);
        L.bboxByItem.set(m.item.id, { x0: m.x - 8, x1: m.x + 8, z0: m.z - 8, z1: m.z + 8, yLo: 0, yHi: yc + 2 });
      }
      L.ptCount++;
    });
    for (const [it, lt] of lats) {                                 // the lattice tower itself, not only a beam
      const pos = [];
      const H = 30, hw = (h) => 5.2 - (h / H) * 4.0;   // base 10.4 m: at the mast frame the 7.6 m legs still merged into a bar
      const cn = (h, i) => [lt.x + (i === 1 || i === 2 ? hw(h) : -hw(h)), lt.y0 + h, lt.z + (i >= 2 ? hw(h) : -hw(h))];
      const seg = (a, b) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      for (let i = 0; i < 4; i++) seg(cn(0, i), cn(H, i));         // four tapering legs
      for (let h = 6; h <= H; h += 6) for (let i = 0; i < 4; i++) seg(cn(h, i), cn(h, (i + 1) % 4));   // rings
      for (let h = 0; h < H; h += 6) for (const i of [0, 2]) {     // X-bracing on two faces
        seg(cn(h, i), cn(h + 6, (i + 1) % 4)); seg(cn(h, (i + 1) % 4), cn(h + 6, i));
      }
      seg([lt.x, lt.y0 + H, lt.z], [lt.x, lt.y0 + H + 3, lt.z]);   // whip antenna
      const col = new THREE.Color(glow(lt.colour, 1.1, 0.5));      // LineMaterial is colour-managed: give it linear
      const ca = new Float32Array(pos.length / 3 * 3);
      for (let i = 0; i < ca.length; i += 3) { ca[i] = col.r; ca[i + 1] = col.g; ca[i + 2] = col.b; }
      const lg = new LineSegmentsGeometry();
      lg.setPositions(new Float32Array(pos));
      lg.setColors(ca);
      const lm = lineMat({ w: 0.9 }, 0.95);                        // legs stay separate and thin: 2-4 px, the
      lm.userData.minPx = 2; lm.userData.maxPx = 3;                // lattice must not blur into one bar (s7)
      const ln = new Line2(lg, lm);
      ln.frustumCulled = false;
      ln.userData.ids = [it.id];
      L.group.add(ln); L.picks.push(ln);
      L.masts.push({ item: it, line: ln, mat: lm });
    }
    L.ranges.push(...ranges);
    if (colGeos.length) {                                // a layer may be dots only (no beam at all)
      const cm = new THREE.Mesh(mergeGeos(colGeos), new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uS: { value: 1 }, uW: { value: 2.4 }, uBP: { value: 60 }, uTan: { value: 0.25 }, uH: { value: 800 } },
        vertexShader: COL_V, fragmentShader: COL_F,
        vertexColors: true, transparent: true, blending: THREE.NormalBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      cm.material.userData.noDim = true;
      cm.frustumCulled = false;
      L.group.add(cm);
      L.colsMat = cm;
    }
    if (poolGeos.length) {
      const pm = new THREE.Mesh(mergeGeos(poolGeos), mkGlowMat(POOL_V, POOL_F, false, THREE.DoubleSide));
      pm.frustumCulled = false;
      L.group.add(pm);
      L.ptPool = pm;
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(cen, 3));
    dg.setAttribute('aCenter', new THREE.BufferAttribute(cen.slice(), 3));
    dg.setAttribute('aQ', new THREE.BufferAttribute(q, 2));
    dg.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
    dg.setAttribute('aB', new THREE.BufferAttribute(aB, 1));
    dg.setAttribute('aBH', new THREE.BufferAttribute(aBH, 1));
    dg.setAttribute('color', new THREE.BufferAttribute(col2, 3));
    dg.setIndex(idx);
    const dm = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uS: { value: 1 }, uMap: { value: tex }, uTan: { value: 0.25 }, uH: { value: 800 }, uPx: { value: dense ? 16 : 28 }, uBP: { value: 60 } },   // uBP was never set: the cup could never ride the stretched beam top (DISC_V)
      vertexShader: DISC_V, fragmentShader: DISC_F,
      vertexColors: true, transparent: true, depthWrite: false, depthTest: dense,   // dense lamps SIT on the houses: behind a roof they hide (s9). review-8 shipped this inverted (!dense) — the carpet kept painting the roads
    });
    dm.userData.noDim = true;
    const disc = new THREE.Mesh(dg, dm);
    disc.frustumCulled = false;
    disc.renderOrder = 6;
    L.group.add(disc);
    L.disc = { mesh: disc, mat: dm };
  }
  const SPHERE_GEO = new THREE.SphereGeometry(12, 6, 5);

  /* ---------- assemble one layer ---------- */
  function makeLayer(def) {
    const L = {
      id: def.id, def, group: new THREE.Group(), lines: [], draps: [], spheres: [],
      shell: null, colsMat: null, disc: null, ptPool: null, moving: [], masts: [], ranges: [], itemIds: [],
      outlineNote: null,
      ptCount: 0, s: 0, t0: 0, on: false, styleOff: new Set(),
      bboxByItem: new Map(), picks: [], yearF: null, yearDraps: false, order: 0,
      markerList: [], icon: LAYER_ICON[def.id] || def.icon,
    };
    L.group.visible = false;
    scene.add(L.group);
    const own = LAYER_COLOURS[def.id] || (def.legend.find((lg) => lg.colour) || {}).colour || FALLBACK;
    // one colour per legend entry (TASK_TYPES): a style-less item and a
    // whole-island note (geometry "island") keep the layer colour, as before
    const entries = def.items.map((item) => ({
      item,
      colour: item.geometry.type === 'island' || !item.style ? own : entryColour(def, item.style),
    }));
    for (const e of entries) if (e.item.geometry.type === 'lines') buildLines(L, e.item, e.colour);
    for (const e of entries) if (e.item.geometry.type === 'polygons') buildPolygons(L, e.item, e.colour);
    buildBuildings(L, entries.filter((e) => e.item.geometry.type === 'buildings'));
    const pts = entries.filter((e) => e.item.geometry.type === 'points');
    buildMarkers(L, pts);
    if (def.id === 'digital') {                    // "About the whole island" must glow the coastline itself
      const oP = densify([...data.island.outline, data.island.outline[0]], 8);   // (director 04:30 B) — the row
      const oPos = [], oCa = [];                   // glowed nothing at all (s7, the standing test FAIL)
      const oc = new THREE.Color(glow(own, 1.1, 0.5));
      for (let i = 1; i < oP.length; i++) {
        oPos.push(oP[i - 1][0], gy(oP[i - 1][0], oP[i - 1][1]) + 0.5, oP[i - 1][1],
          oP[i][0], gy(oP[i][0], oP[i][1]) + 0.5, oP[i][1]);
        for (let k = 0; k < 2; k++) oCa.push(oc.r, oc.g, oc.b);
      }
      const oG = new LineSegmentsGeometry();
      oG.setPositions(new Float32Array(oPos));
      oG.setColors(new Float32Array(oCa));
      const oM = lineMat({ w: 1.5 }, 0.55);             // a faint glow (04:30 B), not a floodlight ribbon
      oM.userData.maxPx = 4;
      const oL = new Line2(oG, oM);
      oL.computeLineDistances();
      oL.frustumCulled = false;
      L.group.add(oL);
      L.outlineNote = { line: oL, mat: oM };
    }
    for (const it of def.items) if (!L.bboxByItem.has(it.id) && it.geometry.type === 'island') L.bboxByItem.set(it.id, OUTLINE.bbox);
    L.shapeOf = new Map(def.items.map((i) => [i.id, shapeKey(i.geometry)]));
    for (const d of L.draps) if (d.year !== null) L.yearDraps = true;
    applyYearTo(L, L.yearF !== null ? L.yearF : 2025);
    return L;
  }
  function applyYearTo(L, y) {
    const best = new Map();
    for (const d of L.draps) if (d.year !== null && d.year <= y) {
      const cur = best.get(d.item.style);
      if (!cur || d.year > cur) best.set(d.item.style, d.year);
    }
    for (const d of L.draps) if (d.year !== null) d.yearSel = best.get(d.item.style) === d.year;
  }

  /* ---------- picking ---------- */
  function refreshPicks() {
    pickables.length = 0;
    for (const L of layers.values()) {
      if (!L.on) continue;
      for (const o of L.picks) pickables.push(o);
      for (const d of L.draps) if (!pickables.includes(d.mesh)) pickables.push(d.mesh);
      for (const s of L.spheres) { s.updateMatrixWorld(true); pickables.push(s); }
    }
  }
  function layerOf(o) {
    for (const L of layers.values()) {
      if (L.picks.includes(o) || L.spheres.includes(o)) return L;
      for (const d of L.draps) if (d.mesh === o || d.border === o) return L;
    }
    return null;
  }
  function idsOf(hit) {
    const o = hit.object;
    const L = layerOf(o);
    if (!L) return null;
    let id = null;
    if (o.userData.ids) id = o.userData.ids[0];
    else if (L.shell && o === L.shell.mesh) id = (L.shellByB.get(L.shell.triB[hit.faceIndex]) || [])[0];
    else {
      const e = L.lines.find((le) => le.line === o);
      if (e) id = e.item.id;
      else {
        const d = L.draps.find((dd) => dd.mesh === o || dd.border === o);
        if (d) id = d.item.id;
      }
    }
    if (!id) return null;
    // every fact sharing this shape — several facts at one place open as one list
    const key = L.shapeOf.get(id);
    const ids = [];
    for (const l2 of layers.values()) {
      if (!l2.on) continue;
      for (const i2 of l2.itemIds) {
        if (l2.shapeOf.get(i2) === key && !l2.styleOff.has(styleOf(l2, i2))) ids.push(i2);
      }
    }
    return { ids: [...new Set(ids.length ? ids : [id])], layerId: L.id };
  }
  function styleOf(L, id) {
    const it = L.def.items.find((i) => i.id === id);
    return it ? it.style : null;
  }

  function pickAt(cx, cy) {
    const r = renderer.domElement.getBoundingClientRect();
    raycaster.camera = camera;
    const st = controls.state();
    const dt0 = camera.position.distanceTo(new THREE.Vector3(st.tx || 0, 0, st.tz || 0));
    const wpPx = (2 * dt0 * Math.tan((camera.fov * Math.PI) / 360)) / (r.height || 1);
    raycaster.params.Line2.threshold = Math.max(2, 10 * wpPx);   // 10 px tolerance
    raycaster.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -(((cy - r.top) / r.height) * 2 - 1)), camera);
    for (const hit of raycaster.intersectObjects(pickables, false)) {
      const o = hit.object;
      if (!o.visible || (o.parent && !o.parent.visible)) continue;
      const res = idsOf(hit);
      if (res) return res;
    }
    return null;
  }

  let lastHover = 0;
  renderer.domElement.addEventListener('pointermove', (ev) => {
    if (performance.now() - lastHover < 45) return;
    lastHover = performance.now();
    const res = pickAt(ev.clientX, ev.clientY);
    hoverIds = res ? res.ids : [];
    for (const cb of onHover) cb(res ? { ...res, x: ev.clientX, y: ev.clientY } : null);
  });
  renderer.domElement.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const x0 = ev.clientX, y0 = ev.clientY;
    const up = (e2) => {
      renderer.domElement.removeEventListener('pointerup', up);
      if (Math.hypot(e2.clientX - x0, e2.clientY - y0) > 6) return;   // a drag, not a click
      const res = pickAt(e2.clientX, e2.clientY);
      for (const cb of onClick) cb(res ? { ...res, x: e2.clientX, y: e2.clientY } : null);
    };
    renderer.domElement.addEventListener('pointerup', up);
  });

  /* ---------- per frame ---------- */
  const clock = new THREE.Clock();
  function tick() {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, clock.getDelta());
    const now = performance.now() / 1000;
    const cv = renderer.domElement;
    const lst = controls.state();
    const ldist = camera.position.distanceTo(_tv3.set(lst.tx || 0, 0, lst.tz || 0));
    const mPerPx = (2 * ldist * Math.tan((camera.fov * Math.PI) / 360)) / (cv.clientHeight || 1);
    for (const m of lineMats) {                            // world width, but never under
      m.resolution.set(cv.clientWidth || 1, cv.clientHeight || 1);   // 4 px on screen
      if (m.userData.move) {                               // moving boat routes are kept THIN and fine:
        m.linewidth = Math.min(Math.max(m.userData.w || 3, mPerPx * 2), mPerPx * 4);   // 9 fairway routes at
        m.dashSize = Math.min(Math.max(m.userData.dash[0], mPerPx * 10), mPerPx * 16);   // 4 px × 50 % duty
        m.gapSize = Math.min(Math.max(m.userData.dash[1], mPerPx * 12), mPerPx * 18);    // overlapped into one
                                                                                          // blue comb (s8): thinner
                                                                                          // and gap ≥ dash now
      } else {
        m.linewidth = Math.max(m.userData.w || 3, mPerPx * (m.userData.minPx || 0));
        if (m.userData.maxPx) m.linewidth = Math.min(m.linewidth, mPerPx * m.userData.maxPx);   // screen-line ceiling
      }
    }
    const hiNow = hiIds && hiIds.length ? hiIds : hoverIds;
    const key = hiNow.join(',');
    if (key !== hiKey) { hiKey = key; applyHighlight(hiNow); }
    const ons = [...layers.values()].filter((l) => l.on).sort((a, b) => a.order - b.order);
    const fillA = ons.length >= 2 ? 0.10 : 0.35;              // 35 % fill (TASK_NOW 4); stacked layers calm it to 10 %
    const strength = (L) => ons.length < 2 || ons[ons.length - 1] === L ? 1
      : ons[ons.length - 2] === L && ons.length > 2 ? 0.8 : 0.62;
    for (const L of layers.values()) {
      L.s = lerp(L.s, L.on ? 1 : 0, Math.min(1, dt * 8));
      if (L.s < 0.01 && !L.on) { if (L.group.visible) { L.group.visible = false; refreshPicks(); } continue; }
      L.group.visible = true;
      const t = now - L.t0, us = L.s * strength(L);
      const grow = REDUCED ? 1 : Math.min(1, t / 1.2);
      for (const e of L.lines) {
        const vis = us > 0.02 && !L.styleOff.has(e.item.style);
        e.line.visible = vis;
        e.geo.instanceCount = Math.max(0, Math.floor(e.segN * grow));
        e.mat.opacity = 0.9 * us * (hiNow.includes(e.item.id) ? 1.45 : 1);
      }
      for (const m of L.moving) m.dashOffset = (m.dashOffset + dt * 4) % (m.dashSize + m.gapSize);
      for (const d of L.draps) {
        const tgt = L.styleOff.has(d.item.style) || d.yearSel === false ? 0 : 1;
        if (Math.abs(d.op - tgt) > 0.003) d.op = lerp(d.op, tgt, Math.min(1, dt * 5));
        else d.op = tgt;
        const vis = d.op > 0.02 && us > 0.02;
        d.mesh.visible = vis;
        d.border.visible = vis;
        d.mat.uniforms.uTime.value = t;
        d.mat.uniforms.uS.value = us * d.op;
        d.mat.uniforms.uB.value = hiNow.includes(d.item.id) ? 1 : 0;
        d.mat.uniforms.uA.value = L.id === 'water' ? fillA * 0.45 : fillA;  // water is a SEA area: over land it is a thin tint, not the s6 flood veil
        d.bmat.opacity = 0.95 * us * d.op;
      }
      if (L.shell) {
        const vis = us > 0.02;
        L.shell.mesh.visible = vis;
        L.shell.pool.visible = vis;
        L.shell.mesh.material.uniforms.uTime.value = REDUCED ? 9e9 : t;
        L.shell.pool.material.uniforms.uTime.value = REDUCED ? 9e9 : t;
        L.shell.mesh.material.uniforms.uS.value = us;
        L.shell.pool.material.uniforms.uS.value = us;
      }
      if (L.ptPool) {
        L.ptPool.visible = us > 0.02;
        L.ptPool.material.uniforms.uTime.value = REDUCED ? 9e9 : t;
        L.ptPool.material.uniforms.uS.value = us;
      }
      if (L.colsMat) {
        L.colsMat.visible = us > 0.02;
        L.colsMat.material.uniforms.uTime.value = REDUCED ? 9e9 : t;
        L.colsMat.material.uniforms.uS.value = us;
        L.colsMat.material.uniforms.uTan.value = Math.tan((camera.fov * Math.PI) / 360);
        L.colsMat.material.uniforms.uH.value = cv.clientHeight || 1;
        L.colsMat.material.uniforms.uW.value = 4;            // beam: a calm 4 px at any distance (TASK_NOW 4)
      }
      for (const e of L.masts) {                           // lattice towers fade in with the layer
        e.line.visible = us > 0.02;
        e.mat.opacity = 0.95 * us * (hiNow.includes(e.item.id) ? 1.4 : 1);
      }
      if (L.outlineNote) {                           // whole-island notes: the coast glows in the layer colour
        L.outlineNote.line.visible = us > 0.02;
        L.outlineNote.mat.opacity = 0.62 * us;
      }
      if (L.disc) {
        L.disc.mesh.visible = us > 0.02;
        L.disc.mat.uniforms.uTime.value = REDUCED ? 9e9 : t;
        L.disc.mat.uniforms.uS.value = us;
        L.disc.mat.uniforms.uTan.value = Math.tan((camera.fov * Math.PI) / 360);
        L.disc.mat.uniforms.uH.value = cv.clientHeight || 1;
      }
    }
  }

  // hover / legend highlight: brighten the colour ranges of the merged meshes
  function applyHighlight(ids) {
    const set = new Set(ids);
    for (const L of layers.values()) {
      for (const r of L.ranges) {
        const mesh = r.kind === 'shell' ? L.shell && L.shell.mesh
          : r.kind === 'pool' ? L.shell && L.shell.pool
            : r.kind === 'col' ? L.colsMat : L.disc && L.disc.mesh;
        if (!mesh) continue;
        const attr = mesh.geometry.attributes.color;
        const base = (L.baseCols = L.baseCols || new Map()).get(mesh)
          || ((L.baseCols.set(mesh, Float32Array.from(attr.array)), L.baseCols.get(mesh)));
        const lit = r.ids.some((i) => set.has(i)) ? 1.8 : 1;
        if ((r._lit = (r._lit || 1), r._lit === lit)) continue;
        r._lit = lit;
        for (let i = r.a * 3; i < r.b * 3; i++) attr.array[i] = Math.min(1, base[i] * lit);
        attr.needsUpdate = true;
      }
      for (const e of L.lines) {
        const attr = e.line.geometry.attributes.instanceColorStart;
        if (!attr) continue;
        const base = (L.baseCols = L.baseCols || new Map()).get(attr.data)
          || ((L.baseCols.set(attr.data, Float32Array.from(attr.data.array)), L.baseCols.get(attr.data)));
        const lit = set.has(e.item.id) ? 1.5 : 1;
        if ((e._lit = (e._lit || 1), e._lit === lit)) continue;
        e._lit = lit;
        for (let i = 0; i < base.length; i++) attr.data.array[i] = Math.min(1, base[i] * lit);
        attr.data.needsUpdate = true;
      }
    }
  }

  tick();                                                 // start the layer render loop
  // Fly so the lit box sits in the FREE screen part between the panels (director
  // 16:10): the free area is x 302..1130 px of the 1500 px window (#left 288+14,
  // #right 356+14), centre 716 px; the test counts x 310..1110, y 60..760. The
  // old fixed pushes (0.07·viewWidth sideways, (0.06+lift)·dist toward the
  // camera) threw the box off both — the lit houses of community/seasons/asked
  // sat outside the counted strip (0.06-0.16 % against 0.25 % needed). Now the
  // TARGET is solved so the box centre projects onto the free-area centre, and
  // the distance is found by projecting all 8 world-AABB corners until they sit
  // inside the fit rect (80 % of the counted strip = the 20 % margin): never
  // below 120 m so a lone building shows whole, never past the 2600 m island
  // view. floor = min span (m).
  const FREE = { NX: -0.0453, NY: 0, MX: 0.4267, MY: 0.6512 };   // free-area centre; 80 % of the counted strip's half-extents
  function frameBox(bb, floor) {
    const { NX, NY, MX, MY } = globalThis.__frameRect?.() || FREE;   // ui.js: folded menu, phone
    const K = Math.tan((camera.fov * Math.PI) / 360);     // vertical half-angle tan
    const A = camera.aspect || 1.6;
    const st = controls.state();
    const sy = Math.sin(st.yaw), cy = Math.cos(st.yaw);
    const p = THREE.MathUtils.clamp(st.pitch || (32 * Math.PI) / 180, (14 * Math.PI) / 180, (80 * Math.PI) / 180);
    const sp = Math.sin(p), cp = Math.cos(p);
    const cx = (bb.x0 + bb.x1) / 2, cz = (bb.z0 + bb.z1) / 2, yMid = ((bb.yLo || 0) + (bb.yHi || 0)) / 2;
    const dx = bb.x1 - bb.x0, dz = bb.z1 - bb.z0;
    const wExt = dx * Math.abs(cy) + dz * Math.abs(sy);   // screen-horizontal extent for THIS yaw (TASK_NOW 5)
    const dExt = dx * Math.abs(sy) + dz * Math.abs(cy);   // and the depth extent
    // The target that puts the box centre on (NX, NY) at this distance: m along
    // the azimuth (sin yaw, cos yaw) — the height correction yMid/tan p at NY = 0
    // — and n along the screen-right ground direction (cos yaw, -sin yaw);
    // d0 = dist - m·cp - yMid·sp is the box centre's depth.
    const aim = (dist) => {
      const m = (NY * K * (dist - yMid * sp) - yMid * cp) / (NY * K * cp - sp);
      const n = NX * K * A * (dist - m * cp - yMid * sp);
      return [cx - m * sy - n * cy, cz - m * cy + n * sy];
    };
    let dist = Math.max(wExt / (2 * MX * K * A), (dExt * sp) / (2 * MY * K), floor, 120);
    for (let it = 0; it < 14 && dist < 2600; it++) {
      const [tx, tz] = aim(dist);
      const ex = tx + dist * sy * cp, ey = dist * sp, ez = tz + dist * cy * cp;   // the eye
      let over = 0;
      for (let c = 0; c < 8 && over <= 1; c++) {
        const vx = (c & 1 ? bb.x1 : bb.x0) - ex, vy = (c & 2 ? (bb.yHi || 0) : (bb.yLo || 0)) - ey, vz = (c & 4 ? bb.z1 : bb.z0) - ez;
        const zv = -(vx * sy * cp + vy * sp + vz * cy * cp);                      // depth along the view axis
        if (zv <= 0) { over = 9; break; }
        over = Math.max(over, Math.abs((vx * cy - vz * sy) / (zv * K * A) - NX) / MX,
          Math.abs((-vx * sy * sp + vy * cp - vz * cy * sp) / (zv * K) - NY) / MY);
      }
      if (over <= 1) break;
      dist = Math.min(dist * Math.min(over, 1.5), 2600);
    }
    dist = THREE.MathUtils.clamp(dist, 120, 2600);
    const [tx, tz] = aim(dist);
    controls.focus(tx, tz, dist);
  }

  /* ---------- public api ---------- */
  return {
    show(id) {
      let L = layers.get(id);
      if (!L) {
        const def = data.layers.find((l) => l.id === id);
        if (!def) return;
        L = makeLayer(def);
        layers.set(id, L);
      }
      L.on = true;
      L.order = ++seq;
      L.t0 = performance.now() / 1000;
      refreshPicks();
    },
    hide(id) {
      const L = layers.get(id);
      if (L) { L.on = false; refreshPicks(); }
    },
    visible() { return [...layers.values()].filter((l) => l.on).map((l) => l.id); },
    hover(cb) { onHover.push(cb); },
    click(cb) { onClick.push(cb); },
    setYear(y) {
      for (const L of layers.values()) {
        L.yearF = y;
        if (L.yearDraps) applyYearTo(L, y);
      }
    },
    setStyle(id, style, on) {
      const L = layers.get(id);
      if (!L) return;
      if (on) L.styleOff.delete(style); else L.styleOff.add(style);
      refreshPicks();
    },
    highlight(ids) { hiIds = ids || null; },
    showOutline(on) { OUTLINE.line.visible = !!on; },
    focus(itemId) {
      const bb = bboxFor(itemId);
      if (!bb) return;
      // like frame(): a route that runs out to the mainland must not drag the
      // camera over open sea, so the box is cut to the island and a margin
      const IB = OUTLINE.bbox, P = 240;
      const cut = { ...bb, x0: Math.max(bb.x0, IB.x0 - P), x1: Math.min(bb.x1, IB.x1 + P), z0: Math.max(bb.z0, IB.z0 - P), z1: Math.min(bb.z1, IB.z1 + P) };
      const wide = Math.hypot(cut.x1 - cut.x0, cut.z1 - cut.z0) > 1200 && VILLAGE;     // a route: show the harbour it serves
      frameBox(wide || !(cut.x1 >= cut.x0 && cut.z1 >= cut.z0) ? (VILLAGE || bb) : cut, 18);
    },
    frame(id) {                                           // on show: frame the layer's shapes
      const L = layers.get(id);
      if (!L) return;
      if (!L.lines.length && !L.draps.length && !L.shell && VILLAGE) {
        let bb = VILLAGE;                                       // director B: a small-point layer frames the
        let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, n = 0;    // village, not its 1 km mast spread — but
        let yHi = 0;                                            // the points' own box, when that is the tighter
        for (const b of L.bboxByItem.values()) if ((b.yHi || 0) > yHi) yHi = b.yHi;   // the mast/beam tops (s7)
        for (const it of L.def.items) if (it.geometry.type === 'points')
          for (const p of it.geometry.points)                   // director 04:30 B: CLOSER still. The lit
            if (d2(p[0], p[1], HARBOUR.x, HARBOUR.y) <= 330) {  // points' own box, when that is the tighter
              n++; x0 = Math.min(x0, p[0] - 55); x1 = Math.max(x1, p[0] + 55);   // view: pad 55 — the fit's
              z0 = Math.min(z0, p[1] - 55); z1 = Math.max(z1, p[1] + 55);        // 20 % margin is the surround
            }                                                   // (digital: 110 m box, not 220 m)
        if (n && Math.max(x1 - x0, z1 - z0) < Math.max(VILLAGE.x1 - VILLAGE.x0, VILLAGE.z1 - VILLAGE.z0))
          bb = { x0, x1, z0, z1, yLo: 0, yHi };
        frameBox(bb, 150);                                      // the lattice + beacon must sit INSIDE the frame (s7)
        return;
      }
      const P = 240, IB = OUTLINE.bbox;                    // island ± pad: shapes far out on the
      const hid = new Set();                               // sea must never drag the camera off it;
      for (const d of L.draps) if (d.yearSel === false) hid.add(d.item.id);   // and year-OFF areas must
      const bx = [];                                       // not steer the frame either (s5)
      let maxY = 0;
      for (const [iid, bb] of L.bboxByItem) {              // "the whole island" rows do not frame
        if (bb === OUTLINE.bbox || hid.has(iid)) continue;
        if ((bb.yHi || 0) > maxY) maxY = bb.yHi;           // the tallest lit shape (towers/masts: s7)
        bx.push({ x0: Math.max(bb.x0, IB.x0 - P), x1: Math.min(bb.x1, IB.x1 + P),
          z0: Math.max(bb.z0, IB.z0 - P), z1: Math.min(bb.z1, IB.z1 + P) });
      }
      if (!bx.length) { if (VILLAGE) frameBox(VILLAGE, 150); return; }   // every shape lost its box: frame the village (director B), never a dead camera
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const b of bx) { x0 = Math.min(x0, b.x0); x1 = Math.max(x1, b.x1); z0 = Math.min(z0, b.z0); z1 = Math.max(z1, b.z1); }
      const R = 520;
      const small = bx.filter((b) => Math.hypot(b.x1 - b.x0, b.z1 - b.z0) < 900);
      if (Math.max(x1 - x0, z1 - z0) > 700 && small.length >= 2) {
        let bc = null, bn = 0;                             // the dense group steers the view: work's SE
        for (const c of small) {                           // outliers and boats' route spread must not
          const ccx = (c.x0 + c.x1) / 2, ccz = (c.z0 + c.z1) / 2;   // drag it away from the lit mass
          let n = 0;
          for (const s of small) if (Math.hypot((s.x0 + s.x1) / 2 - ccx, (s.z0 + s.z1) / 2 - ccz) < R) n++;
          if (n > bn) { bn = n; bc = { cx: ccx, cz: ccz }; }
        }
        if (bc && bn >= 2 && bn >= small.length * 0.55) {
          x0 = 1e9; x1 = -1e9; z0 = 1e9; z1 = -1e9;
          for (const s of small) {
            if (Math.hypot((s.x0 + s.x1) / 2 - bc.cx, (s.z0 + s.z1) / 2 - bc.cz) > R) continue;
            x0 = Math.min(x0, s.x0); x1 = Math.max(x1, s.x1); z0 = Math.min(z0, s.z0); z1 = Math.max(z1, s.z1);
          }
          const pad = Math.max(25, 0.1 * Math.max(x1 - x0, z1 - z0));   // the fit's 20 % margin is the surround: a tight cluster keeps the camera close (work's SE, boats' quay drapes stay large)
          x0 -= pad; x1 += pad; z0 -= pad; z1 += pad;
        }
      }
      if (isFinite(x0)) frameBox({ x0, x1, z0, z1, yLo: 0, yHi: maxY }, 180);  // never below 180 m; the corner fit keeps the tower tops inside
    },
  };

  function bboxFor(itemId) {
    for (const L of layers.values()) { const b = L.bboxByItem.get(itemId); if (b) return b; }
    for (const def of data.layers) {
      const it = def.items.find((i) => i.id === itemId);
      if (!it) continue;
      const g = it.geometry;
      if (g.type === 'lines') return bboxOf(g.lines);
      if (g.type === 'polygons') return bboxOf([g.rings[0].outer]);
      if (g.type === 'points') { const p = g.points[0]; return { x0: p[0] - 8, x1: p[0] + 8, z0: p[1] - 8, z1: p[1] + 8 }; }
      if (g.type === 'buildings' && g.index.length) {
        const rings = g.index.map((i) => scaledRing(buildings[i])).filter(Boolean);
        if (rings.length) return bboxOf(rings);
      }
      if (g.type === 'island') return OUTLINE.bbox;
    }
    return null;
  }

}
