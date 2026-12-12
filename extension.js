const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const os = require('os');
const puml = require('./puml');
const openapi = require('./openapi');
const mdWysiwyg = require('./md-wysiwyg');
const renderToggle = require('./render-toggle');
const relayTerminal = require('./relay-terminal');
const uriHandler = require('./uri-handler');
const githubLink = require('./github-link');
const openFileReporter = require('./open-file-reporter');
const cucumberRunner = require('./cucumber-runner');
const javaTestOutput = require('./java-test-output');
const gitLines = require('./git-lines');
const updatePatch = require('./update-patch');
const presentation = require('./presentation');
const talkNotes = require('./talk-notes');
const viewLog = require('./view-log');
const quickDefinition = require('./quick-definition');
const commentClose = require('./comment-close');
const windowCycle = require('./window-cycle');
const noteSearch = require('./note-search');
const openNotes = require('./open-notes');
const notesManifest = require('./notes-manifest');
const watermark = require('./watermark');
const copilotSessions = require('./copilot-sessions');
const chatZoom = require('./chat-zoom');
const dashList = require('./dash-list');
const copilotInvoke = require('./copilot-invoke');

const SEP = '  ›  ';

// `/Users/victorrentea/workspace` → `~/workspace`, like a shell prompt.
function tildify(p) {
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
}

// Setări pe care extensia NU le poate livra prin `configurationDefaults`.
//
// `window.openFoldersInNewWindow` e citită exclusiv de procesul **main** al
// Electron (`shouldOpenNewWindow` din windowsMainService), iar acela parsează
// doar `settings.json`-ul utilizatorului — default-urile contribuite de
// extensii trăiesc în renderer/extension host și nu ajung niciodată la el.
// Declarată în `configurationDefaults`, setarea arăta corect în UI-ul de
// settings și nu făcea absolut nimic: ⇧⌘O (Open Recent) refolosea fereastra
// curentă. Se vedea doar în ferestrele „goale" (pornite fără folder), unde
// refolosirea cere întâi închiderea editoarelor deschise; într-o fereastră cu
// folder refolosirea trecea neobservată, arăta ca o fereastră nouă.
//
// Deci o scriem noi, o singură dată, chiar în settings.json — sursa rămâne
// versionată aici, iar fișierul de setări e doar locul unde main-ul o poate
// citi. `inspect().globalValue` (nu `get()`) ca să vedem valoarea scrisă
// efectiv de utilizator, nu default-ul.
//
// `zenMode.restore: false` din același motiv, deși o citește renderer-ul: o
// citește la restaurarea layout-ului, înainte să fie înregistrate default-urile
// extensiilor. Cu `true` (implicit), o fereastră închisă în Zen (F12, apăsat și
// din greșeală) se redeschidea în Zen zile mai târziu — fără taburi și activity
// bar, adică o „Vic Presentation" pe jumătate, fără fundal (2 oct 2026:
// petclinic-main și petclinic-clone aveau `workbench.zenMode.active: true`
// salvat din 31 aug / 4 sep).
//
// `chat.defaultConfiguration.approvals: assisted` — fiecare sesiune nouă de
// Copilot pornește pe „Assisted permissions", nu pe Manual (22 oct 2026: a treia
// oară când Victor uita să-l comute și agentul stătea blocat la aprobări). Până
// la 1.143 era `allowAll`; „Assisted" (evaluează riscul înainte să ruleze un
// tool) a apărut în 1.143 și e cel pe care îl vrea mereu (26 oct 2026). VS Code
// citește `approvals` din `inspect()` sărind peste `defaultValue` (nAn în
// bundle), deci un default de extensie e ignorat. `chat.permissions.default`
// e perechea lui pentru sesiunile locale de chat — enum-ul lui n-are „assisted"
// (doar default/autoApprove/autopilot), deci rămâne pe autoApprove.
const MAIN_PROCESS_SETTINGS = {
  'window.openFoldersInNewWindow': 'on',
  'zenMode.restore': false,
  'chat.defaultConfiguration': { mode: 'interactive', approvals: 'assisted' },
  'chat.permissions.default': 'autoApprove',
};

