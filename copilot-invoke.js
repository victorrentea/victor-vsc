const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const lm = require('./copilot-lm');

// Ctrl+Space în text simplu / Markdown = o sugestie Copilot (ghost text) la cerere,
// deși `github.copilot.enable` le ține oprite acolo ca să nu apară singure la tastare.
//
// Copilot-ul integrat (0.77, unificat cu NES) are doi provideri de inline completions:
// - NES (`copilot-nes`, groupId „nes”): citește `github.copilot.enable` și iese pentru o
//   limbă oprită ORICARE ar fi `triggerKind`; în plus îl exclude pe celălalt
//   (`excludes: ["completions"]`), deci un trigger simplu ajunge doar la el;
// - Ghost (gpt-41-copilot, groupId „completions”): verifică limba DOAR la cererile
//   automate — una explicită (Invoke) trece și pe o limbă oprită.
// Deci trigger-ul cere numai providerul Ghost, pe id, și setarea rămâne neatinsă.
// Verificat cap-coadă pe 10 dec 2026, cu `plaintext: false`, într-un Untitled cu fereastra
// în față: ghost text în ~0,5 s. Atenție când testezi din fundal: cu editorul fără focus
// VS Code oprește sugestia la blur (`stop("automatic")`), deci nu se vede nimic.
//
// Până pe 10 dec 2026 comanda pornea limba în setarea globală cât ținea o sugestie;
// `PENDING` e urma rămasă în `globalState`, și o curățăm la activare.
const SECTION = 'github.copilot';
const KEY = 'enable';
const PENDING = 'victorVsc.copilotInvoke.pending';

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

