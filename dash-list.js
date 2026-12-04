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
const LANGUAGE = 'plaintext';
const CONTEXT = 'victorVsc.dashItemEmpty';
const EMPTY_ITEM = /^[ \t]*-[ \t]+$/;

/** Rândul e doar indentare + `-` + spații, iar cursorul e după minus. */
function isEmptyItem(lineText, cursorColumn) {
  return EMPTY_ITEM.test(lineText) && cursorColumn > lineText.indexOf('-');
}

function onEmptyItem(editor) {
  if (!editor || editor.document.languageId !== LANGUAGE) return false;
  if (editor.selections.length !== 1 || !editor.selection.isEmpty) return false;
  const pos = editor.selection.active;
  return isEmptyItem(editor.document.lineAt(pos.line).text, pos.character);
}

function register(context) {
  let known = false;
  const refresh = () => {
    const now = onEmptyItem(vscode.window.activeTextEditor);
    if (now === known) return;
    known = now;
    vscode.commands.executeCommand('setContext', CONTEXT, now);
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
  );
  refresh();
}

module.exports = { register, isEmptyItem };
