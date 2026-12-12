// 🗒 „Open Notes" — Explorer-ul ferestrei fără folder.
//
// Fereastra de notițe (cea în care Victor scrie la curs / call) n-are niciun folder deschis,
// deci Explorer-ul arăta doar „You have not yet opened a folder" + butoane Java. Notițele
// trăiesc acolo ca zeci de taburi (`Untitled-NNN` nesalvate + câte un `notes.txt` per client),
// iar bara de taburi nu spune nici care e cel mai proaspăt, nici cât de lung e.
//
// Aici: un view (webview, ca să aibă coloane) în containerul Explorer, vizibil doar cu `workbenchState == empty`, cu toate
// taburile text din fereastră, cel mai recent modificat sus, pe coloane: dată (azi: ora) | nume |
// lungimea ca segmente orizontale subțiri sub dată, ca o bară de progres (câte unul la 100 de linii, max 3; cifra exactă doar în tooltip, peste dată). Click = tab-ul în față.
// Hover pe un rând (150 ms) = tooltip propriu cu primele ~12 rânduri ale notiței (din document, backup sau disc), desenat de
// vscode-patch/workbench.js în dreapta sidebar-ului, ca să nu acopere celelalte notițe. Panoul nativ „No Folder Opened"
// se ascunde la activare (`.removeView`; click-dreapta pe antet îl aduce înapoi).
// Click pe rotiță pe un rând = „închid?": un buton apare în rând, centrat fix sub mouse, deci al doilea
// click pe rotiță (sau un click normal pe el) închide tab-ul. Plecat de pe rând / Esc / scroll = renunță.
// Fără niciun X în listă. Un tab cu modificări nesalvate (toate `Untitled-NNN` scrise) se închide
// ARUNCÂND textul (butonul spune „Discard & close"), nu cu dialogul de salvare al VS Code: altfel
// dublul click pe rotiță n-ar mai fi rapid.
// Sub listă, „Closed": fișierele SALVATE închise de atunci (un untitled închis nu mai există nicăieri),
// cel mai recent închis sus, estompate; click = redeschis (și urcă la loc în listă), rotița = „Forget".
// Ținute în `workspaceState` (max 30); un fișier șters de pe disc dispare din ele.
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

// Backup-urile hot exit ale ACESTEI instanțe: lângă `User/globalStorage` (setat la `register`), ca un
// VS Code de probă, cu alt user-data-dir, să nu citească notițele celui adevărat.
let BACKUPS = path.join(os.homedir(), 'Library', 'Application Support', 'Code', 'Backups');

// ── partea pură ───────────────────────────────────────────────────────────────

/** Primul rând al unui backup: `<uri> {meta json}`. Întoarce uri-ul sau null. */
function backupUri(firstLine) {
  const m = /^(\S+)(?: |$)/.exec(firstLine || '');
  return m && /^[a-z][\w+.-]*:/i.test(m[1]) ? m[1] : null;
}

/** Lungimea fără cifre (cifra exactă distrage): câte segmente sub dată, unul la fiecare sută de linii, maxim 3. */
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

const CLOSED_MAX = 30;

/** Lista „Closed" după ce s-au închis `uris` (cel mai recent sus, fără dubluri, max CLOSED_MAX). */
function rememberClosed(list, uris, now = Date.now(), max = CLOSED_MAX) {
  const fresh = uris.map((uri) => ({ uri, closedAt: now }));
  const drop = new Set(uris);
  return fresh.concat(list.filter((c) => !drop.has(c.uri))).slice(0, max);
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
          if (!prev || prev.mtimeMs < entry.mtimeMs) out.set(entry.uri, { mtimeMs: entry.mtimeMs, lines: entry.lines, head: entry.head, path: p });
        } catch (_) { /* backup șters între readdir și stat */ }
      }
    }
  }
  for (const p of backupCache.keys()) if (!alive.has(p)) backupCache.delete(p);
  return out;
}