function enforceMainProcessSettings() {
  // Un settings.json cu modificări nesalvate nu poate fi scris de API, și fiecare
  // fereastră nou deschisă mai încerca — de unde „Failed to save 'settings.json':
  // The content of the file is newer" peste un fișier pe care nu l-am deschis noi.
  // Valorile se impun oricum la următoarea activare, deci amânarea nu costă nimic.
  const dirty = vscode.workspace.textDocuments.some(
    d => d.isDirty && /[\\/]User[\\/]settings\.json$/.test(d.uri.fsPath));
  if (dirty) return;
  const config = vscode.workspace.getConfiguration();
  for (const [key, value] of Object.entries(MAIN_PROCESS_SETTINGS)) {
    if (JSON.stringify(config.inspect(key)?.globalValue) !== JSON.stringify(value)) {
      config.update(key, value, vscode.ConfigurationTarget.Global);
    }
  }
}

// ⌘T / ⌘W în terminal. Ocolul prin fișier merită făcut fiindcă
// `contributes.keybindings` dintr-o extensie NU poate învinge sigur altă extensie:
// la egalitate câștigă ultima înregistrată, iar ordinea dintre extensii nu e
// garantată. `k--kato.intellij-idea-keybindings` leagă ⌘T de `git.sync` și ⌘W de
// `workbench.action.closeActiveEditor` **fără niciun `when`**, deci se potrivesc și
// cu cursorul în terminal și se bat cu ale noastre — de-aia ⌘T mergea abia „la a
// doua apăsare". Contează cine câștigă și dincolo de comanda rulată: `terminal.new`
// și `terminal.kill` sunt în lista implicită `commandsToSkipShell` (160 de comenzi),
// deci ocolesc shell-ul; `git.sync` și `closeActiveEditor` nu sunt, așa că atunci
// când ele câștigă apăsarea pleacă spre shell și nu se întâmplă nimic vizibil.
// keybindings.json e singurul strat care bate mereu extensiile — VS Code n-are API
// pentru el, de unde scrisul direct în fișier, ca la enforceMainProcessSettings().
//
// Numai reguli pozitive, fără `-git.sync`: `when: terminalFocus` le lasă pe ale lui
// k--kato neatinse în afara terminalului, deci ⌘T rămâne git sync în editor.
const TERMINAL_KEYBINDINGS = [
  { key: 'cmd+t', command: 'workbench.action.terminal.new', when: 'terminalFocus' },
  { key: 'cmd+w', command: 'workbench.action.terminal.kill', when: 'terminalFocus' },
];
const KEYBINDINGS_MARKER = '// victor-vsc: ⌘T/⌘W în terminal — scrise automat la activare';

// ⌘F12 pentru „Vic Presentation" (presentation.js). Același motiv: keymap-ul
// IntelliJ leagă ⌘F12 de `workbench.action.gotoSymbol` (File Structure) când
// editorul are focus, deci doar keybindings.json bate sigur. File Structure
// rămâne pe ⇧⌘O.
const PRESENTATION_KEYBINDINGS = [
  { key: 'cmd+f12', command: 'victor-vsc.togglePresentation' },
];
const PRESENTATION_MARKER = '// victor-vsc: ⌘F12 = Vic Presentation — scris automat la activare';

// ⇧⇧ = Quick Open cu selecția (comanda din activate()). Tot keymap-ul IntelliJ:
// leagă ⇧⇧ de `workbench.action.quickOpen`, fără `when`. Între extensii, ponderea
// unui keybinding e 400 + poziția lui în array-ul `contributes.keybindings` (măsurat
// în 1.140, `_asCommandRule`), iar al lui k--kato e pe poziția 74 din 220 — ăla
// din package.json-ul nostru pierdea mereu, oricum s-ar fi numit comanda.
const QUICK_OPEN_KEYBINDINGS = [
  { key: 'shift shift', command: 'victor-vsc.quickOpenSelection', when: 'editorTextFocus' },
];
const QUICK_OPEN_MARKER = '// victor-vsc: ⇧⇧ = Quick Open cu selecția — scris automat la activare';

// ⇧⌘. NU mai repornește breadcrumb-ul de sus. Din fabrică e legat de
// `breadcrumbs.toggleToOn` (`when: !config.breadcrumbs.enabled`), care nu doar îl
// arată: scrie `"breadcrumbs.enabled": true` în settings.json, iar setarea
// utilizatorului bate `configurationDefaults` de aici — deci breadcrumb-ul rămânea
// pornit pentru totdeauna, în toate ferestrele. Așa „reapărea spontan" (4 oct 2026:
// linia stătea la finalul settings.json, scrisă pe 2 oct). Cel de jos, din status
// bar, e singurul pe care-l vrem.
const BREADCRUMB_KEYBINDINGS = [
  { key: 'shift+cmd+.', command: '-breadcrumbs.toggleToOn' },
];
const BREADCRUMB_MARKER = '// victor-vsc: ⇧⌘. nu mai pornește breadcrumb-ul de sus — scris automat la activare';

