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
