// Deliver Walkie Talkie dictations into *one specific* integrated terminal.
//
// The relay can point itself at a terminal and type every later dictation into
// it. For Terminal.app it addresses the **tty** and for tmux the **pane**, and
// neither touches the focus. A terminal inside VS Code has neither address, so
// the relay fell back to the only handle left from outside — the application's
// pid — and delivered by putting the text on the clipboard, activating VS Code,
// and pressing ⌘V.
//
// ⌘V goes wherever the caret is. Measured, on a bound IntelliJ, with the same
// mechanism VS Code uses:
//
//   caret in the bound terminal      → landed correctly
//   focus in another app entirely    → landed correctly (the app is activated)
//   caret in the editor              → **pasted into the source file**, + Return
//   caret in a second terminal tab   → landed in the wrong terminal
//
// and the relay reported `delivered` in all four, because `⌘V was sent` is the
// only thing it can observe. On 2026-08-15 that put a dictation into
// OwnerRestController.java, the backend hot-compiled it, and every POST to that
// endpoint started answering 500.
//
// From outside a window you cannot address a pane; from inside, `sendText()` is
// right there. So the relay stops guessing and asks us. This is the same
// argument, and the same shape, as the relay's Chrome extension — except the
// direction is reversed: Chrome *reports* picks to the relay, whereas here the
// relay has to *push*, so this side is the one that listens.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const vscode = require('vscode');

const { openDiff } = require('./diff');
const { openReviewed, markEdited } = require('./review-open');
const rangeFocus = require('./range-focus');
const notesAppend = require('./notes-append');
const noteSearch = require('./note-search');
const commentFocus = require('./comment-focus');

/** Where the relay looks for us. Fixed, and deliberately not under the relay's
 *  `--home`: that flag moves the outbox for testing, and an extension has no
 *  way to learn it was passed. */
const REGISTRY = path.join(os.homedir(), '.walkie-talkie', 'ide');

/** Terminals handed out to the relay, by the id it was given.
 *  A `Terminal` is not serialisable and its `name` is not unique — two panels
 *  are both "zsh" — so identity has to be minted here and kept here. */
const bound = new Map();
let nextId = 1;

let server = null;
let registryFile = null;

/** **The chat, as a target** (2026-11-03, Victor: *"să pot lega chatul copilot din
 *  vsc cum leg orice terminal"*). One object for every binding of it: what a
 *  dictation goes into is "the chat Victor was last in, in this window" —
 *  `workbench.action.chat.open` sends to the chat service's `lastFocusedWidget`
 *  (the side view or a chat editor tab), and an extension has no handle on a
 *  particular chat session to hold instead. */
const CHAT = { chat: true, name: 'Copilot Chat' };

/** Whether the keyboard is in a chat in this window, as `vscode-patch/workbench.js`
 *  reports it by pressing the hidden `chatin` / `chatout` status items on every
 *  focus change across the chat's edge. An extension cannot read the `inChat`
 *  context key itself. `null` = never reported (an unpatched workbench). */
let chatFocused = null;

/** Whether the keyboard is in a terminal of this window, reported the same way
 *  (`termin` / `termout`, 2026-11-19). Walkie asks it before pressing Return
 *  after a prompt pasted at the caret: since VS Code 1.146 Accessibility no
 *  longer names the focused element, which is how it used to tell. `null` =
 *  never reported. */
let terminalFocused = null;

