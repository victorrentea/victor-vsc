const vscode = require('vscode');

// Plasa de siguranță a lui Ctrl+Space (copilot-invoke.js): când modelul de completare al
// Copilot (gpt-41-copilot, făcut pentru cod) nu dă nimic, întrebăm un model de CHAT din
// Copilot, prin `vscode.lm`, și arătăm răspunsul tot ca ghost text (Tab = acceptă).
//
// De ce: pe 10 dec 2026, la „4 x 7 = ” în notițe, Copilot a întors 0 variante din 3 de
// fiecare dată (trace-ul lui: „Cycling network request returned 0 choices”) — doar din
// cauza textului de SUB cursor (DDD / Hexagonal/Clean / …). Același rând fără text dedesubt
// primea „28”. Nu e un filtru: modelul chiar tace. Un model de chat înțelege notițele.
//
// Ghost text-ul vine dintr-un provider al nostru, care răspunde doar cât are o propunere
// pentru exact documentul, versiunea și poziția cerute; la tastare automată nu dă nimic.
// Id-ul lui pentru trigger e `victorrentea.victor-vsc` (fără groupId: metadata providerului
// e API propus, interzis unei extensii instalate).
const PROVIDER_ID = 'victorrentea.victor-vsc';
const LANGUAGES = ['plaintext', 'markdown'];
// Rapide și incluse în abonament; primul găsit câștigă, altfel orice model Copilot. Lista
// reală o scrie canalul „Victor Copilot LM” la prima cerere (10 dec 2026: gpt-4o-mini
// răspundea „28” în ~1 s; prima cerere după pornire ~4 s).
const FAMILIES = ['gpt-4o-mini', 'copilot-utility-small', 'gemini-3.8-flash', 'claude-haiku-5.5'];
const BEFORE_LINES = 80;
const AFTER_LINES = 20;
const CURSOR = '<CURSOR>';
let log; // LogOutputChannel „Victor Copilot LM” (scris și pe disc, în logurile ferestrei)

/** Promptul: textul din jur, cu cursorul marcat, și ce vrem înapoi. */
function buildPrompt(before, after, languageId) {
  return [
    `You are the inline autocomplete of a ${languageId === 'markdown' ? 'Markdown' : 'plain-text'} notes file `
      + '(a software trainer\'s live session notes).',
    `Return ONLY the text to insert at ${CURSOR}: no quotes, no explanations, no code fences, `
      + `and never repeat text that is already before ${CURSOR}.`,
    'Usually finish the current line only. If the line asks something (a question, a calculation, '
      + '"X = "), answer it briefly. Continue on new lines only when the line clearly opens a list or a paragraph.',
    `If nothing sensible fits, return an empty answer.`,
    '',
    '--- FILE ---',
    before + CURSOR + after,
    '--- END ---',
  ].join('\n');
}

/** Ce primim de la model, curățat ca să se lipească exact după cursor. */
function cleanCompletion(text, linePrefix) {
  let t = String(text || '');
  t = t.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```\s*$/, '');
  t = t.replace(new RegExp(CURSOR, 'g'), '');
  t = t.replace(/\s+$/, '');
  // Modelul repetă uneori începutul rândului: îl tăiem.
  const trimmedPrefix = linePrefix.trimStart();
  if (trimmedPrefix && t.startsWith(trimmedPrefix)) t = t.slice(trimmedPrefix.length);
  // După un spațiu, fără încă un spațiu; după un cuvânt lipit, păstrăm ce a pus modelul.
  if (/\s$/.test(linePrefix)) t = t.replace(/^[ \t]+/, '');
  if (!t.trim()) return '';
  return t;
}

function context(doc, pos) {
  const first = Math.max(0, pos.line - BEFORE_LINES);
  const last = Math.min(doc.lineCount - 1, pos.line + AFTER_LINES);
  const before = doc.getText(new vscode.Range(first, 0, pos.line, pos.character));
  const after = doc.getText(new vscode.Range(pos.line, pos.character, last, doc.lineAt(last).text.length));
  return { before, after, linePrefix: doc.lineAt(pos.line).text.slice(0, pos.character) };
}

let listed = false;
async function pickModel() {
  if (!listed) {
    listed = true;
    const all = await vscode.lm.selectChatModels({ vendor: 'copilot' });
    log?.info(`models: ${all.map((m) => `${m.family}(${m.id})`).join(', ')}`);
  }
  for (const family of FAMILIES) {
    const [model] = await vscode.lm.selectChatModels({ vendor: 'copilot', family });
    if (model) return model;
  }
  const [any] = await vscode.lm.selectChatModels({ vendor: 'copilot' });
  return any;
}

/** Textul de inserat la `pos`, sau '' când modelul n-are nimic (sau nu există vscode.lm). */
async function complete(doc, pos, token) {
  if (!vscode.lm?.selectChatModels) return '';
  const model = await pickModel();
  if (!model) return '';
  const { before, after, linePrefix } = context(doc, pos);
  const messages = [vscode.LanguageModelChatMessage.User(buildPrompt(before, after, doc.languageId))];
  const started = Date.now();
  let out = '';
  try {
    const response = await model.sendRequest(messages, {
      justification: 'Ctrl+Space: an inline suggestion in your notes when Copilot completions have none.',
    }, token);
    for await (const fragment of response.text) out += fragment;
  } catch (err) {
    log?.warn(`${model.id}: ${err?.message || err}`);
    return '';
  }
  const text = cleanCompletion(out, linePrefix);
  log?.info(`${model.id} ${Date.now() - started}ms: ${JSON.stringify(text).slice(0, 120)}`);
  return text;
}

let offer; // { uri, version, line, character, text }

/** Pune propunerea pe raft, pentru următorul trigger pe providerul nostru. */
function setOffer(doc, pos, text) {
  offer = { uri: doc.uri.toString(), version: doc.version, line: pos.line, character: pos.character, text };
}

function clearOffer() { offer = undefined; }

const provider = {
  provideInlineCompletionItems(doc, pos) {
    const o = offer;
    if (!o || o.uri !== doc.uri.toString() || o.version !== doc.version
      || o.line !== pos.line || o.character !== pos.character) return undefined;
    return [new vscode.InlineCompletionItem(o.text, new vscode.Range(pos, pos))];
  },
};

function register(ctx) {
  log = vscode.window.createOutputChannel('Victor Copilot LM', { log: true });
  ctx.subscriptions.push(log,
    vscode.languages.registerInlineCompletionItemProvider(LANGUAGES.map((language) => ({ language })), provider),
    // Plecat de pe poziție = propunerea expiră (altfel ar reapărea la întoarcere, la tastare automată).
    vscode.window.onDidChangeTextEditorSelection((e) => {
      const o = offer;
      if (!o || e.textEditor.document.uri.toString() !== o.uri) return;
      const p = e.selections[0]?.active;
      if (!p || p.line !== o.line || p.character !== o.character) clearOffer();
    }),
  );
}

module.exports = { register, complete, setOffer, clearOffer, PROVIDER_ID, buildPrompt, cleanCompletion };
