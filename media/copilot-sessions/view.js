// The "Copilot Sessions" tab: filters, summary cards, spend chart, per-folder / per-model split,
// and the session table. The pure part (top half) is also require()-d by
// test/copilot-sessions.test.js; the DOM part runs only inside the webview.

const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

const RANGES = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: 'all', label: 'All' },
];

/** Earliest start (epoch ms) the range lets in: local midnight of today, of 6 or of 29 days ago. */
function rangeStart(range, now) {
  const back = { today: 0, '7d': 6, '30d': 29 }[range];
  if (back === undefined) return 0;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d.getTime();
}

const ts = (s) => Date.parse(s.started) || 0;

function fold(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Sessions inside the range that match the client, folder and every word of the search. */
function filterSessions(sessions, { from = 0, client = '', folder = '', q = '' } = {}) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  return sessions.filter((s) => ts(s) >= from
    && (!client || s.client === client)
    && (!folder || s.folder === folder)
    && words.every((w) => fold(`${s.title} ${s.folderName} ${Object.keys(s.models || {}).join(' ')}`).includes(w)));
}

/** Totals, the priciest session, and the cost split per folder / model / client, biggest first. */
function summarize(list, usdPerCredit = 0.01) {
  const byFolder = new Map();
  const byModel = new Map();
  const byClient = new Map();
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
  }
  const desc = (a, b) => b.usd - a.usd;
  return {
    usd,
    count: list.length,
    avg: list.length ? usd / list.length : 0,
    top: top && top.usd > 0 ? top : null,
    byFolder: [...byFolder.values()].sort(desc),
    byClient: [...byClient.values()].sort(desc),
    byModel: [...byModel.entries()].map(([model, v]) => ({ model, usd: v })).sort(desc),
  };
}

/**
 * Spend over time, one bucket per hour (Today), day (7/30 days) or week (All),
 * empty buckets included so the gaps show.
 */
function buckets(list, range, now) {
  const step = range === 'today' ? 3600000 : range === 'all' ? 7 * DAY : DAY;
  const floor = (t) => {
    const d = new Date(t);
    if (range === 'today') { d.setMinutes(0, 0, 0); return d.getTime(); }
    d.setHours(0, 0, 0, 0);
    if (range === 'all') d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
    return d.getTime();
  };
  const start = floor(rangeStart(range, now) || Math.min(now, ...list.map(ts)));
  // +1h then floor: a day is 23 or 25 hours on a DST switch, an hour is always an hour.
  const next = (t) => (range === 'today' ? t + step : floor(t + step + 3600000));
  const out = [];
  for (let t = start; t <= now; t = next(t)) out.push({ t, usd: 0, count: 0 });
  if (!out.length) return out;
  for (const s of list) {
    const k = floor(ts(s));
    const b = out.find((x) => x.t === k);
    if (b) { b.usd += s.usd; b.count++; }
  }
  return out;
}

function fmtUsd(v) {
  if (!v) return '$0';
  if (v < 0.01) return '<$0.01';
  if (v < 100) return `$${v.toFixed(2)}`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

/** Today 14:11 / Yesterday 14:11 / Dec 3 14:11 / Dec 3 2025 14:11 */
function whenCell(iso, now) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const n = new Date(now);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (d.toDateString() === n.toDateString()) return `Today ${hm}`;
  if (d.toDateString() === new Date(now - DAY).toDateString()) return `Yesterday ${hm}`;
  const dm = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return `${d.getFullYear() === n.getFullYear() ? dm : `${dm} ${d.getFullYear()}`} ${hm}`;
}

