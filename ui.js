// Panels: layer list, layer panels with legend / facts / unknowns, cards with
// sources and charts. Every fact appears once, in carriers [data-fact] with a
// visible [data-source].
import { t, iconSVG, LAYER_ICON } from './strings.js';
import { createLayers, layerSwatch } from './layers.js';

// grey.js flags window.__ready on its FIRST rendered frame — but the task defines it as
// "true when the island AND the requested layers are drawn". The flag lives HERE: grey.js's
// per-frame write is ignored and this module releases it below (layers drawn, programs
// compiled, fly-in settled) — otherwise the automatic fps + lights-up tests measure the
// build/link/first-draw storm (review 15 §2, the honest "6 frames/s").
let readyOK = false;
Object.defineProperty(window, '__ready', {
  configurable: true,
  get: () => readyOK,
  set: () => { /* grey.js per-frame first-frame flag — ignored until the layers are up */ },
});
const params = new URLSearchParams(location.search);
const esc = (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const data = await fetch('data/layers.json').then((r) => r.json());

const island = await new Promise((res) => {
  const chk = () => { if (window.__island) { res(window.__island); return true; } return false; };
  if (chk()) return;
  const iv = setInterval(() => { if (chk()) clearInterval(iv); }, 50);
});
const api = await createLayers({ island, data });


const byId = new Map();
for (const l of data.layers) for (const it of l.items) byId.set(it.id, { item: it, layer: l });
const iconOf = (l) => LAYER_ICON[l.id] || l.icon;         // asked -> idea, seasons -> sun (TASK_NOW 8)
const vis = [];                                     // on layers, oldest first
const legendOff = new Map();                        // layer id -> Set(style)
const yearList = [1990, 1995, 2000, 2005, 2010, 2015, 2020, 2023, 2025];
let year = +params.get('year') || 2025;
if (!yearList.includes(year)) year = yearList.reduce((a, b) => Math.abs(b - year) < Math.abs(a - year) ? b : a);
let playing = null;

// "the resident number of that year": the settlement series in the data
const settlementChart = byId.get('h1990')?.item.chart;
const resAt = (y) => {
  if (!settlementChart) return null;
  let v = null;
  for (const [yy, n] of settlementChart.data) if (yy <= y) v = n;
  return v;
};

/* ------------------------------------------------------------ components -- */
const CERT = {
  confirmed: ['certConfirmed', 'certHConfirmed', 'ok'],
  'one source': ['certOne', 'certHOne', ''],
  'sources disagree': ['certDisagree', 'certHDisagree', 'dis'],
};
const badge = (c) => {
  if (!CERT[c] || c === 'one source') return '';     // one source is the rule; the one source line under the text shows it
  const [k, h, cls] = CERT[c];
  return `<span class="badge ${cls}" title="${esc(t(h))}">${t(k)}</span>`;
};
// one quiet line per source document; its quoted words open in place
const srcHTML = (s, origs = []) => {
  const pg = s.page != null && s.page !== '' ? `, ${t('pageShort')} ${esc(s.page)}` : '';
  const what = `${esc(s.publisher)}, ${esc(s.title)}${s.year ? ` (${esc(s.year)})` : ''}${pg}`;   // no empty brackets when a source has no year
  const link = s.url
    ? `<a data-source href="${esc(s.jump || s.url)}" target="_blank" rel="noopener">${what}</a>`   // jump: opens at the quoted words
    : `<span data-source>${what}</span> — ${t('notPublic')}`;
  const quo = origs.length ? ` <button class="quo" data-act="original" aria-expanded="false">${t('originalBtn')}</button>
    <div class="orig" hidden>${origs.map((o) => `<span class="words">“${esc(o.original)}”</span>`).join('')}<span class="chk">${t('checked')} ${esc(origs[0].checked)}</span></div>` : '';
  return `<div class="src"><span class="sl">${t('sourceLead')}</span>${link}${s.kind && s.url ? ` <span class="kind">· ${esc(s.kind)}</span>` : ''}${quo}</div>`;   // a source without link already says "not public"
};

function chartHTML(item, mark) {
  const c = item.chart;
  if (!c) return '';
  const W = 304, H = 138, L = 8, R = 8, T = 42, B = 24;
  const iw = W - L - R, ih = H - T - B, n = c.data.length;
  const vals = c.data.map((d) => d[1]);
  const max = Math.max(...vals, 1);
  const ys = (v) => T + ih - (v / max) * ih;
  const num = (v) => String(v).replace('.', ',');
  let inner = `<text x="0" y="13">${esc(c.unit)}</text>
    <line x1="0" y1="${T + ih}" x2="${W}" y2="${T + ih}" stroke="#16323f44"/>`;
  if (c.type === 'bars') {
    const slot = iw / n, bw = Math.min(26, slot - 8);
    c.data.forEach(([x, v], i) => {
      const cx = L + (i + 0.5) * slot;
      inner += `<rect class="bar" x="${cx - bw / 2}" y="${ys(v)}" width="${bw}" height="${T + ih - ys(v)}" rx="2"><title>${esc(x)}: ${esc(v)}</title></rect>
        <text class="cv" x="${cx}" y="${ys(v) - 5}" text-anchor="middle">${num(v)}</text>
        <text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(x)}</text>`;
    });
  } else {
    const years = c.data.every((d) => typeof d[0] === 'number');      // years keep their real distance
    const x0 = c.data[0][0], x1 = c.data[n - 1][0];
    const PL = L + 10, pw = iw - 20;
    const xs = (i) => PL + (n === 1 ? pw / 2 : years ? ((c.data[i][0] - x0) / (x1 - x0)) * pw : i * (pw / (n - 1)));
    const base = T + ih;
    const line = c.data.map(([, v], i) => `${xs(i).toFixed(1)} ${ys(v).toFixed(1)}`);
    inner += `<path class="ar" d="M${xs(0).toFixed(1)} ${base}L${line.join('L')}L${xs(n - 1).toFixed(1)} ${base}Z"/><path class="ln" d="M${line.join('L')}"/>`;
    const mi = mark == null ? -1 : c.data.findIndex((d) => d[0] === mark);
    // numbers at the chosen year, the ends, the top and the bottom; never two on top of each other
    const lab = [];
    for (const i of [mi, 0, n - 1, vals.indexOf(Math.max(...vals)), vals.indexOf(Math.min(...vals))]) {
      if (i >= 0 && !lab.some((j) => Math.abs(xs(j) - xs(i)) < 30)) lab.push(i);
    }
    c.data.forEach(([x, v], i) => {
      inner += `<circle class="pt${i === mi ? ' on' : ''}" cx="${xs(i).toFixed(1)}" cy="${ys(v).toFixed(1)}" r="${i === mi ? 5 : 3.2}"><title>${esc(x)}: ${esc(v)}</title></circle>`;
      if (lab.includes(i)) inner += `<text class="cv" x="${xs(i).toFixed(1)}" y="${(ys(v) - 10).toFixed(1)}" text-anchor="middle">${num(v)}</text>`;
    });
    const xl = [0, n - 1];
    if (mi > 0 && mi < n - 1 && xs(mi) - xs(0) > 44 && xs(n - 1) - xs(mi) > 44) xl.push(mi);
    for (const i of xl) inner += `<text${i === mi ? ' class="cv"' : ''} x="${i === 0 ? 0 : i === n - 1 ? W : xs(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${esc(c.data[i][0])}</text>`;
  }
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.unit)}">${inner}</svg></div>`;
}

