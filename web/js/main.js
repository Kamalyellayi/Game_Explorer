// App entry: owns the state, wires the sidebar / dashboard / timeline to the MapView, and runs playback.
import { MAPS, COLORS, EVENTS, EVENT_BY_CODE, HEAT_MODES, fmtTime } from './config.js';
import { loadIndex, loadMap, loadImage } from './data.js';
import { MapView, drawMarker } from './view.js';
import { collectPoints, buildHeat } from './heatmap.js';

const $ = (id) => document.getElementById(id);
const PATH_LIMIT = 60;       // above this many matches, individual paths are hidden (use the heatmap)
const HEAT_PATH_LIMIT = 12;  // path limit while a heatmap is showing
const HEAD_LIMIT = 20;       // ...and player dots
const LOOT_LIMIT = 25;       // ...and loot markers
const DAYS = [10, 11, 12, 13, 14];
const MATCH_ROW_LIMIT = 400; // rows rendered in the enlarged matches table

const state = {
  map: 'AmbroseValley',
  days: new Set(DAYS),
  matchId: null,
  humans: true, bots: true,
  layers: { paths: true, markers: true, heat: false },
  heatMode: 'traffic', heatRadius: 8, heatOpacity: 0.8,
  events: new Set(EVENTS.map(e => e.code)),
  matchFilter: 'all', matchSort: 'time',
  t: 0, playing: false, speed: 5,
};

