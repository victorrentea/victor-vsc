const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// open-notes.js cere `vscode` doar pentru view; partea pură nu-l atinge.
const load = Module._load;
Module._load = (req, ...rest) => (req === 'vscode' ? {} : load(req, ...rest));
const { backupUri, countLines, linesCell, whenCell, sortNotes, previewLines, rememberClosed } = require('../open-notes');
Module._load = load;

test('uri-ul din primul rând al unui backup hot exit', () => {
  assert.strictEqual(backupUri('untitled:Untitled-148 {"typeId":""}'), 'untitled:Untitled-148');
  assert.strictEqual(backupUri('file:///Users/v/notes%20x.txt {"mtime":1}'), 'file:///Users/v/notes%20x.txt');
  assert.strictEqual(backupUri('nimic aici'), null);
});

test('linii ca în editor', () => {
  assert.strictEqual(countLines(''), 1);
  assert.strictEqual(countLines('a\nb\n'), 3);
});

test('lungimea: o bară la 100 de linii, maxim 3', () => {
  assert.deepStrictEqual([null, 1, 99, 100, 250, 399, 400, 5000].map(linesCell), [0, 0, 0, 1, 2, 3, 3, 3]);
});

test('o singură coloană de dată: azi ora, altfel data', () => {
  const now = new Date(2026, 11, 3, 9, 0).getTime();
  assert.strictEqual(whenCell(new Date(2026, 11, 3, 7, 39).getTime(), now), '07:39');
  assert.strictEqual(whenCell(new Date(2026, 11, 2, 18, 2).getTime(), now), 'Dec 2');
  assert.strictEqual(whenCell(new Date(2026, 10, 26, 10, 0).getTime(), now), 'Nov 26');
  assert.strictEqual(whenCell(new Date(2025, 10, 26, 10, 0).getTime(), now), 'Nov 26 2025');
  assert.strictEqual(whenCell(null, now), '');
});

test('cele mai recente sus; fără dată la coadă, cel mai mare Untitled-NNN întâi', () => {
  const r = sortNotes([
    { label: 'Untitled-7', mtime: null }, { label: 'b.txt', mtime: 5 }, { label: 'c.txt', mtime: 9 },
    { label: 'Untitled-12', mtime: null }, { label: 'gol.txt', mtime: null },
  ]);
  assert.deepStrictEqual(r.map((n) => n.label), ['c.txt', 'b.txt', 'Untitled-12', 'Untitled-7', 'gol.txt']);
});

test('previzualizarea: fără golurile de la început și de la coadă, rânduri lungi tăiate', () => {
  assert.deepStrictEqual(previewLines('\n\n  titlu  \n\tx\n\n'), ['  titlu', '  x']);
  assert.deepStrictEqual(previewLines(''), []);
  assert.strictEqual(previewLines(Array.from({ length: 30 }, (_, i) => 'r' + i).join('\n')).length, 12);
  assert.strictEqual(previewLines('a'.repeat(500))[0].length, 160);
});

test('„Closed": cel mai recent închis sus, fără dubluri, tăiat la max', () => {
  const list = [{ uri: 'file:///a', closedAt: 1 }, { uri: 'file:///b', closedAt: 2 }];
  assert.deepStrictEqual(rememberClosed(list, ['file:///b', 'file:///c'], 9, 3).map((c) => c.uri),
    ['file:///b', 'file:///c', 'file:///a']);
  assert.deepStrictEqual(rememberClosed(list, ['file:///c'], 9, 2).map((c) => c.uri), ['file:///c', 'file:///a']);
  assert.strictEqual(rememberClosed([], ['file:///x'], 7)[0].closedAt, 7);
});
