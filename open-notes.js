// 🗒 „Open Notes" — Explorer-ul ferestrei fără folder.
//
// Fereastra de notițe (cea în care Victor scrie la curs / call) n-are niciun folder deschis,
// deci Explorer-ul arăta doar „You have not yet opened a folder" + butoane Java. Notițele
// trăiesc acolo ca zeci de taburi (`Untitled-NNN` nesalvate + câte un `notes.txt` per client),
// iar bara de taburi nu spune nici care e cel mai proaspăt, nici cât de lung e.
//
// Aici: un view (webview, ca să aibă coloane) în containerul Explorer, vizibil doar cu `workbenchState == empty`, cu toate
// taburile text din fereastră, cel mai recent modificat sus, pe coloane: dată (azi: ora) | nume |
// lungime (bare verticale desenate, aliniate la dreapta, ca o bară de progres, câte una la 100 de linii, max 3; cifra exactă doar în tooltip). Click = tab-ul în față.
// Hover pe un rând (150 ms) = tooltip propriu cu primele ~12 rânduri ale notiței (din document, backup sau disc). Panoul nativ „No Folder Opened"
// se ascunde la activare (`.removeView`; click-dreapta pe antet îl aduce înapoi).
//
// „Ultima modificare" = maximul dintre:
//   - ora ultimei editări, ștampilată de noi la fiecare `onDidChangeTextDocument` și ținută în
//     `workspaceState` (per fereastră, supraviețuiește repornirii). Un untitled n-are altă dată:
//     backup-urile hot exit NU merg — măsurat pe 3 dec 2026, un Reload Window le-a rescris pe
//     toate 148 în aceleași 4 secunde;
//   - mtime-ul fișierului de pe disc (pentru cele salvate).
// Taburile fără nicio dată (untitled-uri neatinse de când există extensia) stau sub cele datate,
// cel mai mare `Untitled-NNN` întâi (creat mai recent).
// Filtrul: căsuța din antetul „Explorer: Open Files" (desenată de vscode-patch/workbench.js) trimite
// la fiecare tastă / la blur comanda `victor-vsc.filterOpenNotes` cu textul; în listă rămân doar
// taburile care conțin TOATE cuvintele (în nume sau în text, fără diacritice și majuscule).
// Numărul de linii vine din backup-urile hot exit (`Backups/<id fereastră goală>/{untitled,file}/*`,
// primul rând = uri-ul), citite de pe disc, ca să nu încărcăm 150 de documente în extension host.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { fold } = require('./note-search');

const BACKUPS = path.join(os.homedir(), 'Library', 'Application Support', 'Code', 'Backups');

// ── partea pură ───────────────────────────────────────────────────────────────

/** Primul rând al unui backup: `<uri> {meta json}`. Întoarce uri-ul sau null. */
function backupUri(firstLine) {
  const m = /^(\S+)(?: |$)/.exec(firstLine || '');
  return m && /^[a-z][\w+.-]*:/i.test(m[1]) ? m[1] : null;
}

/** Lungimea fără cifre (cifra exactă distrage): câte bare verticale, una la fiecare sută de linii, maxim 3. */
function linesCell(lines) {
  return lines == null ? 0 : Math.min(3, Math.floor(lines / 100));
}

/** Primele rânduri ale notiței, pentru tooltip: fără golurile de la început, rânduri lungi tăiate. */
const PREVIEW_LINES = 12;
function previewLines(text, n = PREVIEW_LINES) {
  if (!text) return [];
  const all = text.split(/\r?\n/);
  let i = 0;
  while (i < all.length && !all[i].trim()) i++;
  const out = all.slice(i, i + n).map((l) => l.replace(/\s+$/, '').replace(/\t/g, '  '))
    .map((l) => (l.length > 160 ? l.slice(0, 159) + '…' : l));
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
}