// ---- small persisted UI preferences (theme, panel layout) ------------------------------------
const store = {
  get(k, d) { try { const v = localStorage.getItem('lila.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('lila.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const ui = {
  dash: 'normal',                       // 'min' | 'normal' | 'large' | 'off'
  lastDash: 'normal',
  dashSort: { key: 't0', dir: -1 },
};

let index = [];                 // every match, light metadata
let mapData = null;             // full data for the current map: { matches, byId }
let view = null;
let heatCache = { key: '', value: null };
let selection = [];             // match records currently on screen
let maxT = 1;

const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const monthDay = (m) => `Feb ${m.day}`;
const clock = (m) => new Date(m.t0 * 1000).toISOString().slice(11, 16);
const killsOf = (m) => m.ev.Kill + m.ev.BotKill;
const deathsOf = (m) => m.ev.Killed + m.ev.BotKilled + m.ev.KilledByStorm;

// ------------------------------------------------------------------ boot
async function boot() {
  view = new MapView($('map'), showTooltip);
  applyTheme(document.documentElement.dataset.theme || 'dark');
  try {
    index = await loadIndex();
  } catch (err) {
    $('loading').textContent = err.message;
    return;
  }
  readURL();
  initPanels();
  buildLegend();
  buildDayChips();
  bindUI();
  await setMap(state.map, { keepMatch: true });
}

// ------------------------------------------------------------------ theme
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('themeIcon').setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
  $('themeBtn').setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  view.setTheme(cssVar('--stage'), theme === 'light');
}
function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('lila.theme', next); } catch { /* ignore */ }   // the inline <head> script reads the raw string
  applyTheme(next);
}

// ------------------------------------------------------------------ collapsible panels
function initPanels() {
  // sidebar sections
  const closed = new Set(store.get('closed', []));
  document.querySelectorAll('.acc').forEach(sec => {
    const key = sec.dataset.key, head = sec.querySelector('.acc-head');
    const set = (isClosed) => { sec.classList.toggle('closed', isClosed); head.setAttribute('aria-expanded', String(!isClosed)); };
    set(closed.has(key));
    head.onclick = () => {
      const c = !sec.classList.contains('closed'); set(c);
      c ? closed.add(key) : closed.delete(key); store.set('closed', [...closed]);
    };
  });
  // whole sidebar
  const collapsed = store.get('sideCollapsed', false);
  document.body.classList.toggle('side-collapsed', collapsed);
  // dashboard
  const narrow = matchMedia('(max-width: 960px)').matches;
  ui.dash = narrow ? 'off' : store.get('dash', innerWidth >= 1180 ? 'normal' : 'min');
  if (ui.dash === 'large') ui.dash = 'normal';
  ui.lastDash = ui.dash === 'off' ? 'normal' : ui.dash;
  setDash(ui.dash);
}

function setDash(size) {
  ui.dash = size;
  if (size !== 'off') ui.lastDash = size;
  const el = $('dash');
  el.classList.toggle('off', size === 'off');
  el.dataset.size = size === 'off' ? 'normal' : size;
  $('backdrop').classList.toggle('hidden', size !== 'large');
  $('dashMaxIcon').setAttribute('href', size === 'large' ? '#i-shrink' : '#i-expand');
  $('dashMax').title = size === 'large' ? 'Restore size' : 'Enlarge';
  $('dashMax').setAttribute('aria-label', size === 'large' ? 'Restore summary size' : 'Enlarge summary');
  $('dashMin').title = size === 'min' ? 'Expand' : 'Minimize';
  $('dashMin').setAttribute('aria-label', size === 'min' ? 'Expand summary' : 'Minimize summary');
  $('dashToggle').setAttribute('aria-pressed', String(size !== 'off'));
  if (size !== 'large') store.set('dash', size);
  if (size === 'large') renderMatchesTable();
}

// ------------------------------------------------------------------ map / selection
async function setMap(id, { keepMatch = false } = {}) {
  $('loading').classList.remove('off'); $('loading').textContent = 'Loading map…';
  state.map = id;
  if (!keepMatch) state.matchId = null;
  stopPlay();
  const [data, img] = await Promise.all([loadMap(id), loadImage(id)]);
  mapData = data;
  view.setImage(img);
  if (state.matchId && !mapData.byId.has(state.matchId)) state.matchId = null;
  if (!state.matchId && !state.__urlHadMatch) state.matchId = pickShowcase();
  state.__urlHadMatch = false;
  $('loading').classList.add('off');
  buildMapTabs(); buildDayChips();
  refresh({ resetTime: true });
}

/** A good first match to show: one human, with bots, a few kills and a death. */
function pickShowcase() {
  const rows = index.filter(m => m.map === state.map && m.humans === 1 && state.days.has(m.day));
  rows.sort((a, b) => score(b) - score(a));
  return rows[0]?.id ?? null;
}
const score = (m) => (m.bots > 0 ? 40 : 0) + (m.ev.KilledByStorm + m.ev.BotKilled > 0 ? 30 : 0) + Math.min(m.ev.BotKill, 8) * 3 + m.ev.Kill * 5 + Math.min(m.ev.Loot, 25) + Math.min(m.dur, 600) / 20;

function passesFilter(m) {
  const e = m.ev;
  switch (state.matchFilter) {
    case 'kills': return e.Kill + e.BotKill > 0;
    case 'deaths': return e.Killed + e.BotKilled + e.KilledByStorm > 0;
    case 'storm': return e.KilledByStorm > 0;
    case 'pvp': return e.Kill + e.Killed > 0;
    case 'bots': return m.bots > 0;
    default: return true;
  }
}
const filteredRows = () => index.filter(m => m.map === state.map && state.days.has(m.day) && passesFilter(m));

/** Recompute everything derived from state and redraw. */
function refresh({ resetTime = false } = {}) {
  if (!mapData) return;
  const rows = filteredRows();
  if (state.matchId && !index.some(r => r.id === state.matchId && r.map === state.map && state.days.has(r.day))) state.matchId = null;
  selection = (state.matchId ? [mapData.byId.get(state.matchId)] : rows.map(r => mapData.byId.get(r.id))).filter(Boolean);
  maxT = selection.length ? Math.max(1, Math.min(900, Math.max(...selection.map(m => m.dur)))) : 1;
  if (resetTime || state.t > maxT) state.t = maxT;

  renderMatchList(rows);
  renderLegendCounts();
  renderDash(rows);
  renderTimeline();
  updateHeat();
  pushScene();
  writeURL();
}

function pushScene() {
  const many = selection.length > LOOT_LIMIT;
  const pathLimit = state.layers.heat ? HEAT_PATH_LIMIT : PATH_LIMIT;
  const events = new Set(state.events);
  if (many) events.delete(5);
  view.setScene({
    matches: selection, t: state.t, humans: state.humans, bots: state.bots, layers: state.layers,
    events, pathLimit, headLimit: HEAD_LIMIT, markerLimit: Infinity,
    heat: state.layers.heat && heatCache.value ? { canvas: heatCache.value.canvas, opacity: state.heatOpacity } : null,
  });
  let note = '';
  if (selection.length > pathLimit && state.layers.paths) {
    note = state.layers.heat ? `Paths hidden while the heatmap covers ${selection.length} matches. Pick one match to see its journey.`
      : `Paths hidden for ${selection.length} matches. Pick a match or turn on the heatmap.`;
  } else if (many && state.layers.markers && state.events.has(5)) {
    note = 'Loot markers hidden for large selections. Use the Loot heatmap.';
  }
  $('notice').textContent = note; $('notice').classList.toggle('hidden', !note);
}

// ------------------------------------------------------------------ heatmap
function updateHeat() {
  $('heatControls').classList.toggle('hidden', !state.layers.heat);
  $('heatNote').textContent = HEAT_MODES[state.heatMode].note;
  if (!state.layers.heat) return;
  const key = [state.map, state.matchId, [...state.days].join(), state.matchFilter, state.heatMode, state.heatRadius, state.humans, state.bots].join('|');
  if (key === heatCache.key) return;
  const pts = collectPoints(selection, state.heatMode, state);
  heatCache = { key, value: buildHeat(pts, state.heatRadius) };
  $('heatNote').textContent = `${HEAT_MODES[state.heatMode].note} ${heatCache.value.count.toLocaleString()} points from ${plural(selection.length, 'match').replace('matchs', 'matches')}.`;
}

// ------------------------------------------------------------------ sidebar rendering
function buildMapTabs() {
  const el = $('mapTabs'); el.innerHTML = '';
  for (const m of MAPS) {
    const n = index.filter(r => r.map === m.id).length;
    const b = document.createElement('button');
    b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(m.id === state.map));
    b.innerHTML = `<span class="full">${m.label}</span><span class="short">${m.short}</span><small>${n}</small>`;
    b.onclick = () => { if (m.id !== state.map) setMap(m.id); closeMenu(); };
    el.appendChild(b);
  }
}