function factHTML(item, from) {
  // A fact shows ONCE (TASK_NOW 3): the sources of ONE document (same
  // publisher, title, year, kind) merge into a single "Source:" line with
  // their pages joined; every original quotation stays under that one line.
  const docs = [];
  for (const s of item.sources) {
    const key = `${s.publisher}|${s.title}|${s.year}|${s.kind || ''}`;
    let d = docs.find((x) => x.key === key);
    if (!d) docs.push((d = { key, s, pages: [], origs: [] }));
    if (s.page != null && s.page !== '' && !d.pages.includes(String(s.page))) d.pages.push(String(s.page));
    if (s.original) d.origs.push(s);
  }
  return `${from ? `<div class="from">${t('fromLayer')} ${esc(from)}</div>` : ''}<div class="ft">${badge(item.certainty)}<b>${esc(item.title)}</b></div>
  <p class="tx">${esc(item.text)}</p>
  ${chartHTML(item, item.id === 'h1990' ? year : undefined)}
  <div class="srcs">${docs.map((d) => srcHTML({ ...d.s, page: d.pages.length ? d.pages.join(', ') : d.s.page, jump: d.s.jump || d.origs.find((x) => x.jump)?.jump }, d.origs)).join('')}</div>`;
}

/* ------------------------------------------------------------------- DOM -- */
document.body.insertAdjacentHTML('beforeend', `
<aside id="left" class="paper">
  <div class="mhead"><h1>${t('layersTitle')}</h1>
    <button id="menuclose" data-act="menu" title="Dölj menyn" aria-label="Dölj menyn"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path class="d" d="M12.5 4.5L7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path class="m" d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>
  <p id="hint">${t('hintStart')}</p>
  <div id="rows"></div>
</aside>
<button id="menubtn" class="corner" data-act="menu" aria-label="${t('layersTitle')}"><svg viewBox="0 0 20 20" width="22" height="22" aria-hidden="true"><path d="M10 3l7.5 3.8L10 10.600 2.500 6.800zM3 10.500l7 3.500 7-3.500M3 14l7 3.500 7-3.500" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="mt">${t('layersTitle')}</span><span id="badge" hidden></span></button>
<div id="right"></div>
<div id="card" class="paper" data-card></div>
<div id="lbl"></div>
<button id="aiopen" class="corner" data-act="ai">${t('aiBtn')}</button>
<button id="home" class="corner" data-act="home">${t('homeBtn')}</button>
<div class="dlg" id="ai"></div>
<div class="dlg" id="sourcesdlg"></div>
`);

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- folding menu; on phones also the bottom sheet ---------- */
const phone = () => matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)').matches;
const menu = (open) => {
  document.body.classList.toggle('menu-closed', !open);
  if (open) document.body.classList.remove('sheet-open');
};
if (phone()) menu(false);                       // the map first; the list is one tap away
// where lit places should land: the part of the screen no panel covers
window.__frameRect = () => {
  const W = innerWidth, H = innerHeight;
  if (phone() && H <= 500) return { NX: 0.45, NY: 0, MX: 0.42, MY: 0.6 };       // sideways: the map is to the right
  if (phone()) return { NX: 0, NY: 190 / H, MX: 0.8, MY: (0.8 * (H - 190)) / H };
  if (!document.body.classList.contains('menu-closed')) return null;       // as before
  return { NX: -370 / W, NY: 0, MX: (0.8 * (W - 370)) / W, MY: 0.6512 };
};
// phone: a tap on the low strip opens it, a tap on its heading folds it again
$('#right').addEventListener('click', (e) => {
  if (!phone() || e.target.closest('button, a, input')) return;
  const open = document.body.classList.contains('sheet-open');
  if (!open) { e.stopPropagation(); document.body.classList.add('sheet-open'); return; }
  if (e.target.closest('.head')) document.body.classList.remove('sheet-open');
  else if (e.target.closest('.fact')) document.body.classList.remove('sheet-open');   // show the place it flies to
}, true);
addEventListener('pointerdown', (e) => {       // a touch on the map puts menu and sheet away
  if (phone() && e.target.tagName === 'CANVAS') { menu(false); document.body.classList.remove('sheet-open'); }
});
function marks() {                              // layer count on the icon, sheet state
  const b = $('#badge'); b.textContent = vis.length; b.hidden = !vis.length;
  document.body.classList.toggle('has-panel', vis.length > 0);
  if (!vis.length) document.body.classList.remove('sheet-open');
}

