const vscode = require('vscode');

// ⌘+rotița peste Copilot Chat mărește / micșorează DOAR textul din chat, ca
// `editor.mouseWheelZoom` în editor — nu tot workbench-ul (⌘+ / ⌘-).
//
// Rotița o prinde `vscode-patch/workbench.js` (o extensie nu vede mouse-ul) și
// cheamă comanda de aici pe puntea `globalThis.__vicCommands` (apply.sh 3k), pe
// care o deschidem la activare în orice fereastră, nu doar în cea de notițe.
//
// Mărimea e în setările globale, ca zoom-ul de editor: `chat.fontSize` pentru text
// și `chat.editor.fontSize` pentru blocurile de cod, mutate cu același pas, ca să
// rămână în proporția implicită (13 / 12 pe Mac).

const MIN = 8;
const MAX = 40;
const TEXT = 'fontSize';         // chat.fontSize
const CODE = 'editor.fontSize';  // chat.editor.fontSize
const DEFAULTS = { [TEXT]: 13, [CODE]: process.platform === 'darwin' ? 12 : 14 };

/** Mărimea după un pas `dir` (+1 / -1), în [MIN, MAX]. */
function step(size, dir) {
  return Math.min(MAX, Math.max(MIN, Math.round(size) + dir));
}

function register(context) {
  // Ce am cerut deja, dar încă nescris în settings.json: o rotire rapidă trimite
  // mai mulți pași până se termină primul `update`, iar citind din config ar
  // pleca toți de la aceeași valoare.
  let pending = null;
  let writing = Promise.resolve();

  const current = () => {
    const cfg = vscode.workspace.getConfiguration('chat');
    return {
      [TEXT]: cfg.get(TEXT) || DEFAULTS[TEXT],
      [CODE]: cfg.get(CODE) || DEFAULTS[CODE],
    };
  };

  const write = (sizes) => {
    pending = sizes;
    writing = writing.then(async () => {
      const cfg = vscode.workspace.getConfiguration('chat');
      for (const key of [TEXT, CODE]) {
        const value = sizes[key] === DEFAULTS[key] ? undefined : sizes[key];
        if (cfg.inspect(key)?.globalValue !== value) {
          await cfg.update(key, value, vscode.ConfigurationTarget.Global);
        }
      }
    }).catch(() => {}).finally(() => { if (pending === sizes) pending = null; });
    return writing;
  };

  const zoom = (dir) => {
    const from = pending || current();
    const text = step(from[TEXT], dir);
    if (text === from[TEXT]) return;              // capătul intervalului
    return write({ [TEXT]: text, [CODE]: step(from[CODE], text - from[TEXT]) });
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('victor-vsc.chatZoom', (dir) => zoom(dir > 0 ? 1 : -1)),
    vscode.commands.registerCommand('victor-vsc.chatZoomReset', () => write({ ...DEFAULTS })),
  );

  // Puntea pentru workbench.js (comanda e pusă în bundle de apply.sh, 3k). Fără patch
  // nu există — atunci rotița pur și simplu nu face nimic în chat.
  vscode.commands.executeCommand('victor-vsc.exposeCommands').then(undefined, () => {});
}

module.exports = { register, step, MIN, MAX };
