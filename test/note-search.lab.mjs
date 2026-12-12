// Banc de probă în VS Code real pentru `GET /note-search` + `POST /note-reveal` (note-search.js):
// instanță izolată, condusă de Playwright (fără mouse-ul sau tastatura nimănui).
//
//   LAB=/tmp/vsc-lab; CODE="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
//   mkdir -p $LAB/portable; VSCODE_PORTABLE=$LAB/portable "$CODE" --user-data-dir $LAB/ud --extensions-dir $LAB/ed \
//       --install-extension victor-vsc-<v>.vsix --force
//   node test/note-search.lab.mjs $LAB            # iese cu 1 dacă un pas pică
//
// Fereastra de notițe = cea fără folder: un `notes.txt` de sesiune salvat + un `Untitled-1`
// nesalvat. Apoi o fereastră CU folder, care trebuie să spună `notes: false`.
import { _electron as electron } from '../md-wysiwyg/node_modules/playwright/index.mjs';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const lab = process.argv[2];
if (!lab) throw new Error('usage: node test/note-search.lab.mjs <lab dir>');
const dir = join(lab, 'note-search');
mkdirSync(join(dir, '###sesiuni', '2026-12-12'), { recursive: true });
mkdirSync(join(dir, 'project', '.vscode'), { recursive: true });
const portable = join(lab, 'portable');
mkdirSync(portable, { recursive: true });
// Hot exit would bring back the last run's Untitled-1: start without its backups.
rmSync(join(portable, 'user-data', 'Backups'), { recursive: true, force: true });
const session = join(dir, '###sesiuni', '2026-12-12', 'notes.txt');
writeFileSync(session, 'agenda\n- intro\n- kafka streams la client\n- pauza');
writeFileSync(join(dir, 'project', '.vscode', 'settings.json'), JSON.stringify({ 'window.restoreWindows': 'none' }));
writeFileSync(join(dir, 'project', 'code.txt'), 'kafka in a project window');

const registry = join(homedir(), '.walkie-talkie', 'ide');
let failed = false;
const check = (title, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${title}${ok ? '' : `\n   ${detail}`}`);
  if (!ok) failed = true;
};

async function launch(target, folder = null) {
  // Hot exit would bring back the last launch's window and its Untitled-1.
  rmSync(join(portable, 'user-data', 'Backups'), { recursive: true, force: true });
  const before = new Set(readdirSync(registry));
  const app = await electron.launch({
    executablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
    args: [`--user-data-dir=${join(lab, 'ud')}`, `--extensions-dir=${join(lab, 'ed')}`, '--disable-workspace-trust',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
      '--skip-welcome', '--skip-release-notes', '--disable-updates', '-n', target],
    env: { ...process.env, VSCODE_PORTABLE: portable },
    timeout: 60000,
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.monaco-workbench', { timeout: 60000 });
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await win.waitForTimeout(6000);
  // The lab's own listener: among the registry entries that appeared since launch, the one whose
  // window has the folder asked for (none = the notes window). A lab window closed a moment ago
  // can leave its file behind — `app.close()` does not wait for `deactivate` — and it no longer answers.
  let port, token;
  for (const f of readdirSync(registry).filter((f) => f.startsWith('vscode-') && !before.has(f))) {
    const entry = JSON.parse(readFileSync(join(registry, f), 'utf8'));
    try {
      const ping = await (await fetch(`http://127.0.0.1:${entry.port}/ping`, { headers: { 'x-relay-token': entry.token } })).json();
      if (ping.folder === folder) ({ port, token } = entry);
    } catch (_) { /* gone */ }
  }
  if (!port) throw new Error(`no new window with folder ${folder}`);
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, headers: { 'x-relay-token': token, 'content-type': 'application/json' }, body: body && JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };
  return { app, win, call, port };
}