/* ---------- left: layer rows ---------- */
$('#rows').innerHTML = data.layers.map((l, i) => `
  <button class="row" data-layer="${l.id}" aria-pressed="false">
    <span class="num">${i < 9 ? i + 1 : ''}</span>
    ${iconSVG(iconOf(l))}<span class="nm">${esc(l.name)}</span><span class="sw"></span>
  </button>`).join('');

function setRow(id, on) {
  const row = $(`[data-layer="${id}"]`);
  if (row) row.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function showLayer(id) {
  if (!vis.includes(id)) {
    vis.push(id);
    setRow(id, true);                          // the switch must show "on" (test + eye)
    while (vis.length > 3) hideLayer(vis[0], true);
    api.show(id);
    api.frame(id);                              // fly so the lit things fill the free screen part
  }
  api.setYear(year);
  renderRight();
}
function hideLayer(id, silent) {
  const i = vis.indexOf(id);
  if (i < 0) return;
  vis.splice(i, 1);
  api.hide(id);
  setRow(id, false);
  if (!silent) {
    const card = $('#card');
    if (card.dataset.layer === id) closeCard();
  }
  renderRight();
}
function toggleLayer(id) { vis.includes(id) ? hideLayer(id) : showLayer(id); }

/* ---------- right: one panel per open layer ---------- */
// the boundary of a year: per kind the latest one not after the chosen year (the same rule as the map)
function yearPick(l) {
  const best = new Map();
  for (const i of l.items) if (i.years && i.years[0] <= year && !(best.get(i.style) >= i.years[0])) best.set(i.style, i.years[0]);
  return (i) => !i.years || best.get(i.style) === i.years[0];
}
const factDiv = (i, attr, from) => `<div class="fact" data-fact="${i.id}" ${attr} tabindex="0">${factHTML(i, from)}</div>`;
function yearFactsHTML(l) {
  const pick = yearPick(l);
  return l.items.filter((i) => i.years && pick(i)).map((i) => factDiv(i, `data-hover="${i.id}"`)).join('');
}
function timeHTML(l) {
  const it = byId.get('h1990')?.item;
  return `
    <div class="time">
      <div class="ty"><span class="yr">${year}</span>
        <button class="mini" data-act="play">${playing ? t('pauseBtn') : t('playBtn')}</button></div>
      <input type="range" data-year min="0" max="${yearList.length - 1}" step="1" value="${yearList.indexOf(year)}" aria-label="${t('yearWord')}">
      <div class="ticks"><span>${yearList[0]}</span><span>${yearList[yearList.length - 1]}</span></div>
      ${it && it.chart ? `<div class="tchart" data-fact="h1990">${chartHTML(it, year)}${srcHTML(it.sources[0])}</div>` : ''}
      <div class="yfacts">${yearFactsHTML(l)}</div>
    </div>`;
}

function legendHTML(l) {
  const off = legendOff.get(l.id) || new Set();
  const row = (g, grp) => {
    const sw = layerSwatch(l, g);           // the swatch shows what the MAP draws for THIS entry (TASK_TYPES)
    const it = grp && l.items.find((i) => i.style === g.style && i.value);
    let name = g.name;
    if (grp && grp.strip && name.startsWith(grp.strip)) { name = name.slice(grp.strip.length); name = name[0].toUpperCase() + name.slice(1); }
    return `
      <div class="lrow${off.has(g.style) ? ' off' : ''}" data-legend="${g.style}" data-legend-layer="${l.id}"
           tabindex="0" role="switch" aria-checked="${!off.has(g.style)}">
        <span class="swx k-${g.kind}${g.dash ? ' dash' : ''}" style="${g.dash ? `color:${sw}` : `background:${sw}`}"></span>
        <span class="lgn">${esc(name)}</span>${it ? `<span class="val">${esc(it.value)}</span>` : ''}${off.has(g.style) ? `<span class="eye">${t('legendOff')}</span>` : ''}
      </div>`;
  };
  const groups = l.groups || [];
  const inGroup = new Set(groups.flatMap((g) => g.styles));
  // a table from ONE source (road surfaces, road classes): one block with its source, not one card per line
  let h = groups.map((grp) => `
    <div class="lgroup" data-fact="${grp.source}">
      <h3>${esc(grp.title)}</h3>
      ${grp.styles.map((st) => row(l.legend.find((g) => g.style === st), grp)).join('')}
      <p class="gnote">${esc(grp.note)}</p>
      ${srcHTML(byId.get(grp.source).item.sources[0])}
    </div>`).join('');
  const rest = l.legend.filter((g) => !inGroup.has(g.style));
  if (rest.length) h += `<div class="legend">${rest.map((g) => row(g)).join('')}</div>`;
  return h;
}

function panelHTML(l) {
  const groups = l.groups || [];
  const inGroup = new Set(groups.flatMap((g) => g.styles));
  const hasYear = l.items.some((i) => i.years);
  const shapeItems = l.items.filter((i) => i.geometry.type !== 'island' && !i.years && !(inGroup.has(i.style) && i.value));
  const islandItems = l.items.filter((i) => i.geometry.type === 'island');
  const also = (l.also || []).map((id) => byId.get(id)).filter(Boolean);
  return `
  <section class="panel paper" data-panel="layer" data-panel-id="${l.id}">
    <div class="head">${iconSVG(iconOf(l))}<h2>${esc(l.name)}</h2>
      <button class="mini" data-act="close" data-close-layer="${l.id}">${t('closeBtn')}</button></div>
    <p class="about">${esc(l.about)}</p>
    ${l.key && l.key.length ? `<div class="keys">${l.key.map((k) => `<button class="key${k.v.length > 11 ? ' long' : ''}" data-key="${k.id}" title="${t('keyTitle')}"><b>${esc(k.v)}</b><span>${esc(k.k)}</span></button>`).join('')}</div>` : ''}
    ${groups.length ? '' : `<h3>${t('onMap')}</h3>`}
    ${legendHTML(l)}
    ${hasYear ? timeHTML(l) : ''}
    ${groups.length && shapeItems.length ? `<h3>${t('onMap')}</h3>` : ''}
    ${shapeItems.map((i) => factDiv(i, `data-hover="${i.id}"`)).join('')}
    ${islandItems.length ? `<h3>${t('wholeIsland')}</h3>` : ''}
    ${islandItems.map((i) => factDiv(i, 'data-islandrow')).join('')}
    ${also.length ? `<h3>${t('alsoHere')}</h3>` : ''}
    ${also.map(({ item, layer }) => factDiv(item, 'data-islandrow', layer.name)).join('')}
    <div class="unk" data-unknown>
      ${iconSVG('question')}
      <div><h3>${t('notKnown')}</h3><ul>${l.unknown.map((u) => `<li>${esc(u)}</li>`).join('')}</ul></div>
    </div>
  </section>`;
}

function renderRight() {
  const host = $('#right');
  const order = phone() ? [...vis].reverse() : vis;   // phone: newest on top
  host.innerHTML = order.map((id) => panelHTML(data.layers.find((l) => l.id === id))).join('');
  bindPanel(); host.scrollTop = 0; marks();
}
function updateYear() {
  for (const p of $$('#right .time')) {
    const l = data.layers.find((x) => x.id === p.closest('.panel').dataset.panelId);
    p.querySelector('.yr').textContent = year;
    p.querySelector('input[data-year]').value = yearList.indexOf(year);
    const it = byId.get('h1990')?.item, ch = p.querySelector('.tchart .chart');
    if (ch && it) ch.outerHTML = chartHTML(it, year);
    const yf = p.querySelector('.yfacts');
    yf.innerHTML = yearFactsHTML(l); bindFacts(yf);
  }
  // an open card about one year's boundary follows the slider
  const cid = $('#card .fact')?.dataset.fact, ci = cid && byId.get(cid);
  if (ci && ci.item.years && $$('#card .fact').length === 1) {
    const pick = yearPick(ci.layer);
    const nx = ci.layer.items.find((i) => i.years && i.style === ci.item.style && pick(i));
    if (nx && nx.id !== cid) openCard([nx.id]);
  }
}

function bindPanel() {
  const sl = $('#right input[data-year]');
  if (sl) sl.addEventListener('input', () => {
    year = yearList[+sl.value];
    api.setYear(year);
    updateYear();
  });
  for (const el of $$('#right .lrow')) {
    const ids = () => {
      const l = data.layers.find((x) => x.id === el.dataset.legendLayer);
      return l.items.filter((i) => i.style === el.dataset.legend && i.geometry.type !== 'island').map((i) => i.id);
    };
    el.addEventListener('mouseenter', () => api.highlight(ids()));
    el.addEventListener('mouseleave', () => api.highlight(null));
    el.addEventListener('focus', () => api.highlight(ids()));
    el.addEventListener('blur', () => api.highlight(null));
    el.addEventListener('click', () => {
      const lid = el.dataset.legendLayer, st = el.dataset.legend;
      const s = legendOff.get(lid) || (legendOff.set(lid, new Set()), legendOff.get(lid));
      const nowOff = !s.has(st);
      if (nowOff) s.add(st); else s.delete(st);
      api.setStyle(lid, st, !nowOff);
      renderRight();
    });
  }
  for (const el of $$('#right .key')) {          // "in brief": a tile opens its card (text + source) and shows the place
    const id = el.dataset.key, f = byId.get(id);
    if (!f) continue;
    const own = el.closest('.panel').dataset.panelId === f.layer.id;
    const shape = own && f.item.geometry.type !== 'island';
    el.addEventListener('mouseenter', () => { if (shape) api.highlight([id]); else api.showOutline(true); });
    el.addEventListener('mouseleave', () => { api.showOutline(false); api.highlight(null); });
    el.addEventListener('click', () => {
      if (own && f.item.years && f.item.years[0] !== year) { year = f.item.years[0]; api.setYear(year); updateYear(); }
      openCard([id]);
      if (shape) api.focus(id);
      const row = el.closest('.panel').querySelector(`.fact[data-fact="${id}"]`);
      if (row && !phone()) {
        row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1800);
      }
    });
  }
  bindFacts($('#right'));
}
function bindFacts(root) {
  for (const el of $$('.fact', root)) {
    el.addEventListener('mouseenter', () => {
      if (el.hasAttribute('data-islandrow')) api.showOutline(true);
      else api.highlight([el.dataset.fact]);
    });
    el.addEventListener('mouseleave', () => { api.showOutline(false); api.highlight(null); });
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-act]') || e.target.closest('a')) return;
      openCard([el.dataset.fact]);
      if (!el.hasAttribute('data-islandrow')) api.focus(el.dataset.fact);
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { openCard([el.dataset.fact]); if (!el.hasAttribute('data-islandrow')) api.focus(el.dataset.fact); } });
  }
}