function buildDayChips() {
  const el = $('dayChips'); el.innerHTML = '';
  for (const d of DAYS) {
    const n = index.filter(r => r.map === state.map && r.day === d).length;
    const b = document.createElement('button');
    b.className = 'chip' + (n ? '' : ' disabled');
    b.setAttribute('aria-pressed', String(state.days.has(d)));
    b.innerHTML = `Feb ${d}<b>${n}</b>`;
    b.title = d === 14 ? 'February 14 is a partial day' : '';
    b.onclick = () => {
      state.days.has(d) ? state.days.delete(d) : state.days.add(d);
      b.setAttribute('aria-pressed', String(state.days.has(d)));
      refresh({ resetTime: true });
    };
    el.appendChild(b);
  }
}

/** Small canvas with an event glyph, used in the legend and the dashboard table. */
function markerIcon(def, px = 18) {
  const cv = document.createElement('canvas'); cv.width = cv.height = px * 2;
  cv.style.width = cv.style.height = px + 'px';
  drawMarker(cv.getContext('2d'), px, px, px * 0.62, def.color, def.shape);
  return cv;
}

function buildLegend() {
  const el = $('legend'); el.innerHTML = '';
  for (const e of EVENTS) {
    const l = document.createElement('label'); l.className = 'leg'; l.title = e.label;
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = state.events.has(e.code);
    cb.onchange = () => { cb.checked ? state.events.add(e.code) : state.events.delete(e.code); pushScene(); writeURL(); };
    l.append(cb, markerIcon(e));
    l.insertAdjacentHTML('beforeend', `<span class="lbl">${e.short}</span><span class="n" data-code="${e.code}">0</span>`);
    el.appendChild(l);
  }
}

