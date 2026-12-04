// The "Copilot Sessions" tab: range + calendar, filters, summary cards, spend chart,
// per-folder / per-model split, cache misses and the session table. The pure part (top half)
// is also require()-d by test/copilot-sessions.test.js; the DOM part runs only in the webview.

const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

const RANGES = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'all', label: 'All' },
];

const CAUSES = {
  pause: { label: 'You were away', tip: 'Your next prompt came after the cache had expired', short: 'away' },
  wait: { label: 'Waited on tool / approval', tip: 'The agent sat waiting (a long tool, a permission prompt) past the cache lifetime', short: 'waited' },
  switch: { label: 'Model switched', tip: 'Another model has no cache of this conversation', short: 'model switch' },
  other: { label: 'Context rewritten', tip: 'The prefix changed within the cache lifetime: compaction, new instructions, a reset', short: 'rewritten' },
};

const midnight = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

/**
 * [from, to) in epoch ms. Today / 7 / 30 days end now and start at a local midnight (today,
 * 6 or 29 days back); All has no start; custom is a span of whole days picked in the calendar.
 */
function rangeBounds(range, now, custom = {}) {
  if (range === 'custom' && custom.from != null) return { from: custom.from, to: custom.to };
  const back = { today: 0, '7d': 6, '30d': 29 }[range];
  if (back === undefined) return { from: 0, to: Infinity };
  return { from: addDays(midnight(now), -back), to: Infinity };
}

const ts = (s) => Date.parse(s.started) || 0;

function fold(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Sessions inside [from, to) that match the client, folder, model and every word of the search. */
function filterSessions(sessions, { from = 0, to = Infinity, client = '', folder = '', model = '', q = '' } = {}) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  return sessions.filter((s) => ts(s) >= from && ts(s) < to
    && (!client || s.client === client)
    && (!folder || s.folder === folder)
    && (!model || Object.prototype.hasOwnProperty.call(s.models || {}, model))
    && words.every((w) => fold(`${s.title} ${s.folderName} ${Object.keys(s.models || {}).join(' ')}`).includes(w)));
}

/** Totals, the priciest session, cache misses, and the split per folder / model / client / cause. */
function summarize(list, usdPerCredit = 0.01) {
  const byFolder = new Map();
  const byModel = new Map();
  const byClient = new Map();
  const byCause = new Map();
  const misses = [];
  let usd = 0;
  let top = null;
  for (const s of list) {
    usd += s.usd;
    if (!top || s.usd > top.usd) top = s;
    const f = byFolder.get(s.folder) || { folder: s.folder, name: s.folderName, usd: 0, count: 0 };
    f.usd += s.usd; f.count++;
    byFolder.set(s.folder, f);
    const c = byClient.get(s.client) || { client: s.client, usd: 0, count: 0 };
    c.usd += s.usd; c.count++;
    byClient.set(s.client, c);
    for (const [m, credits] of Object.entries(s.models || {})) {
      byModel.set(m, (byModel.get(m) || 0) + credits * usdPerCredit);
    }
    for (const m of s.misses || []) {
      misses.push({ ...m, session: s });
      const k = byCause.get(m.cause) || { cause: m.cause, usd: 0, count: 0 };
      k.usd += m.usd; k.count++;
      byCause.set(m.cause, k);
    }
  }
  const desc = (a, b) => b.usd - a.usd;
  return {
    usd,
    count: list.length,
    avg: list.length ? usd / list.length : 0,
    top: top && top.usd > 0 ? top : null,
    missUsd: misses.reduce((n, m) => n + m.usd, 0),
    misses: misses.sort(desc),
    byCause: [...byCause.values()].sort(desc),
    byFolder: [...byFolder.values()].sort(desc),
    byClient: [...byClient.values()].sort(desc),
    byModel: [...byModel.entries()].map(([model, v]) => ({ model, usd: v })).sort(desc),
  };
}

/**
 * Spend over [from, to), empty buckets included so the gaps show: one bar per hour when the
 * span is a single day, per day up to two months, per week (from Monday) beyond that.
 */
