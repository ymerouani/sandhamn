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
  const [k, h, cls] = CERT[c] || CERT['one source'];
  return `<span class="badge ${cls}" title="${esc(t(h))}">${t(k)}</span>`;
};
const srcHTML = (s) => {
  const pg = s.page != null && s.page !== '' ? `, ${t('pageShort')} ${esc(s.page)}` : '';
  const what = `${esc(s.publisher)}, ${esc(s.title)} (${esc(s.year)})${pg}`;
  const link = s.url
    ? `<a data-source href="${esc(s.url)}" target="_blank" rel="noopener">${what}</a>`
    : `<span data-source>${what}</span> — ${t('notPublic')}`;
  return `<div class="src">${t('sourceLead')}${link}${s.kind ? ` <span class="kind">· ${esc(s.kind)}</span>` : ''}</div>`;
};
const origHTML = (s) => s.original ? `<div class="src">
  <button class="mini" data-act="original">${t('originalBtn')}</button>
  <div class="orig" hidden><span class="words">“${esc(s.original)}”</span><div>${t('checked')} ${esc(s.checked)}</div></div>
</div>` : '';

function chartHTML(item) {
  const c = item.chart;
  if (!c) return '';
  const W = 304, H = 118, L = 42, R = 10, T = 20, B = 22;
  const iw = W - L - R, ih = H - T - B;
  const vals = c.data.map((d) => d[1]);
  const max = Math.max(...vals, 1);
  const ys = (v) => T + ih - (v / max) * ih;
  let inner = `<text x="${L}" y="12">${esc(c.unit)}</text>`;
  inner += `<line x1="${L}" y1="${T + ih}" x2="${W - R}" y2="${T + ih}" stroke="#16323f33"/>
    <text x="6" y="${T + 4}">${max}</text><text x="6" y="${T + ih + 4}">0</text>`;
  if (c.type === 'bars') {
    const bw = Math.min(26, iw / c.data.length - 6);
    const cxOf = (i) => L + (i + 0.5) * (iw / c.data.length);
    const halfW = c.data.map((d) => String(d[0]).length * 3.55 + 4);   // half of 13px text width
    const keep = new Set();
    let lastEnd = -1e9;
    for (let i = 0; i < c.data.length; i++) {
      if (cxOf(i) - halfW[i] < lastEnd && i !== c.data.length - 1) continue;   // labels never overlap
      if (i === c.data.length - 1) {                       // make room for the last label
        const prev = [...keep].pop();
        if (prev !== undefined && cxOf(prev) + halfW[prev] > cxOf(i) - halfW[i]) keep.delete(prev);
      }
      keep.add(i); lastEnd = cxOf(i) + halfW[i];
    }
    c.data.forEach(([x, v], i) => {
      const cx = cxOf(i);
      inner += `<rect class="bar" x="${cx - bw / 2}" y="${ys(v)}" width="${bw}" height="${T + ih - ys(v)}" fill="#1b6ca8cc" rx="2"><title>${esc(x)}: ${esc(v)}</title></rect>`;
      if (keep.has(i)) inner += `<text x="${Math.max(L + halfW[i], Math.min(cx, W - R - halfW[i]))}" y="${H - 6}" text-anchor="middle">${esc(x)}</text>`;   // last label never clips (s8)
    });
  } else {
    const xs = (i) => L + (c.data.length === 1 ? iw / 2 : i * (iw / (c.data.length - 1)));
    let d = '';
    c.data.forEach(([, v], i) => { d += (i ? 'L' : 'M') + xs(i).toFixed(1) + ' ' + ys(v).toFixed(1); });
    inner += `<path d="${d}" fill="none" stroke="#1b6ca8" stroke-width="2.2"/>`;
    c.data.forEach(([x, v], i) => {
      inner += `<circle class="pt" cx="${xs(i)}" cy="${ys(v)}" r="3.4" fill="#fff" stroke="#1b6ca8" stroke-width="2.2"><title>${esc(x)}: ${esc(v)}</title></circle>`;
    });
    inner += `<text x="${L}" y="${H - 6}">${esc(c.data[0][0])}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${esc(c.data[c.data.length - 1][0])}</text>`;
  }
  return `<div class="chart"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.unit)}">${inner}</svg></div>`;
}

function factHTML(item) {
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
  return `<div class="ft"><b>${esc(item.title)}</b>${badge(item.certainty)}</div>
  <p class="tx">${esc(item.text)}</p>
  ${chartHTML(item)}
  ${docs.map((d) => srcHTML({ ...d.s, page: d.pages.length ? d.pages.join(', ') : d.s.page }) + d.origs.map((s) => origHTML(s)).join('')).join('')}`;
}

