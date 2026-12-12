const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// notes-manifest.js cere `vscode` doar pentru partea care citește taburile; `build` e pur.
const load = Module._load;
Module._load = (req, ...rest) => (req === 'vscode' ? {} : load(req, ...rest));
const { build, manifestPath } = require('../notes-manifest');
Module._load = load;

const backups = new Map([
  ['untitled:Untitled-130', { path: '/b/1/untitled/aaa', mtimeMs: 1000 }],
  ['file:///d/notes.txt', { path: '/b/1/file/bbb', mtimeMs: 2000 }],
]);
const tab = (o) => ({ scheme: o.uri.startsWith('untitled:') ? 'untitled' : 'file', dirty: false, session: false, ...o });

test('un untitled: textul lui e în backup', () => {
  const m = build([tab({ uri: 'untitled:Untitled-130', label: '=== AI ROI ?', dirty: true, stamp: 900 })], backups, { now: 5, pid: 7 });
  assert.deepStrictEqual(m, { version: 1, writtenAt: 5, pid: 7, tabs: [
    { uri: 'untitled:Untitled-130', label: '=== AI ROI ?', kind: 'untitled', session: false, modified: 1000, dirty: true, backup: '/b/1/untitled/aaa' }] });
});

test('backup în urmă față de editor: textul merge în manifest, ca ultimele rânduri să nu lipsească', () => {
  const [t] = build([tab({ uri: 'untitled:Untitled-130', label: 'x', dirty: true, stamp: 1500, text: 'rând nou' })], backups).tabs;
  assert.strictEqual(t.text, 'rând nou');
  assert.strictEqual(t.backup, undefined);
  assert.strictEqual(t.modified, 1500);
  // backup la zi: rămâne pe disc, chiar dacă documentul e încărcat
  const [u] = build([tab({ uri: 'untitled:Untitled-130', label: 'x', dirty: true, stamp: 900, text: 'vechi' })], backups).tabs;
  assert.deepStrictEqual([u.text, u.backup], [undefined, '/b/1/untitled/aaa']);
});

test('un untitled fără backup: cu text intră cu textul, gol nu intră deloc', () => {
  const tabs = build([
    tab({ uri: 'untitled:Untitled-7', label: 'nou', dirty: true, stamp: 10, text: 'abia tastat' }),
    tab({ uri: 'untitled:Untitled-8', label: 'Untitled-8', text: '  \n' }),
    tab({ uri: 'untitled:Untitled-9', label: 'Untitled-9' }),
  ], backups).tabs;
  assert.deepStrictEqual(tabs.map((t) => [t.uri, t.text]), [['untitled:Untitled-7', 'abia tastat']]);
});

test('fișier salvat: calea lui; cu modificări nesalvate, backup-ul (sau textul, dacă backup-ul e în urmă)', () => {
  const clean = build([tab({ uri: 'file:///d/a.txt', label: 'a.txt', fsPath: '/d/a.txt', mtime: 50, session: true })], backups).tabs[0];
  assert.deepStrictEqual(clean, { uri: 'file:///d/a.txt', label: 'a.txt', kind: 'saved', session: true, modified: 50, dirty: false, path: '/d/a.txt' });
  const dirty = build([tab({ uri: 'file:///d/notes.txt', label: 'notes.txt', fsPath: '/d/notes.txt', mtime: 50, dirty: true, stamp: 1900, text: 't' })], backups).tabs[0];
  assert.deepStrictEqual([dirty.path, dirty.backup, dirty.text], ['/d/notes.txt', '/b/1/file/bbb', undefined]);
  const ahead = build([tab({ uri: 'file:///d/notes.txt', label: 'notes.txt', fsPath: '/d/notes.txt', dirty: true, stamp: 2500, text: 'mai nou' })], backups).tabs[0];
  assert.deepStrictEqual([ahead.backup, ahead.text], [undefined, 'mai nou']);
  // un backup rămas de la o editare veche nu se folosește pentru un fișier acum curat
  const stale = build([tab({ uri: 'file:///d/notes.txt', label: 'notes.txt', fsPath: '/d/notes.txt', mtime: 3000 })], backups).tabs[0];
  assert.strictEqual(stale.backup, undefined);
});

test('unde se scrie: lângă registru, sau unde spune bancul de probă', () => {
  assert.match(manifestPath({}), /\/\.walkie-talkie\/notes-manifest\.json$/);
  assert.strictEqual(manifestPath({ VICTOR_NOTES_MANIFEST: '/tmp/x.json' }), '/tmp/x.json');
});
