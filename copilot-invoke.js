const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

// Ctrl+Space în text simplu / Markdown = o sugestie Copilot (ghost text) la cerere,
// deși `github.copilot.enable` le ține oprite acolo ca să nu apară singure la tastare.
//
// De ce nu ajunge `editor.action.inlineSuggest.trigger` singur: Copilot-ul integrat
// (unificat cu NES, 0.77) citește `github.copilot.enable` în
// `_provideInlineCompletionItems` și iese cu „inline edits disabled” pentru limba
// oprită, ORICARE ar fi `triggerKind` — și Invoke, nu doar Automatic. Deci cererea
// explicită se pierdea în tăcere (10 dec 2026).
//
// Așa că pornim limba doar cât ține o sugestie: setarea globală primește
// `<limbă>: true`, apoi trigger-ul; la prima editare (Tab = acceptă, sau o tastă),
// la prima mișcare a cursorului, la schimbarea editorului sau după 30 s, valoarea
// de dinainte revine. Ce era de restaurat stă și în `globalState`, ca un Reload /
// crash în fereastra aia de timp să nu lase limba pornită pe vecie.
const SECTION = 'github.copilot';
const KEY = 'enable';
const PENDING = 'victorVsc.copilotInvoke.pending';
const WINDOW_MS = 30_000;

// Cât lucrează Copilot: o bulă rotundă lângă cursor, cu fața Copilot (glifa `copilot`,
// U+EC1E din codicon.ttf, em 300, y în sus) și un arc care se învârte (SMIL, merge și
// într-o imagine). Comanda de trigger așteaptă chiar cererea către provider
// (`await _fetchInlineCompletionsPromise` în `model.trigger`), deci bula pleacă exact
// când apare ghost text-ul — sau când n-a venit nimic.
const COPILOT_FACE = 'M132 119V92Q132 87 128.5 83.0Q125 79 119.5 79.0Q114 79 110.0 83.0Q106 87 106 92V119Q106 124 110.0 128.0Q114 132 119.5 132.0Q125 132 128.5 128.0Q132 124 132 119ZM181 132Q175 132 171.5 128.0Q168 124 168 119V92Q168 87 171.5 83.0Q175 79 180.5 79.0Q186 79 190.0 83.0Q194 87 194 92V119Q194 124 190.0 128.0Q186 132 181 132ZM291 126V93Q291 88 280.0 76.5Q269 65 251 55Q230 42 206 35Q179 26 150.0 26.0Q121 26 94 35Q70 42 50 54Q33 64 21.5 75.5Q10 87 9 93V127Q11 136 18.5 147.5Q26 159 37 163L40 178Q36 189 36 207Q36 235 48 251Q62 269 96.5 273.0Q131 277 147 259L150 256L152 259Q168 277 204 273Q237 269 252 251Q264 235 264 207Q264 189 260 178L262 163Q274 159 281.5 147.5Q289 136 290 127ZM62 207Q62 189 67.5 182.5Q73 176 92.5 176.0Q112 176 121.0 185.0Q130 194 133 213Q135 234 128.0 241.5Q121 249 98.5 246.5Q76 244 69.0 235.0Q62 226 62 207ZM238 153V155Q226 150 207 150Q177 150 160 167Q154 173 150 180Q146 173 140 167Q123 150 93 150Q75 150 62 155V153V78Q67 74 79 69Q95 62 111 58Q132 53 150.0 53.0Q168 53 189 58Q205 62 221 69Q233 74 238 78ZM238 207Q238 226 231.0 235.0Q224 244 201.5 246.5Q179 249 172.0 241.5Q165 234 167.5 214.0Q170 194 178.5 185.0Q187 176 206.5 176.0Q226 176 232.0 182.5Q238 189 238 207Z';
const SPINNER_SIZE = 24;
const SPINNER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${SPINNER_SIZE}" height="${SPINNER_SIZE}" viewBox="0 0 24 24">`
  + '<circle cx="12" cy="12" r="11" fill="#2b2d30"/>'
  + '<circle cx="12" cy="12" r="10" fill="none" stroke="#4e5157" stroke-width="2"/>'
  + '<circle cx="12" cy="12" r="10" fill="none" stroke="#c9a7ff" stroke-width="2" stroke-linecap="round" stroke-dasharray="16 47">'
  + '<animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.9s" repeatCount="indefinite"/></circle>'
  + `<path fill="#dfe1e5" transform="translate(5.5 5.5) scale(0.0433) matrix(1 0 0 -1 0 300)" d="${COPILOT_FACE}"/></svg>`;
const SPINNER_CSS = 'none; position: absolute; top: 50%; transform: translateY(-50%); margin-left: 3px; z-index: 20; pointer-events: none; line-height: 0;';

let context;
let armed; // { disposables, timer }
let spinnerType;
let spinnerFile;

