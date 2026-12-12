// 🗂 Manifestul notițelor — ca Victor Search (Victor Mac, ⌘Space) să caute în notițe și cu
// VS Code ÎNCHIS, și să-l deschidă abia când e aleasă una.
//
// Notițele sunt taburile ferestrei fără folder: fișiere salvate (sesiunile de sub `###sesiuni/`,
// alte `.txt`) și zeci de `Untitled-NNN` nesalvate, care pe disc există doar ca backup-uri hot
// exit (`Backups/<id>/untitled/<hash>`, primul rând = uri-ul). Numele backup-ului e un hash, deci
// din afară nu se poate ști care e care — fereastra scrie aici, la fiecare schimbare, lista
// taburilor cu drumul către textul fiecăruia:
//
//   ~/.walkie-talkie/notes-manifest.json   (sau `VICTOR_NOTES_MANIFEST`, pentru bancul de probă)
//   { version, writtenAt, pid, tabs: [{ uri, label, kind: 'saved'|'untitled', path?, backup?,
//     text?, session, modified, dirty }] }
//
// - `path`: fișierul salvat. `backup`: backup-ul hot exit care ține textul unui untitled sau al
//   unui fișier cu modificări nesalvate (se sare primul lui rând).
// - `text`: textul însuși, DOAR când backup-ul e în urmă față de ce e în editor — VS Code scrie
//   backup-ul la ~1 s după ultima tastă, iar la închidere `deactivate` poate rula înaintea lui.
//   Așa ultimele rânduri tastate înainte de ⌘Q nu lipsesc din căutare.
// - scris atomic (fișier temporar + rename), cel mult o dată la 2,5 s, și la `deactivate`.
// - doar fereastra FĂRĂ folder îl scrie; un untitled gol, fără backup, nu are ce căuta în el.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vscode = require('vscode');

const DEBOUNCE = 2500;

function manifestPath(env = process.env) {
  return env.VICTOR_NOTES_MANIFEST || path.join(os.homedir(), '.walkie-talkie', 'notes-manifest.json');
}

/**
 * Partea pură. `tabs` = [{ uri, label, scheme, fsPath?, dirty, session, stamp?, mtime?, text? }]
 * (`text` = documentul încărcat, dacă e), `backups` = Map uri → { path, mtimeMs }.
 */
function build(tabs, backups, { now = Date.now(), pid = process.pid } = {}) {
  const out = [];
  for (const t of tabs) {
    const backup = backups.get(t.uri);
    const untitled = t.scheme === 'untitled';
    const entry = {
      uri: t.uri, label: t.label, kind: untitled ? 'untitled' : 'saved',
      session: !!t.session, modified: Math.max(t.stamp || 0, t.mtime || 0, (untitled && backup && backup.mtimeMs) || 0) || null,
      dirty: !!t.dirty,
    };
    if (!untitled) entry.path = t.fsPath;
    // Textul din editor bate backup-ul doar când backup-ul e mai vechi decât ultima editare
    // (sau lipsește deși sunt modificări): atunci merge în manifest, altfel rămâne pe disc.
    const needsText = (untitled || t.dirty) && typeof t.text === 'string'
      && (!backup || (t.stamp || 0) > backup.mtimeMs);
    if (needsText) {
      if (t.text.trim() || !untitled) entry.text = t.text; else continue; // untitled gol
    } else if (backup && (untitled || t.dirty)) {
      entry.backup = backup.path;
    } else if (untitled) {
      continue; // nici text, nici backup: un untitled gol
    }
    out.push(entry);
  }
  return { version: 1, writtenAt: now, pid, tabs: out };
}

function collect() {
  const { readBackups, isSessionNote, stampOf } = require('./open-notes');
  const backups = readBackups();
  const docs = new Map(vscode.workspace.textDocuments.map((d) => [d.uri.toString(), d]));
  const seen = new Set();
  const tabs = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (!(tab.input instanceof vscode.TabInputText)) continue;
      const uri = tab.input.uri;
      const key = uri.toString();
      if (seen.has(key) || !['untitled', 'file'].includes(uri.scheme)) continue;
      seen.add(key);
      const doc = docs.get(key);
      let mtime = 0;
      if (uri.scheme === 'file') { try { mtime = fs.statSync(uri.fsPath).mtimeMs; } catch (_) { /* șters */ } }
      tabs.push({
        uri: key, label: tab.label, scheme: uri.scheme, fsPath: uri.scheme === 'file' ? uri.fsPath : undefined,
        dirty: tab.isDirty, session: isSessionNote(uri), stamp: stampOf(key), mtime,
        text: doc && (doc.isDirty || uri.scheme === 'untitled') ? doc.getText() : undefined,
      });
    }
  }
  return build(tabs, backups);
}

function write() {
  const file = manifestPath();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(collect()), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) {
    console.error('[victor-vsc] notes manifest not written:', e.message);
  }
}

function register(context) {
  const { isEmptyWindow } = require('./open-notes');
  if (!isEmptyWindow()) return;
  let timer = null;
  const soon = () => { clearTimeout(timer); timer = setTimeout(write, DEBOUNCE); };
  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs((e) => { if (e.opened.length || e.closed.length || e.changed.length) soon(); }),
    vscode.workspace.onDidChangeTextDocument((e) => { if (e.contentChanges.length && /^(untitled|file)$/.test(e.document.uri.scheme)) soon(); }),
    vscode.workspace.onDidSaveTextDocument(soon),
    // La închidere (⌘Q, Reload Window): o ultimă scriere, sincronă, cu textul din editor acolo
    // unde backup-ul n-a apucat să fie scris.
    { dispose: () => { clearTimeout(timer); write(); } },
  );
  setTimeout(write, 3000); // după pornire: taburile restaurate, cu backup-urile lor
}

module.exports = { register, build, manifestPath };