// ── view-ul ───────────────────────────────────────────────────────────────────

const STAMPS_KEY = 'victorVsc.openNotes.editedAt';
const CLOSED_KEY = 'victorVsc.openNotes.closed';
let closed = []; // [{ uri: string, closedAt: ms }] — fișierele salvate închise, persistate în workspaceState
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
      notes.push({ uri, key, label: tab.label, mtime: mtime || null, lines, head: head || [], dirty: tab.isDirty });
    }
  }
  return sortNotes(notes);
}

/** Fișierele din „Closed" care încă există pe disc și nu s-au redeschis între timp. */
function collectClosed(openKeys) {
  const out = [];
  for (const c of closed) {
    if (openKeys.has(c.uri)) continue;
    try {
      const uri = vscode.Uri.parse(c.uri);
      const st = fs.statSync(uri.fsPath);
      const text = st.size < 20 * 1024 * 1024 ? fs.readFileSync(uri.fsPath, 'utf8') : '';
      out.push({ uri, key: c.uri, label: path.basename(uri.fsPath), mtime: st.mtimeMs, lines: countLines(text), head: previewLines(text), closed: true, text });
    } catch (_) { /* șters de pe disc: nu-l mai arătăm */ }
  }
  return out;
}

/** Notița stă sub folderul de sesiuni (`~/My Drive/Cursuri/###sesiuni/`, sau un `sessions/`) → numele galben. */
function isSessionNote(uri) {
  return uri.scheme === 'file' && /\/#*(sessions|sesiuni)\//i.test(uri.path); // ~/My Drive/Cursuri/###sesiuni/
}

// Webview, nu TreeView: un TreeItem are doar etichetă + descriere gri lipită de ea — fără
// coloane, iar Victor a vrut titlul primul și data la final, cu lungimea notiței ca segmente sub ea. Culorile/fontul vin din variabilele CSS ale temei, deci arată ca o listă nativă.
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
  td.when { text-align: left; padding-left: 8px; padding-right: 8px; color: var(--vscode-descriptionForeground); }
  td.name.session { color: var(--vscode-charts-yellow, #e5c07b); }
  /* Scrollbar suprapus peste coloana de date: cel nativ ținea o bandă moartă de ~14px în dreapta.
     Apare doar cât dai scroll sau ții mouse-ul pe marginea din dreapta; se poate trage. */
  html { scrollbar-width: none; }
  html::-webkit-scrollbar, body::-webkit-scrollbar { display: none; width: 0; }
  #thumb { position: fixed; right: 2px; width: 6px; border-radius: 3px; background: var(--vscode-scrollbarSlider-background); opacity: 0; transition: opacity .3s; z-index: 2; }
  #thumb.on { opacity: 1; transition: opacity .1s; }
  #thumb.drag, #thumb:hover { background: var(--vscode-scrollbarSlider-hoverBackground); width: 8px; right: 1px; border-radius: 4px; }
  tr.today td.when { color: var(--vscode-foreground); }
  td.name { padding-left: 12px; width: 100%; max-width: 0; overflow: hidden; text-overflow: ellipsis; }
  td.name.untitled { font-style: italic; }
  /* Confirmarea de închidere (click pe rotiță): fixă, peste rândul notiței, centrată sub mouse. */
  #confirm { position: fixed; display: none; z-index: 3; height: 20px; padding: 0 10px; border: none; border-radius: 3px;
    font: inherit; white-space: nowrap; cursor: pointer;
    background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  #confirm:hover { background: var(--vscode-button-hoverBackground); }
  #confirm.dirty { background: var(--vscode-statusBarItem-errorBackground, #c72e0f); color: var(--vscode-statusBarItem-errorForeground, #fff); }
  #confirm.on { display: block; }
  tr.closed { opacity: .55; }
  tr.closed:hover { opacity: .9; }
  tr.sep { height: 26px; cursor: default; }
  tr.sep:hover { background: none; }
  tr.sep td { vertical-align: bottom; padding: 0 12px 3px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase;
    color: var(--vscode-sideBarSectionHeader-foreground, var(--vscode-descriptionForeground)); border-top: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-panel-border, rgba(128,128,128,.35))); }
  td.empty { padding: 4px 12px; color: var(--vscode-descriptionForeground); font-style: italic; }
  /* Lungimea: 3 locuri sub dată, pe toată lățimea coloanei (aceeași pe toate rândurile), câte unul
     plin la 100 de linii — o bară de progres pe segmente. Locurile goale nu se desenează. */
  td.when { position: relative; }
  td.when .len { position: absolute; left: 8px; right: 8px; bottom: 2px; height: 2px; display: flex; gap: 2px; }
  td.when .len i { flex: 1; border-radius: 1px; }
  td.when .len i.on { background: var(--vscode-descriptionForeground); opacity: .8; }
  /* Rândurile nu cad toate pe pixeli fizici întregi, iar o bară de 2px pe o poziție fracționară
     iese antialiasată mai groasă/mai subțire de la un rând la altul. snapBars() o aliniază la pixel. */