function spinnerUri() {
  if (!spinnerFile) {
    const dir = context.globalStorageUri.fsPath;
    fs.mkdirSync(dir, { recursive: true });
    spinnerFile = path.join(dir, 'copilot-spinner.svg');
    fs.writeFileSync(spinnerFile, SPINNER_SVG);
  }
  return vscode.Uri.file(spinnerFile);
}

/** Arată bula pe cursorul editorului; întoarce funcția care o ascunde (o singură dată). */
function showSpinner(editor) {
  const at = editor.selection.active;
  editor.setDecorations(spinnerType, [{
    range: new vscode.Range(at, at),
    renderOptions: { before: { contentIconPath: spinnerUri(), width: `${SPINNER_SIZE}px`, height: `${SPINNER_SIZE}px`, textDecoration: SPINNER_CSS } },
  }]);
  let hidden = false;
  const subs = [];
  const hide = () => {
    if (hidden) return;
    hidden = true;
    clearTimeout(timer);
    subs.forEach((d) => d.dispose());
    editor.setDecorations(spinnerType, []);
  };
  const timer = setTimeout(hide, 20_000);
  subs.push(
    vscode.workspace.onDidChangeTextDocument((e) => { if (e.document === editor.document && e.contentChanges.length) hide(); }),
    vscode.window.onDidChangeTextEditorSelection((e) => { if (e.textEditor === editor) hide(); }),
    vscode.window.onDidChangeActiveTextEditor(hide),
  );
  return hide;
}

function enableMap() {
  const inspected = vscode.workspace.getConfiguration(SECTION).inspect(KEY);
  return { ...(inspected?.globalValue || {}) };
}

function isEnabledFor(lang) {
  const map = vscode.workspace.getConfiguration(SECTION).get(KEY) || {};
  return map[lang] ?? map['*'] ?? false;
}

async function restore() {
  if (armed) {
    clearTimeout(armed.timer);
    armed.disposables.forEach((d) => d.dispose());
    armed = undefined;
  }
  const pending = context.globalState.get(PENDING);
  if (!pending) return;
  await context.globalState.update(PENDING, undefined);
  const map = enableMap();
  if (pending.had) map[pending.lang] = pending.prev;
  else delete map[pending.lang];
  await vscode.workspace.getConfiguration(SECTION).update(KEY, map, vscode.ConfigurationTarget.Global);
}

async function invoke() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const lang = editor.document.languageId;

  if (!context.globalState.get(PENDING) && !isEnabledFor(lang)) {
    const map = enableMap();
    await context.globalState.update(PENDING, {
      lang,
      had: Object.prototype.hasOwnProperty.call(map, lang),
      prev: map[lang],
    });
    map[lang] = true;
    await vscode.workspace.getConfiguration(SECTION).update(KEY, map, vscode.ConfigurationTarget.Global);
  }

  if (context.globalState.get(PENDING) && !armed) {
    const doc = editor.document;
    const done = () => { restore(); };
    armed = {
      timer: setTimeout(done, WINDOW_MS),
      disposables: [
        vscode.workspace.onDidChangeTextDocument((e) => { if (e.document === doc && e.contentChanges.length) done(); }),
        vscode.window.onDidChangeTextEditorSelection((e) => { if (e.textEditor.document === doc) done(); }),
        vscode.window.onDidChangeActiveTextEditor(done),
      ],
    };
  }

  const hideSpinner = showSpinner(editor);
  try {
    // Doar providerul de COMPLETARE al Copilot (ghost text, gpt-41-copilot). Fără
    // `providerId`, cu „next edit suggestions” pornit, cererea o primea doar NES
    // (`copilot-nes`, groupId „nes”), care îl exclude pe ăsta (`excludes: ["completions"]`)
    // și care la capăt de rând de obicei n-are nicio „editare” de propus — Ctrl+Space
    // trimitea cereri reușite și nu se vedea nimic (logurile din 10 dec 2026, 08:52).
    // Id-ul se compară EXACT cu `ProviderId.toStringWithoutVersion()`, pe care VS Code îl
    // face din `ExtensionIdentifier.toKey` — adică LITERE MICI: `github.copilot-chat`, nu
    // `GitHub.copilot-chat`. Un id care nu se potrivește nu dă eroare: trigger-ul cade în
    // tăcere pe toți providerii, deci tot pe NES (logurile din 10 dec 2026, 11:51).
    // Fără nimic de propus, VS Code spune „No inline suggestion available” — altfel
    // bula doar ar dispărea și n-ai ști dacă a mers.
    await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger', {
      providerId: 'github.copilot-chat:completions',
      showNoResultNotification: true,
    });
  } finally {
    hideSpinner();
  }
}

function register(ctx) {
  context = ctx;
  spinnerType = vscode.window.createTextEditorDecorationType({});
  ctx.subscriptions.push(spinnerType);
  // Rămas de la o fereastră închisă cu sugestia încă deschisă.
  restore();
  ctx.subscriptions.push(
    vscode.commands.registerCommand('victor-vsc.copilotInvoke', invoke),
    { dispose: () => { restore(); } },
  );
}

module.exports = { register };