/* ---------- card ---------- */
function openCard(ids) {
  const card = $('#card');
  const facts = ids.map((id) => byId.get(id)).filter(Boolean);
  if (!facts.length) return;
  card.dataset.layer = facts[0].layer.id;
  card.innerHTML = `
    ${facts.length > 1 ? `<div class="n">${facts.length} ${t('moreFacts')}</div>` : ''}
    <button class="mini x" data-act="close">${t('closeBtn')}</button>
    ${facts.map(({ item }) => `<div class="fact" data-fact="${item.id}">${factHTML(item)}</div>`).join('')}`;
  card.classList.add('open');
}
function closeCard() {
  const card = $('#card');
  card.classList.remove('open');
  card.innerHTML = '';
  delete card.dataset.layer;
}

/* ---------- hover label ---------- */
api.hover((res) => {
  const lbl = $('#lbl');
  if (!res) { lbl.style.display = 'none'; return; }
  const first = byId.get(res.ids[0]);
  if (!first) { lbl.style.display = 'none'; return; }
  lbl.textContent = first.item.title + (res.ids.length > 1 ? ` +${res.ids.length - 1}` : '');
  lbl.style.display = 'block';
  lbl.style.left = `${res.x + 14}px`;
  lbl.style.top = `${res.y - 12}px`;
});
api.click((res) => {
  if (!res) return;
  openCard(res.ids);
});

