const vscode = require('vscode');

// Liste cu `- ` în fișierele text simplu (notițe dictate): Enter pe un rând care
// începe cu `- ` (după orice indentare) deschide rândul următor cu aceeași
// indentare + `- `, cursorul după el. La mijlocul unui item, coada coboară pe
// rândul nou, după marcaj.
//
// Partea asta e DECLARATIVĂ: `onEnterRules` din `plaintext-language-configuration.json`
// (legat în package.json la `contributes.languages`), deci rulează în renderer,
// fără extension host — nimic nu poate ajunge din urmă tastele scrise imediat după.
//
// Ce NU poate o regulă onEnter: să șteargă ceva de pe rândul curent (`removeText`
// taie doar din indentarea rândului NOU). Deci „Enter pe un item gol închide
// lista” e o comandă, legată de Enter doar cât cursorul chiar stă pe un item gol:
// cheia de context `victorVsc.dashItemEmpty`, ținută la zi de aici. Dacă cheia e
// în urmă cu o tastă (drumul renderer → extension host → renderer), comanda
// verifică din nou și, când nu e un item gol, dă Enter-ul obișnuit mai departe.
//
// Tab ca în Word: cu cursorul oriunde în marcajul unui item — după `-`, în spațiile
// de după el, până la începutul textului (gol sau nu) — tot rândul se mută la dreapta
// cu un nivel, cursorul cu el; nu se mai pune un tab între marcaj și text. În textul
// itemului Tab rămâne tab. Shift+Tab face deja inversul (outdent-ul nativ mută rândul).
// Aceeași schemă: cheia `victorVsc.dashItemStart` + comanda `victor-vsc.indentDashItem`,
// care dă Tab-ul obișnuit mai departe când cheia era în urmă.
//
// Shift+Enter ca în Word (rupere de rând în același item): rândul nou n-are marcaj,
// iar cursorul stă aliniat sub textul itemului — indentarea + câte un spațiu pentru
// `-` și spațiile de după el (taburile rămân taburi). Cheia `victorVsc.dashItem`,
// comanda `victor-vsc.continueDashItem`; fără item, cade pe Enter-ul obișnuit.
const LANGUAGE = 'plaintext';
const CONTEXT = 'victorVsc.dashItemEmpty';
const CONTEXT_START = 'victorVsc.dashItemStart';
const CONTEXT_ITEM = 'victorVsc.dashItem';
const EMPTY_ITEM = /^[ \t]*-[ \t]+$/;
const MARKER = /^([ \t]*)-([ \t]+)/;
const MARKER_ZONE = /^[ \t]*-[ \t]*$/;

/** Rândul e doar indentare + `-` + spații, iar cursorul e după minus. */
function isEmptyItem(lineText, cursorColumn) {
  return EMPTY_ITEM.test(lineText) && cursorColumn > lineText.indexOf('-');
}

/**
 * Cursorul stă în marcajul unui item: după `-`, în spațiile de după el, înaintea textului.
 * Rândul e item doar cu alb după `-` (sau `-` singur), ca `-5` să nu fie listă.
 */
function isItemStart(lineText, cursorColumn) {
  if (!MARKER.test(lineText) && !MARKER_ZONE.test(lineText)) return false;
  return MARKER_ZONE.test(lineText.slice(0, cursorColumn));
}

/** Cursorul e pe un item, după marcajul lui (oriunde în text). */
function isInItem(lineText, cursorColumn) {
  const m = MARKER.exec(lineText);
  return !!m && cursorColumn >= m[0].length;
}

/** Ce vine după `\n` la Shift+Enter: albul care aliniază sub textul itemului. */
function continuationIndent(lineText) {
  const m = MARKER.exec(lineText);
  return m ? m[1] + ' ' + m[2] : '';
}

function cursorOn(editor, test) {
  if (!editor || editor.document.languageId !== LANGUAGE) return false;
  if (editor.selections.length !== 1 || !editor.selection.isEmpty) return false;
  const pos = editor.selection.active;
  return test(editor.document.lineAt(pos.line).text, pos.character);
}

const onEmptyItem = editor => cursorOn(editor, isEmptyItem);
const onItemStart = editor => cursorOn(editor, isItemStart);
const inItem = editor => cursorOn(editor, isInItem);

function register(context) {
  const known = { [CONTEXT]: false, [CONTEXT_START]: false, [CONTEXT_ITEM]: false };
  const set = (key, now) => {
    if (now === known[key]) return;
    known[key] = now;
    vscode.commands.executeCommand('setContext', key, now);
  };
  const refresh = () => {
    const editor = vscode.window.activeTextEditor;
    set(CONTEXT, onEmptyItem(editor));
    set(CONTEXT_START, onItemStart(editor));
    set(CONTEXT_ITEM, inItem(editor));
  };

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(refresh),
    vscode.window.onDidChangeTextEditorSelection(e => {
      if (e.textEditor === vscode.window.activeTextEditor) refresh();
    }),
    // Forward-delete golește itemul fără să miște cursorul; la fel o schimbare de limbaj.
    vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document === vscode.window.activeTextEditor?.document) refresh();
    }),
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.commands.registerCommand('victor-vsc.endDashList', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!onEmptyItem(editor)) {
        // Cheia de context era în urmă: Enter-ul obișnuit, cu tot cu regulile onEnter.
        await vscode.commands.executeCommand('type', { text: '\n' });
        return;
      }
      // Lista se închide: rândul rămâne gol, fără marcaj și fără indentare.
      const line = editor.document.lineAt(editor.selection.active.line);
      await editor.edit(edit => edit.delete(line.range));
    }),
    vscode.commands.registerCommand('victor-vsc.indentDashItem', async () => {
      if (!onItemStart(vscode.window.activeTextEditor)) {
        await vscode.commands.executeCommand('tab');
        return;
      }
      // Indentarea editorului (tabSize / insertSpaces ale fișierului); cursorul merge cu rândul.
      await vscode.commands.executeCommand('editor.action.indentLines');
    }),
    vscode.commands.registerCommand('victor-vsc.continueDashItem', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!inItem(editor)) {
        await vscode.commands.executeCommand('type', { text: '\n' });
        return;
      }
      const pos = editor.selection.active;
      const line = editor.document.lineAt(pos.line).text;
      const pad = continuationIndent(line);
      // Coada itemului coboară aliniată, fără spațiile cu care începea.
      const tailSpaces = /^[ \t]*/.exec(line.slice(pos.character))[0].length;
      const range = new vscode.Range(pos, pos.translate(0, tailSpaces));
      const ok = await editor.edit(edit => edit.replace(range, '\n' + pad));
      if (!ok) return;
      const at = new vscode.Position(pos.line + 1, pad.length);
      editor.selection = new vscode.Selection(at, at);
    }),
  );
  refresh();
}

module.exports = { register, isEmptyItem, isItemStart, isInItem, continuationIndent };
