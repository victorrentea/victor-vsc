const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// note-search.js cere `vscode` doar pentru partea cu UI; partea pură nu-l atinge.
const load = Module._load;
Module._load = (req, ...rest) => (req === 'vscode' ? {} : load(req, ...rest));
const { search } = require('../note-search');
Module._load = load;

const docs = [
  { key: 'a', label: 'Untitled-130', text: '=== AI ROI ?\nhttps://dora.dev/guides/dora-metrics/\n- Adoption % de bug report\n- ROI: bug rate' },
  { key: 'b', label: 'Untitled-102', text: '=== Cum definim rezultatele vizibile dupa adopția AI?\n  ✅ DORA' },
  { key: 'c', label: 'notes.txt', text: 'Kent Beck\n90% din skilluri' },
];

test('toate cuvintele trebuie să fie în notiță, fără diacritice și majuscule', () => {
  const r = search(docs, 'dora ADOPTIA');
  assert.deepStrictEqual(r.map((d) => d.label), ['Untitled-102']);
});

test('liniile cu mai multe cuvinte urcă', () => {
  const [a] = search(docs, 'roi bug');
  assert.strictEqual(a.label, 'Untitled-130');
  assert.strictEqual(a.hits[0].text, '- ROI: bug rate');
});

test('interogare goală = nimic', () => {
  assert.deepStrictEqual(search(docs, '   '), []);
});

test('linkurile ies o dată fiecare, fără punctuația de după', () => {
  const { urls } = require('../note-search');
  assert.deepStrictEqual(
    urls('vezi https://dora.dev/guides/dora-metrics/, apoi\nhttps://claude.ai/artifact/Kx si https://dora.dev/guides/dora-metrics/'),
    ['https://dora.dev/guides/dora-metrics/', 'https://claude.ai/artifact/Kx']);
});

// ── searchRows: rândurile lui `GET /note-search` (Victor Search) ─────────────────────────────
const { searchRows } = require('../note-search');

const notes = [
  { key: 'untitled:Untitled-130', label: 'Untitled-130', modified: 300, saved: false, session: false,
    text: '=== AI ROI ?\nhttps://dora.dev/guides/dora-metrics/\n- Adoption % de bug report\n- ROI: bug rate' },
  { key: 'untitled:Untitled-102', label: 'Untitled-102', modified: 900, saved: false, session: false,
    text: '=== Cum definim rezultatele vizibile dupa adopția AI?\n  ✅ DORA\n- bug rate si ROI' },
  { key: 'file:///d/%23%23%23sesiuni/2026-12-10/notes.txt', label: 'notes.txt', modified: 500, saved: true, session: true,
    text: 'Kent Beck\n90% din skilluri\nroi\nbug' },
];

test('rânduri plate: cele cu toate cuvintele întâi, apoi notița editată mai recent', () => {
  const r = searchRows(notes, 'roi bug');
  assert.deepStrictEqual(r.slice(0, 2).map((x) => [x.note, x.line]), [['Untitled-102', 2], ['Untitled-130', 3]]);
  // potrivirile împrăștiate (un cuvânt pe linie) vin după; între ele, tot cea mai recentă notiță întâi
  assert.deepStrictEqual(r.slice(2).map((x) => x.note), ['notes.txt', 'notes.txt', 'Untitled-130', 'Untitled-130']);
});

test('aceleași reguli ca search: toate cuvintele în notiță, fără diacritice; forma rândului', () => {
  assert.deepStrictEqual(searchRows(notes, 'dora ADOPTIA').map((x) => x.note), ['Untitled-102', 'Untitled-102']);
  const [row] = searchRows(notes, 'kent');
  assert.deepStrictEqual(row, { note: 'notes.txt', uri: 'file:///d/%23%23%23sesiuni/2026-12-10/notes.txt', line: 0,
    text: 'Kent Beck', saved: true, session: true, modified: 500, open: true });
});

test('ultimul cuvânt, tastat pe jumătate, se potrivește deja; k taie lista; gol = nimic', () => {
  assert.strictEqual(searchRows(notes, 'kent be')[0].text, 'Kent Beck');
  assert.strictEqual(searchRows(notes, 'roi', { k: 2 }).length, 2);
  assert.deepStrictEqual(searchRows(notes, '  '), []);
  assert.deepStrictEqual(searchRows(notes, 'zzqq'), []);
});

test('la egalitate de dată, notița deschisă înaintea celei doar recente; liniile lungi se scurtează', () => {
  const two = [
    { key: 'file:///a.txt', label: 'a.txt', text: 'kafka ' + 'x'.repeat(500), modified: 5, open: false },
    { key: 'untitled:Untitled-1', label: 'Untitled-1', text: 'kafka', modified: 5 },
  ];
  const r = searchRows(two, 'kafka');
  assert.deepStrictEqual(r.map((x) => [x.note, x.open]), [['Untitled-1', true], ['a.txt', false]]);
  assert.strictEqual(r[1].text.length, 300);
});