/** Numărul de linii ca în editor: textul gol are 1 linie, fiecare \n adaugă una. */
function countLines(text) {
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

/** Coloana de dată: azi doar ora („07:39"), altfel doar data („Nov 26", alt an „Nov 26 2025"). */
function whenCell(ms, now = Date.now()) {
  if (!ms) return '';
  const d = new Date(ms);
  const n = new Date(now);
  if (d.toDateString() === n.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const dm = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === n.getFullYear() ? dm : `${dm} ${d.getFullYear()}`;
}

const untitledNo = (label) => { const m = /^Untitled-(\d+)$/.exec(label || ''); return m ? +m[1] : -1; };

/** Cele mai recente sus; fără dată la coadă, cel mai mare Untitled-NNN întâi, apoi în ordinea taburilor. */
function sortNotes(notes) {
  return notes
    .map((n, i) => ({ n, i }))
    .sort((a, b) => (b.n.mtime || 0) - (a.n.mtime || 0)
      || untitledNo(b.n.label) - untitledNo(a.n.label) || a.i - b.i)
    .map((x) => x.n);
}

// ── backup-uri hot exit ───────────────────────────────────────────────────────

// path → { mtimeMs, uri, lines }: un backup se citește din nou doar când i se schimbă mtime-ul.
const backupCache = new Map();

/** uri → { lines } din backup-urile ferestrelor goale (folderele cu nume numeric;
 *  cele ale workspace-urilor sunt hash-uri hex și pot avea propriul `Untitled-1`). */
function readBackups() {
  const out = new Map();
  let windows = [];
  try { windows = fs.readdirSync(BACKUPS).filter((n) => /^\d+$/.test(n)); } catch (_) { return out; }
  const alive = new Set();
  for (const w of windows) {
    for (const kind of ['untitled', 'file']) {
      const dir = path.join(BACKUPS, w, kind);
      let names = [];
      try { names = fs.readdirSync(dir); } catch (_) { continue; }
      for (const name of names) {
        const p = path.join(dir, name);
        alive.add(p);
        try {
          const st = fs.statSync(p);
          let entry = backupCache.get(p);
          if (!entry || entry.mtimeMs !== st.mtimeMs) {
            const raw = fs.readFileSync(p, 'utf8');
            const nl = raw.indexOf('\n');
            const uri = backupUri(nl < 0 ? raw : raw.slice(0, nl));
            const body = nl < 0 ? '' : raw.slice(nl + 1);
            entry = { mtimeMs: st.mtimeMs, uri, lines: countLines(body), head: previewLines(body) };
            backupCache.set(p, entry);
          }
          if (!entry.uri) continue;
          const prev = out.get(entry.uri);
          if (!prev || prev.mtimeMs < entry.mtimeMs) out.set(entry.uri, { mtimeMs: entry.mtimeMs, lines: entry.lines, head: entry.head });
        } catch (_) { /* backup șters între readdir și stat */ }
      }
    }
  }
  for (const p of backupCache.keys()) if (!alive.has(p)) backupCache.delete(p);
  return out;
}

// ── view-ul ───────────────────────────────────────────────────────────────────

const STAMPS_KEY = 'victorVsc.openNotes.editedAt';
let stamps = {}; // uri → ms ale ultimei editări; persistat în workspaceState

function isEmptyWindow() {
  return !vscode.workspace.workspaceFolders && !vscode.workspace.workspaceFile;
}

function collectNotes() {
  const backups = readBackups();
  const docs = new Map(vscode.workspace.textDocuments.map((d) => [d.uri.toString(), d]));
  const seen = new Set();
  const notes = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (!(tab.input instanceof vscode.TabInputText)) continue;
      const uri = tab.input.uri;
      const key = uri.toString();
      if (seen.has(key)) continue;
      seen.add(key);
      const doc = docs.get(key);
      const backup = backups.get(key);
      let mtime = stamps[key] || 0;
      let lines = doc ? doc.lineCount : backup ? backup.lines : null;
      // Previzualizarea: documentul încărcat (are și ce n-a ajuns încă în backup), apoi backup-ul, apoi discul.
      let head = doc ? previewLines(doc.getText()) : backup ? backup.head : null;
      if (uri.scheme === 'file') {
        try {
          const st = fs.statSync(uri.fsPath);
          mtime = Math.max(mtime, st.mtimeMs);
          if ((lines == null || head == null) && st.size < 20 * 1024 * 1024) {
            const text = fs.readFileSync(uri.fsPath, 'utf8');
            if (lines == null) lines = countLines(text);
            if (head == null) head = previewLines(text);
          }
        } catch (_) { /* fișier șters: rămâne ce știm */ }
      }
      if (lines == null && uri.scheme === 'untitled') lines = 1; // untitled gol: fără backup
      notes.push({ uri, key, label: tab.label, mtime: mtime || null, lines, head: head || [] });
    }
  }
  return sortNotes(notes);
}

