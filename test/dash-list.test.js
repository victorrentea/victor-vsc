// Plain node, no VS Code host: `node --test test/dash-list.test.js`. Which lines continue a
// `- ` list on Enter (the declarative rule) and which line is an empty item that ends it.
// The real keystrokes are checked in an isolated VS Code by `node test/dash-list.lab.mjs`.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

const load = Module._load;
Module._load = (req, ...rest) => (req === 'vscode' ? {} : load(req, ...rest));
const { isEmptyItem } = require('../dash-list');
Module._load = load;

const config = require('../plaintext-language-configuration.json');
const manifest = require('../package.json');
const rule = config.onEnterRules[0];
const before = new RegExp(rule.beforeText);

test('the rule continues a list: text before the cursor is indentation, minus, space', () => {
  assert.ok(before.test('- milk'));
  assert.ok(before.test('   - milk'));
  assert.ok(before.test('\t- milk'));
  assert.ok(before.test('- mi'), 'cursor in the middle of an item');
  assert.deepStrictEqual(rule.action, { indent: 'none', appendText: '- ' });
});

test('the rule leaves other lines alone', () => {
  assert.ok(!before.test('milk - eggs'));
  assert.ok(!before.test('-5 degrees'));
  assert.ok(!before.test('--- separator'));
  assert.ok(!before.test('-'), 'a lone minus, or the cursor right after the minus');
  assert.ok(!before.test('  '), 'cursor inside the indentation');
  assert.ok(!before.test('+ pro'));
});

test('an empty item: only the marker on the line, cursor after the minus', () => {
  assert.ok(isEmptyItem('- ', 2));
  assert.ok(isEmptyItem('   - ', 5));
  assert.ok(isEmptyItem('\t-  ', 3));
  assert.ok(!isEmptyItem('- ', 0), 'cursor before the minus');
  assert.ok(!isEmptyItem('   - ', 2), 'cursor inside the indentation');
  assert.ok(!isEmptyItem('-', 1), 'a lone minus is not a list yet');
  assert.ok(!isEmptyItem('- milk', 6));
  assert.ok(!isEmptyItem('', 0));
});

test('the manifest wires both halves to plain text only', () => {
  const lang = manifest.contributes.languages.find(l => l.id === 'plaintext');
  assert.strictEqual(lang.configuration, './plaintext-language-configuration.json');
  const key = manifest.contributes.keybindings.find(k => k.command === 'victor-vsc.endDashList');
  assert.strictEqual(key.key, 'enter');
  for (const clause of ['editorTextFocus', 'editorLangId == plaintext', 'victorVsc.dashItemEmpty', '!inChatInput']) {
    assert.ok(key.when.includes(clause), clause);
  }
});

const { isItemStart, isInItem, continuationIndent } = require('../dash-list');

test('Tab indents the item when the cursor is anywhere in its marker, as in Word', () => {
  assert.ok(isItemStart('- ', 2), 'empty item');
  assert.ok(isItemStart('-', 1), 'bare minus');
  assert.ok(isItemStart('  - milk', 4), 'before the text of a filled item');
  assert.ok(isItemStart('\t-  milk', 4));
  assert.ok(isItemStart('-  milk', 2), 'inside the spaces after the marker');
  assert.ok(isItemStart('- milk', 1), 'right after the minus, before the space');
  assert.ok(isItemStart('-   ', 2), 'empty item with extra spaces');
  assert.ok(!isItemStart('- milk', 3), 'inside the text: Tab stays a tab');
  assert.ok(!isItemStart('- milk', 0), 'before the minus: native Tab already moves the line');
  assert.ok(!isItemStart('-5 apples', 1), 'not a list item');
  assert.ok(!isItemStart('milk', 0));
  assert.ok(!isItemStart('  ', 2));
});

test('Shift+Enter continues the item on a line aligned under its text', () => {
  assert.ok(isInItem('- milk', 6));
  assert.ok(isInItem('  - ', 4));
  assert.ok(!isInItem('- milk', 1), 'cursor on the marker');
  assert.ok(!isInItem('milk - eggs', 11));
  assert.strictEqual(continuationIndent('- milk'), '  ');
  assert.strictEqual(continuationIndent('    - milk'), '      ');
  assert.strictEqual(continuationIndent('\t-\tmilk'), '\t \t');
});

test('Tab and Shift+Enter are bound only on their context keys, in plain text', () => {
  const keys = manifest.contributes.keybindings;
  const tab = keys.find(k => k.command === 'victor-vsc.indentDashItem');
  assert.strictEqual(tab.key, 'tab');
  for (const clause of ['editorLangId == plaintext', 'victorVsc.dashItemStart', '!suggestWidgetVisible', '!inlineSuggestionVisible', '!inSnippetMode']) {
    assert.ok(tab.when.includes(clause), clause);
  }
  const shift = keys.find(k => k.command === 'victor-vsc.continueDashItem');
  assert.strictEqual(shift.key, 'shift+enter');
  for (const clause of ['editorLangId == plaintext', 'victorVsc.dashItem ', '!inChatInput']) {
    assert.ok(shift.when.includes(clause), clause);
  }
});