function activate(context) {
  // Port 0: the OS picks a free one and we publish it. A fixed port would have
  // to be negotiated with every other VS Code window on the machine, and each
  // window runs its own extension host.
  server = http.createServer(handle);
  server.on('error', (e) => console.error('[walkie-talkie] listener failed:', e.message));

  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    // A shared secret, unlike the Chrome side which has none. What that endpoint
    // hands over is a CSS selector; what this one does is **type a line into a
    // shell and press Return**, so "any local process may call it" is a
    // different proposition. The file is 0600 in the user's home.
    const token = crypto.randomBytes(16).toString('hex');
    global.__wisprRelayToken = token;

    try {
      fs.mkdirSync(REGISTRY, { recursive: true });
      registryFile = path.join(REGISTRY, `vscode-${process.pid}.json`);
      fs.writeFileSync(registryFile, JSON.stringify({
        app: 'vscode',
        port,
        token,
        // The extension host, **not** the app the relay sees in front. The relay
        // matches by walking up from here: this process is a descendant of the
        // Code process whose pid it holds. Publishing the app's own pid is not
        // possible from in here, and guessing it is worse than saying what we
        // know and letting the other side climb.
        pid: process.pid,
        ppid: process.ppid,
      }), { mode: 0o600 });
    } catch (e) {
      console.error('[walkie-talkie] could not publish registry entry:', e.message);
    }
  });

  // A terminal the relay is pointed at can be closed while it is pointed at it.
  // Dropping it here is what turns the next delivery into an honest 404 instead
  // of a silent no-op.
  // The two halves of the focus report above. Hidden by `workbench.css`; they
  // exist only to be pressed.
  for (const [id, value] of [['chatin', true], ['chatout', false]]) {
    const item = vscode.window.createStatusBarItem(id, vscode.StatusBarAlignment.Right, -2000007);
    item.name = item.text = id;
    item.command = `victor-vsc.relayChat${value ? 'In' : 'Out'}`;
    item.show();
    context.subscriptions.push(item,
      vscode.commands.registerCommand(item.command, () => { chatFocused = value; }));
  }
  for (const [id, value] of [['termin', true], ['termout', false]]) {
    const item = vscode.window.createStatusBarItem(id, vscode.StatusBarAlignment.Right, -2000008);
    item.name = item.text = id;
    item.command = `victor-vsc.relayTerminal${value ? 'In' : 'Out'}`;
    item.show();
    context.subscriptions.push(item,
      vscode.commands.registerCommand(item.command, () => { terminalFocused = value; }));
  }

  context.subscriptions.push(
    vscode.window.onDidCloseTerminal((t) => {
      for (const [id, term] of bound) if (term === t) bound.delete(id);
    }),
    { dispose: deactivate },
  );
}

function deactivate() {
  if (server) { try { server.close(); } catch (_) {} server = null; }
  if (registryFile) { try { fs.unlinkSync(registryFile); } catch (_) {} registryFile = null; }
}

/** Where that terminal's shell is, as the editor knows it.
 *
 *  `shellIntegration` and not a pid walk: the pid is already in the bind reply
 *  and the relay derives a folder from it itself, so this is the *second*
 *  answer — the one that survives a shell whose pid we never got. It is
 *  undefined until VS Code's shell integration has actually attached, which is
 *  a beat after the panel opens and never at all for a shell that refuses the
 *  injection, hence the nulls. */
function cwdOf(term) {
  try { return term.shellIntegration?.cwd?.fsPath || null; } catch (_) { return null; }
}