/** Totals for the current selection, respecting the Humans / Bots toggles. */
function tally() {
  const t = { counts: new Array(6).fill(0), humanJ: 0, botJ: 0, died: 0, dur: 0 };
  for (const m of selection) {
    t.dur += m.dur;
    for (const pl of m.players) {
      if (pl.bot ? !state.bots : !state.humans) continue;
      pl.bot ? t.botJ++ : t.humanJ++;
      let died = false;
      for (let i = 3; i < pl.e.length; i += 4) {
        const code = pl.e[i]; t.counts[code]++;
        if (EVENT_BY_CODE[code].kind === 'death' && !pl.bot) died = true;
      }
      if (died) t.died++;
    }
  }
  return t;
}

function renderLegendCounts() {
  const { counts } = tally();
  document.querySelectorAll('#legend .n').forEach(n => { n.textContent = counts[+n.dataset.code].toLocaleString(); });
}

const monthLabel = () => MAPS.find(m => m.id === state.map).label;

function renderDash(rows) {
  const t = tally();
  const row = state.matchId && index.find(r => r.id === state.matchId);
  $('dashSub').textContent = row
    ? `${monthDay(row)} · ${clock(row)} UTC · ${plural(row.humans, 'human')}, ${plural(row.bots, 'bot')}`
    : `${monthLabel()} · ${plural(selection.length, 'match').replace('matchs', 'matches')}`;
  const pct = t.humanJ ? Math.round((t.died / t.humanJ) * 100) : 0;
  const kv = [
    ['Matches', selection.length.toLocaleString()],
    ['Human journeys', t.humanJ.toLocaleString()],
    ['Bot journeys', t.botJ.toLocaleString()],
    ['Average match length', selection.length ? fmtTime(t.dur / selection.length) : '–'],
    ['Human journeys ending in death', t.humanJ ? `${pct}%` : '–'],
  ];
  $('dashSummary').innerHTML = `<tbody>${kv.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</tbody>`;

  const total = t.counts.reduce((a, b) => a + b, 0) || 1, journeys = Math.max(1, t.humanJ + t.botJ);
  const tbl = $('dashEvents');
  tbl.innerHTML = `<thead><tr><th>Event</th><th>Count</th><th>Share</th><th>Per journey</th></tr></thead><tbody></tbody>`;
  const tb = tbl.querySelector('tbody');
  for (const e of EVENTS) {
    const tr = document.createElement('tr'), c = t.counts[e.code];
    const td = document.createElement('td'); const wrap = document.createElement('span'); wrap.className = 'ev';
    wrap.append(markerIcon(e, 16), document.createTextNode(e.short)); td.appendChild(wrap);
    tr.appendChild(td);
    tr.insertAdjacentHTML('beforeend', `<td>${c.toLocaleString()}</td><td>${Math.round((c / total) * 100)}%</td><td>${(c / journeys).toFixed(2)}</td>`);
    tb.appendChild(tr);
  }
  $('dashHint').textContent = state.matchId
    ? 'Showing one match. Use “Show all matches together” in the Matches panel to compare.'
    : 'The timeline replays every selected match from its own start.';
  if (ui.dash === 'large') renderMatchesTable(rows);
}

const COLS = [
  ['t0', 'When'], ['dur', 'Length'], ['humans', 'Humans'], ['bots', 'Bots'],
  ['kills', 'Kills'], ['deaths', 'Deaths'], ['storm', 'Storm'], ['loot', 'Loot'],
];
const colVal = (m, k) => ({ t0: m.t0, dur: m.dur, humans: m.humans, bots: m.bots, kills: killsOf(m), deaths: deathsOf(m), storm: m.ev.KilledByStorm, loot: m.ev.Loot }[k]);