</style></head><body><div id="thumb"></div><button id="confirm"></button><table><tbody id="rows"></tbody></table>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const rows = document.getElementById('rows');
  const cell = (cls, text) => { const td = document.createElement('td'); td.className = cls; td.textContent = text; return td; };
  // Tooltip: îl desenează workbench.js (vscode-patch), în DREAPTA sidebar-ului, peste editor —
  // un webview nu poate desena în afara lui, iar sub rând acoperea celelalte notițe.
  // Aici doar spunem extensiei ce notiță e sub mouse și la ce înălțime e rândul.
  // Peste dată (cu segmentele de lungime sub ea), tooltip-ul arată doar numărul de linii; în rest, conținutul notiței.
  let tipTimer = null, tipRow = null, tipPart = null, tipShown = false;
  const hideTip = () => {
    clearTimeout(tipTimer); tipRow = null; tipPart = null;
    if (tipShown) { tipShown = false; vscode.postMessage({ type: 'tip', key: null }); }
  };
  const showTip = (tr) => {
    const r = tr.getBoundingClientRect();
    tipShown = true;
    vscode.postMessage({ type: 'tip', key: tr._note.key, part: tipPart, top: r.top, bottom: r.bottom });
  };
  rows.addEventListener('mouseover', (e) => {
    const tr = e.target.closest('tr');
    const part = e.target.closest('td.when') ? 'lines' : 'text';
    if (!tr || !tr._note || (tr === tipRow && part === tipPart)) return;
    clearTimeout(tipTimer); // tooltip-ul rândului vechi rămâne până apare cel nou: fără pâlpâit
    tipRow = tr; tipPart = part;
    tipTimer = setTimeout(() => { if (tipRow === tr) showTip(tr); }, 150);
  });
  rows.addEventListener('mouseleave', hideTip);
  window.addEventListener('scroll', hideTip, true);
  window.addEventListener('blur', hideTip);
  // Scrollbar-ul propriu (vezi CSS-ul lui #thumb).
  const thumb = document.getElementById('thumb');
  const sc = document.scrollingElement;
  let thumbHide = null, thumbHover = false, drag = null;
  const placeThumb = () => {
    const view = window.innerHeight, full = sc.scrollHeight;
    if (full <= view + 1) { thumb.style.display = 'none'; return false; }
    thumb.style.display = '';
    const h = Math.max(20, view * view / full);
    thumb.style.height = h + 'px';
    thumb.style.top = (sc.scrollTop / (full - view)) * (view - h) + 'px';
    return true;
  };
  const flashThumb = () => {
    if (!placeThumb()) return;
    thumb.classList.add('on');
    clearTimeout(thumbHide);
    thumbHide = setTimeout(() => { if (!thumbHover && !drag) thumb.classList.remove('on'); }, 900);
  };
  window.addEventListener('scroll', flashThumb);
  window.addEventListener('resize', placeThumb);
  document.addEventListener('mousemove', (e) => {
    const near = e.clientX >= window.innerWidth - 14;
    if (near === thumbHover) return;
    thumbHover = near;
    if (near) { if (placeThumb()) { clearTimeout(thumbHide); thumb.classList.add('on'); } } else flashThumb();
  });
  document.addEventListener('mouseleave', () => { thumbHover = false; if (!drag) flashThumb(); });
  thumb.addEventListener('mousedown', (e) => {
    e.preventDefault(); e.stopPropagation();
    drag = { y: e.clientY, top: sc.scrollTop };
    thumb.classList.add('drag');
  });
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    const view = window.innerHeight, full = sc.scrollHeight, h = thumb.offsetHeight;
    sc.scrollTop = drag.top + (e.clientY - drag.y) * (full - view) / Math.max(1, view - h);
  });
  window.addEventListener('mouseup', () => { if (!drag) return; drag = null; thumb.classList.remove('drag'); flashThumb(); });
  thumb.addEventListener('click', (e) => e.stopPropagation());
  // Fiecare bară pe pixeli fizici întregi, ca toate să aibă aceeași grosime (vezi CSS-ul).
  const snapBars = () => {
    const dpr = window.devicePixelRatio || 1;
    const h = Math.max(1, Math.round(2 * dpr)) / dpr;
    for (const len of rows.querySelectorAll('.len')) {
      len.style.transform = '';
      len.style.height = h + 'px';
      const y = (len.getBoundingClientRect().top + window.scrollY) * dpr;
      len.style.transform = 'translateY(' + (Math.round(y) - y) / dpr + 'px)';
    }
  };
  window.addEventListener('resize', snapBars);
  const whenCell = (text, n) => {
    const td = cell('when', text);
    if (!n) return td;
    const len = document.createElement('span'); len.className = 'len';
    for (let i = 0; i < 3; i++) { const seg = document.createElement('i'); if (i < n) seg.className = 'on'; len.append(seg); }
    td.append(len);
    return td;
  };
  // Click pe rotiță = confirmarea de închidere (vezi antetul fișierului).
  const confirmBtn = document.getElementById('confirm');
  let confirm = null; // { key, x }
  const cancelClose = () => { confirm = null; confirmBtn.classList.remove('on'); };
  const placeConfirm = () => {
    const tr = confirm && [...rows.children].find((r) => r._note && r._note.key === confirm.key);
    if (!tr) { cancelClose(); return; }
    confirmBtn.textContent = tr._note.closed ? 'Forget' : tr._note.dirty ? 'Discard & close' : 'Close';
    confirmBtn.classList.toggle('dirty', !tr._note.closed && !!tr._note.dirty);
    confirmBtn.classList.add('on');
    const r = tr.getBoundingClientRect(), w = confirmBtn.offsetWidth;
    confirmBtn.style.top = (r.top + (r.height - confirmBtn.offsetHeight) / 2) + 'px';
    confirmBtn.style.left = Math.max(2, Math.min(window.innerWidth - w - 2, confirm.x - w / 2)) + 'px';
  };
  const doClose = () => { if (confirm) vscode.postMessage({ type: 'close', key: confirm.key }); cancelClose(); };
  document.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // fără autoscroll
  document.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    if (confirm && e.target === confirmBtn) { doClose(); return; }
    const tr = e.target.closest && e.target.closest('tr');
    if (!tr || !tr._note) { cancelClose(); return; }
    hideTip();
    confirm = { key: tr._note.key, x: e.clientX };
    placeConfirm();
  });
  confirmBtn.addEventListener('click', (e) => { e.stopPropagation(); doClose(); });
  document.addEventListener('click', (e) => { if (e.target !== confirmBtn) cancelClose(); }, true);
  document.addEventListener('mousemove', (e) => {
    if (!confirm) return;
    const tr = [...rows.children].find((r) => r._note && r._note.key === confirm.key);
    const r = tr && tr.getBoundingClientRect();
    if (!r || e.clientY < r.top - 2 || e.clientY > r.bottom + 2) cancelClose();
  });
  document.addEventListener('mouseleave', cancelClose);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cancelClose(); });
  window.addEventListener('scroll', cancelClose, true);
  window.addEventListener('blur', cancelClose);
  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'notes') return;
    const hovered = tipRow && tipRow._note && tipRow._note.key;
    const hoveredPart = tipPart;
    clearTimeout(tipTimer); tipRow = null;
    if (data.filtering && !data.notes.length && !data.closed.length) {
      hideTip();
      const tr = document.createElement('tr');
      tr.append(cell('empty', 'No open file matches'));
      rows.replaceChildren(tr);
      return;
    }
    const row = (n) => {
      const tr = document.createElement('tr');
      if (n.closed) tr.classList.add('closed');
      if (n.key === data.active) tr.classList.add('active');
      if (n.today) tr.classList.add('today');
      tr._note = n;
      tr.append(cell('name' + (n.untitled ? ' untitled' : '') + (n.session ? ' session' : ''), n.label), whenCell(n.when, n.lines));
      tr.addEventListener('click', () => vscode.postMessage({ type: 'open', key: n.key }));
      return tr;
    };
    const all = data.notes.map(row);
    if (data.closed.length) {
      const sep = document.createElement('tr'); sep.className = 'sep';
      const td = cell('', 'Closed'); td.colSpan = 2; sep.append(td);
      all.push(sep, ...data.closed.map(row));
    }
    rows.replaceChildren(...all);
    if (confirm) placeConfirm(); // redesenarea (o editare, minutul care trece) nu pierde confirmarea
    // Lista se redesenează (o editare, minutul care trece): tooltip-ul rândului de sub mouse rămâne.
    const again = hovered && [...rows.children].find((tr) => tr._note && tr._note.key === hovered);
    placeThumb();
    snapBars();
    if (!confirm && again && again.matches(':hover')) { tipRow = again; tipPart = hoveredPart; showTip(again); } else hideTip();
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

