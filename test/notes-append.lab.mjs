// Banc de probă în VS Code real pentru notes-append.js: instanță izolată, condusă de Playwright
// (taste prin CDP, doar în fereastra ei — fără mouse-ul sau tastatura nimănui).
//
//   LAB=/tmp/vsc-lab; CODE="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
//   mkdir -p $LAB/portable; VSCODE_PORTABLE=$LAB/portable "$CODE" --user-data-dir $LAB/ud --extensions-dir $LAB/ed \
//       --install-extension victor-vsc-<v>.vsix --force
//   node test/notes-append.lab.mjs $LAB            # iese cu 1 dacă un pas pică
//
// Scenariul de la care a pornit (2026-12-04): notițele deschise cu cuvinte nesalvate, Victor Mac
// adaugă o linie `- 🤖`. Pe disc ar fi dat conflictul „file is newer"; prin `/notes-append` linia
// intră în document, totul se salvează, iar caret-ul rămâne unde scria Victor.
import { _electron as electron } from '../md-wysiwyg/node_modules/playwright/index.mjs';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const lab = process.argv[2];
if (!lab) throw new Error('usage: node test/notes-append.lab.mjs <lab dir>');
const dir = join(lab, 'notes-append');
mkdirSync(join(dir, '.vscode'), { recursive: true });
mkdirSync(join(lab, 'portable'), { recursive: true });
writeFileSync(join(dir, '.vscode', 'settings.json'), JSON.stringify({
  'files.autoSave': 'off', 'editor.acceptSuggestionOnEnter': 'off', 'window.restoreWindows': 'none',
  'editor.quickSuggestions': { other: 'off', comments: 'off', strings: 'off' },
}));
const notes = join(dir, 'notes.txt');
writeFileSync(notes, 'agenda\n- intro');

const registry = join(homedir(), '.walkie-talkie', 'ide');
const before = new Set(readdirSync(registry));

const app = await electron.launch({
  executablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
  args: [`--user-data-dir=${join(lab, 'ud')}`, `--extensions-dir=${join(lab, 'ed')}`, '--disable-workspace-trust',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
    '--skip-welcome', '--skip-release-notes', '--disable-updates', dir],
  env: { ...process.env, VSCODE_PORTABLE: join(lab, 'portable') },
  timeout: 60000,
});
let failed = false;
const check = (title, ok, detail = '') => {
  console.log(`${ok ? '✅' : '❌'} ${title}${ok ? '' : `\n   ${detail}`}`);
  if (!ok) failed = true;
};
try {
  const win = await app.firstWindow();
  await win.waitForSelector('.monaco-workbench', { timeout: 60000 });
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await win.waitForTimeout(6000);

  // The lab's own listener: the registry entry that appeared since launch.
  const mine = readdirSync(registry).filter((f) => f.startsWith('vscode-') && !before.has(f));
  if (mine.length !== 1) throw new Error(`expected one new registry entry, got ${mine}`);
  const { port, token } = JSON.parse(readFileSync(join(registry, mine[0]), 'utf8'));
  const post = async (path, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST', headers: { 'x-relay-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };
  const press = async (...keys) => { for (const k of keys) { await win.keyboard.press(k); await win.waitForTimeout(150); } };

  const closed = await post('/notes-append', { path: notes, line: '- 🤖 x' });
  check('not open → 404, disk untouched', closed.status === 404 && readFileSync(notes, 'utf8') === 'agenda\n- intro',
    JSON.stringify(closed));

  await press('Meta+p');
  await win.keyboard.type('notes.txt', { delay: 15 });
  await win.waitForTimeout(600);
  await press('Enter');
  await win.waitForSelector('.tab.active[aria-label^="notes.txt"]', { timeout: 10000 });
  await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
  await press('Meta+ArrowDown', 'End');
  await win.keyboard.type(' and more', { delay: 15 }); // unsaved words, caret at the very end
  await win.waitForTimeout(300);

  const line = '- 🤖 commit și push\n  pe main';
  const r = await post('/notes-append', { path: notes, line, onlyIfDirty: true });
  await win.waitForTimeout(500);
  const disk = readFileSync(notes, 'utf8');
  check('dirty → appended in the editor and saved', r.status === 200 && r.saved === true, JSON.stringify(r));
  check('disk = typed words + line', disk === `agenda\n- intro and more\n${line}\n`, JSON.stringify(disk));
  const dirty = await win.locator('.tab.active.dirty').count();
  check('no unsaved changes left', dirty === 0, `dirty tabs: ${dirty}`);

  await win.keyboard.type('!', { delay: 15 }); // the caret stayed after "and more"
  await press('Meta+s');
  await win.waitForTimeout(500);
  check('caret stayed where Victor was typing', readFileSync(notes, 'utf8') === `agenda\n- intro and more!\n${line}\n`,
    JSON.stringify(readFileSync(notes, 'utf8')));

  const clean = await post('/notes-append', { path: notes, line: '- 📋 y', onlyIfDirty: true });
  check('onlyIfDirty on a clean copy → 409', clean.status === 409, JSON.stringify(clean));

  const u = await post('/notes-unappend', { path: notes, line });
  await win.waitForTimeout(500);
  check('undo removes the line and saves', u.removed === true && readFileSync(notes, 'utf8') === 'agenda\n- intro and more!\n',
    JSON.stringify([u, readFileSync(notes, 'utf8')]));
} catch (e) {
  console.error(e);
  failed = true;
} finally {
  await app.close();
}
process.exit(failed ? 1 : 0);
