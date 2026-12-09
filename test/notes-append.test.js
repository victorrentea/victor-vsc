const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// notes-append.js needs `vscode` only in the async half; the pure half is tested without it.
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'vscode') return {};
  return realLoad.call(this, request, ...rest);
};
const { appendText, removalRange } = require('../notes-append');

test('appends as a line of its own', () => {
  assert.strictEqual(appendText('a\n', '- 🤖 x'), '- 🤖 x\n');
  assert.strictEqual(appendText('a', '- 🤖 x'), '\n- 🤖 x\n');
  assert.strictEqual(appendText('', '- 📋 x'), '- 📋 x\n');
});

test('keeps the document line ending, also inside a multi-line line', () => {
  assert.strictEqual(appendText('a\r\n', '- 📋 x\ny', '\r\n'), '- 📋 x\r\ny\r\n');
});

test('undo finds the last whole-line copy', () => {
  const text = 'a\n- 🤖 x\nb\n- 🤖 x\n';
  assert.deepStrictEqual(removalRange(text, '- 🤖 x'), [text.length - 7, text.length]);
});

test('undo skips a copy that starts mid-line', () => {
  const text = '- 🤖 x\nsee - 🤖 x\n';
  assert.deepStrictEqual(removalRange(text, '- 🤖 x'), [0, 7]);
});

test('undo of a last line without a newline, and of a line already gone', () => {
  assert.deepStrictEqual(removalRange('a\n- 📋 x', '- 📋 x'), [2, 8]);
  assert.strictEqual(removalRange('a\n', '- 📋 x'), null);
  assert.strictEqual(removalRange('a\n- 📋 xy\n', '- 📋 x'), null);
});

const { coversDisk, append } = require('../notes-append');

test('a disk is covered when every one of its lines is in the document', () => {
  assert.strictEqual(coversDisk('a\nb\n', 'a\nb\n- 🤖 x\n'), true);
  assert.strictEqual(coversDisk('a\nb\n', 'a\nnew words\nb\n- 🤖 x\n'), true);
  assert.strictEqual(coversDisk('a\nfrom elsewhere\n', 'a\n- 🤖 x\n'), false);
  assert.strictEqual(coversDisk('a\na\n', 'a\n'), false, 'counts, not just presence');
});

// A refused save (stale "File Modified Since", 2026-12-09) is mended: the document is written to
// the disk and the model reverted onto it — only when that loses nothing on the disk.
function fakeVscode(fs, file, initial, { refuse = true } = {}) {
  const doc = {
    uri: { scheme: 'file', fsPath: file }, isClosed: false, isDirty: false, version: 1, eol: 1,
    text: initial,
    getText() { return this.text; },
    get lineCount() { return this.text.split('\n').length; },
    lineAt(i) { const len = this.text.split('\n')[i].length; return { range: { end: { line: i, character: len } } }; },
    async save() { if (refuse) { this.isDirty = true; return false; } fs.writeFileSync(file, this.text); return true; },
  };
  const editor = { document: doc, selections: [], viewColumn: 1 };
  const calls = [];
  const vscode = {
    EndOfLine: { CRLF: 2 },
    workspace: {
      textDocuments: [doc],
      async applyEdit(edit) { doc.text += edit.inserted; doc.version++; doc.isDirty = true; return true; },
    },
    WorkspaceEdit: class { insert(_u, _p, t) { this.inserted = t; } },
    window: { visibleTextEditors: [editor], activeTextEditor: editor, async showTextDocument() { return editor; } },
    commands: { async executeCommand(id) { calls.push(id); doc.text = fs.readFileSync(file, 'utf8'); doc.isDirty = false; } },
  };
  return { vscode, doc, calls };
}

test('a refused save over a disk with nothing foreign is mended', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'na-')), 'n.txt');
  fs.writeFileSync(file, 'a\n');
  const { vscode, doc, calls } = fakeVscode(fs, file, 'a\n');
  const r = await append(vscode, { path: file, line: '- 🤖 x' });
  assert.strictEqual(r.code, 200);
  assert.strictEqual(r.body.saved, true);
  assert.strictEqual(r.body.mended, true);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'a\n- 🤖 x\n');
  assert.deepStrictEqual(calls, ['workbench.action.files.revert']);
  assert.strictEqual(doc.isDirty, false);
});

test('a refused save over a disk with foreign lines is left to the Compare / Overwrite dialog', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'na-')), 'n.txt');
  fs.writeFileSync(file, 'a\nwritten elsewhere\n');
  const { vscode, calls } = fakeVscode(fs, file, 'a\n');
  const r = await append(vscode, { path: file, line: '- 🤖 x' });
  assert.strictEqual(r.body.saved, false);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'a\nwritten elsewhere\n');
  assert.deepStrictEqual(calls, []);
});
