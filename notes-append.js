// A line for the session notes, written **through the editor** when the notes are open here.
//
// Victor Mac puts `- 🤖 <prompt>` / `- 📋 <text>` lines at the end of the session's notes file
// (⌘⌃S, ⌘⌃P, the prompt pill, Send). It used to append straight to the file on disk. With the
// notes open in VS Code and a few words typed but not yet saved, the next save then met a file
// newer than the editor's copy: the "file is newer" conflict, where Overwrite drops the line the
// app had just written (2026-12-04, several times during one workshop day).
//
// So when a window has the file open, the app asks that window's listener (`/notes-append` in
// relay-terminal.js) and the line goes into the document itself, which is then saved: one writer,
// no conflict, and Victor's unsaved words are saved with it. Only when no window has the file
// open does the app write to the disk as before — then there is no editor copy to conflict with.
//
// The pure half (`appendText`, `removalRange`) is tested by `node --test test/notes-append.test.js`.

const fs = require('fs');

/** What to insert at the end of `text` so that `line` ends up as a line of its own: the same
 *  shape Victor Mac's disk append writes (a newline first only when the file does not end in
 *  one, the line, a newline), in the document's own line ending. */
function appendText(text, line, eol = '\n') {
  const body = String(line).replace(/\r?\n/g, eol);
  const lead = text.length > 0 && !text.endsWith('\n') ? eol : '';
  return lead + body + eol;
}

/** Where the last copy of `line` sits in `text`, with its line ending, as `[start, end)` — what
 *  an undo removes. Only a whole line counts: a match that starts mid-line is somebody's text
 *  that merely contains the words. `null` when the line is gone already. */
function removalRange(text, line, eol = '\n') {
  const body = String(line).replace(/\r?\n/g, eol);
  let from = text.length;
  while (from >= 0) {
    const at = text.lastIndexOf(body, from);
    if (at < 0) return null;
    const end = at + body.length;
    const startsLine = at === 0 || text[at - 1] === '\n';
    if (startsLine && text.startsWith(eol, end)) return [at, end + eol.length];
    if (startsLine && end === text.length) return [at, end];
    from = at - 1;
  }
  return null;
}

/** Every line on `disk` is also in `text` (as many times): writing `text` over `disk` loses
 *  nothing somebody else put there. The test for overwriting after a refused save. */
function coversDisk(disk, text) {
  const left = new Map();
  for (const l of String(text).split(/\r?\n/)) left.set(l, (left.get(l) || 0) + 1);
  for (const l of String(disk).split(/\r?\n/)) {
    const n = left.get(l) || 0;
    if (n === 0) return false;
    left.set(l, n - 1);
  }
  return true;
}

function realpath(p) {
  try { return fs.realpathSync(p); } catch (_) { return p; }
}

/** The document for `file` this window holds, if any. By realpath: "~/My Drive/…" and the
 *  CloudStorage path it resolves to are the same file under two names. The exact path first,
 *  then one shown in an editor: a copy loaded only in the background is the last choice. */
function openDocument(vscode, file) {
  const want = realpath(file);
  const docs = vscode.workspace.textDocuments.filter((d) =>
    d.uri.scheme === 'file' && !d.isClosed && (d.uri.fsPath === file || realpath(d.uri.fsPath) === want));
  const shown = new Set(vscode.window.visibleTextEditors.map((e) => e.document));
  const rank = (d) => (d.uri.fsPath === file ? 0 : 2) + (shown.has(d) ? 0 : 1);
  return docs.sort((a, b) => rank(a) - rank(b))[0];
}

/** A save the editor refused, mended. On 2026-12-09 every append of a workshop morning failed with
 *  "File Modified Since": the model's idea of the file's date had gone stale (the disk held the
 *  same text it last saw, under a newer date), a failed save leaves the model dirty and stuck, so
 *  autosave stopped too, and each next line failed the same way until the "file is newer"
 *  Compare / Overwrite toast surfaced an hour later. The model cannot be told to overwrite from an
 *  extension, so: when the disk holds nothing the document lacks, write the document's text there
 *  ourselves and revert the model onto it, which reloads the same text (carets stay) with a fresh
 *  date. When the disk has lines the document lacks, somebody else wrote them: leave the conflict
 *  to VS Code's own Compare / Overwrite. */
