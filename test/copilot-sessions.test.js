const test = require('node:test');
const assert = require('node:assert');
const { rangeStart, filterSessions, summarize, buckets, fmtUsd, whenCell } = require('../media/copilot-sessions/view');

// Thu 4 Dec 2026, 09:50 local time.
const NOW = new Date(2026, 11, 4, 9, 50).getTime();
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();

const S = [
  { id: 'a', title: 'Subagenți pentru scanare vulnerabilități', folder: '/w/petclinic', folderName: 'petclinic',
    client: 'VS Code', started: at(4, 8), usd: 1.33, models: { 'claude-opus-5.5': 120, 'claude-sonnet-5.5': 13 } },
  { id: 'b', title: 'Reply only: ok', folder: '/w/petclinic-main', folderName: 'petclinic-main',
    client: 'CLI', started: at(3, 18), usd: 0.09, models: { 'gpt-6-luna': 9 } },
  { id: 'c', title: 'old one', folder: '/w/petclinic', folderName: 'petclinic',
    client: 'CLI', started: at(1, 12), usd: 2, models: { 'claude-opus-5.5': 200 } },
  { id: 'd', title: 'ancient', folder: '/w/x', folderName: 'x', client: 'IntelliJ',
    started: new Date(2026, 9, 1, 10).toISOString(), usd: 0, models: {} },
];

test('the ranges start at local midnight: today, 6 and 29 days back; All has no start', () => {
  assert.strictEqual(rangeStart('today', NOW), new Date(2026, 11, 4).getTime());
  assert.strictEqual(rangeStart('7d', NOW), new Date(2026, 10, 28).getTime());
  assert.strictEqual(rangeStart('30d', NOW), new Date(2026, 10, 5).getTime());
  assert.strictEqual(rangeStart('all', NOW), 0);
});

test('filter: range, client, folder and every search word, accents ignored', () => {
  assert.deepStrictEqual(filterSessions(S, { from: rangeStart('today', NOW) }).map((s) => s.id), ['a']);
  assert.deepStrictEqual(filterSessions(S, { from: rangeStart('7d', NOW) }).map((s) => s.id), ['a', 'b', 'c']);
  assert.deepStrictEqual(filterSessions(S, { client: 'CLI' }).map((s) => s.id), ['b', 'c']);
  assert.deepStrictEqual(filterSessions(S, { folder: '/w/petclinic' }).map((s) => s.id), ['a', 'c']);
  assert.deepStrictEqual(filterSessions(S, { q: 'subagenti VULNERABILITATI' }).map((s) => s.id), ['a']);
  assert.deepStrictEqual(filterSessions(S, { q: 'luna' }).map((s) => s.id), ['b'], 'the model name is searchable');
});

test('summary: totals, priciest, folders and models biggest first', () => {
  const sum = summarize(S, 0.01);
  assert.strictEqual(sum.count, 4);
  assert.ok(Math.abs(sum.usd - 3.42) < 1e-9);
  assert.strictEqual(sum.top.id, 'c');
  assert.deepStrictEqual(sum.byFolder.map((f) => [f.name, f.count]), [['petclinic', 2], ['petclinic-main', 1], ['x', 1]]);
  assert.deepStrictEqual(sum.byModel.map((m) => m.model), ['claude-opus-5.5', 'claude-sonnet-5.5', 'gpt-6-luna']);
  assert.ok(Math.abs(sum.byModel[0].usd - 3.2) < 1e-9);
});

test('nothing spent: no priciest session', () => {
  assert.strictEqual(summarize([S[3]]).top, null);
  assert.strictEqual(summarize([]).avg, 0);
});

test('7 days = 7 daily bars ending today, empty days kept', () => {
  const bs = buckets(filterSessions(S, { from: rangeStart('7d', NOW) }), '7d', NOW);
  assert.strictEqual(bs.length, 7);
  assert.strictEqual(bs[0].t, new Date(2026, 10, 28).getTime());
  assert.deepStrictEqual(bs.map((b) => b.count), [0, 0, 0, 1, 0, 1, 1]);
});

test('today = one bar per hour up to now', () => {
  const bs = buckets([S[0]], 'today', NOW);
  assert.strictEqual(bs.length, 10);
  assert.strictEqual(bs[8].count, 1);
});

test('all = weekly bars from the first session\'s Monday', () => {
  const bs = buckets(S, 'all', NOW);
  assert.strictEqual(bs[0].t, new Date(2026, 8, 28).getTime()); // Mon 28 Sep 2026
  assert.strictEqual(bs.reduce((n, b) => n + b.count, 0), 4);
});

test('money and time formats', () => {
  assert.strictEqual(fmtUsd(0), '$0');
  assert.strictEqual(fmtUsd(0.0038), '<$0.01');
  assert.strictEqual(fmtUsd(1.333), '$1.33');
  assert.strictEqual(fmtUsd(1234.5), '$1,235');
  assert.strictEqual(whenCell(at(4, 8, 5), NOW), 'Today 08:05');
  assert.strictEqual(whenCell(at(3, 18), NOW), 'Yesterday 18:00');
  assert.strictEqual(whenCell(at(1, 12), NOW), 'Dec 1 12:00');
});
