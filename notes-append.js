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

function realpath(p) {
  try { return fs.realpathSync(p); } catch (_) { return p; }
}

/** The document for `file` this window holds, if any. By realpath: "~/My Drive/…" and the
 *  CloudStorage path it resolves to are the same file under two names. */
function openDocument(vscode, file) {
  const want = realpath(file);
  return vscode.workspace.textDocuments.find((d) =>
    d.uri.scheme === 'file' && !d.isClosed && (d.uri.fsPath === file || realpath(d.uri.fsPath) === want));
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
  const saved = await doc.save();
  return { code: 200, body: { ok: true, saved, path: doc.uri.fsPath } };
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
  const saved = await doc.save();
  return { code: 200, body: { ok: true, removed: true, saved } };
}

module.exports = { appendText, removalRange, append, unappend };