async function mendRefusedSave(vscode, doc) {
  const file = doc.uri.fsPath;
  let disk;
  try { disk = fs.readFileSync(file, 'utf8'); } catch (_) { return false; }
  const text = doc.getText();
  if (!coversDisk(disk, text)) return false;
  const version = doc.version;
  if (disk !== text) {
    try { fs.writeFileSync(file, text, 'utf8'); } catch (_) { return false; }
  }
  // `workbench.action.files.revert` reverts the active editor, so ours must be it, briefly.
  const before = vscode.window.activeTextEditor;
  if (!before || before.document !== doc) {
    const column = (vscode.window.visibleTextEditors.find((e) => e.document === doc) || {}).viewColumn;
    await vscode.window.showTextDocument(doc, { preserveFocus: true, preview: false, viewColumn: column });
  }
  const active = vscode.window.activeTextEditor;
  // Typed in meanwhile: a revert would drop those keys. Leave it dirty; the next save says.
  if (!active || active.document !== doc || doc.version !== version) return false;
  await vscode.commands.executeCommand('workbench.action.files.revert');
  if (before && before.document !== doc) {
    await vscode.window.showTextDocument(before.document, { preserveFocus: true, viewColumn: before.viewColumn });
  }
  return !doc.isDirty;
}

/** Save `doc`, mending a refusal when that loses nothing (see `mendRefusedSave`). */
async function saveOrMend(vscode, doc) {
  if (await doc.save()) return { saved: true, mended: false };
  const mended = await mendRefusedSave(vscode, doc);
  return { saved: mended, mended };
}

/** Apply one edit to `doc` without moving anybody's caret: an insert at the end shifts a caret
 *  that sits there along with it, and the next keystroke would land after the app's line. */
async function editKeepingCarets(vscode, doc, build) {
  const editors = vscode.window.visibleTextEditors.filter((e) => e.document === doc);
  const kept = editors.map((e) => e.selections);
  const edit = new vscode.WorkspaceEdit();
  build(edit);
  const applied = await vscode.workspace.applyEdit(edit);
  if (applied) editors.forEach((e, i) => { e.selections = kept[i]; });
  return applied;
}

/** `/notes-append` — `{path, line, onlyIfDirty?}`. 404 when the file is not open here; 409 when
 *  `onlyIfDirty` and the copy here has nothing unsaved (the caller asks the windows twice, so a
 *  window holding unsaved words wins over one that merely has the file open too). */
async function append(vscode, { path: file, line, onlyIfDirty }) {
  if (typeof file !== 'string' || !file.startsWith('/') || typeof line !== 'string' || !line) {
    return { code: 400, body: { ok: false, error: 'absolute path and line required' } };
  }
  const doc = openDocument(vscode, file);
  if (!doc) return { code: 404, body: { ok: false, open: false } };
  if (onlyIfDirty && !doc.isDirty) return { code: 409, body: { ok: false, open: true, dirty: false } };
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const end = doc.lineAt(doc.lineCount - 1).range.end;
  const applied = await editKeepingCarets(vscode, doc, (edit) =>
    edit.insert(doc.uri, end, appendText(doc.getText(), line, eol)));
  if (!applied) return { code: 409, body: { ok: false, open: true, error: 'edit refused' } };
  const { saved, mended } = await saveOrMend(vscode, doc);
  return { code: 200, body: { ok: true, saved, mended, path: doc.uri.fsPath } };
}

/** `/notes-unappend` — `{path, line}`: the undo of an append, removing the last copy of the line. */
async function unappend(vscode, { path: file, line }) {
  if (typeof file !== 'string' || !file.startsWith('/') || typeof line !== 'string' || !line) {
    return { code: 400, body: { ok: false, error: 'absolute path and line required' } };
  }
  const doc = openDocument(vscode, file);
  if (!doc) return { code: 404, body: { ok: false, open: false } };
  const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const range = removalRange(doc.getText(), line, eol);
  if (!range) return { code: 200, body: { ok: true, removed: false } };
  const applied = await editKeepingCarets(vscode, doc, (edit) =>
    edit.delete(doc.uri, new vscode.Range(doc.positionAt(range[0]), doc.positionAt(range[1]))));
  if (!applied) return { code: 409, body: { ok: false, open: true, error: 'edit refused' } };
  const { saved, mended } = await saveOrMend(vscode, doc);
  return { code: 200, body: { ok: true, removed: true, saved, mended } };
}

module.exports = { appendText, removalRange, coversDisk, append, unappend };