function bucketLabel(t, range) {
  const d = new Date(t);
  if (range === 'today') return `${pad(d.getHours())}:00`;
  return `${range === 'all' ? 'wk ' : ''}${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

if (typeof module !== 'undefined') {
  module.exports = { rangeStart, filterSessions, summarize, buckets, fmtUsd, whenCell, fold };
}

// ── DOM ────────────────────────────────────────────────────────────────────────

if (typeof document !== 'undefined') (function () {
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = {
    range: saved.range || '30d', client: '', folder: '', q: '',
    sort: saved.sort || { key: 'started', dir: -1 },
    data: null, now: Date.now(), error: null, loading: true,
  };
  const app = document.getElementById('app');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const persist = () => vscode.setState({ range: state.range, sort: state.sort });
  const clientClass = (c) => `client-${fold(c).replace(/[^a-z]/g, '')}`;

  const SORTERS = {
    started: (s) => ts(s),
    title: (s) => fold(s.title),
    folder: (s) => fold(s.folderName),
    client: (s) => s.client,
    model: (s) => Object.keys(s.models || {})[0] || '',
    turns: (s) => s.turns,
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

  function chart(list) {
    const bs = buckets(list, state.range, state.now);
    if (bs.length < 2) return '';
    const max = Math.max(...bs.map((b) => b.usd), 0.01);
    const bars = bs.map((b) => `<div class="bar" title="${esc(bucketLabel(b.t, state.range))} · ${fmtUsd(b.usd)} · ${b.count} session${b.count === 1 ? '' : 's'}">
        <div class="fill" style="height:${(b.usd / max) * 100}%"></div></div>`).join('');
    const mid = bs[Math.floor(bs.length / 2)];
    return `<section class="card chart-card">
      <div class="card-head"><h2>Spend over time</h2><span class="muted">peak ${fmtUsd(max)}</span></div>
      <div class="bars">${bars}</div>
      <div class="axis"><span>${esc(bucketLabel(bs[0].t, state.range))}</span><span>${esc(bucketLabel(mid.t, state.range))}</span><span>${esc(bucketLabel(bs[bs.length - 1].t, state.range))}</span></div>
    </section>`;
  }

  function splitCard(title, rows, total) {
    if (!rows.length) return '';
    const max = rows[0].usd || 1;
    const body = rows.slice(0, 8).map((r) => `<div class="split-row ${r.click ? 'clickable' : ''}" ${r.click || ''} title="${esc(r.tip || r.name)}">
        <span class="split-name">${esc(r.name)}</span>
        <span class="split-bar"><span style="width:${(r.usd / max) * 100}%"></span></span>
        <span class="split-usd">${fmtUsd(r.usd)}</span>
        <span class="split-pct muted">${total ? Math.round((r.usd / total) * 100) : 0}%</span>
      </div>`).join('');
    const more = rows.length > 8 ? `<div class="muted small">+ ${rows.length - 8} more</div>` : '';
    return `<section class="card"><div class="card-head"><h2>${title}</h2></div>${body}${more}</section>`;
  }

  function render() {
    if (state.error) {
      app.innerHTML = `<div class="error"><b>Could not read the sessions.</b><pre>${esc(state.error)}</pre><button data-act="refresh">Retry</button></div>`;
      return;
    }
    if (!state.data) { app.innerHTML = '<p class="loading">Reading Copilot sessions…</p>'; return; }
    const all = state.data.sessions;
    const from = rangeStart(state.range, state.now);
    const inRange = filterSessions(all, { from });
    const list = filterSessions(all, { from, client: state.client, folder: state.folder, q: state.q });
    const sum = summarize(list, state.data.usdPerCredit);
    const clients = summarize(inRange).byClient.sort((a, b) => b.count - a.count);

    const rangeChips = RANGES.map((r) => `<button class="chip ${state.range === r.key ? 'on' : ''}" data-range="${r.key}">${r.label}</button>`).join('');
    const clientChips = [`<button class="chip ${!state.client ? 'on' : ''}" data-client="">All <span class="n">${inRange.length}</span></button>`]
      .concat(clients.map((c) => `<button class="chip ${state.client === c.client ? 'on' : ''}" data-client="${esc(c.client)}"><i class="dot ${clientClass(c.client)}"></i>${esc(c.client)} <span class="n">${c.count}</span></button>`)).join('');
    const folderChip = state.folder
      ? `<button class="chip on" data-folder="" title="Clear the folder filter">📁 ${esc(state.folder.split('/').pop())} ✕</button>` : '';

    const top = sum.top;
    const kpis = `<div class="kpis">
      <div class="kpi"><div class="kpi-label">Total cost</div><div class="kpi-value">${fmtUsd(sum.usd)}</div></div>
      <div class="kpi"><div class="kpi-label">Sessions</div><div class="kpi-value">${sum.count}</div></div>
      <div class="kpi"><div class="kpi-label">Avg / session</div><div class="kpi-value">${fmtUsd(sum.avg)}</div></div>
      <div class="kpi kpi-wide"><div class="kpi-label">Priciest session</div>
        <div class="kpi-value">${top ? fmtUsd(top.usd) : '—'}</div>
        <div class="kpi-sub" title="${esc(top ? top.title : '')}">${top ? `${esc(top.title)} · <span class="muted">${esc(top.folderName)}</span>` : ''}</div></div>
    </div>`;

    const folderRows = sum.byFolder.map((f) => ({
      name: f.name, usd: f.usd, tip: `${f.folder} · ${f.count} sessions`,
      click: `data-folder="${esc(f.folder)}"`,
    }));
    const modelRows = sum.byModel.map((m) => ({ name: m.model, usd: m.usd }));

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
      return `<tr>
        <td class="when" title="${esc(new Date(s.started).toLocaleString())}">${esc(whenCell(s.started, state.now))}</td>
        <td class="title" title="${esc(s.title)}">${esc(s.title)}</td>
        <td class="folder"><a href="#" data-folder="${esc(s.folder)}" title="${esc(s.cwd || s.folder)}${s.branch ? ` (${esc(s.branch)})` : ''}">${esc(s.folderName)}</a></td>
        <td><span class="badge ${clientClass(s.client)}">${esc(s.client)}</span></td>
        <td class="model" title="${esc(modelTip)}">${model}</td>
        <td class="num">${s.turns || ''}</td>
        <td class="num cost">${s.usd / maxUsd >= 0.03 ? `<span class="cost-bar" style="width:${(s.usd / maxUsd) * 100}%"></span>` : ''}<span class="cost-val">${cost}</span></td>
      </tr>`;
    }).join('');

    const searchHadFocus = document.activeElement?.id === 'q';
    app.innerHTML = `
      <header>
        <h1>Copilot Sessions <span class="muted">on this Mac</span></h1>
        <div class="chips">${rangeChips}<button class="icon" data-act="refresh" title="Reload from disk">⟳</button></div>
      </header>
      <div class="filters"><div class="chips">${clientChips}${folderChip}</div>
        <input id="q" type="search" placeholder="Filter by title, folder, model…" value="${esc(state.q)}"></div>
      ${kpis}
      ${chart(list)}
      <div class="splits">${splitCard('By folder', folderRows, sum.usd)}${splitCard('By model', modelRows, sum.usd)}</div>
      <section class="card table-card">
        <div class="card-head"><h2>Sessions</h2><span class="muted">${list.length} shown${state.loading ? ' · refreshing…' : ''}</span></div>
        ${list.length ? `<table><thead><tr>
          ${col('started', 'Started')}${col('title', 'Title')}${col('folder', 'Folder')}${col('client', 'Client')}${col('model', 'Model')}${col('turns', 'Turns', 'num')}${col('usd', 'Cost', 'num')}
        </tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted empty">No sessions in this range.</p>'}
      </section>
      <footer class="muted small">Cost = AI credits × $${state.data.usdPerCredit} as the Copilot engine metered them on this Mac
        (<code>~/.copilot/session-store.db</code>); titles from VS Code's own session list when it started the chat.
        Calls before 20 Jul 2026 carry no price. Other devices and the GitHub billing lag are not included.</footer>`;
    if (searchHadFocus) {
      const q = document.getElementById('q');
      q.focus();
      q.setSelectionRange(q.value.length, q.value.length);
    }
  }

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-range],[data-client],[data-folder],[data-sort],[data-act]');
    if (!el) return;
    e.preventDefault();
    if (el.dataset.range) { state.range = el.dataset.range; state.now = Date.now(); }
    else if (el.dataset.client !== undefined) state.client = el.dataset.client;
    else if (el.dataset.folder !== undefined) state.folder = state.folder === el.dataset.folder ? '' : el.dataset.folder;
    else if (el.dataset.sort) {
      const k = el.dataset.sort;
      state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: k === 'title' || k === 'folder' || k === 'client' || k === 'model' ? 1 : -1 };
    } else if (el.dataset.act === 'refresh') { state.loading = true; state.error = null; vscode.postMessage({ type: 'refresh' }); }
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