function renderMatchesTable(rows = filteredRows()) {
  const tbl = $('dashMatches'), { key, dir } = ui.dashSort;
  const sorted = rows.slice().sort((a, b) => (colVal(a, key) - colVal(b, key)) * dir || b.t0 - a.t0);
  tbl.innerHTML = `<thead><tr>${COLS.map(([k, l]) => `<th data-k="${k}"${k === key ? ` aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : ''}>${l}</th>`).join('')}</tr></thead><tbody></tbody>`;
  tbl.querySelectorAll('th').forEach(th => th.onclick = () => {
    const k = th.dataset.k;
    ui.dashSort = { key: k, dir: ui.dashSort.key === k ? -ui.dashSort.dir : -1 };
    renderMatchesTable();
  });
  const tb = tbl.querySelector('tbody'), frag = document.createDocumentFragment();
  for (const m of sorted.slice(0, MATCH_ROW_LIMIT)) {
    const tr = document.createElement('tr'); if (m.id === state.matchId) tr.className = 'sel';
    tr.title = 'Open this match';
    tr.innerHTML = `<td>${monthDay(m)} · ${clock(m)}</td><td>${fmtTime(m.dur)}</td><td>${m.humans}</td><td>${m.bots}</td><td>${killsOf(m)}</td><td>${deathsOf(m)}</td><td>${m.ev.KilledByStorm}</td><td>${m.ev.Loot}</td>`;
    tr.onclick = () => { setDash('normal'); selectMatch(m.id); };
    frag.appendChild(tr);
  }
  tb.replaceChildren(frag);
  if (sorted.length > MATCH_ROW_LIMIT) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="8" style="text-align:center;color:var(--muted)">Showing ${MATCH_ROW_LIMIT} of ${sorted.length}. Narrow the filters to see the rest.</td>`;
    tb.appendChild(tr);
  }
}

function selectMatch(id) {
  state.matchId = id; stopPlay(); refresh({ resetTime: true });
}

function renderMatchList(rows) {
  const list = $('matchList');
  $('matchCount').textContent = `(${rows.length})`;
  $('clearMatch').classList.toggle('hidden', !state.matchId);
  const sorted = rows.slice();
  sorted.sort({
    time: (a, b) => b.t0 - a.t0, dur: (a, b) => b.dur - a.dur,
    kills: (a, b) => killsOf(b) - killsOf(a) || b.dur - a.dur, loot: (a, b) => b.ev.Loot - a.ev.Loot,
  }[state.matchSort]);
  if (!sorted.length) { list.innerHTML = '<li class="empty">No matches for these filters.</li>'; return; }
  const frag = document.createDocumentFragment();
  for (const m of sorted) {
    const li = document.createElement('li');
    const b = document.createElement('button'); b.className = 'match';
    b.setAttribute('aria-current', String(m.id === state.matchId));
    b.innerHTML = `<span class="a">${monthDay(m)} · ${clock(m)}</span><span class="b">${fmtTime(m.dur)}</span>
      <span class="c"><i style="--c:${COLORS.human}">${plural(m.humans, 'human')}</i><i style="--c:${COLORS.bot}">${plural(m.bots, 'bot')}</i>
      <i style="--c:#9be564">${plural(killsOf(m), 'kill')}</i><i style="--c:#ff5bd1">${plural(deathsOf(m), 'death')}</i><i style="--c:#ffe14d">${m.ev.Loot} loot</i></span>`;
    b.title = `${m.id}\nTimes are UTC`;
    b.onclick = () => { m.id === state.matchId ? (state.matchId = null, stopPlay(), refresh({ resetTime: true })) : selectMatch(m.id); closeMenu(); };
    li.appendChild(b); frag.appendChild(li);
  }
  list.replaceChildren(frag);
  list.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}

// ------------------------------------------------------------------ timeline + playback
function setScrub(t) {
  const s = $('scrubber');
  s.value = String(Math.round(t));
  s.style.setProperty('--p', `${(t / maxT) * 100}%`);
  $('tNow').textContent = fmtTime(t);
}