function enforceKeybindings(context, marker, bindings) {
  // globalStorageUri e <userData>/User/globalStorage/<id>, deci de la el două nivele
  // în sus ajungem la User/ — fără să codăm calea de macOS.
  const file = path.join(context.globalStorageUri.fsPath, '..', '..', 'keybindings.json');
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
  if (text.includes(marker)) return;
  const close = text.lastIndexOf(']');
  if (close < 0) return; // fișier în altă formă decât ne așteptăm — mai bine nimic
  const before = text.slice(0, close).trimEnd();
  const block = bindings.map(k => '    ' + JSON.stringify(k)).join(',\n');
  const sep = before.endsWith('[') ? '' : ',';
  fs.writeFileSync(file, `${before}${sep}\n    ${marker}\n${block}\n${text.slice(close)}`, 'utf8');
}

function activate(context) {
  enforceMainProcessSettings();
  enforceKeybindings(context, KEYBINDINGS_MARKER, TERMINAL_KEYBINDINGS);
  enforceKeybindings(context, PRESENTATION_MARKER, PRESENTATION_KEYBINDINGS);
  enforceKeybindings(context, QUICK_OPEN_MARKER, QUICK_OPEN_KEYBINDINGS);
  enforceKeybindings(context, BREADCRUMB_MARKER, BREADCRUMB_KEYBINDINGS);

  // A tools button that opens the Command Palette on click. It lives in the
  // status bar rather than up next to the four layout controls because that
  // strip is part of the title bar, which VS Code keeps for itself — there is
  // no contribution point an extension can reach it through.
  // Below the problem counter's priority but above the bell's NEGATIVE_INFINITY,
  // so it sits between the two.
  // The explicit id makes the DOM node addressable (`victorrentea.victor-vsc.tools`):
  // vscode-patch/workbench.js hides this entry and proxies clicks to it from the
  // badge it draws in the title bar.
  const tools = vscode.window.createStatusBarItem('tools', vscode.StatusBarAlignment.Right, -2000000);
  tools.text = '$(tools)';
  tools.tooltip = 'Command Palette (⇧⌘A — Find Action, din keymap-ul IntelliJ)';
  tools.command = 'workbench.action.showCommands';
  tools.show();

  // IntelliJ puts the breadcrumb in the footer; VS Code puts it under the tabs.
  // `breadcrumbs.enabled` turns the top one off and this redraws it at the
  // bottom. Left-aligned with a priority above every other entry so it comes
  // first; only the remote indicator, which VS Code pins, stays to its left.
  // An explicit id, so vscode-patch/workbench.css can address the node as
  // `victorrentea.victor-vsc.breadcrumb`: without one the suffix comes from a
  // counter shared by EVERY extension in the host, so it depends on activation
  // order — the CSS aimed at `.0` and never matched.
  const trail = vscode.window.createStatusBarItem('breadcrumb', vscode.StatusBarAlignment.Left, 1000000);
  trail.name = 'Victor Breadcrumb';
  trail.command = 'workbench.action.gotoSymbol';
  trail.tooltip = 'Go to Symbol in Editor…';

  // VS Code registers its own counter as an internal LEFT entry at priority 50
  // (`status.problems`) and exposes no way to move or reorder entries, so the
  // only route to the right end of the footer is our own entry with the native
  // one hidden by hand. NEGATIVE_INFINITY is the notification bell's priority,
  // so anything just above it lands immediately to the bell's left.
  const problems = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, -1000000);
  problems.command = 'workbench.actions.view.toggleProblems';
  problems.name = 'Problems';

  function renderProblems() {
    let errors = 0, warnings = 0, infos = 0;
    for (const [, diags] of vscode.languages.getDiagnostics()) {
      for (const d of diags) {
        if (d.severity === vscode.DiagnosticSeverity.Error) errors++;
        else if (d.severity === vscode.DiagnosticSeverity.Warning) warnings++;
        else if (d.severity === vscode.DiagnosticSeverity.Information) infos++;
      }
    }
    // Doar erori și warning-uri: info-urile sunt zgomot permanent în proiectele
    // mari și mâncau lățime în bară. Contorul lor rămâne în tooltip.
    problems.text = `$(error) ${errors} $(warning) ${warnings}`;
    problems.tooltip = `${errors} errors, ${warnings} warnings, ${infos} infos`;
    problems.show();
  }

  // Only the path, down to the file name. The symbol chain after it (class ›
  // method, as IntelliJ shows it) is gone: Victor wants the trail to stop at the
  // file — and without it the footer no longer reacts to every caret move.
  function render() {
    const ed = vscode.window.activeTextEditor;
    if (!ed) { trail.hide(); return; }

    // In front of the folder, where it lives (`~/workspace/`): the separators
    // only start at the folder name, and vscode-patch/workbench.js drops
    // everything up to the last `/` before the first one when the footer runs
    // out of room — so a full bar shows exactly the short trail it showed before.
    const folder = vscode.workspace.getWorkspaceFolder(ed.document.uri);
    if (folder) {
      const parent = path.dirname(folder.uri.fsPath);
      const rel = path.relative(parent, ed.document.uri.fsPath);
      trail.text = tildify(parent).replace(/\/?$/, '/') + rel.split(path.sep).join(SEP);
    } else {
      trail.text = tildify(ed.document.uri.fsPath);
    }
    trail.show();
  }

  const debounce = (fn, ms) => {
    let t;
    return () => { clearTimeout(t); t = setTimeout(fn, ms); };
  };
  const debounced = debounce(render, 120);
  // Diagnostics arrive in bursts while a language server catches up, and a full
  // recount walks every file, so this one is coarser than the breadcrumb's.
  const debouncedProblems = debounce(renderProblems, 300);

  // „Claude" în dropdown-ul de terminale, cu floricica din icons/victor-icons.woff.
  // Lista aia acceptă doar un id de icon înregistrat (codicon sau `contributes.icons`),
  // nu un SVG — de-aia floarea e un glif de font, nu un fișier.
  // Shell de login ca să prindă PATH-ul din profil; `exec` ca să nu rămână un zsh
  // părinte degeaba.
  const claudeProfile = vscode.window.registerTerminalProfileProvider('victor-vsc.claude', {
    provideTerminalProfile: () => new vscode.TerminalProfile({
      name: 'Claude',
      shellPath: vscode.env.shell || process.env.SHELL || '/bin/zsh',
      shellArgs: ['-lc', 'exec claude'],
      iconPath: new vscode.ThemeIcon('victor-flower'),
    }),
  });

  // ⌘⌥←/→ trebuie să nu facă nimic. O extensie nu poate șterge un keybinding
  // default, dar cele contribuite de extensii au prioritate mai mare, deci le
  // legăm de o comandă goală care înghite tasta.
  const noop = vscode.commands.registerCommand('victor-vsc.noop', () => {});

  // ⌘⇧Enter în căsuța de commit = „Commit & Push", fără să alegi din dropdown.
  // `git.commit(repo, 'git.push')` e exact ce rulează butonul din dropdown.
  // Keybinding-ul n-ar putea da singur două argumente, de-aia comanda proprie.
  // Repo-ul: cel cu mesaj scris în căsuță; la egalitate, cel selectat în SCM.
  const commitAndPush = vscode.commands.registerCommand('victor-vsc.commitAndPush', async () => {
    const git = vscode.extensions.getExtension('vscode.git')?.exports?.getAPI(1);
    const repos = git?.repositories ?? [];
    const typed = repos.filter(r => r.inputBox.value.trim());
    const repo = typed.length === 1 ? typed[0]
      : (typed.length ? typed : repos).find(r => r.ui.selected) ?? (typed[0] || repos[0]);
    await vscode.commands.executeCommand('git.commit', repo?.rootUri, 'git.push');
  });

  // Butonul de run din colțul din dreapta sus, ca la testele Java. Deleagă la
  // comenzile native de Testing, deci rulează ce furnizează oricine pentru
  // fișierul din față: scenariile noastre de cucumber, testele Playwright ale
  // extensiei oficiale, orice altceva bazat pe Testing API.
  const runFile = vscode.commands.registerCommand('victor-vsc.runFileTests',
    () => vscode.commands.executeCommand('testing.runCurrentFile'));
  const debugFile = vscode.commands.registerCommand('victor-vsc.debugFileTests',
    () => vscode.commands.executeCommand('testing.debugCurrentFile'));

  // Ținta din toolbarul Project-ului IntelliJ („Select Opened File"): sare în
  // Explorer pe fișierul din editor. E o comandă proprie doar ca să aibă
  // iconiță — un `view/title` care referă direct comanda nativă moștenește
  // iconița ei, iar `workbench.files.action.showActiveFileInExplorer` n-are
  // niciuna, deci butonul ar fi apărut doar ca text în meniul „…".
  // Cu focusul în Explorer, editorul activ rămâne cel de dinainte, deci
  // butonul lucrează pe fișierul corect chiar dacă îl apeși din arbore.
  const selectOpened = vscode.commands.registerCommand('victor-vsc.selectOpenedFile',
    () => vscode.commands.executeCommand('workbench.files.action.showActiveFileInExplorer'));

  // ⇧⇧ ca în IntelliJ: Quick Open cu textul selectat deja în căsuță. VS Code
  // știe nativ `shift shift` (două apăsări în 300 ms), dar argumentul unui
  // keybinding e fix, deci selecția trebuie citită de o comandă proprie.
  // Doar primul rând: o selecție pe mai multe rânduri n-are ce căuta acolo.
  // Tasta e legată din keybindings.json — vezi QUICK_OPEN_KEYBINDINGS.
  const quickOpenSelection = vscode.commands.registerCommand('victor-vsc.quickOpenSelection', () => {
    const editor = vscode.window.activeTextEditor;
    const text = editor ? editor.document.getText(editor.selection).split(/\r?\n/)[0].trim() : '';
    return vscode.commands.executeCommand('workbench.action.quickOpen', text || undefined);
  });

  // Butonul de word wrap din colțul tab-ului, mereu acolo: ⌥Z nu-l mai ține
  // nimeni minte. VS Code are și el unul, dar îl arată doar pe fișierele
  // „dominate de linii lungi" (minificate), și doar ca să pornească wrap-ul.
  // Două comenzi proprii, nu una: iconița arată unde te duce (ca la ⇄), iar o
  // extensie nu poate da `toggled` unui buton — starea vine din `editorWordWrap`.
  const wrapOn = vscode.commands.registerCommand('victor-vsc.wordWrapOn',
    () => vscode.commands.executeCommand('editor.action.toggleWordWrap'));
  const wrapOff = vscode.commands.registerCommand('victor-vsc.wordWrapOff',
    () => vscode.commands.executeCommand('editor.action.toggleWordWrap'));

  // „Open in Draw.io App" pe *.drawio.png/svg: macOS alege aplicația doar după
  // ultima extensie, deci un .drawio.png ar merge în Preview. Din Explorer vin
  // (item-ul pe care s-a dat click, toată selecția), din tab doar item-ul.
  const openInDrawio = vscode.commands.registerCommand('victor-vsc.openInDrawioApp', (uri, uris) => {
    const targets = (uris && uris.length ? uris : [uri || vscode.window.activeTextEditor?.document.uri])
      .filter(Boolean);
    for (const target of targets) {
      require('child_process').execFile('open', ['-b', 'com.jgraph.drawio.desktop', target.fsPath], (err) => {
        if (err) vscode.window.showErrorMessage(`Open in Draw.io App: ${err.message}`);
      });
    }
  });

  // „Open with System App" sub „Open With...": fișierul pleacă la `open`, deci
  // în aplicația pe care o alege Finder la dublu-click (.docx → Word). Doar pe
  // fișiere — pe un folder, `open` ar deschide doar Finder-ul.
  const openWithSystemApp = vscode.commands.registerCommand('victor-vsc.openWithSystemApp', (uri, uris) => {
    const targets = (uris && uris.length ? uris : [uri || vscode.window.activeTextEditor?.document.uri])
      .filter(Boolean);
    for (const target of targets) {
      require('child_process').execFile('open', [target.fsPath], (err) => {
        if (err) vscode.window.showErrorMessage(`Open with System App: ${err.message}`);
      });
    }
  });

  context.subscriptions.push(
    tools,
    trail,
    problems,
    claudeProfile,
    noop,
    commitAndPush,
    runFile,
    debugFile,
    selectOpened,
    quickOpenSelection,
    openInDrawio,
    openWithSystemApp,
    wrapOn,
    wrapOff,
    vscode.window.onDidChangeActiveTextEditor(debounced),
    vscode.languages.onDidChangeDiagnostics(debouncedProblems),
  );
  // PlantUML: editorul custom care desenează diagrama.
  puml.register(context);
  // OpenAPI: Swagger UI în același tab, nu în panou lateral.
  openapi.register(context);
  // Butonul din colț: text ⇄ randat, cu modul ținut minte pe fiecare tip de fișier.
  mdWysiwyg.register(context);
  renderToggle.register(context);
  // ⌘F12 / View › Vic Presentation: doar codul și numerele de linie pe ecran.
  presentation.register(context);
  // Notițele sesiunii, oglindite pe telefoanele din sală prin daemonul de training.
  talkNotes.register(context);
  // Ce linii din ce fișier am avut pe ecran, și când — 8 zile, citit cu view-log.py.
  viewLog.register(context, presentation.isPresenting);

  // Walkie Talkie: un listener pe loopback prin care relay-ul livrează dictarea
  // în EXACT terminalul pe care l-a legat. Din afară, o extensie de terminal
  // n-are adresă — relay-ul cădea pe clipboard + ⌘V, iar ⌘V se duce unde e
  // cursorul, deci ateriza în editor sau în alt tab. Vezi relay-terminal.js.
  relayTerminal.activate(context);
  uriHandler.register(context);

  // „Copy GitHub Link" în meniul de click-dreapta din Explorer: linkul către
  // fișier pe branșa curentă, cea din bara de stare — nu pe main.
  githubLink.register(context);

  // Fișierul la care Victor se uită efectiv, raportat către Victor Mac —
  // același protocol ca plugin-ul de IntelliJ, ca sala să vadă la fel din
  // ambele IDE-uri. Vezi open-file-reporter.js.
  openFileReporter.register(context);

  // Săgeata verde de run în dreptul fiecărui Scenario dintr-un .feature —
  // cucumber-js n-are runner în VS Code. Vezi cucumber-runner.js.
  cucumberRunner.register(context);

  // Numărul de LINII schimbate, lângă numărul de fișiere din capul grupurilor
  // din Source Control. Extensia doar publică cifrele; desenatul îl face
  // vscode-patch/workbench.js. Vezi git-lines.js.
  gitLines.register(context);

  quickDefinition.register(context);
  commentClose.register(context);
  // ⌃⌥Tab / ⌃⌥⇧Tab: fereastra VS Code următoare / precedentă, ca ⌘` / ⌘⇧`.
  windowCycle.register(context);
  // 🔎 căsuța din title bar: caută în textul tuturor notițelor deschise (și untitled). Vezi note-search.js.
  noteSearch.register(context);
  // Fereastra fără folder: Explorer-ul listează taburile, cel mai recent modificat sus, cu dată și linii. Vezi open-notes.js.
  openNotes.register(context);
  // …și scrie pe disc lista lor, ca Victor Search să caute în notițe și cu VS Code închis. Vezi notes-manifest.js.
  notesManifest.register(context);
  // Editorul gol: folderul ferestrei + „Open another folder" în locul shortcut-urilor. Vezi watermark.js.
  watermark.register(context);
  // 💸 Chat ⋯ › „Show Sessions & Costs": toate sesiunile Copilot de pe Mac, cu folder, oră, titlu și cost. Vezi copilot-sessions.js.
  copilotSessions.register(context);
  // ⌘+rotița peste Copilot Chat: zoom doar pe textul din chat. Vezi chat-zoom.js.
  chatZoom.register(context);
  // Enter pe un rând `- ` dintr-un fișier text continuă lista; pe un item gol o închide. Vezi dash-list.js.
  dashList.register(context);
  copilotInvoke.register(context);

  // „Update with AI", în stânga butonului albastru de update: pornește update-ul
  // VS Code-ului și lasă un marker după care, la repornire, reaplică singur
  // patch-urile din vscode-patch/. Vezi update-patch.js.
  updatePatch.register(context);

  // Panoul „Test Results" arăta protocolul brut al runner-ului JUnit (`%TESTS`,
  // `%TESTE`, `%RUNTIME…`), dublu-spațiat, peste output-ul real al testelor.
  // Vezi java-test-output.js.
  javaTestOutput.patch();

  render();
  renderProblems();
}

function deactivate() {}

module.exports = { activate, deactivate };