/** Închide toate taburile notiței. Nesalvat ⇒ revert + close (fără dialogul „Save?"): butonul
 *  de confirmare a spus deja „Discard & close". API-ul n-are revert pe un document anume, deci
 *  tab-ul trece întâi în față, în grupul lui, și se închide ca editor activ. */
async function closeNote(uri) {
  const key = uri.toString();
  const find = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs)
    .filter((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === key);
  const clean = find().filter((t) => !t.isDirty);
  if (clean.length) await vscode.window.tabGroups.close(clean);
  for (let guard = 0; guard < 5; guard++) {
    const tab = find()[0];
    if (!tab) return;
    await vscode.window.showTextDocument(uri, { viewColumn: tab.group.viewColumn, preview: false, preserveFocus: false });
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  }
}

function register(context) {
  if (context.globalStorageUri) BACKUPS = path.resolve(context.globalStorageUri.fsPath, '..', '..', '..', 'Backups');
  stamps = context.workspaceState.get(STAMPS_KEY, {});
  closed = context.workspaceState.get(CLOSED_KEY, []);
  let saveTimer = null;
  const saveStamps = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => context.workspaceState.update(STAMPS_KEY, stamps), 2000);
  };

  let view = null;
  let uris = new Map();
  let filter = '';
  let notesByKey = new Map();
  let pushing = 0;

  // Tooltip-ul de hover, pentru workbench.js: long-poll pe puntea `__vicCommands` (apply.sh 3k).
  // `victor-vsc.nextNoteTip(seq)` răspunde imediat dacă starea s-a schimbat de la `seq`,
  // altfel la următoarea schimbare (sau după 25 s, ca o cerere să nu atârne la nesfârșit).
  let tipSeq = 0, tipState = null, tipWaiters = [];
  const setTip = (t) => { tipState = t; tipSeq++; for (const w of tipWaiters.splice(0)) w(); };
  context.subscriptions.push(vscode.commands.registerCommand('victor-vsc.nextNoteTip', (seq) => {
    const now = () => ({ seq: tipSeq, tip: tipState });
    if (seq !== tipSeq) return now();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); resolve(now()); };
      const t = setTimeout(() => { tipWaiters = tipWaiters.filter((w) => w !== done); resolve(now()); }, 25000);
      tipWaiters.push(done);
    });
  }));
  const push = async () => {
    if (!view || !view.visible || !isEmptyWindow()) return;
    const run = ++pushing;
    const now = Date.now();
    let notes = collectNotes();
    let shut = collectClosed(new Set(notes.map((n) => n.key)));
    if (filter.trim()) {
      const q = filter;
      const keep = await Promise.all(notes.map(async (n) => matches(q, n.label, await noteText(n.uri))));
      if (run !== pushing) return; // între timp a venit o tastă nouă
      notes = notes.filter((_, i) => keep[i]);
      shut = shut.filter((n) => matches(q, n.label, n.text));
    }
    uris = new Map(notes.concat(shut).map((n) => [n.key, n.uri]));
    const toRow = (n) => {
        const when = whenCell(n.mtime, now);
        return { key: n.key, label: n.label, closed: !!n.closed, dirty: n.dirty, untitled: n.uri.scheme === 'untitled', session: isSessionNote(n.uri), when, today: /^\d\d:\d\d$/.test(when), lines: linesCell(n.lines), count: n.lines, head: n.head };
      };
    const rows = notes.map(toRow), closedRows = shut.map(toRow);
    notesByKey = new Map(rows.concat(closedRows).map((n) => [n.key, n]));
    view.webview.postMessage({ type: 'notes', filtering: !!filter.trim(), active: activeKey(), notes: rows, closed: closedRows });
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
        else if (msg.type === 'tip') {
          const n = msg.key && notesByKey.get(msg.key);
          setTip(!n ? null : msg.part === 'lines'
            ? { count: n.count, top: msg.top, bottom: msg.bottom }
            : { head: n.head, top: msg.top, bottom: msg.bottom });
        } else if (msg.type === 'close' && closed.some((c) => c.uri === msg.key)) {
          setTip(null);
          closed = closed.filter((c) => c.uri !== msg.key);
          context.workspaceState.update(CLOSED_KEY, closed);
          refreshSoon(0);
        } else if (msg.type === 'close' && uris.has(msg.key)) {
          setTip(null);
          closeNote(uris.get(msg.key)).then(() => refreshSoon(0), () => refreshSoon(0));
        } else if (msg.type === 'open' && uris.has(msg.key)) {
          vscode.commands.executeCommand('vscode.open', uris.get(msg.key), { preview: false });
        }
      });
      webviewView.onDidChangeVisibility(() => { if (!webviewView.visible) setTip(null); refreshSoon(0); });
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
      // Fișierele salvate închise de tot (în niciun grup) trec în „Closed". La Reload Window / quit
      // taburile nu se închid (extension host-ul moare înainte), deci lista nu se umple degeaba.
      const gone = [...new Set(e.closed
        .filter((t) => t.input instanceof vscode.TabInputText && t.input.uri.scheme === 'file')
        .map((t) => t.input.uri.toString()))].filter((k) => !open.has(k));
      if (gone.length && isEmptyWindow()) {
        closed = rememberClosed(closed, gone);
        context.workspaceState.update(CLOSED_KEY, closed);
      }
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

/** Când a fost editată ultima oară notița (ștampila proprie), sau 0. Pentru `/note-search`. */
function stampOf(key) { return stamps[key] || 0; }

module.exports = { register, rememberClosed, backupUri, countLines, linesCell, whenCell, sortNotes, previewLines, isSessionNote, stampOf, readBackups, isEmptyWindow };