function renderTimeline() {
  const s = $('scrubber');
  s.max = String(Math.ceil(maxT));
  $('tMax').textContent = fmtTime(maxT);
  setScrub(state.t);
  // ticks for kills / deaths of a single match
  const ticks = $('ticks'); ticks.innerHTML = '';
  if (state.matchId && selection[0]) {
    const frag = document.createDocumentFragment();
    for (const pl of selection[0].players) {
      if (pl.bot ? !state.bots : !state.humans) continue;
      for (let i = 0; i < pl.e.length; i += 4) {
        const def = EVENT_BY_CODE[pl.e[i + 3]]; if (def.kind === 'loot') continue;
        const tk = document.createElement('i'); tk.style.setProperty('--c', def.color);
        tk.style.left = `${(pl.e[i] / maxT) * 100}%`; tk.title = `${def.short} at ${fmtTime(pl.e[i])}`; frag.appendChild(tk);
      }
    }
    ticks.appendChild(frag);
  }
}

let lastFrame = 0;
function frame(now) {
  if (!state.playing) return;
  const dt = (now - lastFrame) / 1000; lastFrame = now;
  state.t = Math.min(maxT, state.t + dt * state.speed);
  setScrub(state.t);
  view.setScene({ ...view.scene, t: state.t });
  if (state.t >= maxT) { stopPlay(); return; }
  requestAnimationFrame(frame);
}
function startPlay() {
  if (state.t >= maxT - 0.5) state.t = 0;
  state.playing = true; lastFrame = performance.now();
  $('playIcon').setAttribute('href', '#i-pause'); $('playBtn').setAttribute('aria-label', 'Pause');
  requestAnimationFrame(frame);
}
function stopPlay() {
  state.playing = false;
  $('playIcon').setAttribute('href', '#i-play'); $('playBtn').setAttribute('aria-label', 'Play');
}
function seek(t) {
  state.t = Math.max(0, Math.min(maxT, t));
  setScrub(state.t);
  view.setScene({ ...view.scene, t: state.t });
}

// ------------------------------------------------------------------ tooltip
function showTooltip(h) {
  const tip = $('tooltip');
  if (!h) { tip.classList.add('hidden'); return; }
  const who = h.bot ? `Bot ${h.id}` : `Human ${h.id.slice(0, 8)}…`;
  const m = mapData.byId.get(h.matchId);
  const where = selection.length > 1 ? `<span>${monthDay(m)} · ${clock(m)} UTC</span><br>` : '';
  const BOT_LABEL = { 2: 'Bot made a kill', 3: 'Bot was killed', 5: 'Bot picked up loot' };   // events are logged from the owner's point of view
  const label = h.kind === 'event' ? (h.bot && BOT_LABEL[h.code]) || EVENT_BY_CODE[h.code].label : '';
  tip.innerHTML = h.kind === 'event'
    ? `<b style="color:${EVENT_BY_CODE[h.code].color}">${label}</b>${where}<span>${who} · at ${fmtTime(h.t)}</span>`
    : `<b>${who}</b>${where}<span>at ${fmtTime(state.t)}</span>`;
  tip.classList.remove('hidden');
  const st = $('stage').getBoundingClientRect();
  tip.style.left = `${Math.min(h.mx + 14, st.width - tip.offsetWidth - 8)}px`;
  tip.style.top = `${Math.max(8, h.my - tip.offsetHeight - 10)}px`;
}