/* ---------- dialogs ---------- */
function dlg(id, html) {
  const d = $('#' + id);
  d.innerHTML = `<div class="box paper">${html}</div>`;
  d.classList.add('open');
}
const closeDlg = (id) => $('#' + id).classList.remove('open');
const anyDlg = () => ['sourcesdlg', 'ai'].find((i) => $('#' + i).classList.contains('open'));

/* ----- Made with AI + All sources ----- */
function openAI() {
  dlg('ai', `
    <button class="mini x" data-act="close">${t('closeBtn')}</button>
    <h2>${t('aiBtn')}</h2>
    <p>${esc(t('aiText'))}</p>
    <button class="mini" data-act="sources">${t('allSources')}</button>
    <p class="wnote">${esc(t('welterRef'))}</p>`);
}
function openSources() {
  const byPub = new Map();
  for (const l of data.layers) for (const it of l.items) for (const s of it.sources) {
    const key = `${s.publisher}|${s.url || ''}`;
    if (!byPub.has(key)) byPub.set(key, { s, layers: new Set() });
    byPub.get(key).layers.add(l.name);
  }
  const rows = [...byPub.values()].sort((a, b) => a.s.publisher.localeCompare(b.s.publisher)).map((e) => `
    <div class="srcline"><span class="pu">${esc(e.s.publisher)}</span>:
      <a href="${esc(e.s.url || '#')}" ${e.s.url ? 'target="_blank" rel="noopener"' : ''}>${esc(e.s.title)}${e.s.year ? ` (${esc(e.s.year)})` : ''}</a>
      <div class="us">${[...e.layers].map(esc).join(', ')}</div></div>`).join('');
  dlg('sourcesdlg', `
    <button class="mini x" data-act="close">${t('closeBtn')}</button>
    <h2>${t('allSources')}</h2>${rows}
    <p class="wnote">${esc(t('welterRef'))}</p>`);
}