// Webview, nu TreeView: un TreeItem are doar etichetă + descriere gri lipită de ea — fără
// coloane și fără aliniere la dreapta, iar Victor a vrut data ca primă coloană și liniile
// aliniate la dreapta. Culorile/fontul vin din variabilele CSS ale temei, deci arată ca o listă nativă.
function html(webview) {
  const nonce = Math.random().toString(36).slice(2);
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body { padding: 0; margin: 0; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); user-select: none; }
  table { width: 100%; border-collapse: collapse; table-layout: auto; }
  tr { height: 22px; cursor: pointer; }
  tr:hover { background: var(--vscode-list-hoverBackground); }
  tr.active { background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground, inherit); }
  td { white-space: nowrap; padding: 0 4px; font-variant-numeric: tabular-nums; }
  td.when { padding-left: 12px; padding-right: 10px; color: var(--vscode-descriptionForeground); }
  tr.today td.when { color: var(--vscode-foreground); }
  td.name { width: 100%; max-width: 0; overflow: hidden; text-overflow: ellipsis; }
  td.name.untitled { font-style: italic; }
  td.empty { padding: 4px 12px; color: var(--vscode-descriptionForeground); font-style: italic; }
  td.lines { text-align: right; padding-right: 12px; line-height: 0; }
  /* Tooltip-ul propriu (nu \`title\`: apare târziu, nu se poate stiliza, iar textul notiței vrea font monospace). */
  #tip { position: fixed; z-index: 10; pointer-events: none; left: 8px; max-width: calc(100vw - 16px); box-sizing: border-box;
    background: rgba(20, 20, 22, 0.96); color: #fff; border-radius: 6px; padding: 6px 9px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
    opacity: 0; transform: translateY(4px); transition: opacity 120ms ease, transform 120ms ease; }
  #tip.visible { opacity: 1; transform: translateY(0); }
  #tip .meta { font-size: 11px; color: rgba(255, 255, 255, 0.6); margin-bottom: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #tip pre { margin: 0; font-family: var(--vscode-editor-font-family); font-size: 11px; line-height: 1.35; white-space: pre; overflow: hidden; text-overflow: ellipsis; }
  #tip pre div { overflow: hidden; text-overflow: ellipsis; }
  #tip .none { font-style: italic; color: rgba(255, 255, 255, 0.6); }
  td.lines i { display: inline-block; width: 4px; height: 11px; margin-left: 2px; border-radius: 1px; background: var(--vscode-descriptionForeground); vertical-align: middle; }
