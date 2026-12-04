// 💸 „Show Sessions & Costs" — în meniul ⋯ al Chat-ului, lângă „Show Loaded Context".
//
// Deschide un tab (webview) cu toate sesiunile Copilot de pe Mac — din chatul VS Code, din CLI,
// din IntelliJ — cu folderul, ora, titlul și cât au costat, plus un rezumat sus (total, zile,
// foldere, modele), ca o retrospectivă scurtă a banilor. Inspirat din dashboard-ul agentsview.
//
// Datele le adună `copilot-sessions.py` (Python, fiindcă are sqlite3 în stdlib; extension host-ul
// n-are un driver SQLite sigur). Acolo scrie și de unde vine fiecare câmp. Desenatul e în
// `media/copilot-sessions/view.js`; agregările pure din el sunt testate în
// `test/copilot-sessions.test.js`.

const vscode = require('vscode');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

let panel = null;

function loadSessions(extensionPath) {
  const script = path.join(extensionPath, 'copilot-sessions.py');
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/python3', [script], { maxBuffer: 64 * 1024 * 1024, timeout: 60000 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message).trim()));
        try { resolve(JSON.parse(stdout)); } catch (e) { reject(e); }
      });
  });
}

// style-src needs 'unsafe-inline': every bar's height / width and every calendar day's colour is
// an inline style. Without it the webview silently drops them all — the first version showed an
// empty spend chart and every folder bar at full width.
function html(webview, extensionUri) {
  const media = vscode.Uri.joinPath(extensionUri, 'media', 'copilot-sessions');
  const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'view.css'));
  const js = webview.asWebviewUri(vscode.Uri.joinPath(media, 'view.js'));
  const nonce = crypto.randomBytes(16).toString('base64');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${css}">
<title>Copilot Sessions</title></head>
<body><div id="app"><p class="loading">Reading Copilot sessions…</p></div>
<script nonce="${nonce}" src="${js}"></script></body></html>`;
}

async function refresh(context) {
  if (!panel) return;
  try {
    const data = await loadSessions(context.extensionPath);
    panel?.webview.postMessage({ type: 'data', data, now: Date.now() });
  } catch (e) {
    panel?.webview.postMessage({ type: 'error', message: String(e.message || e) });
  }
}

function wire(context, p) {
  panel = p;
  panel.webview.options = {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media', 'copilot-sessions')],
  };
  panel.webview.html = html(panel.webview, context.extensionUri);
  panel.webview.onDidReceiveMessage((msg) => {
    if (msg?.type === 'ready' || msg?.type === 'refresh') refresh(context);
  }, null, context.subscriptions);
  panel.onDidDispose(() => { panel = null; }, null, context.subscriptions);
}

function show(context) {
  if (panel) {
    panel.reveal(vscode.ViewColumn.Active);
    refresh(context);
    return;
  }
  wire(context, vscode.window.createWebviewPanel('victor-vsc.copilotSessions', 'Copilot Sessions',
    vscode.ViewColumn.Active, { retainContextWhenHidden: true }));
}

function register(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('victor-vsc.copilotSessions', () => show(context)),
    // The tab survives Reload Window: VS Code hands the old panel back here, we redraw it
    // (the range and sort come back from the webview's own state) and reload the data.
    vscode.window.registerWebviewPanelSerializer('victor-vsc.copilotSessions', {
      async deserializeWebviewPanel(p) { wire(context, p); },
    }));
}

module.exports = { register };