// „N-am nimic de spus”: aceeași bulă, fără arcul care se învârte, cu ochii Copilot închiși
// (fața fără primele două sub-căi, care sunt ochii, plus două liniuțe în locul lor), și
// care se stinge singură (`victor-copilot-nothing` din `vscode-patch/workbench.css`; o
// animație CSS pornește din nou la fiecare decorație nouă, una SMIL dintr-o imagine din
// cache ar fi putut porni deja stinsă). Altfel n-ai ști dacă a mers: VS Code anunță
// „No inline suggestion available” într-un toast, iar în Do Not Disturb toast-ul nu apare.
const FACE_NO_EYES = COPILOT_FACE.replace(/^(M[^M]*Z)(M[^M]*Z)/, '');
const NOTHING_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="${SPINNER_SIZE}" height="${SPINNER_SIZE}" viewBox="0 0 24 24">`
  + '<circle cx="12" cy="12" r="11" fill="#2b2d30"/>'
  + '<circle cx="12" cy="12" r="10" fill="none" stroke="#4e5157" stroke-width="2"/>'
  + `<path fill="#9da0a6" transform="translate(5.5 5.5) scale(0.0433) matrix(1 0 0 -1 0 300)" d="${FACE_NO_EYES}"/>`
  + '<path d="M10.1 14.3h1.1M12.8 14.3h1.1" stroke="#9da0a6" stroke-width="0.9" stroke-linecap="round"/></svg>';
const NOTHING_MS = 2600;
const NOTHING_CSS = SPINNER_CSS + ' animation: victor-copilot-nothing 2.4s ease-in forwards;';

let context;
let spinnerType;
const icons = {};

function iconUri(name, svg) {
  if (!icons[name]) {
    const dir = context.globalStorageUri.fsPath;
    fs.mkdirSync(dir, { recursive: true });
    icons[name] = path.join(dir, name);
    fs.writeFileSync(icons[name], svg);
  }
  return vscode.Uri.file(icons[name]);
}
const spinnerUri = () => iconUri('copilot-spinner.svg', SPINNER_SVG);
const nothingUri = () => iconUri('copilot-nothing.svg', NOTHING_SVG);

// Se vede ghost text-ul? API-ul de extensii n-are cum să afle (cheia `inlineSuggestionVisible`
// nu se poate citi), dar `vscode-patch/workbench.js` vede DOM-ul: ține un long-poll pe
// `victor-vsc.nextGhostProbe` (puntea `__vicCommands`, apply.sh 3k), iar la o cerere caută
// ghost text în editorul cu focus și răspunde prin `victor-vsc.ghostProbeResult`.
// Fără răspuns în timp util (patch-ul lipsește, fereastra nu e în față) = nu știm, deci tăcem.
let probeSeq = 0;
let probeWaiters = [];
const probeAnswers = new Map();

function nextGhostProbe(seq) {
  if (seq !== probeSeq) return probeSeq;
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); resolve(probeSeq); };
    const t = setTimeout(() => { probeWaiters = probeWaiters.filter((w) => w !== done); resolve(probeSeq); }, 25_000);
    probeWaiters.push(done);
  });
}

/** true = se vede ghost text, false = nu se vede, undefined = n-a răspuns nimeni. */
function askGhostVisible(timeoutMs = 900) {
  const seq = ++probeSeq;
  for (const w of probeWaiters.splice(0)) w();
  return new Promise((resolve) => {
    const t = setTimeout(() => { probeAnswers.delete(seq); resolve(undefined); }, timeoutMs);
    probeAnswers.set(seq, (visible) => { clearTimeout(t); resolve(!!visible); });
  });
}

function ghostProbeResult(seq, visible) {
  const answer = probeAnswers.get(seq);
  probeAnswers.delete(seq);
  answer?.(visible);
}

/** Bula cu ochii închiși, care se stinge; pleacă și ea la prima tastă / mișcare. */
function showNothing(editor) {
  const at = editor.selection.active;
  editor.setDecorations(spinnerType, [{
    range: new vscode.Range(at, at),
    renderOptions: { before: { contentIconPath: nothingUri(), width: `${SPINNER_SIZE}px`, height: `${SPINNER_SIZE}px`, textDecoration: NOTHING_CSS } },
  }]);
  const subs = [];
  const hide = () => {
    clearTimeout(timer);
    subs.forEach((d) => d.dispose());
    editor.setDecorations(spinnerType, []);
  };
  const timer = setTimeout(hide, NOTHING_MS);
  subs.push(
    vscode.workspace.onDidChangeTextDocument((e) => { if (e.document === editor.document && e.contentChanges.length) hide(); }),
    vscode.window.onDidChangeTextEditorSelection((e) => { if (e.textEditor === editor) hide(); }),
    vscode.window.onDidChangeActiveTextEditor(hide),
  );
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

/** Pune la loc limba pornită de versiunea veche a comenzii, dacă a rămas pornită. */
async function restoreLegacy() {
  const pending = context.globalState.get(PENDING);
  if (!pending) return;
  await context.globalState.update(PENDING, undefined);
  const inspected = vscode.workspace.getConfiguration(SECTION).inspect(KEY);
  const map = { ...(inspected?.globalValue || {}) };
  if (pending.had) map[pending.lang] = pending.prev;
  else delete map[pending.lang];
  await vscode.workspace.getConfiguration(SECTION).update(KEY, map, vscode.ConfigurationTarget.Global);
}

async function invoke() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const doc = editor.document;
  const pos = editor.selection.active;
  const version = doc.version;
  const stillHere = () => vscode.window.activeTextEditor === editor && doc.version === version
    && editor.selection.active.isEqual(pos);
  lm.clearOffer();

  // Tastă / mișcare / alt editor = renunță: oprește și cererea către modelul de chat.
  const cancel = new vscode.CancellationTokenSource();
  const subs = [
    vscode.workspace.onDidChangeTextDocument((e) => { if (e.document === doc && e.contentChanges.length) cancel.cancel(); }),
    vscode.window.onDidChangeTextEditorSelection((e) => { if (e.textEditor === editor) cancel.cancel(); }),
    vscode.window.onDidChangeActiveTextEditor(() => cancel.cancel()),
  ];
  const hideSpinner = showSpinner(editor);
  let shown;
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
    await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger', {
      providerId: 'github.copilot-chat:completions',
    });
    // Trigger-ul se întoarce după răspunsul providerului; ghost text-ul se desenează în
    // cadrul următor, de-aia workbench.js se uită după o clipă.
    shown = await askGhostVisible();
    // Doar când știm sigur că nu s-a văzut nimic: cu `undefined` (patch-ul nu răspunde)
    // un al doilea ghost text s-ar putea bate cu primul.
    if (shown !== false || !stillHere()) return;

    // Plasa de siguranță: un model de chat din Copilot (copilot-lm.js). Bula rămâne cât lucrează.
    const text = await lm.complete(doc, pos, cancel.token);
    if (!stillHere()) return;
    if (!text) { shown = false; return; }
    lm.setOffer(doc, pos, text);
    await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger', { providerId: lm.PROVIDER_ID });
    shown = await askGhostVisible();
  } finally {
    hideSpinner();
    subs.forEach((d) => d.dispose());
    cancel.dispose();
    if (shown === false && stillHere()) showNothing(editor);
  }
}

function register(ctx) {
  context = ctx;
  spinnerType = vscode.window.createTextEditorDecorationType({});
  ctx.subscriptions.push(spinnerType);
  restoreLegacy();
  lm.register(ctx);
  ctx.subscriptions.push(
    vscode.commands.registerCommand('victor-vsc.copilotInvoke', invoke),
    vscode.commands.registerCommand('victor-vsc.nextGhostProbe', nextGhostProbe),
    vscode.commands.registerCommand('victor-vsc.ghostProbeResult', ghostProbeResult),
  );
}

module.exports = { register };