</style></head><body><table><tbody id="rows"></tbody></table><div id="tip"></div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const rows = document.getElementById('rows');
  const cell = (cls, text) => { const td = document.createElement('td'); td.className = cls; td.textContent = text; return td; };
  // Tooltip: unul singur, poziționat la fiecare afișare sub rând (sau deasupra, dacă nu încape).
  const tip = document.getElementById('tip');
  let tipTimer = null, tipRow = null;
  const hideTip = () => { clearTimeout(tipTimer); tipRow = null; tip.classList.remove('visible'); };
  const showTip = (tr) => {
    const n = tr._note;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = n.meta;
    const pre = document.createElement('pre');
    for (const l of n.head) { const d = document.createElement('div'); d.textContent = l || ' '; pre.append(d); }
    if (!n.head.length) { const d = document.createElement('div'); d.className = 'none'; d.textContent = '(gol)'; pre.append(d); }
    tip.replaceChildren(meta, pre);
    const r = tr.getBoundingClientRect();
    const h = tip.offsetHeight;
    const below = r.bottom + 4;
    tip.style.top = (below + h <= window.innerHeight - 8 || r.top - 4 - h < 8 ? Math.min(below, Math.max(8, window.innerHeight - 8 - h)) : r.top - 4 - h) + 'px';
    tip.classList.add('visible');
  };
  rows.addEventListener('mouseover', (e) => {
    const tr = e.target.closest('tr');
    if (!tr || !tr._note || tr === tipRow) return;
    hideTip();
    tipRow = tr;
    tipTimer = setTimeout(() => { if (tipRow === tr) showTip(tr); }, 150);
  });
  rows.addEventListener('mouseleave', hideTip);
  window.addEventListener('scroll', hideTip, true);
  window.addEventListener('blur', hideTip);
  const bars = (n) => { const td = cell('lines', ''); for (let i = 0; i < n; i++) td.append(document.createElement('i')); return td; };
  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'notes') return;
    const hovered = tipRow && tipRow._note && tipRow._note.key;
    hideTip();
    if (data.filtering && !data.notes.length) {
      const tr = document.createElement('tr');
      tr.append(cell('empty', 'No open file matches'));
      rows.replaceChildren(tr);
      return;
    }
    rows.replaceChildren(...data.notes.map((n) => {
      const tr = document.createElement('tr');
      if (n.key === data.active) tr.classList.add('active');
      if (n.today) tr.classList.add('today');
      tr._note = n;
      tr.append(cell('when', n.when),
        cell('name' + (n.untitled ? ' untitled' : ''), n.label), bars(n.lines));
      tr.addEventListener('click', () => vscode.postMessage({ type: 'open', key: n.key }));
      return tr;
    }));
    // Lista se redesenează (o editare, minutul care trece): tooltip-ul rândului de sub mouse rămâne.
    const again = hovered && [...rows.children].find((tr) => tr._note && tr._note.key === hovered);
    if (again && again.matches(':hover')) { tipRow = again; showTip(again); }
  });
  vscode.postMessage({ type: 'ready' });
