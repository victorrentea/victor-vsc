// Plain node, no VS Code host: `node --test test/copilot-lm.test.js`. The pure half of the
// Ctrl+Space fallback: the prompt sent to the chat model and how its answer is cleaned.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

const load = Module._load;
Module._load = (req, ...rest) => (req === 'vscode' ? {} : load(req, ...rest));
const { buildPrompt, cleanCompletion, PROVIDER_ID } = require('../copilot-lm');
Module._load = load;

test('the prompt marks the cursor between the text before and after it', () => {
  const p = buildPrompt('3 x 7 = 21\n4 x 7 = ', '\n\nDDD', 'plaintext');
  assert.ok(p.includes('4 x 7 = <CURSOR>\n\nDDD'));
  assert.ok(/plain-text/.test(p));
  assert.ok(/Markdown/.test(buildPrompt('a', '', 'markdown')));
});

test('the answer is cleaned to stick right after the cursor', () => {
  assert.strictEqual(cleanCompletion(' 28\n', '4 x 7 = '), '28', 'no double space, no trailing newline');
  assert.strictEqual(cleanCompletion('4 x 7 = 28', '4 x 7 = '), '28', 'a repeated line start is cut');
  assert.strictEqual(cleanCompletion('```\n28\n```', '4 x 7 = '), '28', 'code fences go');
  assert.strictEqual(cleanCompletion('28<CURSOR>', '4 x 7 = '), '28');
  assert.strictEqual(cleanCompletion(' world', 'hello'), ' world', 'after a word, the model\'s space stays');
  assert.strictEqual(cleanCompletion('  \n', 'x'), '', 'whitespace only = nothing');
  assert.strictEqual(cleanCompletion('', 'x'), '');
});

test('the provider id is what VS Code builds for an extension without a groupId', () => {
  assert.strictEqual(PROVIDER_ID, require('../package.json').publisher.toLowerCase() + '.' + require('../package.json').name);
});