function buckets(list, from, to, now) {
  const start0 = from || Math.min(now, ...list.map(ts));
  const end = Math.min(to, now);
  const span = end - start0;
  const unit = span <= DAY + 3600000 ? 'hour' : span <= 62 * DAY ? 'day' : 'week';
  const floor = (t) => {
    const d = new Date(t);
    if (unit === 'hour') { d.setMinutes(0, 0, 0); return d.getTime(); }
    d.setHours(0, 0, 0, 0);
    if (unit === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  };
  // A day is 23 or 25 hours on a DST switch: step a bit past it and floor back.
  const next = (t) => (unit === 'hour' ? t + 3600000 : floor(t + (unit === 'week' ? 7 * DAY : DAY) + 3600000));
  const out = [];
  for (let t = floor(start0); t < end; t = next(t)) out.push({ t, unit, usd: 0, count: 0 });
  const index = new Map(out.map((b) => [b.t, b]));
  for (const s of list) {
    const b = index.get(floor(ts(s)));
    if (b) { b.usd += s.usd; b.count++; }
  }
  return out;
}

/** Spend per local day: 'YYYY-MM-DD' -> { usd, count, miss }. */
function dailyTotals(list) {
  const out = new Map();
  for (const s of list) {
    const k = dayKey(ts(s));
    const d = out.get(k) || { usd: 0, count: 0, miss: 0 };
    d.usd += s.usd; d.count++; d.miss += s.missUsd || 0;
    out.set(k, d);
  }
  return out;
}

/**
 * Green (little) → yellow → red (a lot), on a square-root scale of the biggest day, so one
 * $16 day does not wash every $1 day out to the same green. Nothing spent: no colour.
 */
function heatColor(usd, max) {
  if (!(usd > 0) || !(max > 0)) return '';
  const t = Math.min(1, Math.sqrt(usd / max));
  return `hsl(${Math.round(120 * (1 - t))}, 70%, ${Math.round(38 + 6 * (1 - Math.abs(t - 0.5) * 2))}%)`;
}

function fmtUsd(v) {
  if (!v) return '$0';
  if (v < 0.01) return '<$0.01';
  if (v < 100) return `$${v.toFixed(2)}`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

function fmtGap(sec) {
  if (sec < 90) return `${sec}s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  return `${(sec / 3600).toFixed(1)} h`;
}

const fmtTokens = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** Today 14:11 / Yesterday 14:11 / Dec 3 14:11 / Dec 3 2025 14:11 */
function whenCell(iso, now) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const n = new Date(now);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return `Today ${hm}`;
  if (d.toDateString() === new Date(addDays(now, -1)).toDateString()) return `Yesterday ${hm}`;
  const dm = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return `${d.getFullYear() === n.getFullYear() ? dm : `${dm} ${d.getFullYear()}`} ${hm}`;
}

function bucketLabel(b) {
  const d = new Date(b.t);
  if (b.unit === 'hour') return `${pad(d.getHours())}:00`;
  return `${b.unit === 'week' ? 'wk ' : ''}${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** "Dec 3" or "Nov 28 – Dec 3" for a custom [from, to) of whole days. */
function spanLabel(from, to) {
  const a = new Date(from);
  const b = new Date(addDays(to, -1));
  const f = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return a.toDateString() === b.toDateString() ? f(a) : `${f(a)} – ${f(b)}`;
}

if (typeof module !== 'undefined') {
  module.exports = { rangeBounds, filterSessions, summarize, buckets, dailyTotals, heatColor,
    fmtUsd, fmtGap, whenCell, spanLabel, fold, dayKey };
}

// ── DOM ────────────────────────────────────────────────────────────────────────

if (typeof document !== 'undefined') (function () {
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = {
    range: saved.range || '30d', custom: saved.custom || {}, anchor: null,
    calOpen: saved.calOpen ?? true,
    client: '', folder: '', model: '', q: '',
    sort: saved.sort || { key: 'started', dir: -1 },
    data: null, now: Date.now(), error: null, loading: true,
  };
  const app = document.getElementById('app');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const persist = () => vscode.setState({ range: state.range, custom: state.custom, calOpen: state.calOpen, sort: state.sort });
  const clientClass = (c) => `client-${fold(c).replace(/[^a-z]/g, '')}`;
  const bounds = () => rangeBounds(state.range, state.now, state.custom);

  const SORTERS = {
    started: (s) => ts(s),
    title: (s) => fold(s.title),
    folder: (s) => fold(s.folderName),
    client: (s) => s.client,
    model: (s) => Object.keys(s.models || {})[0] || '',
    turns: (s) => s.turns,
    miss: (s) => s.missUsd || 0,
    usd: (s) => s.usd,
  };

  function sorted(list) {
    const f = SORTERS[state.sort.key] || SORTERS.started;
    const dir = state.sort.dir;
    return [...list].sort((a, b) => {
      const x = f(a), y = f(b);
      return (x < y ? -1 : x > y ? 1 : 0) * dir || ts(b) - ts(a);
    });
  }

  // ── calendar ──
  function calendar(all) {
    // Coloured by what the other filters let through, over every day there is data for.
    const days = dailyTotals(filterSessions(all, { client: state.client, folder: state.folder, model: state.model, q: state.q }));
    const max = Math.max(0, ...[...days.values()].map((d) => d.usd));
    const { from, to } = bounds();
    const first = Math.min(state.now, ...all.map(ts));
    const months = [];
    for (let m = new Date(new Date(first).getFullYear(), new Date(first).getMonth(), 1);
      m.getTime() <= state.now; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) months.push(m);
    const today = dayKey(state.now);
    const grid = months.slice(-6).map((m) => {
      const lead = (m.getDay() + 6) % 7;
      const count = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
      let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span class="cal-dow">${d}</span>`).join('');
      cells += '<span></span>'.repeat(lead);
      let monthUsd = 0;
      for (let d = 1; d <= count; d++) {
        const t = new Date(m.getFullYear(), m.getMonth(), d).getTime();
        const k = dayKey(t);
        const v = days.get(k);
        monthUsd += v ? v.usd : 0;
        const future = t > state.now;
        const inSel = from > 0 && t >= from && t < to;
        const color = v ? heatColor(v.usd, max) : '';
        const tip = future ? '' : `${MONTHS[m.getMonth()]} ${d}: ${v ? `${fmtUsd(v.usd)} · ${v.count} session${v.count === 1 ? '' : 's'}${v.miss ? ` · ${fmtUsd(v.miss)} lost to cache misses` : ''}` : 'nothing spent'}`;
        cells += `<button class="cal-day${color ? ' spent' : ''}${inSel ? ' sel' : ''}${k === today ? ' today' : ''}" ${future ? 'disabled' : `data-day="${t}"`}
          title="${esc(tip)}"${color ? ` style="background:${color}"` : ''}>${d}</button>`;
      }
      return `<div class="cal-month"><div class="cal-title">${MONTHS[m.getMonth()]} ${m.getFullYear()} <span class="muted">${fmtUsd(monthUsd)}</span></div><div class="cal-grid">${cells}</div></div>`;
    }).join('');
    const legend = [0.02, 0.1, 0.3, 0.6, 1].map((f) => `<i style="background:${heatColor(f * max, max)}"></i>`).join('');
    return `<section class="card cal-card">
      <div class="card-head"><h2>Calendar</h2><span class="muted small">click a day · shift-click for a span · <span class="legend">$0 ${legend} ${fmtUsd(max)}</span></span></div>
      <div class="cal">${grid}</div></section>`;
  }

  function chart(list) {
    const { from, to } = bounds();
    const bs = buckets(list, from, to, state.now);
    if (bs.length < 2) return '';
    const max = Math.max(...bs.map((b) => b.usd), 0.01);
    const bars = bs.map((b) => `<div class="bar" title="${esc(bucketLabel(b))} · ${fmtUsd(b.usd)} · ${b.count} session${b.count === 1 ? '' : 's'}">
        <div class="fill" style="height:${(b.usd / max) * 100}%"></div></div>`).join('');
    const mid = bs[Math.floor(bs.length / 2)];
    return `<section class="card chart-card">
      <div class="card-head"><h2>Spend over time</h2><span class="muted">peak ${fmtUsd(max)}</span></div>
      <div class="bars">${bars}</div>
      <div class="axis"><span>${esc(bucketLabel(bs[0]))}</span><span>${esc(bucketLabel(mid))}</span><span>${esc(bucketLabel(bs[bs.length - 1]))}</span></div>
    </section>`;
  }

  function splitRows(rows, total) {
    const max = Math.max(...rows.map((r) => r.usd), 0.0001);
    const body = rows.slice(0, 10).map((r) => `<div class="split-row ${r.attr ? 'clickable' : ''} ${r.sel ? 'sel' : ''}" ${r.attr || ''} title="${esc(r.tip || r.name)}">
        <span class="split-name">${esc(r.name)}</span>
        <span class="split-bar"><span class="${r.cls || ''}" style="width:${(r.usd / max) * 100}%"></span></span>
        <span class="split-usd">${fmtUsd(r.usd)}</span>
        <span class="split-pct muted">${total ? Math.round((r.usd / total) * 100) : 0}%</span>
      </div>`).join('');
    return body + (rows.length > 10 ? `<div class="muted small">+ ${rows.length - 10} more</div>` : '');
  }

  function splitCard(title, rows, total, hint) {
    if (!rows.length) return '';
    return `<section class="card"><div class="card-head"><h2>${title}</h2>${hint ? `<span class="muted small">${hint}</span>` : ''}</div>${splitRows(rows, total)}</section>`;
  }

  function missCard(sum) {
    if (!sum.misses.length) return '';
    const causeRows = sum.byCause.map((c) => ({
      name: `${CAUSES[c.cause]?.label || c.cause} · ${c.count}×`, usd: c.usd, cls: 'miss', tip: CAUSES[c.cause]?.tip,
    }));
    const ttl = Math.round((state.data.cacheTtlSec || 300) / 60);
    const top = sum.misses.slice(0, 8).map((m) => {
      const why = m.cause === 'switch' ? `${esc(m.prevModel)} → ${esc(m.model)}`
        : m.cause === 'other' ? 'context rewritten' : `${CAUSES[m.cause].short} ${fmtGap(m.gapSec)}`;
      return `<tr>
        <td class="when">${esc(whenCell(m.at, state.now))}</td>
        <td class="title" title="${esc(m.session.title)}">${esc(m.session.title)}${m.subAgent ? ' <span class="muted">(sub-agent)</span>' : ''}</td>
        <td class="why"><span class="cause cause-${m.cause}">${why}</span></td>
        <td class="num muted" title="${m.tokens.toLocaleString('en-US')} tokens of context billed again instead of read from cache">${fmtTokens(m.tokens)}</td>
        <td class="num lost">${fmtUsd(m.usd)}</td></tr>`;
    }).join('');
    return `<section class="card miss-card">
      <div class="card-head"><h2>Cache misses</h2><span class="muted">${fmtUsd(sum.missUsd)} lost · ${sum.misses.length} misses · ${sum.usd ? Math.round((sum.missUsd / sum.usd) * 100) : 0}% of spend</span></div>
      <p class="muted small explain">Each call re-sends the whole conversation. Within ${ttl} min of the previous call it is read from cache at ~1/10 of the price;
        later than that, or after a model switch, the whole context is billed again. "Lost" is only that difference.</p>
      ${splitRows(causeRows, sum.missUsd)}
      <table class="miss-table"><thead><tr><th>When</th><th>Session</th><th>Why</th><th class="num">Re-sent</th><th class="num">Lost</th></tr></thead><tbody>${top}</tbody></table>
      ${sum.misses.length > 8 ? `<div class="muted small">+ ${sum.misses.length - 8} smaller ones — sort the table below by Lost</div>` : ''}
    </section>`;
  }

  function render() {
    if (state.error) {
      app.innerHTML = `<div class="error"><b>Could not read the sessions.</b><pre>${esc(state.error)}</pre><button data-act="refresh">Retry</button></div>`;
      return;
    }
    if (!state.data) { app.innerHTML = '<p class="loading">Reading Copilot sessions…</p>'; return; }
    const all = state.data.sessions;
    const { from, to } = bounds();
    const inRange = filterSessions(all, { from, to });
    const list = filterSessions(all, { from, to, client: state.client, folder: state.folder, model: state.model, q: state.q });
    const sum = summarize(list, state.data.usdPerCredit);
    const clients = summarize(inRange).byClient.sort((a, b) => b.count - a.count);

    const rangeChips = RANGES.map((r) => `<button class="chip ${state.range === r.key ? 'on' : ''}" data-range="${r.key}">${r.label}</button>`).join('')
      + `<button class="chip ${state.range === 'custom' ? 'on' : ''}" data-act="cal" title="Calendar: spend per day, pick a day or a span">📅${state.range === 'custom' ? ` ${esc(spanLabel(from, to))}` : ''}</button>`;
    const clientChips = [`<button class="chip ${!state.client ? 'on' : ''}" data-client="">All <span class="n">${inRange.length}</span></button>`]
      .concat(clients.map((c) => `<button class="chip ${state.client === c.client ? 'on' : ''}" data-client="${esc(c.client)}"><i class="dot ${clientClass(c.client)}"></i>${esc(c.client)} <span class="n">${c.count}</span></button>`)).join('');
    const activeChips = (state.folder ? `<button class="chip on" data-folder="" title="Clear the folder filter">📁 ${esc(state.folder.split('/').pop())} ✕</button>` : '')
      + (state.model ? `<button class="chip on" data-model="" title="Clear the model filter">🧠 ${esc(state.model)} ✕</button>` : '');

    const top = sum.top;
    const kpis = `<div class="kpis">
      <div class="kpi"><div class="kpi-label">Total cost</div><div class="kpi-value">${fmtUsd(sum.usd)}</div></div>
      <div class="kpi"><div class="kpi-label">Sessions</div><div class="kpi-value">${sum.count}</div></div>
      <div class="kpi"><div class="kpi-label">Avg / session</div><div class="kpi-value">${fmtUsd(sum.avg)}</div></div>
      <div class="kpi"><div class="kpi-label">Lost to cache misses</div><div class="kpi-value lost">${fmtUsd(sum.missUsd)}</div>
        <div class="kpi-sub muted">${sum.misses.length} misses · ${sum.usd ? Math.round((sum.missUsd / sum.usd) * 100) : 0}% of spend</div></div>
      <div class="kpi kpi-wide"><div class="kpi-label">Priciest session</div>
        <div class="kpi-value">${top ? fmtUsd(top.usd) : '—'}</div>
        <div class="kpi-sub" title="${esc(top ? top.title : '')}">${top ? `${esc(top.title)} · <span class="muted">${esc(top.folderName)}</span>` : ''}</div></div>
    </div>`;

    const folderRows = sum.byFolder.map((f) => ({
      name: f.name, usd: f.usd, tip: `${f.folder} · ${f.count} sessions — click to filter`,
      attr: `data-folder="${esc(f.folder)}"`, sel: state.folder === f.folder,
    }));
    const modelRows = sum.byModel.map((m) => ({
      name: m.model, usd: m.usd, tip: `${m.model} — click to filter`,
      attr: `data-model="${esc(m.model)}"`, sel: state.model === m.model,
    }));

    const col = (key, label, cls = '') => {
      const on = state.sort.key === key;
      return `<th class="${cls} sortable ${on ? 'sorted' : ''}" data-sort="${key}">${label}${on ? (state.sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`;
    };
    const maxUsd = Math.max(...list.map((s) => s.usd), 0.01);
    const rows = sorted(list).map((s) => {
      const models = Object.entries(s.models || {});
      const modelTip = models.map(([m, c]) => `${m}: ${fmtUsd(c * state.data.usdPerCredit)}`).join('\n');
      const model = models.length ? `${esc(models[0][0])}${models.length > 1 ? ` <span class="muted">+${models.length - 1}</span>` : ''}` : '<span class="muted">—</span>';
      const cost = s.priced ? `${fmtUsd(s.usd)}${s.partial ? '<sup title="Some calls in this session were not priced: this is a floor.">+</sup>' : ''}` : '<span class="muted" title="No priced calls (before 20 Jul 2026)">—</span>';
      const missTip = (s.misses || []).map((m) => `${whenCell(m.at, state.now)} · ${CAUSES[m.cause]?.short || m.cause} ${fmtGap(m.gapSec)} · ${fmtTokens(m.tokens)} re-sent · ${fmtUsd(m.usd)}`).join('\n');
      return `<tr>
        <td class="when" title="${esc(new Date(s.started).toLocaleString())}">${esc(whenCell(s.started, state.now))}</td>
        <td class="title" title="${esc(s.title)}">${esc(s.title)}</td>
        <td class="folder"><a href="#" data-folder="${esc(s.folder)}" title="${esc(s.cwd || s.folder)}${s.branch ? ` (${esc(s.branch)})` : ''}">${esc(s.folderName)}</a></td>
        <td><span class="badge ${clientClass(s.client)}">${esc(s.client)}</span></td>
        <td class="model" title="${esc(modelTip)}">${model}</td>
        <td class="num">${s.turns || ''}</td>
        <td class="num lost" title="${esc(missTip)}">${s.missUsd ? fmtUsd(s.missUsd) : ''}</td>
        <td class="num cost">${s.usd / maxUsd >= 0.03 ? `<span class="cost-bar" style="width:${(s.usd / maxUsd) * 100}%"></span>` : ''}<span class="cost-val">${cost}</span></td>
      </tr>`;
    }).join('');

    const searchHadFocus = document.activeElement?.id === 'q';
    const scroll = window.scrollY;
    app.innerHTML = `
      <header>
        <h1>Copilot Sessions <span class="muted">on this Mac</span></h1>
        <div class="chips">${rangeChips}<button class="icon" data-act="refresh" title="Reload from disk">⟳</button></div>
      </header>
      ${state.calOpen ? calendar(all) : ''}
      <div class="filters"><div class="chips">${clientChips}${activeChips}</div>
        <input id="q" type="search" placeholder="Filter by title, folder, model…" value="${esc(state.q)}"></div>
      ${kpis}
      ${chart(list)}
      <div class="splits">${splitCard('By folder', folderRows, sum.usd, 'click to filter')}${splitCard('By model', modelRows, sum.usd, 'click to filter')}</div>
      ${missCard(sum)}
      <section class="card table-card">
        <div class="card-head"><h2>Sessions</h2><span class="muted">${list.length} shown${state.loading ? ' · refreshing…' : ''}</span></div>
        ${list.length ? `<table class="sessions"><thead><tr>
          ${col('started', 'Started')}${col('title', 'Title')}${col('folder', 'Folder')}${col('client', 'Client')}${col('model', 'Model')}${col('turns', 'Turns', 'num')}${col('miss', 'Lost', 'num')}${col('usd', 'Cost', 'num')}
        </tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted empty">No sessions in this range.</p>'}
      </section>
      <footer class="muted small">Cost = AI credits × $${state.data.usdPerCredit} as the Copilot engine metered each call on this Mac
        (<code>~/.copilot/session-store.db</code>, with each call's own per-token rates); titles from VS Code's own session list
        when it started the chat. Calls before 20 Jul 2026 carry no price. Other devices are not included.</footer>`;
    window.scrollTo(0, scroll);
    if (searchHadFocus) {
      const q = document.getElementById('q');
      q.focus();
      q.setSelectionRange(q.value.length, q.value.length);
    }
  }

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-range],[data-day],[data-client],[data-folder],[data-model],[data-sort],[data-act]');
    if (!el) return;
    e.preventDefault();
    if (el.dataset.range) { state.range = el.dataset.range; state.now = Date.now(); state.anchor = null; }
    else if (el.dataset.day) {
      const day = Number(el.dataset.day);
      if (e.shiftKey && state.anchor != null) {
        const a = Math.min(state.anchor, day), b = Math.max(state.anchor, day);
        state.custom = { from: a, to: addDays(b, 1) };
      } else {
        state.anchor = day;
        state.custom = { from: day, to: addDays(day, 1) };
      }
      state.range = 'custom';
    } else if (el.dataset.client !== undefined) state.client = el.dataset.client;
    else if (el.dataset.folder !== undefined) state.folder = state.folder === el.dataset.folder ? '' : el.dataset.folder;
    else if (el.dataset.model !== undefined) state.model = state.model === el.dataset.model ? '' : el.dataset.model;
    else if (el.dataset.sort) {
      const k = el.dataset.sort;
      state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: ['title', 'folder', 'client', 'model'].includes(k) ? 1 : -1 };
    } else if (el.dataset.act === 'cal') state.calOpen = !state.calOpen;
    else if (el.dataset.act === 'refresh') { state.loading = true; state.error = null; vscode.postMessage({ type: 'refresh' }); }
    persist();
    render();
  });
  app.addEventListener('input', (e) => {
    if (e.target.id === 'q') { state.q = e.target.value; render(); }
  });

  window.addEventListener('message', (e) => {
    const msg = e.data || {};
    if (msg.type === 'data') { state.data = msg.data; state.now = msg.now || Date.now(); state.error = null; state.loading = false; }
    if (msg.type === 'error') { state.error = msg.message; state.loading = false; }
    render();
  });

  render();
  vscode.postMessage({ type: 'ready' });
})();
