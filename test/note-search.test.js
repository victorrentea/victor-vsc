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

// ── searchGroups: răspunsul lui `GET /note-search` (Victor Search) ───────────────────────────
// Aceleași cazuri sunt și în victor-mac (`NoteSearchCoreTests`), pe portul Swift al lui `search`:
// cine schimbă regulile aici le schimbă și acolo.
const { searchGroups } = require('../note-search');

const notes = [
  { key: 'untitled:Untitled-130', label: '=== AI ROI ?', modified: 300, saved: false, session: false,
    text: '=== AI ROI ?\nhttps://dora.dev/guides/dora-metrics/\n- Adoption % de bug report\n- ROI: bug rate' },
  { key: 'untitled:Untitled-102', label: '=== Cum definim', modified: 900, saved: false, session: false,
    text: '=== Cum definim rezultatele vizibile dupa adopția AI?\n  ✅ DORA\n- bug rate si ROI' },
  { key: 'file:///d/%23%23%23sesiuni/2026-12-10/notes.txt', label: 'notes.txt', modified: 500, saved: true, session: true,
    text: 'Kent Beck\n90% din skilluri\nroi\nbug' },
];

test('grupuri în ordinea căsuței: notițele cu o linie mai densă întâi, apoi ordinea taburilor', () => {
  const g = searchGroups(notes, 'roi bug');
  assert.deepStrictEqual(g.map((x) => x.note), ['=== AI ROI ?', '=== Cum definim', 'notes.txt']);
  // în notiță: liniile cu mai multe cuvinte întâi, apoi în ordinea din text
  assert.deepStrictEqual(g[0].hits.map((h) => [h.line, h.text]), [[3, '- ROI: bug rate'], [0, '=== AI ROI ?'], [2, '- Adoption % de bug report']]);
  assert.deepStrictEqual(g[2].hits.map((h) => h.line), [2, 3]);
});

test('forma grupului: primul rând, linkurile, salvat / sesiune', () => {
  const [g] = searchGroups(notes, 'dora metrics');
  assert.deepStrictEqual(g, { note: '=== AI ROI ?', uri: 'untitled:Untitled-130', saved: false, session: false, modified: 300,
    open: true, first: '=== AI ROI ?', hits: [{ line: 1, text: 'https://dora.dev/guides/dora-metrics/' }],
    urls: ['https://dora.dev/guides/dora-metrics/'] });
  const [k] = searchGroups(notes, 'kent');
  assert.deepStrictEqual([k.note, k.saved, k.session, k.urls], ['notes.txt', true, true, []]);
});

test('aceleași reguli ca search: toate cuvintele în notiță, fără diacritice; ultimul cuvânt pe jumătate', () => {
  assert.deepStrictEqual(searchGroups(notes, 'dora ADOPTIA').map((x) => x.note), ['=== Cum definim']);
  assert.strictEqual(searchGroups(notes, 'kent be')[0].hits[0].text, 'Kent Beck');
  assert.deepStrictEqual(searchGroups(notes, '  '), []);
  assert.deepStrictEqual(searchGroups(notes, 'zzqq'), []);
});

test('cel mult 5 linii per notiță și k notițe; liniile lungi se scurtează; linie goală potrivită nu există', () => {
  const many = [{ key: 'a', label: 'a', text: Array.from({ length: 9 }, (_, i) => `kafka ${i}`).join('\n') },
    { key: 'b', label: 'b', text: 'kafka ' + 'x'.repeat(500) }];
  const g = searchGroups(many, 'kafka');
  assert.deepStrictEqual(g[0].hits.map((h) => h.line), [0, 1, 2, 3, 4]);
  assert.strictEqual(g[1].hits[0].text.length, 300);
  assert.strictEqual(searchGroups(many, 'kafka', { k: 1 }).length, 1);
});