// 1. The notes window: no folder, a saved session note + an unsaved untitled tab.
let { app, win, call, port } = await launch(session);
try {
  const press = async (...keys) => { for (const k of keys) { await win.keyboard.press(k); await win.waitForTimeout(200); } };
  await press('Meta+n');
  // The notes window has no tab bar (`showTabs: none`), so nothing is read from the DOM: only state.
  await win.waitForTimeout(1500);
  const fresh = await call('GET', '/editor-state');
  check('⌘N opened Untitled-1', /Untitled-1$/.test(fresh.activeFile || ''), JSON.stringify(fresh));
  for (const line of ['=== idei pentru workshop', 'adopția AI în echipe', 'kafka: dead letter topic', 'final']) {
    await win.keyboard.insertText(line);
    await press('Enter');
  }
  await win.waitForTimeout(3500); // past the 3 s text cache of /note-search

  const noToken = await fetch(`http://127.0.0.1:${port}/note-search?q=kafka`);
  check('no token → 403', noToken.status === 403, String(noToken.status));

  const r = await call('GET', '/note-search?q=kafka&k=10');
  const byUri = Object.fromEntries((r.rows || []).map((x) => [x.uri.split('/').pop(), x]));
  check('notes window answers with rows from both tabs, each note once', r.notes === true && r.rows.length === 2 && r.count === 2, JSON.stringify(r));
  const untitled = byUri['untitled:Untitled-1'], saved = byUri['notes.txt'];
  // An untitled tab is labelled by its first line, and that label is the note's name.
  check('the unsaved untitled tab is found, as unsaved', !!untitled && untitled.saved === false && untitled.session === false
    && untitled.note === '=== idei pentru workshop' && untitled.line === 2 && untitled.text === 'kafka: dead letter topic', JSON.stringify(untitled));
  check('the session note is found, as saved + session', !!saved && saved.saved === true && saved.session === true
    && saved.line === 2 && typeof saved.modified === 'number', JSON.stringify(saved));
  check('the note edited last comes first', r.rows[0].uri === 'untitled:Untitled-1', JSON.stringify(r.rows.map((x) => x.uri)));

  const accents = await call('GET', '/note-search?q=ADOPTIA%20ai');
  check('accents and case ignored, all words', accents.rows.length === 1 && accents.rows[0].line === 1, JSON.stringify(accents.rows));
  const prefix = await call('GET', '/note-search?q=dead%20let');
  check('last word half typed', prefix.rows.length === 1 && prefix.rows[0].uri === 'untitled:Untitled-1', JSON.stringify(prefix.rows));
  const none = await call('GET', '/note-search?q=zzqqxx');
  check('nothing found → empty rows, still notes: true', none.notes === true && none.rows.length === 0, JSON.stringify(none));

  // Reveal the saved note's line while the untitled tab is in front, then the untitled one back.
  const a = await call('POST', '/note-reveal', { uri: saved.uri, line: saved.line });
  await win.waitForTimeout(600);
  let st = await call('GET', '/editor-state');
  check('reveal a saved note: its tab in front, caret on that line', a.status === 200 && st.activeFile === session
    && st.selection.start.line === 3 && st.selection.end.line === 3 && st.selection.start.character === 0, JSON.stringify([a, st]));
  const b = await call('POST', '/note-reveal', { uri: untitled.uri, line: untitled.line });
  await win.waitForTimeout(600);
  st = await call('GET', '/editor-state');
  check('reveal an unsaved untitled tab: in front, caret on that line', b.status === 200 && b.wasOpen === true
    && /Untitled-1$/.test(st.activeFile) && st.selection.start.line === 3, JSON.stringify([b, st]));
  await win.waitForTimeout(3200);
  const again = await call('GET', '/note-search?q=kafka');
  check('the untitled tab is still there, still unsaved', again.count === 2
    && again.rows.some((x) => x.uri === 'untitled:Untitled-1' && x.saved === false), JSON.stringify(again));

  const ghost = await call('POST', '/note-reveal', { uri: 'untitled:Untitled-99', line: 0 });
  await win.waitForTimeout(3200);
  const after = await call('GET', '/note-search?q=kafka');
  check('an untitled tab that is not in this window → 404, nothing created', ghost.status === 404 && after.count === 2,
    JSON.stringify([ghost, after.count]));
  const bad = await call('POST', '/note-reveal', { uri: 'https://example.com', line: 0 });
  check('not a note uri → 400', bad.status === 400, JSON.stringify(bad));
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await app.close();
}

// 2. A project window: not the notes window, so it has nothing to say.
({ app, win, call } = await launch(join(dir, 'project'), 'project'));
try {
  const r = await call('GET', '/note-search?q=kafka');
  check('a window with a folder answers notes: false, no rows', r.status === 200 && r.notes === false && r.rows.length === 0, JSON.stringify(r));
  const v = await call('POST', '/note-reveal', { uri: 'file://' + join(dir, 'project', 'code.txt'), line: 0 });
  check('…and refuses to reveal', v.status === 404, JSON.stringify(v));
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await app.close();
}
process.exit(failed ? 1 : 0);