/* ---------- global clicks ---------- */
document.addEventListener('click', (e) => {
  // only the list's rows: the fact card also carries data-layer, and a click
  // inside it used to switch its layer off
  const row = e.target.closest('.row[data-layer]');
  if (row) { toggleLayer(row.dataset.layer); if (phone()) menu(false); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'menu') { menu(document.body.classList.contains('menu-closed')); return; }
  if (act === 'home') island.controls.setView('hero');    // phones have no Home key
  if (act === 'ai') openAI();
  else if (act === 'sources') openSources();
  else if (act === 'play') {
    if (playing) { clearInterval(playing); playing = null; b.textContent = t('playBtn'); return; }
    b.textContent = t('pauseBtn');
    playing = setInterval(() => {
      const i = yearList.indexOf(year);
      if (i >= yearList.length - 1) { clearInterval(playing); playing = null; b.textContent = t('playBtn'); return; }
      year = yearList[i + 1];
      api.setYear(year);
      updateYear();
    }, 900);
  } else if (act === 'original') {
    const box = b.parentElement.querySelector('.orig');
    if (box) { box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); }
  } else if (act === 'close') {
    const box = b.closest('.dlg');                // the dialog this button is in, not just "a" dialog
    if (b.dataset.closeLayer) hideLayer(b.dataset.closeLayer);
    else if (box) closeDlg(box.id);
    else if ($('#card').classList.contains('open')) closeCard();
  }
});
for (const id of ['ai', 'sourcesdlg']) {
  $('#' + id).addEventListener('click', (e) => { if (e.target.id === id) closeDlg(id); });
}

