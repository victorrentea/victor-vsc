// 🗒 „Open Notes" — Explorer-ul ferestrei fără folder.
//
// Fereastra de notițe (cea în care Victor scrie la curs / call) n-are niciun folder deschis,
// deci Explorer-ul arăta doar „You have not yet opened a folder" + butoane Java. Notițele
// trăiesc acolo ca zeci de taburi (`Untitled-NNN` nesalvate + câte un `notes.txt` per client),
// iar bara de taburi nu spune nici care e cel mai proaspăt, nici cât de lung e.
//
// Aici: un view în containerul Explorer, vizibil doar cu `workbenchState == empty`, cu toate
// taburile text din fereastră, cel mai recent modificat sus, fiecare cu data ultimei
// modificări și numărul de linii. Click = tab-ul în față. Panoul nativ „No Folder Opened"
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
// Numărul de linii vine din backup-urile hot exit (`Backups/<id fereastră goală>/{untitled,file}/*`,
// primul rând = uri-ul), citite de pe disc, ca să nu încărcăm 150 de documente în extension host.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BACKUPS = path.join(os.homedir(), 'Library', 'Application Support', 'Code', 'Backups');

// ── partea pură ───────────────────────────────────────────────────────────────

/** Primul rând al unui backup: `<uri> {meta json}`. Întoarce uri-ul sau null. */
function backupUri(firstLine) {
  const m = /^(\S+)(?: |$)/.exec(firstLine || '');
  return m && /^[a-z][\w+.-]*:/i.test(m[1]) ? m[1] : null;
}

/** Numărul de linii ca în editor: textul gol are 1 linie, fiecare \n adaugă una. */
function countLines(text) {
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');

/** „today 07:39", „yesterday 18:02", „Tue 14:10" (săptămâna asta), „26 Nov", „26 Nov 2025". */
function formatWhen(ms, now = Date.now()) {
  if (!ms) return '';
  const d = new Date(ms);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const days = Math.round((today - day) / 86400000);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (days <= 0) return `today ${hm}`;
  if (days === 1) return `yesterday ${hm}`;
  if (days < 7) return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${hm}`;
  const dm = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? dm : `${dm} ${d.getFullYear()}`;
}

function describe(note, now) {
  const parts = [];
  const when = formatWhen(note.mtime, now);
  if (when) parts.push(when);
  if (note.lines != null) parts.push(`${note.lines} line${note.lines === 1 ? '' : 's'}`);
  return parts.join(' · ');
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
            entry = { mtimeMs: st.mtimeMs, uri, lines: nl < 0 ? 1 : countLines(raw.slice(nl + 1)) };
            backupCache.set(p, entry);
          }
          if (!entry.uri) continue;
          const prev = out.get(entry.uri);
          if (!prev || prev.mtimeMs < entry.mtimeMs) out.set(entry.uri, { mtimeMs: entry.mtimeMs, lines: entry.lines });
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
      if (uri.scheme === 'file') {
        try {
          const st = fs.statSync(uri.fsPath);
          mtime = Math.max(mtime, st.mtimeMs);
          if (lines == null && st.size < 20 * 1024 * 1024) lines = countLines(fs.readFileSync(uri.fsPath, 'utf8'));
        } catch (_) { /* fișier șters: rămâne ce știm */ }
      }
      if (lines == null && uri.scheme === 'untitled') lines = 1; // untitled gol: fără backup
      notes.push({ uri, key, label: tab.label, mtime: mtime || null, lines, firstLine: doc ? firstLine(doc.getText()) : null });
    }
  }
  return sortNotes(notes);
}

function firstLine(text) {
  const line = text.split(/\r?\n/).find((l) => l.trim());
  return line ? line.trim().slice(0, 120) : null;
}

class NotesProvider {
  constructor() {
    this._emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._emitter.event;
    this.items = new Map();
  }
  refresh() { this._emitter.fire(); }
  getChildren(element) {
    if (element) return [];
    const now = Date.now();
    this.items = new Map();
    return collectNotes().map((n) => {
      const item = new vscode.TreeItem(n.label, vscode.TreeItemCollapsibleState.None);
      item.id = n.key;
      item.resourceUri = n.uri;
      item.iconPath = vscode.ThemeIcon.File;
      item.description = describe(n, now);
      const tip = new vscode.MarkdownString();
      tip.appendText(n.uri.scheme === 'file' ? n.uri.fsPath : n.label);
      if (n.mtime) tip.appendText(`\n${new Date(n.mtime).toLocaleString('ro-RO')}`);
      if (n.firstLine) tip.appendText(`\n\n${n.firstLine}`);
      item.tooltip = tip;
      item.command = { command: 'vscode.open', title: 'Open', arguments: [n.uri, { preview: false }] };
      this.items.set(n.key, item);
      return item;
    });
  }
  getTreeItem(item) { return item; }
  getParent() { return undefined; }
}

function register(context) {
  stamps = context.workspaceState.get(STAMPS_KEY, {});
  let saveTimer = null;
  const saveStamps = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => context.workspaceState.update(STAMPS_KEY, stamps), 2000);
  };
  const provider = new NotesProvider();
  const view = vscode.window.createTreeView('victor-vsc.openNotes', { treeDataProvider: provider });
  context.subscriptions.push(view);

  let timer = null;
  const refreshSoon = (ms = 800) => {
    if (!isEmptyWindow() || !view.visible) return;
    clearTimeout(timer);
    timer = setTimeout(() => provider.refresh(), ms);
  };

  context.subscriptions.push(
    view.onDidChangeVisibility(() => refreshSoon(0)),
    vscode.window.tabGroups.onDidChangeTabs((e) => {
      if (!e.opened.length && !e.closed.length) return;
      // Un Untitled-NNN închis își eliberează numărul: ștampila lui nu trebuie să treacă pe următorul.
      const open = new Set();
      for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) if (t.input instanceof vscode.TabInputText) open.add(t.input.uri.toString());
      let changed = false;
      for (const t of e.closed) {
        const k = t.input instanceof vscode.TabInputText ? t.input.uri.toString() : null;
        if (k && k.startsWith('untitled:') && !open.has(k) && k in stamps) { delete stamps[k]; changed = true; }
      }
      if (changed) saveStamps();
      refreshSoon();
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!e.contentChanges.length || !/^(untitled|file)$/.test(e.document.uri.scheme)) return;
      stamps[e.document.uri.toString()] = Date.now();
      saveStamps();
      refreshSoon(1500);
    }),
    vscode.workspace.onDidSaveTextDocument(() => refreshSoon()),
    // „today 07:39" devine „yesterday" la miezul nopții; o dată pe minut ajunge.
    { dispose: clearInterval.bind(null, setInterval(() => refreshSoon(0), 60000)) },
    { dispose: () => { clearTimeout(timer); clearTimeout(saveTimer); context.workspaceState.update(STAMPS_KEY, stamps); } },
  );

  if (isEmptyWindow()) {
    // Panoul nativ „No Folder Opened" are `canToggleVisibility: true`: îl scoatem, ca să rămână
    // doar lista. Click-dreapta pe antetul Explorer-ului îl aduce înapoi.
    setTimeout(() => {
      vscode.commands.executeCommand('workbench.explorer.emptyView.removeView').then(undefined, () => {});
    }, 1500);
  }
}

module.exports = { register, backupUri, countLines, formatWhen, describe, sortNotes };
