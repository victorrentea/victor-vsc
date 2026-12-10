// Banc de probă în VS Code real pentru dash-list.js: instanță izolată, condusă de Playwright
// (taste prin CDP, doar în fereastra ei — fără mouse-ul sau tastatura nimănui).
//
//   LAB=/tmp/vsc-lab; CODE="/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code"
//   mkdir -p $LAB/portable; VSCODE_PORTABLE=$LAB/portable "$CODE" --user-data-dir $LAB/ud --extensions-dir $LAB/ed \
//       --install-extension victor-vsc-<v>.vsix --force
//   node test/dash-list.lab.mjs $LAB            # iese cu 1 dacă un scenariu pică
//
// Playwright vine din md-wysiwyg/node_modules (`cd md-wysiwyg && npm ci`).
import { _electron as electron } from '../md-wysiwyg/node_modules/playwright/index.mjs';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lab = process.argv[2];
if (!lab) throw new Error('usage: node test/dash-list.lab.mjs <lab dir>');
const dir = join(lab, 'dash-list');
mkdirSync(join(dir, '.vscode'), { recursive: true });
// Fără folderul ăsta VSCODE_PORTABLE e ignorat, și portul de debugging din ~/.vscode/argv.json dă `bind() failed`.
mkdirSync(join(lab, 'portable'), { recursive: true });
// Portable mută setările: cele de test stau în folderul de probă.
writeFileSync(join(dir, '.vscode', 'settings.json'), JSON.stringify({
  'files.autoSave': 'off', 'editor.acceptSuggestionOnEnter': 'off', 'editor.quickSuggestions': { other: 'off', comments: 'off', strings: 'off' }, 'editor.detectIndentation': true, 'window.restoreWindows': 'none',
}));
const files = { txt: 'list.txt', tabs: 'tabs.txt', md: 'list.md', js: 'list.js' };
for (const f of Object.values(files)) writeFileSync(join(dir, f), '');
// Destule rânduri cu tab ca `detectIndentation` să aleagă taburi în fișierul ăsta.
writeFileSync(join(dir, files.tabs), 'x\n\ty\n\ty\n\ty\n\t- a');

const app = await electron.launch({
  executablePath: '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
  args: [`--user-data-dir=${join(lab, 'ud')}`, `--extensions-dir=${join(lab, 'ed')}`, '--disable-workspace-trust',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling',
    '--skip-welcome', '--skip-release-notes', '--disable-updates', dir],
  // `~/.vscode/argv.json` fixează portul de debugging al instanței reale; în banc n-are ce căuta.
  env: { ...process.env, VSCODE_PORTABLE: join(lab, 'portable') },
  timeout: 60000,
});
const results = [];
let failed = false;
try {
  const win = await app.firstWindow();
  await win.waitForSelector('.monaco-workbench', { timeout: 60000 });
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await win.waitForTimeout(6000); // onStartupFinished: extensia se activează după pornire

  const press = async (...keys) => { for (const k of keys) { await win.keyboard.press(k); await win.waitForTimeout(150); } };
  const type = async text => { await win.keyboard.type(text, { delay: 15 }); await win.waitForTimeout(150); };
  async function open(name) {
    await press('Meta+p');
    await type(name);
    await win.waitForTimeout(600);
    await press('Enter');
    await win.waitForSelector(`.tab.active[aria-label^="${name}"]`, { timeout: 10000 });
    await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
    await win.waitForTimeout(300);
  }
  /** Rulează `steps` în fișierul `name` și compară ce a ajuns pe disc. */
  async function scenario(title, name, steps, expected, { keep = false } = {}) {
    await open(name);
    if (!keep) await press('Meta+a', 'Backspace');
    else await press('Meta+ArrowDown');
    await steps();
    await win.waitForTimeout(300);
    await press('Meta+s');
    await win.waitForTimeout(500);
    const got = readFileSync(join(dir, name), 'utf8');
    const ok = expected === undefined ? null : got === expected;
    if (ok === false) failed = true;
    results.push({ title, ok, got, ...(ok === false ? { expected } : {}) });
  }

  await scenario('no indent: Enter continues the list', files.txt,
    async () => { await type('- one'); await press('Enter'); await type('two'); },
    '- one\n- two');
  await scenario('3 spaces: same indentation, minus, space', files.txt,
    async () => { await type('   - a'); await press('Enter'); await type('b'); },
    '   - a\n   - b');
  await scenario('empty item: Enter clears the marker and ends the list', files.txt,
    async () => { await type('   - a'); await press('Enter', 'Enter'); await type('x'); },
    '   - a\nx');
  await scenario('empty first item, no indent', files.txt,
    async () => { await type('- '); await press('Enter'); await type('x'); },
    'x');
  await scenario('middle of an item: the tail moves down behind a marker', files.txt,
    async () => { await type('- hello world'); await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Enter'); await type('X'); },
    '- hello \n- Xworld');
  await scenario('two fast Enters (no pause for the context key)', files.txt,
    async () => { await type('- a'); await win.keyboard.press('Enter'); await win.keyboard.press('Enter'); await win.waitForTimeout(400); await type('x'); },
    undefined);
  await scenario('not a list: plain line, lone minus, -5', files.txt,
    async () => { await type('plain'); await press('Enter'); await type('-'); await press('Enter'); await type('-5 x'); await press('Enter'); await type('end'); },
    'plain\n-\n-5 x\nend');
  // Tab oriunde în marcaj mută tot rândul (cursorul cu el), nu pune un tab între `-` și text.
  await scenario('Tab inside the spaces after the marker indents the line', files.txt,
    async () => { await type('-  asda'); await press('Home', 'ArrowRight', 'ArrowRight', 'Tab'); await type('X'); },
    '    - X asda');
  await scenario('Tab right after a bare minus indents the line', files.txt,
    async () => { await type('-'); await press('Tab'); await type('X'); },
    '    -X');
  await scenario('tab indentation stays a tab', files.tabs,
    async () => { await press('Enter'); await type('b'); },
    'x\n\ty\n\ty\n\ty\n\t- a\n\t- b', { keep: true });
  // Markdown și cod rămân cum erau: valoarea așteptată e cea măsurată pe build-ul dinaintea schimbării (0.0.241).
  await scenario('markdown: Enter unchanged', files.md,
    async () => { await type('   - a'); await press('Enter'); await type('b'); await press('Enter', 'Enter'); await type('c'); },
    '   - a\n   b\n\n   c');
  await scenario('javascript: Enter unchanged', files.js,
    async () => { await type('   - a'); await press('Enter'); await type('b'); await press('Enter', 'Enter'); await type('c'); },
    '   - a\n   b\n\n   c');

  // Buffer fără nume (Untitled = plaintext): citit din DOM, că n-are fișier.
  await press('Meta+n');
  await win.waitForTimeout(800);
  await type('- one'); await press('Enter'); await type('two'); await press('Enter', 'Enter'); await type('x');
  await win.waitForTimeout(300);
  const lines = await win.locator('.editor-group-container.active .monaco-editor .view-lines .view-line')
    .evaluateAll(ls => ls.map(l => [parseFloat(l.style.top), l.textContent.replace(/ /g, ' ')]).sort((a, b) => a[0] - b[0]).map(l => l[1]).join('\n'));
  const okU = lines === '- one\n- two\nx';
  if (!okU) failed = true;
  results.push({ title: 'untitled buffer', ok: okU, got: lines });
  await press('Meta+z', 'Meta+z', 'Meta+z', 'Meta+z', 'Meta+z', 'Meta+z', 'Meta+z', 'Meta+z');
} finally {
  console.log(JSON.stringify(results, null, 1));
  await app.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