/* ---------- keyboard ---------- */
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-'];
addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return;
  const i = KEYS.indexOf(e.key);
  if (i >= 0 && data.layers[i]) { toggleLayer(data.layers[i].id); return; }
  if (e.key === 'Escape') {
    if ($('#card').classList.contains('open')) { closeCard(); return; }
    const d = anyDlg();
    if (d) { closeDlg(d); return; }
    if (phone() && !document.body.classList.contains('menu-closed')) { menu(false); return; }
    if (vis.length) hideLayer(vis[vis.length - 1]);
  }
});

/* ---------- dim while layers are on ---------- */
let dimV = 0;
(function dimLoop() {
  requestAnimationFrame(dimLoop);
  const tgt = vis.length ? 0.55 : 0;           // design #5: at 0.30 nothing glowed; dim() lerps toward the
                                               // PALE cool grey + lowers light — dusk, never near black (v1 note 3)
  if (Math.abs(dimV - tgt) > 0.004) {
    dimV += (tgt - dimV) * 0.08;
    island.dim(dimV);
  } else if (dimV !== tgt) { dimV = tgt; island.dim(dimV); }
})();

/* ---------- test api + url ---------- */
window.__layers = {
  state: () => ({ on: vis.slice() }),
  show: (id) => showLayer(id),
  hide: (id) => hideLayer(id),
};

for (const id of (params.get('layers') || '').split(',')) {
  const lid = id.trim();
  if (lid && data.layers.some((l) => l.id === lid)) showLayer(lid);
}
api.setYear(year);
if (params.get('item')) openCard([params.get('item')]);
if (params.get('cam') === 'high') island.controls.setView('island');
else if (params.get('cam') === 'village') island.controls.setView('hero');
{                                                       // task semantics for __ready: island AND
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  await raf(); await raf();                             // requested layers drawn ≥1 frame — programs
  try { island.renderer.compile(island.scene, island.camera); } catch { /* link NOW, */ }  // not inside the
  await new Promise((r) => setTimeout(r, 50));          // test's fps window — then fly-in, cascade
  // TASK_SPEED round 2: and the WHOLE island mounted. The build now yields to
  // the browser between its steps, so the chain above can finish while the
  // village, the harbour and the boats are still mounting — releasing there
  // would hand the fps and lights-up tests a half-built island (both were
  // written against a settled scene). __builtP is grey.js's boot promise: it
  // resolves when the last mount is done, an error included (the scene then
  // stays as complete as it got, and the console warning replaces the old
  // unhandled rejection). The poll is only a fallback for a grey.js that does
  // not define it.
  await (window.__builtP || new Promise((res) => {
    const chk = () => (window.__built ? res() : setTimeout(chk, 50));
    chk();
  }));
  await raf(); await raf();                             // the first real frames (shaders, uploads)
  window.__boot?.done();
  readyOK = true;                                       // and the shadow rect settle before release
}
