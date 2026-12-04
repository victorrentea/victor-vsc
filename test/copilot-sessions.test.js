const test = require('node:test');
const assert = require('node:assert');
const { rangeBounds, filterSessions, summarize, buckets, dailyTotals, heatColor, fmtUsd, fmtGap, whenCell, spanLabel } =
  require('../media/copilot-sessions/view');

// Fri 4 Dec 2026, 09:50 local time.
const NOW = new Date(2026, 11, 4, 9, 50).getTime();
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const day = (m, d) => new Date(2026, m, d).getTime();

const S = [
  { id: 'a', title: 'Subagenți pentru scanare vulnerabilități', folder: '/w/petclinic', folderName: 'petclinic',
    client: 'VS Code', started: at(4, 8), usd: 1.33, models: { 'claude-opus-5.5': 120, 'claude-sonnet-5.5': 13 },
    misses: [{ at: at(4, 8, 30), cause: 'pause', gapSec: 812, tokens: 182000, usd: 0.87 }], missUsd: 0.87 },
  { id: 'b', title: 'Reply only: ok', folder: '/w/petclinic-main', folderName: 'petclinic-main',
    client: 'CLI', started: at(3, 18), usd: 0.09, models: { 'gpt-6-luna': 9 } },
  { id: 'c', title: 'old one', folder: '/w/petclinic', folderName: 'petclinic',
    client: 'CLI', started: at(1, 12), usd: 2, models: { 'claude-opus-5.5': 200 },
    misses: [{ at: at(1, 13), cause: 'wait', gapSec: 400, tokens: 150000, usd: 0.5 },
      { at: at(1, 14), cause: 'pause', gapSec: 1200, tokens: 90000, usd: 0.3 }], missUsd: 0.8 },
  { id: 'd', title: 'ancient', folder: '/w/x', folderName: 'x', client: 'IntelliJ',
    started: new Date(2026, 9, 1, 10).toISOString(), usd: 0, models: {} },
];
const ids = (list) => list.map((s) => s.id);

test('the ranges start at local midnight: today, 6 and 29 days back; All has no start', () => {
  assert.deepStrictEqual(rangeBounds('today', NOW), { from: day(11, 4), to: Infinity });
  assert.strictEqual(rangeBounds('7d', NOW).from, day(10, 28));
  assert.strictEqual(rangeBounds('30d', NOW).from, day(10, 5));
  assert.deepStrictEqual(rangeBounds('all', NOW), { from: 0, to: Infinity });
  assert.deepStrictEqual(rangeBounds('custom', NOW, { from: day(11, 1), to: day(11, 2) }), { from: day(11, 1), to: day(11, 2) });
});

test('filter: range, client, folder, model and every search word, accents ignored', () => {
  assert.deepStrictEqual(ids(filterSessions(S, rangeBounds('today', NOW))), ['a']);
  assert.deepStrictEqual(ids(filterSessions(S, rangeBounds('7d', NOW))), ['a', 'b', 'c']);
  assert.deepStrictEqual(ids(filterSessions(S, { from: day(11, 1), to: day(11, 2) })), ['c'], 'a calendar day: [from, to)');
  assert.deepStrictEqual(ids(filterSessions(S, { client: 'CLI' })), ['b', 'c']);
  assert.deepStrictEqual(ids(filterSessions(S, { folder: '/w/petclinic' })), ['a', 'c']);
  assert.deepStrictEqual(ids(filterSessions(S, { model: 'claude-sonnet-5.5' })), ['a'], 'any model the session used');
  assert.deepStrictEqual(ids(filterSessions(S, { q: 'subagenti VULNERABILITATI' })), ['a']);
  assert.deepStrictEqual(ids(filterSessions(S, { q: 'luna' })), ['b'], 'the model name is searchable');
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

test('cache misses: total, priciest first, grouped by cause, each knows its session', () => {
  const sum = summarize(S);
  assert.ok(Math.abs(sum.missUsd - 1.67) < 1e-9);
  assert.deepStrictEqual(sum.misses.map((m) => m.usd), [0.87, 0.5, 0.3]);
  assert.strictEqual(sum.misses[0].session.id, 'a');
  assert.deepStrictEqual(sum.byCause.map((c) => [c.cause, c.count]), [['pause', 2], ['wait', 1]]);
});

test('nothing spent: no priciest session', () => {
  assert.strictEqual(summarize([S[3]]).top, null);
  assert.strictEqual(summarize([]).avg, 0);
});

test('7 days = 7 daily bars ending today, empty days kept', () => {
  const { from, to } = rangeBounds('7d', NOW);
  const bs = buckets(filterSessions(S, { from, to }), from, to, NOW);
  assert.strictEqual(bs.length, 7);
  assert.strictEqual(bs[0].t, day(10, 28));
  assert.deepStrictEqual(bs.map((b) => b.count), [0, 0, 0, 1, 0, 1, 1]);
});

test('one day = one bar per hour; a past day has all 24', () => {
  const { from, to } = rangeBounds('today', NOW);
  const bs = buckets([S[0]], from, to, NOW);
  assert.strictEqual(bs.length, 10);
  assert.strictEqual(bs[8].count, 1);
  assert.strictEqual(buckets([S[2]], day(11, 1), day(11, 2), NOW).length, 24);
});

test('all = weekly bars from the first session\'s Monday', () => {
  const bs = buckets(S, 0, Infinity, NOW);
  assert.strictEqual(bs[0].unit, 'week');
  assert.strictEqual(bs[0].t, day(8, 28)); // Mon 28 Sep 2026
  assert.strictEqual(bs.reduce((n, b) => n + b.count, 0), 4);
});

test('calendar: spend per local day, coloured green to red, nothing spent = no colour', () => {
  const days = dailyTotals(S);
  assert.deepStrictEqual(days.get('2026-12-01'), { usd: 2, count: 1, miss: 0.8 });
  assert.strictEqual(heatColor(0, 10), '');
  assert.match(heatColor(10, 10), /^hsl\(0,/, 'the biggest day is red');
  assert.match(heatColor(0.001, 10), /^hsl\(1[01]\d,/, 'a tiny day is green');
});

test('money, gaps, times and spans', () => {
  assert.strictEqual(fmtUsd(0), '$0');
  assert.strictEqual(fmtUsd(0.0038), '<$0.01');
  assert.strictEqual(fmtUsd(1.333), '$1.33');
  assert.strictEqual(fmtUsd(1234.5), '$1,235');
  assert.strictEqual(fmtGap(45), '45s');
  assert.strictEqual(fmtGap(812), '14 min');
  assert.strictEqual(fmtGap(7200), '2.0 h');
  assert.strictEqual(whenCell(at(4, 8, 5), NOW), 'Today 08:05');
  assert.strictEqual(whenCell(at(3, 18), NOW), 'Yesterday 18:00');
  assert.strictEqual(whenCell(at(1, 12), NOW), 'Dec 1 12:00');
  assert.strictEqual(spanLabel(day(11, 3), day(11, 4)), 'Dec 3');
  assert.strictEqual(spanLabel(day(10, 28), day(11, 4)), 'Nov 28 – Dec 3');
});