// ------------------------------------------------------------------ UI wiring
function bindUI() {
  $('themeBtn').onclick = toggleTheme;
  $('sideToggle').onclick = () => {
    const c = document.body.classList.toggle('side-collapsed'); store.set('sideCollapsed', c);
    setTimeout(() => view.fit(), 260);
  };
  $('menuBtn').onclick = () => document.body.classList.toggle('menu-open');

  $('dashToggle').onclick = () => setDash(ui.dash === 'off' ? ui.lastDash : 'off');
  $('dashMin').onclick = () => setDash(ui.dash === 'min' ? 'normal' : 'min');
  $('dashMax').onclick = () => setDash(ui.dash === 'large' ? 'normal' : 'large');
  $('backdrop').onclick = () => setDash('normal');

  $('togHumans').querySelector('input').onchange = (e) => { state.humans = e.target.checked; refresh(); };
  $('togBots').querySelector('input').onchange = (e) => { state.bots = e.target.checked; refresh(); };
  $('layPaths').onchange = (e) => { state.layers.paths = e.target.checked; pushScene(); };
  $('layMarkers').onchange = (e) => { state.layers.markers = e.target.checked; pushScene(); };
  $('layHeat').checked = state.layers.heat;
  $('layHeat').onchange = (e) => { state.layers.heat = e.target.checked; updateHeat(); pushScene(); writeURL(); };
  document.querySelectorAll('#heatMode button').forEach(b => {
    b.classList.toggle('on', b.dataset.mode === state.heatMode);
    b.onclick = () => {
      state.heatMode = b.dataset.mode;
      document.querySelectorAll('#heatMode button').forEach(x => x.classList.toggle('on', x === b));
      updateHeat(); pushScene(); writeURL();
    };
  });
  let t; $('heatRadius').oninput = (e) => { state.heatRadius = +e.target.value; clearTimeout(t); t = setTimeout(() => { updateHeat(); pushScene(); }, 80); };
  $('heatOpacity').oninput = (e) => { state.heatOpacity = e.target.value / 100; pushScene(); };
  $('matchFilter').onchange = (e) => { state.matchFilter = e.target.value; refresh({ resetTime: true }); };
  $('matchSort').onchange = (e) => { state.matchSort = e.target.value; renderMatchList(filteredRows()); };
  $('clearMatch').onclick = () => { state.matchId = null; stopPlay(); refresh({ resetTime: true }); };

  $('playBtn').onclick = () => (state.playing ? stopPlay() : startPlay());
  $('back5').onclick = () => { stopPlay(); seek(state.t - 5); };
  $('fwd5').onclick = () => { stopPlay(); seek(state.t + 5); };
  $('scrubber').oninput = (e) => { stopPlay(); seek(+e.target.value); };
  document.querySelectorAll('#speed button').forEach(b => {
    b.classList.toggle('on', +b.dataset.v === state.speed);
    b.onclick = () => {
      state.speed = +b.dataset.v;
      document.querySelectorAll('#speed button').forEach(x => x.classList.toggle('on', x === b));
    };
  });

  $('zoomIn').onclick = () => view.zoomBy(1.3);
  $('zoomOut').onclick = () => view.zoomBy(1 / 1.3);
  $('zoomFit').onclick = () => view.fit();

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && ui.dash === 'large') { setDash('normal'); return; }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName) && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.key === ' ') { e.preventDefault(); state.playing ? stopPlay() : startPlay(); }
    else if (e.key === 'ArrowRight') { seek(state.t + 5); }
    else if (e.key === 'ArrowLeft') { seek(state.t - 5); }
  });
  $('matchFilter').value = state.matchFilter; $('matchSort').value = state.matchSort;
  $('heatRadius').value = String(state.heatRadius); $('heatOpacity').value = String(state.heatOpacity * 100);
}
const closeMenu = () => document.body.classList.remove('menu-open');

// ------------------------------------------------------------------ shareable URL state
function writeURL() {
  const p = new URLSearchParams();
  p.set('map', state.map);
  if (state.matchId) p.set('match', state.matchId);
  if (state.days.size !== DAYS.length) p.set('days', [...state.days].sort().join(','));
  if (state.layers.heat) p.set('heat', state.heatMode);
  if (state.matchFilter !== 'all') p.set('filter', state.matchFilter);
  history.replaceState(null, '', `${location.pathname}?${p}`);
}
function readURL() {
  const p = new URLSearchParams(location.search);
  if (MAPS.some(m => m.id === p.get('map'))) state.map = p.get('map');
  if (p.get('match')) { state.matchId = p.get('match'); state.__urlHadMatch = true; }
  if (p.get('days')) state.days = new Set(p.get('days').split(',').map(Number).filter(d => DAYS.includes(d)));
  if (HEAT_MODES[p.get('heat')]) { state.layers.heat = true; state.heatMode = p.get('heat'); }
  if (p.get('filter')) state.matchFilter = p.get('filter');
}

boot();
