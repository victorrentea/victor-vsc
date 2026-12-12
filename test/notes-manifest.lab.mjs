// Banc de probă în VS Code real pentru notes-manifest.js: fereastra de notițe își scrie manifestul,
// VS Code se ÎNCHIDE, iar ce a rămas pe disc ajunge pentru o căutare — apoi repornit, taburile
// (și cel untitled) revin și `/note-reveal` îl găsește. Instanță izolată, condusă de Playwright.
//
//   LAB=/tmp/vsc-lab; CODE="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
//   mkdir -p $LAB/portable; VSCODE_PORTABLE=$LAB/portable "$CODE" --user-data-dir $LAB/ud --extensions-dir $LAB/ed \
//       --install-extension victor-vsc-<v>.vsix --force
//   node test/notes-manifest.lab.mjs $LAB          # iese cu 1 dacă un pas pică
//
// Măsoară și cât întârzie backup-ul hot exit după ultima tastă (de aici vine `text` din manifest).
import { _electron as electron } from '../md-wysiwyg/node_modules/playwright/index.mjs';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const lab = process.argv[2];
if (!lab) throw new Error('usage: node test/notes-manifest.lab.mjs <lab dir>');
const dir = join(lab, 'notes-manifest');
const portable = join(lab, 'portable');
mkdirSync(join(dir, '###sesiuni', '2026-12-12'), { recursive: true });
mkdirSync(portable, { recursive: true });
rmSync(join(portable, 'user-data', 'Backups'), { recursive: true, force: true });
const session = join(dir, '###sesiuni', '2026-12-12', 'notes.txt');
writeFileSync(session, 'agenda\n- intro\n- kafka streams la client');
const manifest = join(dir, 'manifest.json');
rmSync(manifest, { force: true });
const registry = join(homedir(), '.walkie-talkie', 'ide');

let failed = false;
const check = (title, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${title}${ok ? '' : `\n   ${detail}`}`);
  if (!ok) failed = true;
};
const read = () => JSON.parse(readFileSync(manifest, 'utf8'));
/** What a search from disk would read for that tab: the inline text, else the backup without its header row, else the file. */
const textOf = (tab) => {
  if (typeof tab.text === 'string') return tab.text;
  if (tab.backup) { const raw = readFileSync(tab.backup, 'utf8'); return raw.slice(raw.indexOf('\n') + 1); }
  return readFileSync(tab.path, 'utf8');
};

async function launch(args) {
  const before = new Set(readdirSync(registry));
  const app = await electron.launch({
    executablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
    args: [`--user-data-dir=${join(lab, 'ud')}`, `--extensions-dir=${join(lab, 'ed')}`, '--disable-workspace-trust',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
      '--skip-welcome', '--skip-release-notes', '--disable-updates', ...args],
    env: { ...process.env, VSCODE_PORTABLE: portable, VICTOR_NOTES_MANIFEST: manifest },
    timeout: 60000,
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.monaco-workbench', { timeout: 60000 });
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await win.waitForTimeout(6000);
  let port, token;
  for (const f of readdirSync(registry).filter((f) => f.startsWith('vscode-') && !before.has(f))) {
    const entry = JSON.parse(readFileSync(join(registry, f), 'utf8'));
    try {
      const ping = await (await fetch(`http://127.0.0.1:${entry.port}/ping`, { headers: { 'x-relay-token': entry.token } })).json();
      if (ping.folder === null) ({ port, token } = entry);
    } catch (_) { /* gone */ }
  }
  if (!port) throw new Error('no notes window listener');
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { 'x-relay-token': token, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };
  return { app, win, call };
}

