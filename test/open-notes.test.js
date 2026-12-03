const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// open-notes.js cere `vscode` doar pentru view; partea pură nu-l atinge.
const load = Module._load;
Module._load = (req, ...rest) => (req === 'vscode' ? {} : load(req, ...rest));
const { backupUri, countLines, formatWhen, describe, sortNotes } = require('../open-notes');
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

test('data: azi, ieri, săptămâna asta, anul ăsta, alt an', () => {
  const now = new Date(2026, 11, 3, 9, 0).getTime();
  assert.strictEqual(formatWhen(new Date(2026, 11, 3, 7, 39).getTime(), now), 'today 07:39');
  assert.strictEqual(formatWhen(new Date(2026, 11, 2, 18, 2).getTime(), now), 'yesterday 18:02');
  assert.strictEqual(formatWhen(new Date(2026, 10, 30, 14, 10).getTime(), now), 'Mon 14:10');
  assert.strictEqual(formatWhen(new Date(2026, 10, 26, 10, 0).getTime(), now), '26 Nov');
  assert.strictEqual(formatWhen(new Date(2025, 10, 26, 10, 0).getTime(), now), '26 Nov 2025');
  assert.strictEqual(formatWhen(null, now), '');
});

test('descriere: dată · linii', () => {
  const now = new Date(2026, 11, 3, 9, 0).getTime();
  assert.strictEqual(describe({ mtime: new Date(2026, 11, 3, 7, 39).getTime(), lines: 30 }, now), 'today 07:39 · 30 lines');
  assert.strictEqual(describe({ mtime: null, lines: 1 }, now), '1 line');
});

test('cele mai recente sus; fără dată la coadă, cel mai mare Untitled-NNN întâi', () => {
  const r = sortNotes([
    { label: 'Untitled-7', mtime: null }, { label: 'b.txt', mtime: 5 }, { label: 'c.txt', mtime: 9 },
    { label: 'Untitled-12', mtime: null }, { label: 'gol.txt', mtime: null },
  ]);
  assert.deepStrictEqual(r.map((n) => n.label), ['c.txt', 'b.txt', 'Untitled-12', 'Untitled-7', 'gol.txt']);
});
