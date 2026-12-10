// Injectat în workbench-ul VS Code de vscode-patch/apply.sh.
// Rulează în renderer, fără acces la API-ul de extensii — deci tot ce face
// citește din DOM și scrie în DOM.
const VICTOR_WATCH = false;   // apply.sh --watch pune true, pentru iterat pe CSS

(function () {
  'use strict';

  // Branch-ul e deja în window.title („petclinic — ⑂ mm26 — File.java"), pus de
  // ${activeRepositoryBranchName}. Îl citim de acolo în loc să întrebăm git:
  // titlul se actualizează singur la fiecare checkout.
  function branchFromTitle() {
    const m = /⑂\s*([^—|·]+?)\s*(?:[—|·]|$)/.exec(document.title || '');
    return m ? m[1].trim() : '';
  }

  function ensureBranchPill() {
    const left = document.querySelector('.titlebar-container > .titlebar-left');
    if (!left) return;

    let pill = left.querySelector('.victor-branch');
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'victor-branch';

      const icon = document.createElement('span');
      icon.className = 'codicon codicon-git-branch';
      const name = document.createElement('span');
      name.className = 'victor-branch-name';
      pill.append(icon, name);

      // Nu putem executa comenzi VS Code de aici, dar putem apăsa în locul
      // nostru intrarea de SCM din status bar, care deschide exact acel picker.
      pill.addEventListener('click', () => {
        const scm = document.querySelector('.statusbar-item[id*="scm"] a.statusbar-item-label')
                 || document.querySelector('.statusbar-item[id*="scm"] a');
        if (scm) scm.click();
      });

      left.appendChild(pill);
    }

    const branch = branchFromTitle();
    pill.querySelector('.victor-branch-name').textContent = branch;
    pill.classList.toggle('victor-empty', !branch);
  }

  // Cu titlu custom, pastila din mijlocul title bar-ului afișează window.title
  // întreg, deci și segmentul „⑂ branch". Branch-ul are însă pastila lui în
  // stânga (mai sus), iar în fereastra fără git `⑂` rămânea orfan („⑂ — Fișier"),
  // fiindcă e text literal în format și window.title n-are condiționale. Așa că
  // scoatem segmentul cu `⑂` din etichetă, oricare ar fi el. document.title
  // rămâne neatins — din el citește branchFromTitle().
  //
  // Pastila e a controlului de agenți (`.agent-status-label`), care își
  // RECONSTRUIEȘTE eticheta la fiecare randare, iar cu el oprit e cea clasică
  // (`.command-center .search-label`). Deci nu ascultăm un nod anume, ci
  // `.titlebar-center` — mic, nu documentul — și curățăm imediat, fără să
  // așteptăm tick-ul de 2s. Scriem doar când textul chiar se schimbă, deci
  // propria noastră scriere nu reaprinde bucla.
  const TITLE_LABELS = '.agent-status-label, .command-center .search-label';

  function withoutBranch(text) {
    if (!text.includes('⑂')) return text;
    const clean = text.split(/\s+—\s+/)
      .map(part => part.trim())
      .filter(part => part && !part.startsWith('⑂'))
      .join(' — ');
    return clean || 'Search';   // fallback-ul VS Code pentru titlu gol
  }

  function cleanTitleLabels(root) {
    for (const label of root.querySelectorAll(TITLE_LABELS)) {
      const clean = withoutBranch(label.textContent || '');
      if (clean !== label.textContent) label.textContent = clean;
    }
  }

  let watchedCenter = null;
  function ensureCommandCenterLabel() {
    const center = document.querySelector('.titlebar-container > .titlebar-center');
    if (!center) return;
    cleanTitleLabels(center);
    if (center === watchedCenter) return;
    watchedCenter = center;
    new MutationObserver(() => {
      try { cleanTitleLabels(center); } catch { /* idem */ }
    }).observe(center, { childList: true, characterData: true, subtree: true });
  }

  // Butonul de unelte (Command Palette) urcă în title bar, în stânga pastilei
  // de command center — în `.titlebar-center`, care e singurul rând flex de pe
  // acolo, deci centrarea pe verticală vine de la sine.
  //
  // NU mai mutăm aici nodul din status bar, cum făceam cu rotița: în interiorul
  // badge-ului fiecare strat își oprește evenimentele (item-ul de ActionBar al
  // pastilei face `EventHelper.stop` pe click), iar nodul mutat rămâne fără
  // click. Desenăm propriul element și, la click, apăsăm în locul nostru
  // intrarea din status bar — aceeași manevră ca la pastila de branch. Intrarea
  // rămâne în status bar (ascunsă din CSS), deci handler-ul ei e mereu cel viu:
  // dacă patch-ul nu e aplicat, butonul se vede pur și simplu jos, ca înainte.
  // Id-ul EXACT, nu un prefix: VS Code numerotează intrările fără id explicit
  // tot sub numele extensiei, cu un contor comun tuturor extensiilor, iar
  // un `[id^=…]` prindea prima intrare din bară, adică Go to Symbol — de-aia se
  // deschidea lista de simboluri în loc de Command Palette.
  const TOOLS_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.tools"]';
  const TOOLS_FALLBACK = '.part.statusbar .statusbar-item:has(> a.statusbar-item-label .codicon-tools)';

  function clickToolsItem() {
    const item = document.querySelector(TOOLS_ITEM) || document.querySelector(TOOLS_FALLBACK);
    if (!item) return;
    (item.querySelector('a.statusbar-item-label') || item).click();
  }

  function ensureToolsButton() {
    const slot = document.querySelector('.titlebar-container > .titlebar-center');
    if (!slot) return;

    let btn = document.querySelector('.victor-tools');
    if (!btn) {
      btn = document.createElement('div');
      btn.className = 'victor-tools';
      btn.title = 'Command Palette (⇧⌘A)';
      btn.setAttribute('role', 'button');
      const icon = document.createElement('span');
      icon.className = 'codicon codicon-tools';
      btn.appendChild(icon);
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        clickToolsItem();
      });
    }

    // Înaintea pastilei (`.window-title`), ca să stea în stânga ei.
    const pill = slot.querySelector(':scope > .window-title');
    if (btn.parentElement !== slot || btn.nextElementSibling !== pill) {
      slot.insertBefore(btn, pill);
    }
  }

  // 🔎 Căutare în notițe, în stânga lui 🛠. O extensie nu poate pune un input în title bar și
  // nici n-are cum să primească text din DOM — doar click-uri pe intrări de status bar. Deci
  // căsuța e o momeală: la click apasă intrarea ascunsă `notesearch` (note-search.js), care
  // deschide QuickPick-ul chiar dedesubt, și mutăm focusul în inputul lui.
  function openNoteSearch() {
    if (!pressStatusItem('notesearch')) return;
    let tries = 0;
    const t = setInterval(() => {
      const input = document.querySelector('.quick-input-widget:not([style*="display: none"]) .quick-input-box input');
      if (input || ++tries > 20) { clearInterval(t); input?.focus(); }
    }, 50);
  }

  function ensureNotesBox() {
    // Fereastra cu lista „Open Files" are căsuța în antetul Explorer-ului (ensureNotesFilter).
    if (hasStatusItem('notesfilter')) { document.querySelector('.victor-notes')?.remove(); return; }
    const slot = document.querySelector('.titlebar-container > .titlebar-center');
    const tools = document.querySelector('.victor-tools');
    if (!slot || !tools || tools.parentElement !== slot) return;
    let box = document.querySelector('.victor-notes');
    if (!box) {
      box = document.createElement('div');
      box.className = 'victor-notes';
      box.title = 'Search open notes and recent files (⌘⌥⇧F)';
      box.setAttribute('role', 'search');
      const icon = document.createElement('span');
      icon.className = 'codicon codicon-search';
      const hint = document.createElement('span');
      hint.className = 'victor-notes-hint';
      hint.textContent = 'Search notes…';
      box.append(icon, hint);
      box.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      box.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openNoteSearch(); });
    }
    if (box.parentElement !== slot || box.nextElementSibling !== tools) slot.insertBefore(box, tools);
  }

  // 🔎 Filtrul listei „Open Files", în antetul Explorer-ului ferestrei fără folder („EXPLORER:
  // OPEN FILES"). Un input adevărat, nu o momeală: la fiecare tastă (cu 150 ms de răgaz) și la
  // blur trimite textul extensiei prin comanda `victor-vsc.filterOpenNotes`, pe puntea
  // `globalThis.__vicCommands` (apply.sh 3k). În listă rămân doar fișierele care se potrivesc.
  // Esc golește. Antetul se reconstruiește la schimbarea view-ului, deci textul stă aici.
  let notesFilter = '';
  let filterTimer = null;
  function sendNotesFilter(value) {
    clearTimeout(filterTimer);
    notesFilter = value;
    globalThis.__vicCommands?.executeCommand('victor-vsc.filterOpenNotes', value).catch(() => {});
  }

  function ensureNotesFilter() {
    if (!hasStatusItem('notesfilter')) return;
    const title = document.querySelector('.part.sidebar > .composite.title');
    const label = title?.querySelector(':scope > .title-label');
    if (!label || !/open files/i.test(label.textContent || '')) {
      title?.querySelector('.victor-notes-filter')?.remove();
      return;
    }
    if (title.querySelector('.victor-notes-filter')) return;
    const box = document.createElement('div');
    box.className = 'victor-notes-filter';
    const icon = document.createElement('span');
    icon.className = 'codicon codicon-search';
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Search notes…';
    input.spellcheck = false;
    input.value = notesFilter;
    input.addEventListener('input', () => {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => sendNotesFilter(input.value), 150);
    });
    input.addEventListener('blur', () => { if (input.value !== notesFilter) sendNotesFilter(input.value); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { input.value = ''; sendNotesFilter(''); input.blur(); }
      else if (e.key === 'Enter') sendNotesFilter(input.value);
      // Tastele simple sunt ale căsuței; cele cu ⌘/⌃ rămân scurtături VS Code.
      if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
    });
    box.addEventListener('mousedown', (e) => e.stopPropagation());
    box.append(icon, input);
    label.after(box);
  }

  // Tooltip-ul de hover al listei „Open Files" (open-notes.js), desenat AICI, în dreapta
  // sidebar-ului, peste editor: un webview nu poate ieși din cutia lui, iar desenat sub rând
  // acoperea celelalte notițe. Webview-ul spune extensiei ce rând e sub mouse; noi aflăm prin
  // long-poll pe `victor-vsc.nextNoteTip` (puntea `__vicCommands`, apply.sh 3k). `top`/`bottom`
  // sunt în coordonatele webview-ului, deci le adunăm la cutia panoului „Open Files".
  let noteTipLoop = false;
  function notesPaneBox() {
    const panes = [...document.querySelectorAll('.part.sidebar .pane')];
    const pane = panes.find((p) => /open files/i.test(p.querySelector('.pane-header')?.textContent || ''))
      || (panes.length === 1 ? panes[0] : null);
    const el = pane?.querySelector('.pane-body') || pane || document.querySelector('.part.sidebar .content');
    return el?.getBoundingClientRect();
  }
  function renderNoteTip(t) {
    let tip = document.querySelector('.victor-note-tip');
    if (!t) { tip?.classList.remove('visible'); return; }
    const sidebar = document.querySelector('.part.sidebar')?.getBoundingClientRect();
    const pane = notesPaneBox();
    if (!sidebar || !pane) return;
    // În `.monaco-workbench`, nu în body: acolo sunt definite variabilele de culoare ale temei
    // (în body, textul cădea pe culoarea implicită, închisă pe fond închis).
    const host = document.querySelector('.monaco-workbench') || document.body;
    if (!tip) { tip = document.createElement('div'); tip.className = 'victor-note-tip'; }
    if (tip.parentElement !== host) host.append(tip);
    // Fontul editorului (familia; mărimea plafonată, ca în prezentare să nu crească odată cu zoom-ul).
    const lines = document.querySelector('.part.editor .monaco-editor .view-lines');
    if (lines) {
      const cs = getComputedStyle(lines);
      tip.style.fontFamily = cs.fontFamily;
      tip.style.fontSize = Math.min(parseFloat(cs.fontSize) || 13, 13) + 'px';
    }
    const pre = document.createElement('pre');
    const rowsOf = t.count != null ? [t.count + (t.count === 1 ? ' line' : ' lines')] : (t.head || []);
    for (const l of rowsOf) { const d = document.createElement('div'); d.textContent = l || ' '; pre.append(d); }
    if (!rowsOf.length) { const d = document.createElement('div'); d.className = 'none'; d.textContent = '(empty)'; pre.append(d); }
    tip.replaceChildren(pre);
    tip.style.left = (sidebar.right + 6) + 'px';
    tip.style.maxWidth = Math.min(760, Math.max(200, window.innerWidth - sidebar.right - 20)) + 'px';
    const h = tip.offsetHeight;
    // Prima linie a tooltip-ului în dreptul rândului; urcă doar cât să nu iasă din fereastră.
    tip.style.top = Math.max(8, Math.min(pane.top + t.top - 6, window.innerHeight - 8 - h)) + 'px';
    tip.classList.add('visible');
  }
  async function noteTipPoll() {
    let seq = -1;
    while (hasStatusItem('notesfilter')) {
      try {
        const r = await globalThis.__vicCommands.executeCommand('victor-vsc.nextNoteTip', seq);
        if (!r || typeof r.seq !== 'number') throw new Error('no tip');
        if (r.seq !== seq) { seq = r.seq; renderNoteTip(r.tip); }
      } catch {
        renderNoteTip(null);
        await new Promise((res) => setTimeout(res, 2000)); // extension host-ul repornește
      }
    }
    renderNoteTip(null);
    noteTipLoop = false;
  }
  function ensureNoteTips() {
    if (noteTipLoop || !globalThis.__vicCommands || !hasStatusItem('notesfilter')) return;
    noteTipLoop = true;
    noteTipPoll();
  }

  // Ctrl+Space (copilot-invoke.js): după ce Copilot a răspuns, extensia întreabă dacă se
  // vede ghost text — API-ul ei n-are cum să afle, noi vedem DOM-ul. Long-poll pe
  // `victor-vsc.nextGhostProbe` (puntea `__vicCommands`, apply.sh 3k); la o cerere ne uităm
  // după un cadru în editorul cu focus și răspundem cu `victor-vsc.ghostProbeResult`.
  // Dacă nu răspundem, extensia nu arată nimic, deci un selector rupt după un update nu
  // minte „nimic de spus”, doar tace.
  let ghostProbeLoop = false;
  function ghostTextVisible() {
    const ed = document.querySelector('.part.editor .monaco-editor.focused')
      || document.querySelector('.part.editor .editor-group-container.active .monaco-editor');
    return !!ed?.querySelector('.ghost-text-decoration, .ghost-text-decoration-preview, .ghost-text');
  }
  async function ghostProbePoll() {
    let seq = -1;
    while (globalThis.__vicCommands) {
      try {
        const r = await globalThis.__vicCommands.executeCommand('victor-vsc.nextGhostProbe', seq);
        if (typeof r !== 'number') throw new Error('no probe');
        if (seq !== -1 && r !== seq) {
          await new Promise((res) => setTimeout(res, 120));
          globalThis.__vicCommands.executeCommand('victor-vsc.ghostProbeResult', r, ghostTextVisible()).catch(() => {});
        }
        seq = r;
      } catch {
        await new Promise((res) => setTimeout(res, 2000)); // extension host-ul repornește
      }
    }
    ghostProbeLoop = false;
  }
  function ensureGhostProbe() {
    if (ghostProbeLoop || !globalThis.__vicCommands) return;
    ghostProbeLoop = true;
    ghostProbePoll();
  }

  // Collapse All / Expand All lângă semafoare, doar în Vic Presentation: pentru
  // notițele indentate (titlu → puncte → sub-puncte). Comenzile le rulează
  // intrările de status bar din presentation.js (`editor.foldAll` /
  // `editor.unfoldAll`), pe care le apăsăm noi — aceeași manevră ca la unelte.
  // Intrările există doar cât e pornit modul, iar CSS-ul arată butoanele după
  // același semnal, deci în afara prezentării nu se vede nimic.
  const FOLD_BUTTONS = [
    ['foldall', 'collapse-all', 'Collapse All'],
    ['unfoldall', 'expand-all', 'Expand All'],
  ];

  function ensureFoldButtons() {
    const left = document.querySelector('.titlebar-container > .titlebar-left');
    if (!left) return;
    let group = left.querySelector('.victor-fold');
    if (!group) {
      group = document.createElement('div');
      group.className = 'victor-fold';
      for (const [id, icon, title] of FOLD_BUTTONS) {
        const btn = document.createElement('div');
        btn.className = 'victor-fold-btn';
        btn.title = title;
        btn.setAttribute('role', 'button');
        const glyph = document.createElement('span');
        glyph.className = 'codicon codicon-' + icon;
        btn.appendChild(glyph);
        // Fără mousedown, focusul pleacă din editor și fold-ul n-ar avea pe ce lucra.
        btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const item = document.querySelector(`.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.${id}"]`);
          if (item) (item.querySelector('a.statusbar-item-label') || item).click();
        });
        group.appendChild(btn);
      }
    }
    if (group.parentElement !== left) left.appendChild(group);
  }

  // Liniile schimbate, în capul grupului din Source Control.
  //
  // Badge-ul de acolo numără FIȘIERE (`group.resources.length`), iar rândul e
  // desenat de workbench, nu de o extensie — deci cifra cu liniile n-avea cum să
  // vină din `contributes`. Numerele le calculează git-lines.js din extensie și
  // le publică în textul unei intrări de status bar ascunse; aici doar le citim
  // și le punem în stânga badge-ului. Aceeași manevră ca la pastila de branch:
  // sursa de adevăr stă undeva în DOM, noi doar o mutăm unde se vede.
  const LINES_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.gitlines"]';

  // „Changes=142/38|Staged Changes=10/2" → Map(label → {added, removed}).
  function scmLineCounts() {
    const counts = new Map();
    const node = document.querySelector(LINES_ITEM + ' a.statusbar-item-label')
              || document.querySelector(LINES_ITEM);
    if (!node) return counts;
    for (const part of (node.textContent || '').split('|')) {
      // `lastIndexOf`, nu `split('=')`: eticheta e text liber, venit din
      // extensia de git, iar despărțitorul e ULTIMUL `=`, nu primul.
      const eq = part.lastIndexOf('=');
      if (eq < 0) continue;
      const [added, removed] = part.slice(eq + 1).split('/');
      counts.set(part.slice(0, eq).trim(), { added: Number(added) || 0, removed: Number(removed) || 0 });
    }
    return counts;
  }

  function ensureScmLineCounts() {
    const groups = document.querySelectorAll('.scm-view .monaco-list-row .resource-group');
    if (!groups.length) return;
    const counts = scmLineCounts();

    for (const group of groups) {
      const badge = group.querySelector(':scope > .count');
      if (!badge) continue;

      let pill = group.querySelector(':scope > .victor-scm-lines');
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'victor-scm-lines';
        const added = document.createElement('span');
        added.className = 'victor-scm-added';
        const removed = document.createElement('span');
        removed.className = 'victor-scm-removed';
        pill.append(added, removed);
      }
      if (pill.nextElementSibling !== badge) group.insertBefore(pill, badge);

      // Lista e virtuală: același șablon de rând e refolosit pentru alt grup pe
      // măsură ce se scrolează, iar `renderElement` rescrie doar `.name` și
      // badge-ul — nodul nostru rămâne cu ce scrisese rândul dinainte. De-aia
      // citim eticheta de fiecare dată, în loc s-o ținem minte.
      const label = (group.querySelector(':scope > .name')?.textContent || '').trim();
      const count = counts.get(label);
      pill.querySelector('.victor-scm-added').textContent = count?.added ? '+' + count.added : '';
      pill.querySelector('.victor-scm-removed').textContent = count?.removed ? '\u2212' + count.removed : '';
      pill.classList.toggle('victor-empty', !count || (!count.added && !count.removed));
    }
  }

  // Sticky scroll pe mai multe niveluri, fără ca ecranul să sară la tastat.
  //
  // `_computeScrollTopToRevealRange` din editor ține cursorul la o margine de
  //     max(cursorSurroundingLines, stickyScrollEnabled ? maxNumberStickyLines : 0)
  // rânduri de marginea de sus. Marginea are sens — altfel cursorul ar ajunge sub
  // widget-ul sticky — dar se calculează din `maxLineCount`, adică din PLAFONUL
  // configurat, nu din câte rânduri arată widget-ul chiar acum. Cu plafonul urcat
  // la 8 (ca să încapă # / ## / ### sau clasa + clasa nested + metoda, ca-n
  // IntelliJ), fiecare tastă apăsată sus în viewport ar fi scrolat 8 rânduri —
  // exact motivul pentru care plafonul fusese coborât la 1.
  //
  // apply.sh rescrie expresia aia din bundle ca să întrebe întâi funcția de aici,
  // care numără rândurile chiar afișate. Într-un fișier plat răspunsul e 0 sau 1,
  // deci ecranul stă la fel de fix ca înainte; adâncimea o plătim doar acolo unde
  // widget-ul chiar e adânc. `undefined` = n-am putut afla, iar bundle-ul cade
  // înapoi pe `maxLineCount`, adică pe comportamentul din fabrică.
  globalThis.__victorStickyLines = function (viewLines) {
    try {
      // `domNode` e un FastDomNode în editor, dar poate fi direct elementul.
      const node = viewLines?.domNode?.domNode || viewLines?.domNode;
      const editor = node?.closest?.('.monaco-editor');
      if (!editor) return undefined;
      let lines = 0;
      for (const widget of editor.querySelectorAll('.sticky-widget')) {
        // Editoarele imbricate (diff inline, zone widgets) au widget-ul lor.
        if (widget.closest('.monaco-editor') !== editor) continue;
        if (widget.offsetHeight === 0) continue;
        lines = Math.max(lines, widget.querySelectorAll('.sticky-line-content').length);
      }
      return lines;
    } catch {
      return undefined;
    }
  };

  // Rezultatele testelor, ierarhic — ca în IntelliJ.
  //
  // Panoul „Test Results" din VS Code (`getTaskChildren` din testResultsTree.ts)
  // trece o singură dată prin `result.tests`, filtrează ce a apucat să ruleze și
  // scoate câte un rând PLAT pentru fiecare. Cu @Nested de JUnit 5 ies toate
  // metodele una sub alta, iar singurul indiciu că o metodă ține de o clasă e
  // breadcrumb-ul gri din dreapta („FailsIf ‹ CreateVisitShould"). IntelliJ, pe
  // același test, desenează exact invers: clasa e un nod, metodele îi sunt copii.
  //
  // Ierarhia există deja în date: `extId` e calea TestId a itemului, adică
  // id-urile de la rădăcină până la el, lipite cu \0. Deci un item e copilul
  // altuia când extId-ul lui începe cu extId-ul celuilalt + \0.
  //
  // Două lucruri nu se pot face doar din lista primită:
  //
  // 1. Rândurile de clasă LIPSESC de obicei. Extensia Test Runner for Java
  //    raportează stare pentru suite doar când pică (`setTestState` e chemat
  //    pentru suite numai la failed/errored/skipped), deci la o rulare verde
  //    clasa are `state` 0 și filtrul din panou o taie. Ca să existe nodul
  //    părinte îl luăm din `results.getStateById(<extId de strămoș>)` — obiectul
  //    e acolo, VS Code adaugă tot lanțul până la rădăcină în rezultat.
  //    `results` și `taskIndex` le citim de pe primul element construit, fiindcă
  //    `makeNode` le are în closure iar noi nu.
  //
  // 2. Ne oprim la CLASE, nu urcăm până la pachet și proiect. Distincția e
  //    `item.range`: clasele și metodele au o poziție într-un fișier, pachetul
  //    și proiectul n-au. Așa iese exact arborele din IntelliJ — clasa e
  //    rădăcina rândului, nu al treilea nivel de indentare.
  //
  // Nodurile de clasă n-au stare proprie folositoare: extensia raportează pentru
  // suite doar eșecurile, iar clasa pe care ai cerut-o rămâne pe „queued" de la
  // pornirea rulării — adică un ceas gri deasupra a opt bife verzi. Nici
  // `computedState`-ul lui VS Code nu ajută, fiindcă „queued" și „running" au
  // prioritate mai mare decât „passed" tocmai ca să se vadă cât timp rulează.
  // Deci le calculăm noi starea din copii, cu prioritățile din VS Code, și
  // păstrăm starea proprie doar când clasa chiar a picat (failed/errored — un
  // @BeforeAll căzut, de pildă). Umbrirea stă pe instanța de element (cache-uită),
  // nu pe rezultat, ca să nu stricăm numărătoarea „X passed" din antet.
  //
  // apply.sh rescrie expresia din bundle ca să întrebe funcția asta; dacă
  // lipsește sau crapă, `?.()` + `??` cad înapoi pe `Iterable.map`, adică pe
  // lista plată din fabrică — patch-ul e inofensiv fără scriptul injectat.
  const TEST_ID_SEP = '\0';

  // TestResultState + statePriority din VS Code (testingStates.ts): „running" și
  // „queued" bat „passed" tocmai ca să se vadă rulările în curs, iar eșecul bate
  // tot restul.
  const FAILED = 4, ERRORED = 6;
  const STATE_PRIORITY = { 2: 6, 6: 5, 4: 4, 1: 3, 3: 2, 5: 1, 0: 0 };

  // Breadcrumb-ul e text simplu, nu label cu iconițe, așa că `$(symbol-class)`
  // pus de Test Runner for Java în label-uri ajunge ACOLO ca atare, vizibil.
  // Îl scoatem — pe nodurile devenite copii îl scoatem cu totul, fiindcă
  // părintele pe care-l numea e chiar rândul de deasupra.
  function stripCodicons(text) {
    return typeof text === 'string' ? text.replace(/\$\([^)]*\)\s*/g, '').trim() : text;
  }

  globalThis.__victorNestTestResults = function (items, makeNode) {
    try {
      const list = Array.from(items);
      if (!list.length) return undefined;   // nimic de aranjat, lasă fabrica

      const idOf = (item) => item && item.item && item.item.extId;
      const listed = new Set(list.map(idOf));

      const nodes = new Map();      // extId -> nodul de arbore
      const kids = new Map();       // extId de părinte -> [extId de copii], în ordinea rulării
      const roots = [];
      let results;                  // ITestResult, citit de pe primul element
      let taskIndex = 0;

      const nodeFor = (item) => {
        const id = idOf(item);
        let node = nodes.get(id);
        if (!node) {
          nodes.set(id, node = makeNode(item));
          if (results === undefined && node.element && node.element.results) {
            results = node.element.results;
            taskIndex = node.element.taskIndex || 0;
          }
        }
        return node;
      };

      // Cel mai apropiat strămoș care merită un rând: unul care e deja în listă,
      // sau unul pe care rezultatul îl cunoaște și care e localizat într-un
      // fișier (clasă / clasă @Nested). Pachetul și proiectul n-au `range`, deci
      // bucla trece peste ele și itemul rămâne rădăcină.
      const parentOf = (id) => {
        const parts = String(id).split(TEST_ID_SEP);
        for (let n = parts.length - 1; n > 0; n--) {
          const candidate = parts.slice(0, n).join(TEST_ID_SEP);
          const found = results && results.getStateById && results.getStateById(candidate);
          if (!found) continue;
          if (listed.has(candidate) || (found.item && found.item.range)) return found;
        }
        return undefined;
      };

      // Coadă, nu buclă simplă: un strămoș adus din rezultat intră și el la rând,
      // ca să-și caute la rândul lui părintele (metodă -> clasă @Nested -> clasă).
      const queue = list.slice();
      const linked = new Set();
      while (queue.length) {
        const item = queue.shift();
        const id = idOf(item);
        if (id === undefined || linked.has(id)) continue;
        linked.add(id);
        nodeFor(item);

        const parent = parentOf(id);
        if (!parent) { roots.push(id); continue; }
        const parentId = idOf(parent);
        if (kids.has(parentId)) kids.get(parentId).push(id);
        else kids.set(parentId, [id]);
        queue.push(parent);
      }

      for (const [parentId, childIds] of kids) {
        const node = nodes.get(parentId);
        node.children = [...(node.children || []), ...childIds.map((id) => nodes.get(id))];
        node.collapsible = true;
        for (const id of childIds) {
          const el = nodes.get(id).element;
          if (el) el.description = '';   // breadcrumb-ul e acum rândul de deasupra
        }
      }

      // Starea nodurilor-părinte, agregată din copii (vezi comentariul de sus).
      // `seen` e per apel, nu memorat între apeluri: getter-ul e leneș, ca să
      // răspundă cu starea de ACUM de fiecare dată când rândul se re-desenează.
      const ownState = (id) => {
        const rec = results && results.getStateById && results.getStateById(id);
        const task = rec && rec.tasks && rec.tasks[taskIndex];
        return task ? task.state : 0;
      };
      const aggregate = (id, seen) => {
        if (seen.has(id)) return seen.get(id);
        seen.set(id, 0);                          // taie o eventuală buclă
        const childIds = kids.get(id);
        const own = ownState(id);
        let state = own;
        if (childIds && own !== FAILED && own !== ERRORED) {
          state = 0;
          for (const childId of childIds) {
            const child = aggregate(childId, seen);
            if (STATE_PRIORITY[child] > STATE_PRIORITY[state]) state = child;
          }
        }
        seen.set(id, state);
        return state;
      };

      // Rândul de clasă nu se re-desenează singur. `onDidChange` al unui element
      // ascultă DOAR schimbările itemului lui, iar clasa nu mai primește niciuna
      // după ce a fost pusă pe „queued" la pornirea rulării — deci rămânea cu
      // iconița de atunci oricât de verzi deveneau copiii dedesubt. Îi lărgim
      // ascultarea la tot subarborele. Un event VS Code e doar o funcție
      // `(listener, thisArgs, disposables) => IDisposable`, deci se poate filtra
      // de mână; `results.onChange` există doar pe rezultatul viu, iar pentru
      // unul rehidratat (rulare veche, restaurată la reload) lăsăm getter-ul din
      // clasă, care întoarce Event.None.
      const subtreeChanges = (id, source) => (listener, thisArgs, disposables) =>
        source((event) => {
          const changed = event && event.item && event.item.item && event.item.item.extId;
          if (changed === id || (typeof changed === 'string' && changed.startsWith(id + TEST_ID_SEP))) {
            listener.call(thisArgs, event);
          }
        }, undefined, disposables);

      for (const parentId of kids.keys()) {
        const el = nodes.get(parentId).element;
        if (!el) continue;
        Object.defineProperty(el, 'state', {
          configurable: true,
          get: () => aggregate(parentId, new Map()),
        });
        if (results && typeof results.onChange === 'function') {
          const event = subtreeChanges(parentId, results.onChange.bind(results));
          Object.defineProperty(el, 'onDidChange', { configurable: true, get: () => event });
        }
      }

      for (const id of roots) {
        const el = nodes.get(id).element;
        if (el) el.description = stripCodicons(el.description);
      }

      return roots.map((id) => nodes.get(id));
    } catch {
      return undefined;   // bundle-ul cade înapoi pe lista plată
    }
  };

  // Click pe rotița mouse-ului în cod = ⌘-click (Go to Definition). VS Code
  // n-are nicio setare pentru butonul din mijloc și nici keybindings-urile nu
  // primesc butoane de mouse — dar editorul își ia deciziile din evenimentele
  // DOM, iar `hasTriggerModifier` se uită la `metaKey`-ul evenimentului. Deci
  // retrimitem exact secvența pe care ar fi produs-o un ⌘-click adevărat:
  // mousemove (ca să apară link-ul sub cursor), apoi down / up / click.
  // ⌘-click adevărat deschide Quick Definition (quick-definition.js); rotița sare
  // direct: flag-ul e citit de `gotoDefinition`, patch-uit în apply.sh (3i), care
  // rulează sincron în dispatch-ul de mai jos.
  function replayAsCmdClick(e) {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target) return;
    const base = {
      bubbles: true, cancelable: true, composed: true, view: window, detail: 1,
      clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY,
      button: 0, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false
    };
    globalThis.__vicDirectDef = true;
    try {
      target.dispatchEvent(new MouseEvent('mousemove', { ...base, buttons: 0 }));
      target.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
      target.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0 }));
      target.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0 }));
    } finally {
      globalThis.__vicDirectDef = false;
    }
  }

  // În Vic Presentation rotița e clicker-ul: oriunde în fereastră, apasă intrarea
  // ascunsă `advance` din presentation.js (desface antetul pliat / următoarea
  // linie / capitolul următor). Intrarea există doar cât e pornit modul.
  const ADVANCE_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.advance"]';

  // Capture, ca să ajungem înaintea editorului, care altfel ar trata butonul
  // din mijloc ca pe o selecție/paste (X11) sau l-ar înghiți în tăcere.
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 1) return;
    if (document.querySelector(ADVANCE_ITEM)) {
      e.preventDefault();
      e.stopPropagation();
      pressStatusItem('advance');
      return;
    }
    if (!e.target?.closest?.('.monaco-editor .view-lines')) return;
    e.preventDefault();
    e.stopPropagation();
    replayAsCmdClick(e);
  }, true);

  document.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    if (document.querySelector(ADVANCE_ITEM) || e.target?.closest?.('.monaco-editor .view-lines')) e.preventDefault();
  }, true);

  // „Nu mai tasta acolo" — chenarul portocaliu de pe marginea zonei de editare.
  //
  // Inginerul agentic nu mai scrie cod cu mâna: dictează în prompt, în terminal.
  // De-aia orice tastă apăsată ÎNTR-UN EDITOR (indiferent de limbaj: Java,
  // Markdown, JSON, orice) aprinde un chenar fix (fără puls: vezi workbench.css,
  // pulsul costa ~10% dintr-un nucleu cât tastai) care se stinge
  // singur la ~1.5s după ultima tastă. E doar un avertisment vizual — nu blochează
  // nimic, tastarea merge mai departe.
  //
  // Terminalul integrat e EXCEPTAT, inclusiv când e deschis ca tab în zona de
  // editare: acolo e locul unde e voie să scrii. La fel navigarea (săgeți, Escape,
  // scurtături cu ⌘/⌃/⌥) — cine doar se plimbă prin fișier nu modifică nimic.
  // Cât stă aprins după ultima tastă, apoi cât durează stingerea. Stingerea e
  // lungă intenționat: chenarul se retrage blând, nu clipește o dată și dispare.
  const TYPING_IDLE_MS = 1500;
  const TYPING_FADE_MS = 1400;   // ține pasul cu `transition` din CSS
  let typingPart = null;
  let typingTimer = null;
  let typingFadeTimer = null;

  function typingEditorPart(target) {
    if (!target?.closest) return null;
    const part = target.closest('.part.editor');
    if (!part) return null;
    // Terminal-în-tab, consola de debug și webview-urile (preview de Markdown,
    // Simple Browser) nu sunt „cod scris cu mâna".
    if (target.closest('.xterm, .terminal, .repl, .webview, iframe')) return null;
    return part;
  }

  function isTypingKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;   // scurtături, nu text
    if (e.isComposing) return true;                          // dictare / IME
    if (e.key.length === 1) return true;                     // literă, cifră, semn
    return e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Tab';
  }

  // Chenarul e un DIV propriu, nu un `::after` pe `.part.editor`: partea de
  // editor e plină de straturi cu z-index mare (grupuri, overlay-uri, sticky
  // scroll), care acopereau pseudo-elementul. Un nod real, ultimul copil și cu
  // z-index maxim, se vede peste tot ce e dedesubt.
  // Două straturi: cel de afară ține DOAR opacitatea de ansamblu
  // (aprindere/stingere prin `transition`), cel dinăuntru desenează chenarul.
  // Rămase de când chenarul pulsa (stratul interior ținea pulsul viu cât se
  // stingea ansamblul); acum e fix, dar împărțirea nu strică nimic.
  function typingOverlay(part) {
    let el = part.querySelector(':scope > .victor-typing-overlay');
    if (!el) {
      el = document.createElement('div');
      el.className = 'victor-typing-overlay';
      const ring = document.createElement('div');
      ring.className = 'victor-typing-ring';
      el.appendChild(ring);
      part.appendChild(el);
    }
    return el;
  }

  // Pasul 1: scoatem `victor-typing` și punem `victor-typing-out`, iar
  // opacitatea coboară spre 0 prin `transition`. Pasul 2, după fade: curățăm și
  // clasa de stingere.
  function stopTypingWarning() {
    typingTimer = null;
    const part = typingPart;
    typingPart = null;
    if (!part) return;
    part.classList.remove('victor-typing');
    part.classList.add('victor-typing-out');
    clearTimeout(typingFadeTimer);
    typingFadeTimer = setTimeout(() => {
      typingFadeTimer = null;
      part.classList.remove('victor-typing-out');
    }, TYPING_FADE_MS);
  }

  document.addEventListener('keydown', (e) => {
    try {
      if (!isTypingKey(e)) return;
      const part = typingEditorPart(e.target);
      if (!part) return;
      if (typingPart && typingPart !== part) typingPart.classList.remove('victor-typing');
      typingPart = part;
      typingOverlay(part);
      clearTimeout(typingFadeTimer);
      typingFadeTimer = null;
      part.classList.remove('victor-typing-out');   // tastat din nou în timpul stingerii
      part.classList.add('victor-typing');
      clearTimeout(typingTimer);
      typingTimer = setTimeout(stopTypingWarning, TYPING_IDLE_MS);
    } catch { /* niciun avertisment nu merită să strice o tastă */ }
  }, true);

  // Panou maximizat => fără bara laterală în stânga.
  //
  // „Maximize Panel Size" (butonul din bara panoului, F12 din terminal, comanda
  // din palette) doar înalță panoul: Project Explorer-ul rămâne pe loc, iar
  // terminalul pornește tot de la ~300px din stânga. VS Code n-are setare pentru
  // asta, iar o extensie nu poate prinde execuția unei comenzi built-in — dar
  // layout-ul își pune singur pe workbench clasele `nomaineditorarea` (editorul
  // ascuns, adică panou maximizat) și `nosidebar`, deci starea se citește din DOM.
  //
  // Ascunderea o facem cu un click pe iconița activă din activity bar, fiindcă de
  // aici nu putem executa comenzi VS Code; e exact drumul pe care l-ar face mâna
  // (`setPartHidden(sidebar)`), nu o păcăleală de CSS — altfel panoul ar rămâne
  // decalat cu lățimea barei, layout-ul fiind poziționat în px de grid.
  //
  // Reacționăm doar la TRANZIȚIA maximizat/nemaximizat, nu la orice schimbare de
  // clasă: altfel, dacă Victor deschide Explorer-ul cât panoul e maximizat, i-l
  // stingem imediat la loc. Și restaurăm bara numai dacă noi am fost cei care
  // au închis-o.
  const ACTIVITY_ITEM = '.part.activitybar .monaco-action-bar .action-item';

  // Iconițele n-au un id stabil pe care să-l reținem; aria-label („Explorer
  // (⇧⌘E)") e pus pe li sau pe <a>, iar codicon-ul e ultima plasă de siguranță.
  function activityItemKey(item) {
    const label = item.querySelector('.action-label');
    return item.getAttribute('aria-label') || label?.getAttribute('aria-label')
        || item.id || label?.className || '';
  }

  // La ascundere workbench-ul cheamă singur `focusPanelOrEditor()`, deci focusul
  // ajunge în terminal fără ajutor. La restaurare, în schimb, deschiderea
  // Explorer-ului fură focusul (`openPaneComposite(id, focus=true)`), așa că-l
  // punem noi înapoi — dar numai dacă era în panou, ca să nu focusăm un element
  // rămas într-o parte ascunsă.
  function clickActivityItem(item, restoreFocus) {
    const prev = restoreFocus ? document.activeElement : null;
    const inPanel = !!prev?.closest?.('.part.panel');
    (item.querySelector('.action-label') || item).click();
    if (!inPanel) return;
    const back = () => { if (prev.isConnected && document.activeElement !== prev) prev.focus(); };
    setTimeout(back, 0);
    setTimeout(back, 80);
  }

  let hiddenSidebarKey = null;   // iconița pe care am stins-o noi
  let wasMaximized = null;       // null = starea de la pornire, pe care n-o „corectăm"

  function syncSidebarToPanel(workbench) {
    const maximized = workbench.classList.contains('nomaineditorarea');
    if (maximized === wasMaximized) return;
    const first = wasMaximized === null;
    wasMaximized = maximized;
    if (first) return;

    const sidebarVisible = !workbench.classList.contains('nosidebar');

    if (maximized) {
      if (!sidebarVisible) return;   // deja închisă cu mâna, n-avem ce restaura
      const item = document.querySelector(ACTIVITY_ITEM + '.checked');
      if (!item) return;
      hiddenSidebarKey = activityItemKey(item);
      clickActivityItem(item, false);
      return;
    }

    const key = hiddenSidebarKey;
    hiddenSidebarKey = null;
    if (!key || sidebarVisible) return;   // a redeschis-o singur între timp
    const items = Array.from(document.querySelectorAll(ACTIVITY_ITEM));
    const item = items.find((i) => activityItemKey(i) === key)
              || document.querySelector('.part.activitybar .composite-bar .action-item');
    if (item) clickActivityItem(item, true);
  }

  // ------------------------------------------- „Update with AI", lângă update

  // Butonul albastru de update al VS Code stă în title bar (`update.titleBar`),
  // ca item de action bar: containerul are `role="button"`, iar înăuntru e
  // `.update-indicator`, care primește `prominent` exact în stările în care merită
  // apăsat — „available for download", „downloaded", „ready". Deci `prominent` e
  // și semnalul „există un update", pe care o extensie nu-l poate citi altfel:
  // starea update-ului nu e expusă nici ca API, nici ca context key.
  //
  // Al nostru se pune imediat în STÂNGA lui și face același lucru, plus că lasă
  // în urmă un marker pe care extensia îl găsește după repornire și reaplică
  // patch-urile. Nu executăm noi comanda de update: care e comanda potrivită
  // depinde de stare (download / install / restart), iar starea o știe butonul.
  // Îl apăsăm pe el, ca la pastila de branch.
  const UPDATE_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.updatepatch"]';

  function updateChannelText() {
    const node = document.querySelector(UPDATE_ITEM + ' a.statusbar-item-label')
              || document.querySelector(UPDATE_ITEM);
    return node ? (node.textContent || '') : '';
  }

  // Marker-ul întâi, update-ul după: dacă VS Code repornește înainte ca extensia
  // să apuce să scrie fișierul, patch-ul nu se mai reaplică și butonul n-a servit
  // la nimic. De-aia așteptăm confirmarea („armed" în textul intrării ascunse) în
  // loc să ne bazăm pe un setTimeout ghicit.
  function armThenUpdate(host) {
    const item = document.querySelector(UPDATE_ITEM);
    if (!item) return;                     // extensia nu e activă: nu updatăm pe ascuns
    (item.querySelector('a.statusbar-item-label') || item).click();

    const deadline = Date.now() + 3000;
    (function waitArmed() {
      if (updateChannelText().includes('armed')) { host.click(); return; }
      if (Date.now() > deadline) return;   // n-a răspuns nimeni — mai bine niciun update
      setTimeout(waitArmed, 100);
    })();
  }

  function ensureUpdateWithAi() {
    const indicator = document.querySelector('.update-indicator.prominent');
    const host = indicator && (indicator.closest('[role="button"]') || indicator.parentElement);
    let btn = document.querySelector('.victor-update-ai');

    // Fără update (sau cu unul în curs de descărcare) butonul n-are ce căuta acolo.
    if (!host || !host.parentElement) { btn?.remove(); return; }

    if (!btn) {
      // Același tag ca vecinul: într-un action bar copiii sunt `<li>`, iar un
      // `<div>` strecurat într-un `<ul>` ar fi valid doar din întâmplare.
      btn = document.createElement(host.tagName);
      btn.className = 'victor-update-ai';
      btn.title = 'Update VS Code și reaplică patch-urile victor-vsc după repornire';
      btn.setAttribute('role', 'button');
      const label = document.createElement('span');
      label.className = 'victor-update-ai-label';
      label.textContent = '🤖Update';
      btn.append(label);
      btn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        armThenUpdate(document.querySelector('.update-indicator.prominent')
          ?.closest('[role="button"]') || host);
      });
    }

    // Butonul albastru al VS Code rămâne în DOM, doar ascuns (vezi CSS-ul):
    // al nostru îl apasă pe el după armare, deci trebuie să existe. Ascuns,
    // fiindcă un click direct pe el sărea peste marker — patch-ul dispărea la
    // repornire. Clasa se pune la fiecare trecere: action bar-ul reface `<li>`-ul.
    host.classList.add('victor-update-native');

    // Action bar-ul își reconstruiește copiii când se schimbă starea update-ului,
    // deci verificăm de fiecare dată că suntem tot exact în stânga lui.
    if (btn.parentElement !== host.parentElement || btn.nextElementSibling !== host) {
      host.parentElement.insertBefore(btn, host);
    }
  }

  // Scriptul e injectat la finalul lui workbench.html, adică pe un `<body>` gol:
  // `.monaco-workbench` apare abia după ce se construiește workbench-ul. De-aia
  // instalarea se încearcă din `tick()`, până prinde, nu o singură dată la load.
  //
  // Observatorul stă pe UN element și doar pe atributul `class`, fără subtree:
  // se trezește de câteva ori pe sesiune, nu de mii de ori pe secundă ca unul pus
  // pe document (vezi nota de la `tick`).
  let panelSyncInstalled = false;

  function installPanelSidebarSync() {
    if (panelSyncInstalled) return;
    const workbench = document.querySelector('.monaco-workbench');
    if (!workbench) return;
    panelSyncInstalled = true;
    syncSidebarToPanel(workbench);
    new MutationObserver(() => {
      try { syncSidebarToPanel(workbench); } catch { /* un selector mutat nu strică nimic */ }
    }).observe(workbench, { attributes: true, attributeFilter: ['class'] });
  }

  // Breadcrumb-ul de jos vine din extensie cu tot cu locul folderului în față
  // („~/workspace/petclinic  ›  .github  ›  CODEOWNERS"). Prefixul, până la
  // ultimul `/` dinaintea primului `›`, stă doar cât încape tot rândul; când nu,
  // dispare întreg (nu ellipsis la mijloc de cale) și rămâne trail-ul scurt de
  // dinainte, care la nevoie se taie mai departe cu ellipsis, ca până acum.
  //
  // VS Code rescrie conținutul label-ului de la zero la fiecare schimbare de
  // text, deci împărțirea în span-uri se reface când span-ul nostru lipsește.
  // Măsurarea: arăt prefixul, întreb dacă label-ul dă pe dinafară, îl ascund la
  // nevoie — totul în același task, deci nimic nu apucă să se picteze.
  const CRUMB_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.breadcrumb"]';
  const CRUMB_SEP = '›';
  let crumbWatched = null;

  function splitCrumb(label) {
    if (label.querySelector(':scope > .victor-crumb-rest')) return true;
    const text = label.textContent || '';
    const sep = text.indexOf(CRUMB_SEP);
    const cut = sep < 0 ? -1 : text.lastIndexOf('/', sep) + 1;
    if (cut <= 0) return false;
    const prefix = document.createElement('span');
    prefix.className = 'victor-crumb-prefix';
    prefix.textContent = text.slice(0, cut);
    const rest = document.createElement('span');
    rest.className = 'victor-crumb-rest';
    rest.textContent = text.slice(cut);
    label.replaceChildren(prefix, rest);
    return true;
  }

  function fitCrumb() {
    const item = document.querySelector(CRUMB_ITEM);
    const label = item && item.querySelector('a.statusbar-item-label');
    if (!label || !splitCrumb(label)) return;
    const prefix = label.querySelector(':scope > .victor-crumb-prefix');
    const rest = label.querySelector(':scope > .victor-crumb-rest');
    prefix.style.display = '';
    const overflows = label.scrollWidth > label.clientWidth + 1 || rest.scrollWidth > rest.clientWidth + 1;
    if (overflows) prefix.style.display = 'none';
  }

  function ensureCrumbFit() {
    const item = document.querySelector(CRUMB_ITEM);
    if (item && item !== crumbWatched) {
      crumbWatched = item;
      // Doar childList/characterData, nu atribute: `style.display` de mai sus
      // n-are voie să trezească observatorul (buclă).
      new MutationObserver(() => {
        try { fitCrumb(); } catch { /* idem */ }
      }).observe(item, { childList: true, characterData: true, subtree: true });
      // Lățimea disponibilă se schimbă cu fereastra și cu intrările din dreapta.
      const bar = item.closest('.part.statusbar');
      const ro = new ResizeObserver(() => { try { fitCrumb(); } catch { /* idem */ } });
      if (bar) ro.observe(bar);
      const right = bar && bar.querySelector(':scope > .right-items');
      if (right) ro.observe(right);
    }
    fitCrumb();
  }

  // Editorul gol: în locul celor 3 shortcut-uri din watermark, folderul ferestrei
  // (relativ la ~/workspace, read-only) și „Open another folder", care deschide un folder
  // în fereastră nouă. Textul și comanda vin de la watermark.js, prin intrarea ascunsă
  // `wmfolder`: eticheta e textul ei, butonul o apasă. Fără intrare (extensia nu e
  // încărcată) nu desenăm nimic și rămân shortcut-urile native (CSS-ul le ascunde doar
  // lângă blocul nostru). Watermark-ul există câte unul pe grup și e doar ascuns/arătat
  // de VS Code, deci îl punem o dată și îi actualizăm textul.
  const WM_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.wmfolder"]';

  function ensureWatermarkFolder() {
    const item = document.querySelector(WM_ITEM);
    const text = item && (item.querySelector('a.statusbar-item-label') || item).textContent.trim();
    for (const shortcuts of document.querySelectorAll('.editor-group-watermark .shortcuts')) {
      const host = shortcuts.parentElement;
      let wm = host.querySelector(':scope > .victor-wm');
      if (!text) { wm?.remove(); continue; }
      if (!wm) {
        wm = document.createElement('div');
        wm.className = 'victor-wm';
        const folder = document.createElement('div');
        folder.className = 'victor-wm-folder';
        const icon = document.createElement('span');
        icon.className = 'codicon codicon-folder-opened';
        const name = document.createElement('span');
        name.className = 'victor-wm-name';
        folder.append(icon, name);
        const btn = document.createElement('div');
        btn.className = 'victor-wm-open';
        btn.setAttribute('role', 'button');
        btn.tabIndex = 0;
        btn.title = 'Open a folder in a new window';
        const bIcon = document.createElement('span');
        bIcon.className = 'codicon codicon-empty-window';
        const bText = document.createElement('span');
        bText.textContent = 'Open another folder';
        btn.append(bIcon, bText);
        btn.addEventListener('mousedown', (e) => e.stopPropagation());
        btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pressStatusItem('wmfolder'); });
        btn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pressStatusItem('wmfolder'); }
        });
        wm.append(folder, btn);
        host.appendChild(wm);
      }
      const name = wm.querySelector('.victor-wm-name');
      if (name.textContent !== text) { name.textContent = text; name.parentElement.title = text; }
    }
  }

  // Zoom la intrarea în Vic Presentation: ca la ⌘-scroll, pas cu pas, cât timp cea
  // mai lungă linie a fișierului încape pe lățimea editorului. Liniile vin de la
  // presentation.js în textul intrării ascunse `fit` (există doar cât e pornit
  // modul); pașii sunt intrările `zoomin` / `zoomout`, numărate acolo ca ieșirea
  // să-i desfacă. Doar mărește: un fișier care deja nu încape rămâne cum e.
  // Liniile se măsoară într-un span cu fontul editorului, nu din DOM-ul lui:
  // editorul desenează doar ce e în viewport, iar o linie pliată nu e desenată deloc.
  const FIT_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.fit"]';
  let fitDone = null;       // payload-ul tratat deja (poartă momentul intrării)
  let fitWatched = null;

  function hasStatusItem(id) {
    return !!document.querySelector(`.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.${id}"]`);
  }

  function pressStatusItem(id) {
    const item = document.querySelector(`.part.statusbar .statusbar-item[id="victorrentea.victor-vsc.${id}"]`);
    if (item) (item.querySelector('a.statusbar-item-label') || item).click();
    return !!item;
  }

  /** Mărimea fontului, lățimea celei mai lungi linii și cât loc e în editor, în px. */
  function measureFit(editor, lines) {
    const view = editor.querySelector('.view-lines');
    const scrollable = editor.querySelector('.editor-scrollable');
    if (!view || !scrollable) return null;
    const cs = getComputedStyle(view);
    const probe = document.createElement('span');
    probe.style.cssText = 'position:fixed;left:-100000px;top:0;white-space:pre;visibility:hidden';
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'fontFeatureSettings', 'fontVariationSettings']) probe.style[p] = cs[p];
    document.body.appendChild(probe);
    let widest = 0;
    for (const text of lines) {
      probe.textContent = text;
      widest = Math.max(widest, probe.getBoundingClientRect().width);
    }
    probe.remove();
    const bar = editor.querySelector('.scrollbar.vertical');
    // Câțiva px pentru cursorul de la capătul liniei.
    return { size: parseFloat(cs.fontSize), widest, room: scrollable.clientWidth - (bar ? bar.offsetWidth : 0) - 4 };
  }

  /** Așteaptă până se schimbă fontul editorului (un pas de zoom), max 1s. */
  function fontChange(editor, from) {
    const t0 = Date.now();
    return new Promise((resolve) => {
      const poll = () => {
        const view = editor.querySelector('.view-lines');
        const size = view ? parseFloat(getComputedStyle(view).fontSize) : from;
        if (size !== from || Date.now() - t0 > 1000) resolve(size); else setTimeout(poll, 16);
      };
      poll();
    });
  }

  async function fitZoom(lines) {
    // Intrarea ascunde taburile și barele: lățimea editorului se schimbă abia după.
    await new Promise((r) => setTimeout(r, 300));
    const editor = document.querySelector('.part.editor .monaco-editor.focused')
                || document.querySelector('.part.editor .monaco-editor');
    if (!editor) return;
    let m = measureFit(editor, lines);
    if (!m || m.widest > m.room) return;
    for (let i = 0; i < 25; i++) {
      if (!pressStatusItem('zoomin')) return;           // ieșit din prezentare între timp
      const size = await fontChange(editor, m.size);
      if (size === m.size) return;                      // plafonul zoom-ului
      m = measureFit(editor, lines);
      if (!m) return;
      if (m.widest > m.room) { pressStatusItem('zoomout'); return; }
    }
  }

  function ensurePresentationFit() {
    const item = document.querySelector(FIT_ITEM);
    if (!item) { fitDone = null; return; }
    const text = item.textContent;
    if (!text || text === fitDone) return;
    fitDone = text;
    let lines;
    try { lines = JSON.parse(decodeURIComponent(text)).lines; } catch { return; }
    if (lines && lines.length) fitZoom(lines).catch(() => {});
  }

  // Tick-ul de 2s ar întârzia zoom-ul: intrarea apare ca un copil nou în bară.
  function watchPresentationFit() {
    const right = document.querySelector('.part.statusbar .right-items');
    if (right && right !== fitWatched) {
      fitWatched = right;
      new MutationObserver(() => {
        try { ensurePresentationFit(); } catch { /* idem */ }
      }).observe(right, { childList: true });
    }
    ensurePresentationFit();
  }

  // Pinul roșu din Walkie Talkie stă pe cursor (28 oct 2026). Walkie citește
  // caretul prin Accessibility, iar în editor elementul focusat e div-ul
  // `.native-edit-context` al lui Monaco — singurul lucru pe care macOS îl vede.
  // Cu `editor.accessibilitySupport: off` Monaco îl pune pe rândul cursorului,
  // dar la ÎNCEPUTUL rândului (`_doRender(top, this._contentLeft, …)`), iar în
  // chat e lat cât tot câmpul — deci pinul stătea la stânga rândului, oricare ar
  // fi coloana. Aici îl mutăm sub cursorul primar, lat de 0px. Monaco nu-l
  // rescrie: FastDomNode scrie `left`/`width` doar când valoarea LUI se schimbă.
  // IME-ul nu e afectat — EditContext-ul primește bounds calculate separat.
  // Cu screen reader pornit div-ul are textul rândurilor, așezat de la începutul
  // rândului, și nu-l atingem.
  function caretToEditContext() {
    const box = document.activeElement;
    if (!box || !box.classList || !box.classList.contains('native-edit-context')) return;
    if (box.textContent) return;
    const editor = box.closest('.monaco-editor');
    const cursor = editor && editor.querySelector('.cursors-layer > .cursor:not(.cursor-secondary)');
    if (!cursor) return;
    const c = cursor.getBoundingClientRect();
    if (!c.height) return;   // cursor în afara viewport-ului (display: none)
    const b = box.getBoundingClientRect();
    const dx = c.left - b.left;
    if (Math.abs(dx) >= 0.5) box.style.left = `${box.offsetLeft + dx}px`;
    if (b.width) box.style.width = '0px';
  }
  // Doar cât e focusat un editor: altfel iese la prima linie.
  setInterval(() => { try { caretToEditContext(); } catch { /* idem */ } }, 120);

  let lastTitle = null;

  function tick() {
    // Separat și primul: o excepție din pașii de mai jos (ex. SCM într-o fereastră
    // fără folder) n-are voie să lase simbolul orfan în titlu.
    try { ensureCommandCenterLabel(); } catch { /* idem */ }
    try {
      // Ieșire rapidă: cât timp titlul n-a mișcat și pastila e la locul ei, nu
      // atingem DOM-ul deloc.
      const title = document.title;
      const left = document.querySelector('.titlebar-container > .titlebar-left');
      ensureToolsButton();
      ensureNotesBox();
      ensureNotesFilter();
      ensureNoteTips();
      ensureGhostProbe();
      ensureFoldButtons();
      ensureUpdateWithAi();
      installPanelSidebarSync();
      ensureScmLineCounts();
      ensureCrumbFit();
      ensureWatermarkFolder();
      watchPresentationFit();
      if (title === lastTitle && left && left.querySelector('.victor-branch')) return;
      lastTitle = title;
      ensureBranchPill();
    } catch { /* un selector mutat nu strică workbench-ul */ }
  }

  // Walkie Talkie: e focusul într-un chat (Copilot Chat, în view sau în tab)?
  // O extensie n-are cum să afle — `inChat` e o cheie de context, iar valorile
  // cheilor de context nu se expun. relay-terminal.js trebuie să știe la ⌘⌃B
  // dacă leagă terminalul sau chatul, deci îi spunem noi, la fiecare trecere
  // înăuntru/afară, apăsând intrarea ascunsă `chatin` / `chatout`.
  // Doar `focusin`: la pierderea focusului de către fereastră (alt app în față)
  // nu se schimbă nimic — chatul rămâne ce era focusat în fereastra asta.
  let inChat = null;
  document.addEventListener('focusin', (e) => {
    const now = !!e.target?.closest?.('.interactive-session');
    if (now === inChat) return;
    if (pressStatusItem(now ? 'chatin' : 'chatout')) inChat = now;
  }, true);

  // Walkie Talkie: e tastatura într-un terminal? (2026-11-19) Walkie întreba asta
  // prin Accessibility (clasa `xterm-helper-textarea` a elementului focusat), dar
  // din VS Code 1.146 arborele AX nu mai are element focusat (-25212), așa că un
  // prompt dictat la caret într-un Claude Code din terminal era lipit fără Enter.
  // Același truc ca la chat: intrările ascunse `termin` / `termout`.
  let inTerminal = null;
  document.addEventListener('focusin', (e) => {
    const now = !!e.target?.classList?.contains('xterm-helper-textarea');
    if (now === inTerminal) return;
    if (pressStatusItem(now ? 'termin' : 'termout')) inTerminal = now;
  }, true);

  // ⌘+rotița peste Copilot Chat: mărește / micșorează doar textul din chat (chat-zoom.js
  // mută `chat.fontSize`), ca `editor.mouseWheelZoom` în editor. Rotița în sus = mai mare.
  // Pe puntea `__vicCommands` (apply.sh 3k), deschisă de chat-zoom.js în orice fereastră.
  // Un mouse dă un eveniment pe crestătură, un trackpad zeci de delte mici: primul
  // eveniment după o pauză face un pas imediat, apoi pașii vin la fiecare 40px adunați.
  let chatWheelAcc = 0;
  let chatWheelAt = 0;
  window.addEventListener('wheel', (e) => {
    if (!e.metaKey || e.ctrlKey || e.altKey) return;
    if (!e.target?.closest?.('.interactive-session')) return;
    const commands = globalThis.__vicCommands;
    if (!commands) return;
    e.preventDefault();
    e.stopPropagation();
    const now = Date.now();
    const fresh = now - chatWheelAt > 250;
    chatWheelAt = now;
    chatWheelAcc = fresh ? e.deltaY : chatWheelAcc + e.deltaY;
    if (!e.deltaY || (!fresh && Math.abs(chatWheelAcc) < 40)) return;
    const dir = chatWheelAcc < 0 ? 1 : -1;
    chatWheelAcc = 0;
    commands.executeCommand('victor-vsc.chatZoom', dir).catch(() => {});
  }, { capture: true, passive: false });

  // HUD-ul cu tokenii selecției, fix în mijlocul editorului activ.
  //
  // Contorul de tokeni (fork-ul `LLM-Token-Counter-VSCode`) desenează bula lângă cursor
  // ca decorație în text. Când cursorul nu e pe ecran sau selecția acoperă tot ecranul,
  // o decorație n-are unde sta fix: e ancorată pe un rând, deci merge cu scroll-ul și
  // sare între rândurile împachetate. Atunci contorul pune eticheta („3.2k tok”) în
  // textul intrării ascunse `…gpt-token-counter-live.hud`, iar aici o arătăm mare,
  // peste editor, centrată pe cutia grupului activ. Intrarea dispare ⇒ HUD-ul dispare.
  // Clawd e același desen ca în `build-flower-font.py`: un pixel = 1 coloană × 2 rânduri.
  const HUD_ITEM = '.part.statusbar .statusbar-item[id="victorrentea.gpt-token-counter-live.hud"]';
  const CLAWD = ['...############...', '...##.######.##...', '.################.', '...############...', '....#.#....#.#....'];
  let hudEl = null;
  let hudLabel = '';
  // Fără innerHTML: workbench-ul cere Trusted Types și aruncă la orice șir de HTML.
  function clawdSvg() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 18 10');
    svg.setAttribute('width', '72');
    svg.setAttribute('height', '40');
    svg.setAttribute('fill', '#D97757');
    svg.setAttribute('shape-rendering', 'crispEdges');
    CLAWD.forEach((row, r) => {
      for (const m of row.matchAll(/#+/g)) {
        const rect = document.createElementNS(NS, 'rect');
        rect.setAttribute('x', String(m.index));
        rect.setAttribute('y', String(r * 2));
        rect.setAttribute('width', String(m[0].length));
        rect.setAttribute('height', '2');
        svg.appendChild(rect);
      }
    });
    return svg;
  }
  function syncTokenHud() {
    const node = document.querySelector(HUD_ITEM + ' a.statusbar-item-label') || document.querySelector(HUD_ITEM);
    const label = node ? node.textContent.trim() : '';
    const box = label && (document.querySelector('.part.editor .editor-group-container.active .editor-container')
                       || document.querySelector('.part.editor .editor-container'));
    if (!box) {
      if (hudEl) hudEl.style.display = 'none';
      return;
    }
    if (!hudEl) {
      hudEl = document.createElement('div');
      hudEl.className = 'victor-token-hud';
      hudEl.append(clawdSvg(), document.createElement('span'));
      document.body.appendChild(hudEl);
    }
    if (label !== hudLabel) {
      hudLabel = label;
      hudEl.querySelector('span').textContent = label;
    }
    const r = box.getBoundingClientRect();
    hudEl.style.left = `${r.left + r.width / 2}px`;
    hudEl.style.top = `${r.top + r.height / 2}px`;
    hudEl.style.display = 'flex';
  }
  // Un singur querySelector pe un id, la 120 ms — la fel de ieftin ca bucla caret-ului.
  setInterval(() => { try { syncTokenHud(); } catch { /* nu stricăm workbench-ul */ } }, 120);

  // NU pune aici un MutationObserver pe document: workbench-ul mută DOM-ul de mii
  // de ori pe secundă când merg terminalele, iar callback-ul îneacă UI-ul.
  // Un tick la 2s e destul — title bar-ul nu se reconstruiește mai des de-atât.
  setInterval(tick, 2000);
  tick();

  // Doar în timpul reglajelor: reîncarcă CSS-ul injectat, ca să nu fie nevoie de
  // Reload Window după fiecare modificare.
  if (VICTOR_WATCH) {
    setInterval(() => {
      const link = document.querySelector('link[data-victor-css]');
      if (!link) return;
      const fresh = link.cloneNode();
      fresh.href = './victor-workbench.css?v=' + Date.now();
      fresh.addEventListener('load', () => link.remove(), { once: true });
      link.after(fresh);
    }, 1500);
  }
})();