function send(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

/** What `/command` will run. */
const COMMANDS = new Set([
  'workbench.action.exitZenMode',
  'workbench.action.toggleZenMode',
  'victor-vsc.togglePresentation',
  // Raise this window. Human Review's VSC badge asks the window that has the reviewed
  // checkout to come forward: `open -a "Visual Studio Code" <folder>` reuses a window
  // only when its folder is exactly that path, so a window opened on ~/workspace or on a
  // multi-root workspace holding the checkout got a duplicate beside it instead.
  'workbench.action.focusWindow',
  // The status-bar „human-review" click: serves this window's review when nothing does,
  // then opens the page — so it can be exercised without anybody's mouse.
  'victor-vsc.humanReviewStatus',
  // Ctrl+Space (Copilot ghost text on request) at the cursor of this window — so an agent
  // can check it reaches Copilot's completions provider without taking the keyboard.
  'victor-vsc.copilotInvoke',
]);

/** What `/command` will run on a folder or file, named by `&uri=` — never without one.
 * Kept apart from COMMANDS so a URI-taking command cannot be called bare (it would act on
 * whatever happens to be selected), and so the URI is checked before anything runs: a
 * `file:` URI inside one of this window's workspace folders, nothing else. */
// Commands that take one free-text argument (`&arg=…`): an agent bringing a note to
// the front by what it says, e.g. `victor-vsc.revealNote&arg=DORA adoption`.
const TEXT_COMMANDS = new Set(['victor-vsc.revealNote', 'victor-vsc.searchNotes']);

const URI_COMMANDS = new Set([
  // Human Review's Structure tab: a click on a package or a Maven module box shows that
  // folder selected in this window's Explorer.
  'revealInExplorer',
]);

function handle(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.headers['x-relay-token'] !== global.__wisprRelayToken) {
    return send(res, 403, { ok: false, error: 'bad token' });
  }

  // Which window is in front. With two VS Code windows open there are two
  // extension hosts, two listeners and two registry files, and the only one
  // that can be what Victor was looking at when he pressed ⌘⌃D is the focused
  // one. The relay pings every candidate and takes the one that says yes.
  if (req.method === 'GET' && url.pathname === '/ping') {
    return send(res, 200, {
      ok: true,
      app: 'vscode',
      focused: vscode.window.state.focused,
      folder: (vscode.workspace.workspaceFolders || [])[0]?.name || null,
      // **Which paths this window owns.** `folder` above is a *name*, and a name is
      // not an address: `~/workspace/petclinic` and `~/workspace/petclinic-pr/…`
      // opened as `petclinic` are two different trees answering to overlapping
      // labels, and a caller that picks a window by name can hand a file to a
      // window from another checkout — where the same relative path exists with
      // different content, so the mistake is invisible. Callers route on these.
      //
      // Every folder, not just the first: a multi-root window owns all of them,
      // and the review's repo is not always root 0.
      //
      // Both the literal path and its realpath, because a checkout reached through
      // a symlink is the same tree under two names, and the caller only has the one
      // its own `git rev-parse` produced.
      folders: (vscode.workspace.workspaceFolders || []).map((f) => {
        const p = f.uri.fsPath;
        let real = p;
        try { real = fs.realpathSync(p); } catch (_) { /* folder went away under us */ }
        return { name: f.name, path: p, realPath: real };
      }),
      // What this window is showing. Nothing routes on it — it is here so that
      // "did the click land in the right window" is answerable from a script
      // instead of from a screenshot, which is how this feature gets tested at all.
      activeFile: vscode.window.activeTextEditor?.document.uri.fsPath || null,
      // Whether the keyboard is in a chat, as workbench.js last reported it
      // (null: never — the patch is missing or has not run in this window).
      chatFocused,
      // Whether the keyboard is in a terminal, reported the same way.
      terminalFocused,
    });
  }

  // Point me at the terminal that is active **right now** — the one he is
  // looking at as he presses the key.
  if (req.method === 'POST' && url.pathname === '/bind') {
    // **The chat, when that is where the keyboard is.** ⌘⌃B pressed while typing
    // to Copilot binds the chat, not the terminal behind it. `kind: 'chat'` tells
    // the relay there is no shell to guard: a chat cannot run the sentence.
    // `?target=chat` binds the chat whatever holds the keyboard — how a script
    // exercises this without anybody's mouse.
    if (chatFocused === true || url.searchParams.get('target') === 'chat') {
      const id = nextId++;
      bound.set(id, CHAT);
      const cwd = (vscode.workspace.workspaceFolders || [])[0]?.uri.fsPath || null;
      return send(res, 200, { ok: true, id, kind: 'chat', name: CHAT.name, shellPID: null, cwd });
    }
    // **`activeTerminal`, and the newest terminal behind it.** That property is
    // only set once a terminal has actually held focus in this window, and it
    // is empty in the case the feature exists for: Victor clicks `+`, gets a
    // fresh shell, and presses ⌘⌃D looking straight at it — measured null here,
    // in a window whose terminal panel was open with a live zsh in it. The relay
    // then has no handle to take, falls back to pasting at whatever holds the
    // caret, and the dictation lands in the editor. The last terminal in
    // `terminals` is the one most recently created, which is exactly the one `+`
    // just made; IntelliJ's side of this bridge has always had the same fallback.
    const term = vscode.window.activeTerminal
      || vscode.window.terminals[vscode.window.terminals.length - 1];
    if (!term) return send(res, 409, { ok: false, error: 'no terminal open in this window' });
    const id = nextId++;
    bound.set(id, term);
    // `processId` is the **shell's** pid, and it is the whole reason the shell
    // guard can exist for these targets at all. From it the relay resolves a
    // tty and asks the same question it asks of a Terminal.app tab: is a shell
    // sitting at a prompt? A dictation typed at a prompt is not a prompt, it is
    // a command — "șterge tot ce e în folderul de build" said out loud is a
    // real rm. Until now IDE targets were the one place that could not be
    // checked, and `guarded: false` was the honest admission of it.
    term.processId.then(
      (pid) => send(res, 200, { ok: true, id, name: term.name, shellPID: pid || null, cwd: cwdOf(term) }),
      () => send(res, 200, { ok: true, id, name: term.name, shellPID: null, cwd: cwdOf(term) }),
    );
    return;
  }

  // Where a bound terminal is **now**, and whether it is still open.
  //
  // The relay has always asked for this — `IDEBridge.currentDirectory` and
  // `IDEBridge.alive` both `GET /state?id=` — and only the IntelliJ plugin ever
  // answered. This side 404'd on the route like any unknown path, so for VS Code
  // targets the chip beside the cursor kept naming the folder it was bound in an
  // hour ago, and a panel closed under the binding was never noticed. Both
  // answers are one line each; the reason it was missing is that nothing in a
  // session says a route was never implemented, only that the caller got nothing.
  //
  // 404 for a terminal that is gone, matching the IntelliJ side: the relay reads
  // any non-2xx as *silence* rather than as "closed", which is what keeps an
  // extension host in the middle of a reload from costing Victor his binding.
  if (req.method === 'GET' && url.pathname === '/state') {
    const term = bound.get(Number(url.searchParams.get('id')));
    if (term === CHAT) {
      // The chat lives as long as the window: this listener answering is the proof.
      const cwd = (vscode.workspace.workspaceFolders || [])[0]?.uri.fsPath || null;
      return send(res, 200, { ok: true, kind: 'chat', name: CHAT.name, cwd });
    }
    if (!term || term.exitStatus !== undefined) {
      return send(res, 404, { ok: false, error: 'that terminal is gone' });
    }
    return send(res, 200, { ok: true, name: term.name, cwd: cwdOf(term) });
  }

  // What this window's editor is showing, for a caller checking that an open landed —
  // read-only, nothing here can change anything. The file, the selection, the range still
  // highlighted with the rest faded (range-focus.js, null once cleared), and what the last
  // comment-thread focus did (comment-focus.js). Whether the thread widget *holds* DOM focus
  // is not readable from an extension (`commentFocused` is a context key, and context-key
  // values are not exposed), so `lastComment` reports the observable proxy: the reveal ran
  // on the thread on that line, which is what moves the focus there.
  if (req.method === 'GET' && url.pathname === '/editor-state') {
    const ed = vscode.window.activeTextEditor;
    const sel = ed && ed.selection;
    return send(res, 200, {
      ok: true,
      folder: (vscode.workspace.workspaceFolders || [])[0]?.name || null,
      focused: vscode.window.state.focused,
      activeFile: ed ? ed.document.uri.fsPath : null,
      selection: sel ? { start: { line: sel.start.line + 1, character: sel.start.character },
        end: { line: sel.end.line + 1, character: sel.end.character } } : null,
      lastComment: commentFocus.lastResult(),
      rangeFocus: rangeFocus.active(),
    });
  }

  // Reload this window. Installing a new build of this very extension does
  // nothing until the extension host restarts, and the only way to ask for that
  // used to be Victor pressing ⌘⇧P himself — so every change ended with a "give
  // it a Reload Window" that he had to act on. The listener is already here and
  // already authenticated; the command is one line.
  //
  // The response is written **before** the command runs: `reloadWindow` tears
  // down this extension host, and a reply written after it is a reply written by
  // a process that is already gone. The caller gets `ok` meaning *accepted*, not
  // *finished* — there is nothing left alive here to report *finished*.
  if (req.method === 'POST' && url.pathname === '/reload') {
    send(res, 200, { ok: true, folder: (vscode.workspace.workspaceFolders || [])[0]?.name || null });
    setTimeout(() => vscode.commands.executeCommand('workbench.action.reloadWindow'), 100);
    return;
  }

  // Re-run `vscode-patch/apply.sh` from **inside** VS Code (2026-10-28). An
  // agent's shell is refused writes into the app bundle by macOS App
  // Management (`touch` there answers *Operation not permitted*, sandbox or
  // not), while this extension host — VS Code's own child — may, which is why
  // `update-patch.js` runs the script from here after an update. Same script,
  // same repo, nothing taken from the request. A change to `workbench.js` /
  // `workbench.css` then takes a `/reload`; a bundle constant still a ⌘Q.
  if (req.method === 'POST' && url.pathname === '/apply-patch') {
    const { repoDir, run } = require('./update-patch');
    const repo = repoDir();
    if (!repo) return send(res, 404, { ok: false, error: 'no vscode-patch/apply.sh found' });
    run('/bin/bash', [path.join(repo, 'vscode-patch', 'apply.sh')], { cwd: repo })
      .then(({ code, out }) => send(res, code === 0 ? 200 : 500, { ok: code === 0, code, out }));
    return;
  }

  // Run one of a few layout commands in **this** window. Zen Mode is kept per
  // window, so a window left in it (no tabs, no activity bar) can only be fixed
  // from inside that window — and Victor is usually not sitting in front of it.
  // An allowlist, not any command id: the token gates the caller, the list
  // gates what a caller can do.
  if (req.method === 'POST' && url.pathname === '/command') {
    const id = url.searchParams.get('id');
    const args = [];
    if (URI_COMMANDS.has(id)) {
      let uri;
      try { uri = vscode.Uri.parse(url.searchParams.get('uri') || '', true); } catch (_) { uri = null; }
      if (!uri || uri.scheme !== 'file' || !vscode.workspace.getWorkspaceFolder(uri)) {
        return send(res, 400, { ok: false, error: `${id} needs a file: uri inside this window's folders` });
      }
      args.push(uri);
    } else if (TEXT_COMMANDS.has(id)) {
      args.push(url.searchParams.get('arg') || '');
    } else if (!COMMANDS.has(id)) {
      return send(res, 400, { ok: false, error: `not allowed: ${id}` });
    }
    vscode.commands.executeCommand(id, ...args).then(
      () => send(res, 200, { ok: true, folder: (vscode.workspace.workspaceFolders || [])[0]?.name || null }),
      (err) => send(res, 500, { ok: false, error: err.message }));
    return;
  }

  // Show a URL in **this** window's embedded browser, beside the code.
  //
  // A skill that builds an HTML report ends by handing it over, and `open` hands
  // it to Chrome — another app, on whatever desktop Chrome happens to live on,
  // while the terminal that built it is right here. From a terminal you cannot
  // aim at a VS Code window: there is no window handle in the environment, so
  // "the one I ran it from" is unobservable from outside. From in here it is not
  // a guess at all — the caller picked the window by workspace folder, the same
  // way `reload-window.py` does.
  //
  // **The Simple Browser, and not `env.openExternal`.** 1.134 ships a native
  // Browser View, and `workbench.browser.openLocalhostLinks` (on by default in
  // this extension) sends every localhost link *clicked in the workbench* into
  // it — so reaching it from here looked like one line. Measured: it opens
  // Chrome. That opener is a workbench contribution consulted on the workbench's
  // own open path, and an extension's `openExternal` goes straight to the main
  // process past it. The native view is only reachable over a proposed API
  // (`$openBrowserTab`), which an installed extension cannot use.
  //
  // So: auto-open lands in the Simple Browser, ⌘-clicking the same URL in the
  // terminal lands in the Browser View. Two different embedded browsers for the
  // same page, and both beat the page opening in another application.
  //
  // **http(s) only.** The Simple Browser is a webview whose iframe is bound by
  // `frame-src *`, and a CSP wildcard does not cover non-network schemes: a
  // `file://` URL renders as a blank panel with no error anywhere. The caller
  // serves the directory and passes the localhost URL.
  if (req.method === 'POST' && url.pathname === '/open-url') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100_000) req.destroy(); });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch (_) {
        return send(res, 400, { ok: false, error: 'expected JSON' });
      }
      const target = String(parsed.url || '');
      if (!/^https?:\/\//i.test(target)) {
        return send(res, 400, { ok: false, error: 'http(s) only — an embedded browser cannot load file:// URLs; serve the folder' });
      }
      const folder = (vscode.workspace.workspaceFolders || [])[0]?.name || null;
      const show = (u) => vscode.commands.executeCommand(
        'simpleBrowser.api.open', vscode.Uri.parse(u), {
          viewColumn: parsed.beside === false ? vscode.ViewColumn.Active : vscode.ViewColumn.Beside,
          // The caller is a script running in a terminal in this window, and
          // stealing the caret from it would land the next thing Victor types in
          // a browser's URL bar.
          preserveFocus: parsed.preserveFocus !== false,
        });
      try {
        // Re-opening the URL the panel is already on **does** reload it — measured
        // with a hit counter on the server, three opens, three GETs. It looked like
        // a no-op for an afternoon, and that was the test server's fault: a plain
        // `http.server` answers with `Last-Modified` and no `Cache-Control`, so
        // Electron served the page out of its own cache and the socket stayed
        // quiet. The caller sends `Cache-Control: no-store`, which is what makes
        // "rebuild the report, show it again" actually show the new build.
        await show(target);
        send(res, 200, { ok: true, url: target, folder, view: 'simple-browser' });
      } catch (e) {
        send(res, 500, { ok: false, error: e.message, folder });
      }
    });
    return;
  }

  // Open a file at a line, in this window. The companion of /open-url: a report
  // shown in the embedded browser is full of `path:line` references, and a
  // reviewer reading it wants to land in the class.
  //
  // The page cannot do it itself. Those references are `vscode://file/…` links,
  // and the Simple Browser's iframe is sandboxed without `allow-top-navigation`
  // under a `frame-src *` CSP — a webview cannot hand a custom scheme to the OS,
  // so the click does nothing whatever the anchor says. What the page *can* do is
  // fetch its own origin, so the server it was loaded from calls this.
  //
  // Not `open vscode://file/…` from a shell either: macOS routes that to the
  // last-active window, which is not necessarily the one holding the report. Here
  // the window is the one the caller picked.
  if (req.method === 'POST' && url.pathname === '/open-file') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100_000) req.destroy(); });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch (_) {
        return send(res, 400, { ok: false, error: 'expected JSON' });
      }
      const file = String(parsed.path || '');
      if (!file.startsWith('/')) return send(res, 400, { ok: false, error: 'absolute path required' });
      const line = Math.max(1, Number(parsed.line) || 1) - 1;
      try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
        const at = new vscode.Range(line, 0, line, 0);
        const editor = await vscode.window.showTextDocument(doc, {
          selection: at,
          // The reader clicked a reference *because* they want to be in the file:
          // unlike /open-url, taking the caret here is the point.
          preserveFocus: false,
          viewColumn: vscode.ViewColumn.One,
        });
        // A caller that found the file edited since the commit it is quoting says so, and
        // the reader sees it on the line they land on rather than in a toast elsewhere.
        if (parsed.warn) markEdited(editor, line, String(parsed.warn));
        // `endLine`: the reference names a range (`File.java:49-51`) — select it, highlight
        // it and fade the rest until the reader moves (range-focus.js). Without one this
        // only clears an earlier focus, and the open is the caret on `line` it always was.
        const ranged = rangeFocus.focus(editor, line + 1, parsed.endLine);
        // `showTextDocument` focuses the editor *within* this window; it does not
        // raise the window. Measured: with the caller in Terminal and this window
        // behind it, the file opened correctly and the frontmost app never changed
        // — so the click "did nothing" as far as the reader could see, and the file
        // was waiting in a window they would find minutes later by accident.
        //
        // `workbench.action.focusWindow` is the native raise — it is what VS Code's
        // own URL handler runs after it handles a `vscode://` link (`URLService#
        // handleURL` → `nativeHostService.focusWindow({mode:2})`), so this is the
        // same door the OS route uses, opened deliberately at a window we chose
        // instead of one the OS guessed.
        //
        // Opt-out, because a caller that is only staging a file for later (or a
        // test asserting where a click landed) should not have the screen yanked.
        if (parsed.focus !== false) {
          try { await vscode.commands.executeCommand('workbench.action.focusWindow'); } catch (_) {
            // Older builds may not have it; the file is already open, which is the
            // part that matters. Never fail the request over the raise.
          }
        }
        // `comment`: the reference is a Human Review card posted to the PR, so the thread
        // GitHub put on it is brought up too — expanded and focused, ready for Reply or
        // Resolve Conversation (comment-focus.js). After the raise, so the focus lands in a
        // window that is in front. No thread (no active PR here, threads still loading past
        // the retry) leaves the range exactly as above, and the reply says which.
        let comment;
        if (parsed.comment === true) {
          const at = Number(parsed.commentLine);
          const commentLine = Number.isInteger(at) && at >= 1 ? at : line + 1;
          comment = (await commentFocus.focusThread(editor, line + 1, commentLine,
            { hold: rangeFocus.hold })).comment;
        }
        send(res, 200, { ok: true, path: doc.uri.fsPath, line: line + 1,
          ...(ranged ? { endLine: Number(parsed.endLine) } : {}),
          ...(comment ? { comment } : {}) });
      } catch (e) {
        send(res, 404, { ok: false, error: e.message, path: file });
      }
    });
    return;
  }

  // Open a file as a diff in this window: a committed revision on the left, the working
  // tree on the right. The companion of /open-file, and the hand-off target of the URI
  // handler — VS Code delivers `vscode://victorrentea.victor-vsc/diff?…` to whichever
  // extension host it likes, which is not necessarily the one whose workspace holds the
  // path, so that host resolves the owner from the registry and posts here.
  if (req.method === 'POST' && url.pathname === '/open-diff') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100_000) req.destroy(); });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch (_) {
        return send(res, 400, { ok: false, error: 'expected JSON' });
      }
      const result = await openDiff({
        file: String(parsed.file || parsed.path || ''),
        base: String(parsed.base || ''),
        // Carried through rather than dropped here: the caller is the only side that
        // knows which line of the file the reader clicked on, and losing it here is
        // indistinguishable — from over there — from a diff that opened at the top
        // because nothing better was known.
        line: Number(parsed.line) || 0,
        focus: parsed.focus !== false,
      });
      // 200 with `ok:false` and a sentence, not a bare status: every refusal here is a
      // thing the reader should be told ("unchanged since cb0988f5"), and the caller
      // relays it verbatim rather than inventing its own.
      send(res, result.ok ? 200 : 409, result);
    });
    return;
  }

  // Open a Human Review reference in the window holding the reviewed version of the file
  // (review-open.js). Any window can be asked: it finds the right one itself. A refusal is
  // 409 with the sentence and the agent prompt, which the guide shows as they are.
  if (req.method === 'POST' && url.pathname === '/review-open') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100_000) req.destroy(); });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch (_) {
        return send(res, 400, { ok: false, error: 'expected JSON' });
      }
      const result = await openReviewed({
        file: String(parsed.file || ''), line: parsed.line, endLine: parsed.endLine,
        comment: parsed.comment === true, commentLine: parsed.commentLine,
        sha: String(parsed.sha || ''),
        root: String(parsed.root || ''), branch: String(parsed.branch || ''),
      });
      send(res, result.ok ? 200 : result.error === 'bad-request' ? 400 : 409, result);
    });
    return;
  }

  // A `- 🤖` / `- 📋` line from Victor Mac for the session notes, inserted into the open
  // document and saved, instead of appended on disk under an editor with unsaved words
  // (notes-append.js). 404 = the file is not open in this window: try the next one.
  if (req.method === 'POST' && (url.pathname === '/notes-append' || url.pathname === '/notes-unappend')) {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1_000_000) req.destroy(); });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch (_) {
        return send(res, 400, { ok: false, error: 'expected JSON' });
      }
      try {
        const run = url.pathname === '/notes-append' ? notesAppend.append : notesAppend.unappend;
        const { code, body: out } = await run(vscode, parsed);
        send(res, code, out);
      } catch (e) {
        send(res, 500, { ok: false, error: e.message });
      }
    });
    return;
  }

  // 🔎 Victor Search (Victor Mac, ⌘Space) asks every window for the note lines matching the
  // words typed; only the folder-less notes window answers with rows (note-search.js).
  if (req.method === 'GET' && url.pathname === '/note-search') {
    const k = Math.max(1, Math.min(200, parseInt(url.searchParams.get('k') || '50', 10) || 50));
    noteSearch.rows(url.searchParams.get('q') || '', k).then(
      (out) => send(res, 200, out),
      (e) => send(res, 500, { ok: false, error: e.message }));
    return;
  }

  // …and comes back to the same window with the picked row: that tab to the front, the caret
  // on that line, the window raised. Body: { uri, line } (line 0-based, as `/note-search` gave it).
  if (req.method === 'POST' && url.pathname === '/note-reveal') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100_000) req.destroy(); });
    req.on('end', async () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch (_) {
        return send(res, 400, { ok: false, error: 'expected JSON' });
      }
      try {
        const { code, body: out } = await noteSearch.revealAt(parsed.uri, parsed.line);
        send(res, code, out);
      } catch (e) {
        send(res, 500, { ok: false, error: e.message });
      }
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/unbind') {
    const id = Number(url.searchParams.get('id'));
    bound.delete(id);
    return send(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url.pathname === '/send') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1_000_000) req.destroy(); });
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch (_) {
        return send(res, 400, { ok: false, error: 'expected JSON' });
      }
      const term = bound.get(Number(parsed.id));
      if (!term) return send(res, 404, { ok: false, error: 'that terminal is gone' });
      const line = String(parsed.line || '');
      if (!line) return send(res, 400, { ok: false, error: 'empty line' });

      // **Into the chat, without the window in front.** `chat.open` with a query
      // reveals the chat Victor was last in, sets its input and accepts it — the
      // same path as Enter, so a busy agent queues it as it would his own typing.
      // `isPartialQuery` is `submit: false`: the words wait in the box. The
      // window is never raised; inside it, the keyboard moves to the chat input.
      if (term === CHAT) {
        vscode.commands.executeCommand('workbench.action.chat.open',
          { query: line, isPartialQuery: parsed.submit === false }).then(
          () => send(res, 200, { ok: true, name: CHAT.name }),
          (e) => send(res, 500, { ok: false, error: `chat did not take it: ${e.message}` }));
        return;
      }

      // **`sendText` and not the clipboard.** It writes straight to that
      // terminal's pty: no window is activated, no focus moves, the caret stays
      // exactly where Victor left it, and the clipboard he was carrying is his
      // own.
      //
      // **The Return is written by hand, as `\r`, and `shouldExecute` is not
      // used.** That flag appends `\n` on macOS — and in a TUI in raw mode `\n`
      // is not Enter, it is *insert a newline*, which is the very convention
      // Claude Code uses for a multi-line prompt. So the dictation landed in the
      // prompt and sat there until Victor pressed Return himself. The tty paths
      // never had this: tmux's `send-keys Enter` and Terminal.app's `do script`
      // both press a real Return, which is `\r`.
      //
      // **Sent as a second write, a beat later**, for the other half of the same
      // problem: a TUI that reads `text\r` in one chunk treats it as a paste and
      // keeps the Return as text. A separate write is a keypress — which is
      // exactly why the tmux path has always been two calls.
      term.sendText(line, false);
      // **`submit: false` leaves the Return to Victor** (2026-09-28): the
      // relay's bound delivery types the words and stops; he sends them when
      // he is done. Absent (an older relay), the Return is pressed as before.
      //
      // **0.7 s, then once more at 1.5 s** (2026-09-28): Claude Code 2.1.283
      // folds a key that lands within ~150 ms of a large chunk into the paste,
      // and a Return inside a paste is a newline — at 120 ms the sentence sat
      // unsent under a blank line (Victor's screenshot, Terminal.app, where
      // even 0.5 s was folded once). The extension cannot read the terminal
      // back, so the second Return is blind: if the first one worked it lands
      // on an empty prompt, which in Claude Code is nothing.
      if (parsed.submit !== false) {
        for (const ms of [700, 1500]) {
          setTimeout(() => {
            try { term.sendText('\r', false); } catch (_) { /* the tab went away mid-flight */ }
          }, ms);
        }
      }
      send(res, 200, { ok: true, name: term.name });
    });
    return;
  }

  send(res, 404, { ok: false });
}

module.exports = { activate, deactivate };