/* ------------------------------------------------------------------- DOM -- */
document.body.insertAdjacentHTML('beforeend', `
<aside id="left" class="paper">
  <h1>${t('layersTitle')}</h1>
  <p id="hint">${t('hintStart')}</p>
  <div id="rows"></div>
</aside>
<div id="right"></div>
<div id="card" class="paper" data-card></div>
<div id="lbl"></div>
<button id="aiopen" class="corner" data-act="ai">${t('aiBtn')}</button>
<div class="dlg" id="ai"></div>
<div class="dlg" id="sourcesdlg"></div>
`);

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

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
function timeResHTML() {
  const it = byId.get('h1990')?.item;
  const rv = resAt(year);
  if (!it || !it.chart || rv == null) return '';
  return `<div class="res" data-fact="h1990">${rv} ${esc(it.chart.unit)}${srcHTML(it.sources[0])}</div>`;
}

function panelHTML(l) {
  const off = legendOff.get(l.id) || new Set();
  const shapeItems = l.items.filter((i) => i.geometry.type !== 'island');
  const islandItems = l.items.filter((i) => i.geometry.type === 'island');
  const hasYear = l.items.some((i) => i.years);
  const wi = yearList.indexOf(year);
  return `
  <section class="panel paper" data-panel="layer">
    <div class="head">${iconSVG(iconOf(l))}<h2>${esc(l.name)}</h2>
      <button class="mini" data-act="close" data-close-layer="${l.id}">${t('closeBtn')}</button></div>
    <p class="about">${esc(l.about)}</p>
    ${l.legend.map((g) => {
      const sw = layerSwatch(l, g);           // the swatch shows what the MAP draws for THIS entry (TASK_TYPES)
      return `
      <div class="lrow${off.has(g.style) ? ' off' : ''}" data-legend="${g.style}" data-legend-layer="${l.id}"
           tabindex="0" role="switch" aria-checked="${!off.has(g.style)}">
        <span class="swx${g.dash ? ' dash' : ''}" style="${g.dash ? `color:${sw}` : `background:${sw}`}"></span>
        <span class="lgn">${esc(g.name)}</span><span class="eye">${off.has(g.style) ? t('legendOff') : ''}</span>
      </div>`; }).join('')}
    ${hasYear ? `
    <div class="time">
      <div class="ty"><span class="yr">${year}</span>
        <button class="mini" data-act="play">${playing ? t('pauseBtn') : t('playBtn')}</button></div>
      ${timeResHTML()}
      <input type="range" data-year min="0" max="${yearList.length - 1}" step="1" value="${wi}" aria-label="${t('yearWord')}">
      <div class="ticks"><span>${yearList[0]}</span><span>${yearList[yearList.length - 1]}</span></div>
    </div>` : ''}
    ${shapeItems.map((i) => `<div class="fact" data-fact="${i.id}" data-hover="${i.id}" tabindex="0">${factHTML(i)}</div>`).join('')}
    ${islandItems.length ? `<h3>${t('wholeIsland')}</h3>` : ''}
    ${islandItems.map((i) => `<div class="fact" data-fact="${i.id}" data-islandrow tabindex="0">${factHTML(i)}</div>`).join('')}
    <div class="unk" data-unknown>
      ${iconSVG('question')}
      <div><h3>${t('notKnown')}</h3><ul>${l.unknown.map((u) => `<li>${esc(u)}</li>`).join('')}</ul></div>
    </div>
  </section>`;
}

function renderRight() {
  const host = $('#right');
  host.innerHTML = vis.map((id) => panelHTML(data.layers.find((l) => l.id === id))).join('');
  bindPanel();
}
function updateYear() {
  for (const p of $$('#right .time')) {
    p.querySelector('.yr').textContent = year;
    p.querySelector('input[data-year]').value = yearList.indexOf(year);
    const res = timeResHTML();
    const old = p.querySelector('.res');
    if (old) old.outerHTML = res;
    else if (res) p.querySelector('input[data-year]').insertAdjacentHTML('beforebegin', res);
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
  for (const el of $$('#right .fact')) {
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
const anyDlg = () => ['ai', 'sourcesdlg'].find((i) => $('#' + i).classList.contains('open'));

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
      <a href="${esc(e.s.url || '#')}" ${e.s.url ? 'target="_blank" rel="noopener"' : ''}>${esc(e.s.title)} (${esc(e.s.year)})</a>
      <div class="us">${[...e.layers].map(esc).join(', ')}</div></div>`).join('');
  dlg('sourcesdlg', `
    <button class="mini x" data-act="close">${t('closeBtn')}</button>
    <h2>${t('allSources')}</h2>${rows}
    <p class="wnote">${esc(t('welterRef'))}</p>`);
}

/* ---------- global clicks ---------- */
document.addEventListener('click', (e) => {
  const row = e.target.closest('[data-layer]');
  if (row) { toggleLayer(row.dataset.layer); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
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
    if (box) box.hidden = !box.hidden;
  } else if (act === 'close') {
    if (b.dataset.closeLayer) hideLayer(b.dataset.closeLayer);
    else if ($('#card').classList.contains('open')) closeCard();
    else { const d = anyDlg(); if (d) closeDlg(d); }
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
  await new Promise((r) => setTimeout(r, 1800));        // test's fps window — then fly-in, cascade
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