</script></body></html>`;
}

/** Toate cuvintele din interogare apar în nume sau în text (fără diacritice și majuscule). */
function matches(query, label, text) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hay = fold(label + '\n' + text);
  return words.every((w) => hay.includes(w));
}

/** Textul unui tab; un untitled restaurat din backup se încarcă abia la `openTextDocument`. */
async function noteText(uri) {
  try { return (await vscode.workspace.openTextDocument(uri)).getText(); } catch (_) { return ''; }
}

function activeKey() {
  const tab = vscode.window.tabGroups.activeTabGroup && vscode.window.tabGroups.activeTabGroup.activeTab;
  return tab && tab.input instanceof vscode.TabInputText ? tab.input.uri.toString() : null;
}

function register(context) {
  stamps = context.workspaceState.get(STAMPS_KEY, {});
  let saveTimer = null;
  const saveStamps = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => context.workspaceState.update(STAMPS_KEY, stamps), 2000);
  };

  let view = null;
  let uris = new Map();
  let filter = '';
  let pushing = 0;
  const push = async () => {
    if (!view || !view.visible || !isEmptyWindow()) return;
    const run = ++pushing;
    const now = Date.now();
    let notes = collectNotes();
    if (filter.trim()) {
      const q = filter;
      const keep = await Promise.all(notes.map(async (n) => matches(q, n.label, await noteText(n.uri))));
      if (run !== pushing) return; // între timp a venit o tastă nouă
      notes = notes.filter((_, i) => keep[i]);
    }
    uris = new Map(notes.map((n) => [n.key, n.uri]));
    view.webview.postMessage({
      type: 'notes',
      filtering: !!filter.trim(),
      active: activeKey(),
      notes: notes.map((n) => {
        const when = whenCell(n.mtime, now);
        const meta = [n.uri.scheme === 'file' ? n.uri.fsPath : n.label,
          n.mtime ? new Date(n.mtime).toLocaleString('ro-RO') : null,
          n.lines == null ? null : `${n.lines} linii`].filter(Boolean).join(' · ');
        return { key: n.key, label: n.label, untitled: n.uri.scheme === 'untitled', when, today: /^\d\d:\d\d$/.test(when), lines: linesCell(n.lines), meta, head: n.head };
      }),
    });
  };

  let timer = null;
  const refreshSoon = (ms = 800) => {
    clearTimeout(timer);
    timer = setTimeout(push, ms);
  };

  context.subscriptions.push(vscode.commands.registerCommand('victor-vsc.filterOpenNotes', (q) => {
    const next = typeof q === 'string' ? q : '';
    if (next === filter) return;
    filter = next;
    refreshSoon(0);
  }));

  context.subscriptions.push(vscode.window.registerWebviewViewProvider('victor-vsc.openNotes', {
    resolveWebviewView(webviewView) {
      view = webviewView;
      webviewView.webview.options = { enableScripts: true };
      webviewView.webview.html = html(webviewView.webview);
      webviewView.webview.onDidReceiveMessage((msg) => {
        if (msg.type === 'ready') push();
        else if (msg.type === 'open' && uris.has(msg.key)) {
          vscode.commands.executeCommand('vscode.open', uris.get(msg.key), { preview: false });
        }
      });
      webviewView.onDidChangeVisibility(() => refreshSoon(0));
      webviewView.onDidDispose(() => { if (view === webviewView) view = null; });
    },
  }));

  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs((e) => {
      // Un Untitled-NNN închis își eliberează numărul: ștampila lui nu trebuie să treacă pe următorul.
      const open = new Set();
      for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) if (t.input instanceof vscode.TabInputText) open.add(t.input.uri.toString());
      let changed = false;
      for (const t of e.closed) {
        const k = t.input instanceof vscode.TabInputText ? t.input.uri.toString() : null;
        if (k && k.startsWith('untitled:') && !open.has(k) && k in stamps) { delete stamps[k]; changed = true; }
      }
      if (changed) saveStamps();
      refreshSoon(e.opened.length || e.closed.length ? 800 : 100); // altfel: s-a schimbat doar tab-ul activ
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!e.contentChanges.length || !/^(untitled|file)$/.test(e.document.uri.scheme)) return;
      stamps[e.document.uri.toString()] = Date.now();
      saveStamps();
      refreshSoon(1500);
    }),
    vscode.workspace.onDidSaveTextDocument(() => refreshSoon()),
    // ora de azi devine dată la miezul nopții; o dată pe minut ajunge.
    { dispose: clearInterval.bind(null, setInterval(() => refreshSoon(0), 60000)) },
    { dispose: () => { clearTimeout(timer); clearTimeout(saveTimer); context.workspaceState.update(STAMPS_KEY, stamps); } },
  );

  if (isEmptyWindow()) {
    // Puntea pentru căsuța de filtrare: comanda (pusă în bundle de vscode-patch/apply.sh, 3k)
    // lasă ICommandService la îndemâna lui workbench.js. Intrarea ascunsă `notesfilter` îi
    // spune lui workbench.js că fereastra are lista — acolo desenează căsuța și scoate
    // căsuța „Search notes…" din title bar.
    vscode.commands.executeCommand('victor-vsc.exposeCommands').then(undefined, () => {});
    const marker = vscode.window.createStatusBarItem('notesfilter', vscode.StatusBarAlignment.Right, -2000009);
    marker.name = marker.text = 'notesfilter';
    marker.show();
    context.subscriptions.push(marker);
    // Panoul nativ „No Folder Opened" are `canToggleVisibility: true`: îl scoatem, ca să rămână
    // doar lista. Click-dreapta pe antetul Explorer-ului îl aduce înapoi.
    setTimeout(() => {
      vscode.commands.executeCommand('workbench.explorer.emptyView.removeView').then(undefined, () => {});
    }, 1500);
  }
}

module.exports = { register, backupUri, countLines, linesCell, whenCell, sortNotes, previewLines };