// 1. Notes window: a saved session note + an unsaved untitled tab. The manifest follows.
let { app, win, call } = await launch(['-n', session]);
let afterQuit;
try {
  await win.keyboard.press('Meta+n');
  await win.waitForTimeout(1200);
  for (const line of ['=== idei pentru workshop', 'adopția AI în echipe', 'kafka: dead letter topic']) {
    // Escape first: with a suggestion list still open, Enter accepts a suggestion instead of breaking the
    // line (seen once: the next line began with a stray "In").
    await win.keyboard.insertText(line); await win.waitForTimeout(150); await win.keyboard.press('Escape');
    await win.keyboard.press('Enter'); await win.waitForTimeout(150);
  }
  // How long until VS Code writes the hot-exit backup of what was just typed?
  const typedAt = Date.now();
  const backups = join(portable, 'user-data', 'Backups');
  const untitledBackup = () => {
    for (const w of existsSync(backups) ? readdirSync(backups) : []) {
      const d = join(backups, w, 'untitled');
      for (const f of existsSync(d) ? readdirSync(d) : []) {
        if (readFileSync(join(d, f), 'utf8').includes('dead letter topic')) return join(d, f);
      }
    }
    return null;
  };
  let delay = null;
  for (let i = 0; i < 100 && delay === null; i++) { if (untitledBackup()) delay = Date.now() - typedAt; else await win.waitForTimeout(100); }
  console.log(`ℹ️  hot-exit backup written ${delay === null ? 'NOT within 10 s' : `${delay} ms`} after the last key`);
  check('the backup of the untitled tab appears within a few seconds', delay !== null && delay < 5000, String(delay));

  await win.waitForTimeout(4000); // past the manifest's 2.5 s debounce
  let m = read();
  const u = m.tabs.find((t) => t.uri === 'untitled:Untitled-1'), s = m.tabs.find((t) => t.kind === 'saved');
  check('manifest lists both tabs', m.tabs.length === 2 && !!u && !!s, JSON.stringify(m));
  check('untitled tab: labelled by its first line, text reachable', u.label === '=== idei pentru workshop' && u.kind === 'untitled'
    && u.dirty === true && textOf(u).includes('kafka: dead letter topic'), JSON.stringify(u));
  // Exactly what was typed, line for line: nothing of the backup's header row, nothing the editor added.
  check('untitled tab: the text is exactly the lines typed', textOf(u) === '=== idei pentru workshop\nadopția AI în echipe\nkafka: dead letter topic\n',
    JSON.stringify(textOf(u)));
  check('saved session note: its path, session, clean', s.path === session && s.session === true && s.dirty === false && !s.backup && !s.text,
    JSON.stringify(s));

  // The last words before ⌘Q: typed, and the app closed at once — before the backup's ~1 s delay.
  await win.keyboard.insertText('ultimul rând înainte de quit');
  await win.waitForTimeout(150);
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await app.close();
}

// 2. VS Code is closed. What is on disk must be enough to search.
try {
  const m = read();
  afterQuit = m;
  const u = m.tabs.find((t) => t.uri === 'untitled:Untitled-1');
  check('after quit: the manifest still lists the untitled tab', !!u, JSON.stringify(m));
  check('after quit: every backup the manifest points at exists', m.tabs.every((t) => !t.backup || existsSync(t.backup)),
    JSON.stringify(m.tabs.map((t) => t.backup)));
  check('after quit: the words typed just before quitting are found', textOf(u).includes('ultimul rând înainte de quit'),
    JSON.stringify({ viaText: typeof u.text === 'string', text: textOf(u) }));
  console.log(`ℹ️  last words reached the disk through ${typeof u.text === 'string' ? 'the manifest\'s inline text' : 'the hot-exit backup'}`);
} catch (e) { console.error(e); failed = true; }

// 3. Started again (hot exit restores the window and its untitled tab): the reveal lands.
({ app, win, call } = await launch([]));
try {
  const u = afterQuit.tabs.find((t) => t.uri === 'untitled:Untitled-1');
  const r = await call('POST', '/note-reveal', { uri: u.uri, line: 2 });
  await win.waitForTimeout(1500); // past the two re-checks of the caret (250 ms, 900 ms)
  const st = await call('GET', '/editor-state');
  check('restarted: the untitled tab is back and takes the reveal', r.status === 200 && /Untitled-1$/.test(st.activeFile || '')
    && st.selection.start.line === 3 && st.selection.end.line === 3 && st.selection.start.character === 0, JSON.stringify([r, st]));
  const found = await call('GET', '/note-search?q=ultimul%20rand');
  check('restarted: its last words are still there', found.groups.length === 1 && found.groups[0].uri === 'untitled:Untitled-1', JSON.stringify(found));
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await app.close();
}
process.exit(failed ? 1 : 0);
