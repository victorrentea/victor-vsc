# victor-vsc — regula de lucru

**Orice customizare de VS Code pe care o cere Victor se face AICI**, în această
extensie, nu în `~/Library/Application Support/Code/User/settings.json`.
Extensia e singura sursă: culori, iconițe, profiluri de terminal, comenzi,
butoane, keybindings — toate stau versionate în repo.

Repo public: <https://github.com/victorrentea/victor-vsc> (branch `main`).

## Ciclul complet, la fiecare schimbare

1. Editează fișierele de aici.
2. Bump `version` în `package.json` (VS Code nu reinstalează peste aceeași versiune).
3. Împachetează și instalează:
   ```sh
   npx --yes @vscode/vsce package
   "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" \
     --install-extension victor-vsc-<version>.vsix --force
   ```
   `code` nu e în PATH — de-aia calea completă din bundle.
4. **Commit și push la fiecare schimbare** — nu se lasă lucruri necomise:
   ```sh
   git add -A && git commit -m "..." && git push
   ```
5. **Dă tu reload window** — nimic nu se aplică fără, iar Victor nu vrea să fie
   el pasul manual de la finalul fiecărui task:
   ```sh
   ./reload-window.py
   ```
   Scriptul vorbește cu listener-ul din `relay-terminal.js` (endpoint `/reload`,
   autentificat cu token-ul din `~/.walkie-talkie/ide/`) și reîncarcă **toate**
   ferestrele VS Code deschise. Toate, nu doar cea din față: rulând dintr-un
   terminal, nicio fereastră VS Code nu e focusată, deci „cea activă" nu se poate
   observa de aici — și oricum build-ul nou trebuie să ajungă în fiecare extension
   host. Filtrele `--folder NAME` / `--focused` există dacă vrei totuși să țintești.

   Reload-ul nu pierde nimic: editoarele nesalvate revin prin hot exit, iar
   terminalele integrate se reconectează (`terminal.integrated.enablePersistentSessions`).
   Singura excepție reală: dacă sesiunea **ta** de Claude rulează chiar în
   terminalul integrat al ferestrei pe care o reîncarci, o tai sub tine — atunci
   întreabă-l pe Victor în loc să dai reload.

`*.vsix` e în `.gitignore`, deci artefactele de build nu ajung în repo.

## Unde stă ce

| fișier | ce face |
|---|---|
| `package.json` | toate `contributes`: culori (`configurationDefaults`), icon theme, profil de terminal, custom editor, comenzi, meniuri, setări |
| `COLORS.md` | de ce sunt culorile alea — `package.json` e JSON strict, n-are comentarii |
| `extension.js` | status bar (breadcrumb, problems, cog), profilul de terminal Claude, butonul de word wrap din colțul tab-ului (mereu vizibil; iconița arată starea în care te duce) |
| `puml.js` | randare PlantUML: editorul custom care desenează diagrama |
| `openapi.js` | randare OpenAPI: Swagger UI ca editor custom peste `openapi.yaml`/`.json`, în ACELAȘI tab. Recunoaște fișierul după conținut (`openapi:`/`swagger:`), nu după extensie, și ridică cheia de context `victorVsc.openapiFile` pentru butonul ⇄. Assets-urile (Swagger UI, js-yaml) sunt vendorate în `media/` |
| `md-wysiwyg.js`, `md-wysiwyg/` | Markdown editabil direct în forma randată (butonul ⇄ îl deschide în locul preview-ului nativ), reconstruit după editorul din Cursor: Tiptap 3 + `@tiptap/markdown` peste același `TextDocument`, deci dirty, autoSave, hot exit și tab-ul text de alături merg normal. `md-wysiwyg.js` e provider-ul (`victor-vsc.mdWysiwyg`); aspectul e `markdown.css` + `highlight.css` luate din extensia nativă, deci rămâne identic cu preview-ul. Sursele webview-ului stau în `md-wysiwyg/src/`, iar bundle-ul în `media/md-wysiwyg/` **se comite** (`cd md-wysiwyg && npm ci && node build.mjs`), ca `vsce package` să nu ceară `node_modules`. `fidelity.js` e diferența față de Cursor: fișierul se ține ca bucăți (sursa unui bloc + nodurile lui), deci blocurile neatinse rămân octet cu octet, inclusiv după undo sau cut/paste; doar blocul editat trece prin serializator. Teste: `npm test` (scenarii cu tastatură reală în Chromium), `node test/corpus.mjs` (fișierele `.md` de pe mașină), `node test/lab.mjs` / `lab2.mjs` (VS Code real, izolat). HTML-ul, definițiile de link, Mermaid și formulele se randează și își arată sursa când cursorul intră în ele. ⌘B/⌘I/⌘K/⌘Z sunt ale editorului: se opresc pe `document`, înainte de ascultătorul VS Code de pe `window` |
| `render-toggle.js` | butonul text ⇄ randat din colțul title bar-ului: unul singur, comută TAB-UL DIN FAȚĂ (Markdown WYSIWYG / PlantUML / OpenAPI / Draw.io); iconița arată forma în care te duce — poză (`victor-picture`, din `icons/victor-icons.woff`) pe text, foaie cu text (`$(file-text)`) pe randat. Forma aleasă ultima oară rămâne implicita per tip, pentru fișierele deschise de atunci încolo |
| `presentation.js` | „Vic Presentation" (⌘F12, View › Vic Presentation): ascunde taburi, activity bar, status bar și glyph margin-ul (title bar-ul rămâne: doar full screen l-ar ascunde, și ăla mută fereastra pe alt Space); doar în fereastra curentă: scrie setările în stratul MEMORY al ferestrei (per fereastră, nescris pe disc, dispare la Reload Window — dar modul revine singur după un restart, Reload sau ⌘Q, dacă fereastra era în prezentare cu cel mult 10 min înainte: `workspaceState` + un puls pe minut) prin comanda `victor-vsc.memoryConfig`, pe care o înregistrează `vscode-patch/apply.sh` (pasul 3h) — API-ul de extensii n-are ținta asta; ieșirea scoate și fereastra din Zen Mode. Submeniul View › Vic Presentation (modul + bifa Circle Bullets) îl adaugă `vscode-patch/apply.sh` (pasul 3g) — extensiile n-au acces la meniul View. Cât e pornit, ține în status bar o intrare ascunsă (`presentation`) după care `vscode-patch/workbench.css` pune peste editor fundalul `vscode-patch/presentation-bg.jpg` (15%, `screen`). Tot doar cât e pornit, Collapse All / Expand All (`editor.foldAll` / `unfoldAll`) stau în title bar lângă semafoare: le desenează `workbench.js` (`ensureFoldButtons`) și apasă intrările ascunse `foldall` / `unfoldall` (comenzile lor trec prin `talk-notes.js`). Cu text selectat, albă e selecția (nu linia cursorului), iar `workbench.css` o pune pe o cutie neagră opacă, cu o margine subțire în jurul formei întregi și colțurile exterioare rotunjite (clasele `*-radius` ale `editor.roundedSelection`; bucățile de 10px de la colțurile interioare sunt ascunse); antetele pliate n-au banda albastră pe tot rândul (`editor.foldingHighlight: false`); tot de acolo, în prezentare: săgețile de pliere doar în gutter, mereu vizibile, cu glifele codicon, iar `⋯`-ul de după un rând pliat dispare (doar glifa: span-ul rămâne, gol, ca VS Code să poată măsura cursorul de la capătul rândului); pe rândul cursorului, săgeata unui bloc pliat clipește încet în galben; în secțiunea cursorului, gri (70%) sunt doar liniile de deasupra cursorului, cele de dedesubt sunt estompate (30%) ca restul fișierului, ca sala să nu citească înainte; click pe rotiță, oriunde în fereastră, e clicker-ul: pe un antet pliat îl desface și coboară pe primul copil, altfel coboară pe următoarea linie ne-goală (din ultima linie a secțiunii, peste gol, la capitolul următor) — `workbench.js` apasă intrarea ascunsă `advance`, care există doar în mod, deci în afara lui rotița rămâne ⌘-click; la intrare fișierul activ se mărește ca la ⌘-scroll (`editor.action.fontZoomIn`, pas cu pas) cât încă încape pe lățime cea mai lungă linie a lui — doar mărește, iar ieșirea desface pașii; liniile pleacă spre `workbench.js` în textul intrării ascunse `fit`, el le măsoară cu fontul editorului și apasă `zoomin` / `zoomout` |
| `talk-notes.js` | oglindește notițele sesiunii pe telefoanele din sală (tab-ul Notes din `talk.html`, training-assistant): pentru `.txt`-ul activ trimite daemonului de training (`POST 127.0.0.1:1234/notes/live`) cursorul, selecția, antetele pliate și textul (doar când s-a schimbat), plus `focused` când fereastra e în față — semnalul că Victor prezintă din notițe, nu din slide-uri. Daemonul acceptă doar notițele sesiunii curente. Ce e pliat nu se poate citi din API: se deduce din golurile din `visibleRanges` (doar în viewport; restul își ține ultima stare), iar Collapse All / Expand All din title bar trec pe aici ca să știe tot fișierul. Partea pură: `node --test test/talk-notes.test.js` |
| `notes-append.js` | `POST /notes-append` / `/notes-unappend` pe listener-ul din `relay-terminal.js`: liniile `- 🤖` / `- 📋` ale lui Victor Mac (`VSCodeNotesBridge`) intră în **documentul deschis** al notițelor și se salvează, în loc să fie lipite pe disc sub un editor cu cuvinte nesalvate — de acolo venea conflictul „file is newer”, unde Overwrite arunca linia (4 dec 2026). 404 = fișierul nu e deschis în fereastra asta; `onlyIfDirty` → 409 pe o copie curată, ca fereastra cu modificări nesalvate să câștige. Caret-ul rămâne unde scria Victor. Partea pură: `node --test test/notes-append.test.js`; VS Code izolat: `node test/notes-append.lab.mjs <folder de banc>` |
| `view-log.js`, `view-log.py` | jurnalul de vizualizare: ce linii din ce fișier am avut pe ecran, și când — ca un agent să poată răspunde la „ce am privit/acoperit aseară?" (ex. până unde am ajuns cu notițele unui talk fără înregistrare). Un segment = editorul activ cu aceleași linii vizibile (≥1,5 s, max 2 min), cu cât a stat cursorul pe fiecare linie; doar fereastra focusată, plus cea în Vic Presentation și din spate (`presenting`, `focused: false`), fiindcă e pe proiector. Doar `file:`, fără `.git/`. Textul de atunci intră o dată per conținut în `snapshots/<sha1>.txt` (fișierele cu nume de secret — `.env`, `*secret*`, `*.pem`… — doar logate, fără text). Totul în `~/.victor-vsc/view-log/` (`YYYY-MM-DD.jsonl`, ziua locală în nume, UTC în rânduri), păstrat 8 zile. Citit cu `./view-log.py --day 2026-10-13 --lines [--file X] [--presenting]` sau `--since/--until`. Partea pură: `node --test test/view-log.test.js` |
| `bullets.js` | doar în Vic Presentation (îl cheamă `presentation.js`) și doar cu bifa View › Vic Presentation › Circle Bullets (setarea `victorVsc.presentationCircleBullets`, oprită implicit; comanda `victor-vsc.toggleCircleBullets`), în fișierele text simplu, marcajul de la începutul rândului, alb pe un cerc colorat: `+` verde, `-` roșu, orice alt caracter singur urmat de spațiu albastru (`i`, `=`, `*`…). Aceeași regulă o are pagina de talk de pe telefoane (`static/talk-notes.js` din training-assistant). Cercul e fundalul span-ului semnului, cu `padding` orizontal anulat de `margin` negativ, deci nimic nu se mută și totul rămâne monospace; CSS-ul intră prin `textDecoration`. Partea pură: `node --test test/bullets.test.js` |
| `fold-wave.js` | doar în Vic Presentation (îl cheamă `presentation.js`): pe rândul cursorului, când e un antet pliat, un val galben trece încet prin text de la stânga la dreapta, pornit la fiecare maxim al clipitului galben al săgeții `>` din gutter (aceeași perioadă, 3.2s). O decorație pe caracter, un tip pe coloană (întârzierea animației `victor-fold-wave` din `workbench.css` e în CSS-ul tipului); rândul iese din albul `!important` al cursorului, care ar bate animația. Pliat = deducție din `visibleRanges`, ca în `talk-notes.js`. Partea pură: `node --test test/fold-wave.test.js` |
| `copilot-sessions.js`, `copilot-sessions.py`, `media/copilot-sessions/` | Chat ⋯ › „Show Sessions & Costs" (grupul `4_logs` din `view/title` al `workbench.panel.chat.view.copilot`, lângă „Show Loaded Context"): un tab cu toate sesiunile Copilot de pe Mac (VS Code, CLI, IntelliJ) — oră, titlu, folder, client, model, cost — plus total, grafic de cheltuieli, defalcare pe folder și model; filtre Today/7/30/All, client, folder, căutare. `copilot-sessions.py` adună datele (Python pentru `sqlite3`): costul din `~/.copilot/session-store.db` (`assistant_usage_events`, 1e9 nano = 1 credit = $0.01), clientul din `session-state/<id>/workspace.yaml`, titlul frumos din `Code/agentSessionData/<id VS Code>/session.db` (`customTitle`), legat prin `defaultChatProviderData.sdkSessionId` — id-ul VS Code ≠ id-ul motorului. Folderul = rădăcina git (eval-urile rulează câte o sesiune pe subfolder). Sus, 📅 = calendarul pe zile, verde→roșu (scară radical din ziua maximă), click = o zi, shift-click = interval. **Cache miss-uri**: într-un stream (agentul principal sau un sub-agent), un apel care citește din cache sub jumătate din ce trimisese apelul anterior (≥5k tokeni); „Lost" = tokenii ce trebuiau citiți × (tariful cu care au fost facturați − tariful de cache read), cu tarifele exacte ale apelului din `token_details_json`; cauza: pauză de-a ta ≥5 min / agentul a așteptat un tool sau o aprobare ≥5 min / schimbare de model / context rescris. CSP-ul are `style-src 'unsafe-inline'`: fără el, toate barele și culorile (stiluri inline) dispar pe tăcute. `/usr/bin/python3` (SQLite-ul Apple) nu deschide `mode=ro` bazele WAL ale Copilot — `ro()` cade pe o conexiune simplă. Partea pură: `node --test test/copilot-sessions.test.js` |
| `chat-zoom.js` | ⌘+rotița peste Copilot Chat = zoom doar pe textul din chat (`chat.fontSize` + `chat.editor.fontSize`, același pas, în setările globale; la valoarea implicită cheile dispar). Rotița o prinde `vscode-patch/workbench.js` (listener `wheel` pe `.interactive-session`) și cheamă `victor-vsc.chatZoom` pe puntea `__vicCommands` (apply.sh 3k), deschisă de modulul ăsta în orice fereastră. Paleta: „Victor: Reset Chat Text Size” |
| `dash-list.js`, `plaintext-language-configuration.json` | liste cu `- ` în fișierele text simplu (doar `plaintext`, deci și `Untitled-N`; Markdown și codul rămân neatinse): Enter pe un rând `<indentare>- text` deschide rândul următor cu aceeași indentare + `- `; la mijlocul unui item, coada coboară după marcaj; Enter pe un item gol șterge marcajul și indentarea (lista s-a închis). Ca în Word: Tab cu cursorul oriunde în marcaj (după `-`, în spațiile de după el, până la text; item gol sau nu) mută tot rândul un nivel la dreapta (`editor.action.indentLines`; Shift+Tab e outdent-ul nativ), iar Shift+Enter pe un item deschide un rând fără marcaj, cu cursorul aliniat sub textul itemului. Continuarea e declarativă (`onEnterRules`, în renderer, fără extension host). O regulă onEnter nu poate șterge de pe rândul curent, deci itemul gol e comanda `victor-vsc.endDashList`, legată de Enter doar cât cheia de context `victorVsc.dashItemEmpty` e adevărată; la fel Tab (`victorVsc.dashItemStart` → `victor-vsc.indentDashItem`) și Shift+Enter (`victorVsc.dashItem` → `victor-vsc.continueDashItem`); dacă cheia e în urmă, comanda dă tasta obișnuită mai departe. Partea pură: `node --test test/dash-list.test.js`; taste reale într-un VS Code izolat: `node test/dash-list.lab.mjs <folder de banc>` |
| `copilot-invoke.js` | Ctrl+Space în text simplu / Markdown = o sugestie Copilot la cerere, deși `github.copilot.enable` le ține oprite acolo. Copilot-ul integrat are doi provideri: NES (verifică limba la orice cerere și îl exclude pe celălalt, deci un trigger simplu ajunge doar la el) și Ghost (verifică limba doar la cererile automate). Comanda `victor-vsc.copilotInvoke` cere doar Ghost, pe id: `github.copilot-chat:completions`, **cu litere mici** — un id greșit cade în tăcere pe toți providerii. Setarea nu se atinge. Cât așteaptă, lângă cursor stă o bulă cu fața Copilot și un arc care se învârte (SVG cu SMIL în `globalStorage`); trigger-ul așteaptă chiar cererea, deci bula pleacă când apare ghost text-ul. Test din afară: doar cu fereastra în față — fără focus, VS Code oprește sugestia la blur. Fără sugestie, bula rămâne, cu ochii închiși și fără arc, și se stinge în ~2,5 s (`victor-copilot-nothing` din `workbench.css`): toast-ul „No inline suggestion available” al VS Code nu se vede în Do Not Disturb. Dacă se vede ghost text, extensia nu poate afla din API; întreabă `vscode-patch/workbench.js` prin long-poll (`victor-vsc.nextGhostProbe` → `ghostProbeResult`), care caută `.ghost-text-decoration` în editorul cu focus. Fără răspuns, nu arată nimic. Când Copilot tace (modelul lui de completare, făcut pentru cod, întoarce 0 variante în notițe când e text sub cursor — „4 x 7 = ” primea „28” doar fără text dedesubt), `copilot-lm.js` întreabă un model de chat din Copilot prin `vscode.lm` (`gpt-4o-mini`, ~1 s) cu ~80 de rânduri înainte și ~20 după cursor, și arată răspunsul ca ghost text dintr-un provider propriu (`victorrentea.victor-vsc`, fără groupId: metadata e API propus), care răspunde doar pentru documentul, versiunea și poziția cerute. Modelul ales și timpii: canalul de output „Victor Copilot LM”. Partea pură: `node --test test/copilot-lm.test.js` |
| `reload-window.py` | reîncarcă ferestrele VS Code după instalarea unei versiuni noi (pasul 5) |
| `open-in-browser.py` | deschide un URL în browserul embedded al ferestrei care are folderul curent — vezi mai jos |
| `open-in-editor.py` | deschide un fișier în fereastra care **conține** calea (nu cea din față) și o ridică — vezi mai jos |
| `uri-handler.js` | handler pentru `vscode://victorrentea.victor-vsc/…` — canalul pe care îl are o pagină `file://`, fără server |
| `review-open.js` | deschide o referință din Human Review în fereastra care are **versiunea revizuită** a fișierului (blob-ul de la HEAD-ul ferestrei = blob-ul de la commit-ul review-ului); altfel refuză cu un mesaj și un prompt pentru agent. Fișier modificat local → avertisment pe linia pe care aterizezi. Nu face niciodată checkout |
| `range-focus.js` | o referință `path:from-to` (`endLine` pe `/open-file`, `/review-open` și URI handler) aterizează pe **interval**: selectat, fundal `editor.rangeHighlightBackground`, restul fișierului la opacitate 0.35. Dispare la primul click/tastă/edit al cititorului în editorul ăla, când devine activ alt editor text sau la următoarea referință deschisă (una singură, înlocuită). Partea pură (ce linii se estompează, ce eveniment e al cititorului) e testată cu `node --test test/range-focus.test.js` |
| `comment-focus.js` | `comment: true` (+ `commentLine`) pe `/open-file` și `/review-open`: după range focus, aduce în față **thread-ul de PR** de pe linie (extensia GitHub Pull Requests), expandat și focusat, gata de Reply / Resolve. Nu `workbench.action.focusCommentOnCurrentLine` — ăla dă notificare de eroare când nu e thread (normal în prima secundă, cât se încarcă threadurile) și o extensie nu poate citi `activeCursorHasComment` ca să întrebe întâi; ci `editor.action.nextCommentThreadAction` de pe capătul liniei de deasupra (pe linia 1: `previous…` de la capătul liniei comentariului) — tăcut când nu e nimic, iar selecția care ajunge pe linia comentariului e dovada că a găsit și focusat thread-ul. Reîncearcă ~2 s, apoi rămâne doar range-ul; mișcările lui nu șterg fade-ul (`range-focus.hold`). `GET /editor-state` (read-only) dă fișierul activ, selecția și rezultatul ultimei încercări. Partea pură: `node --test test/comment-focus.test.js` |
| `quick-definition.js` | ⌘-click = Quick Definition din IntelliJ: definiția întreagă (metodă/clasă, cu adnotările de deasupra) într-un hover plutitor, fără word wrap, cu scroll pe ambele axe (`workbench.css` îl recunoaște după comanda din link-ul din antet), în care intri cu mouse-ul; Esc îl închide. Click-ul pe rotiță sare în fișier. Click-ul îl prinde `vscode-patch/apply.sh` (3i) în `gotoDefinition` din bundle — o extensie nu vede butoane de mouse; rotița e un ⌘-click retrimis de `workbench.js` sub flag-ul `__vicDirectDef`. Patch-ul din bundle cere ⌘Q + relansare, nu doar Reload Window |
| `note-search.js` | 🔎 căsuța „Caută în notițe…" din title bar, în stânga lui 🛠 (și ⌘⌥⇧F): caută în **textul** tuturor taburilor text deschise în fereastră, inclusiv `Untitled-NNN` nesalvate (⌘⇧F nu le vede), fără diacritice/majuscule, cu toate cuvintele; rezultate = rânduri grupate pe notiță + linkurile notiței ca bullet-uri `• https://…` (Enter = deschide în browser). Căsuța e o momeală desenată de `workbench.js` (`ensureNotesBox`): apasă intrarea ascunsă `notesearch` și mută focusul în QuickPick. Agenții: `POST /command?id=victor-vsc.revealNote&arg=<cuvinte>` aduce în față prima potrivire. **Victor Search** (⌘Space, Victor Mac) caută tot aici, pe listener-ul din `relay-terminal.js`, și arată exact ce arată căsuța: `GET /note-search?q=…&k=…` → `{notes, count, words, groups: [{note (eticheta tab-ului; la un untitled = primul lui rând), uri, saved, session, modified, open, first, hits: [{line (de la 0), text}], urls}]}` — `searchGroups` e `search` neschimbat (aceleași notițe, aceleași linii, aceeași ordine, cel mult 5 linii per notiță), plus linkurile notiței; taburile deschise + fișierele recente care arată a notițe (`###sesiuni/`, `.txt`, `.md`), textele ținute 3 s (recentele 60 s), un fișier recent care e și tab deschis o singură dată. Răspunde cu grupuri **doar fereastra fără folder**; celelalte spun `notes: false` fără să citească nimic. `POST /note-reveal {uri, line}` pe **același** listener (un `untitled:` există doar în fereastra lui): tab-ul în față, caret-ul pe linie, centrată, fereastra ridicată; 404 pentru un untitled care nu e în fereastră. **Regulile de potrivire au o copie în Swift** (`NoteSearchCore` din victor-mac, pentru căutarea de pe disc cu VS Code închis): cazurile din `test/note-search.test.js` sunt și în `NoteSearchCoreTests` de acolo — cine schimbă `search` schimbă ambele. Fără toleranță la greșeli de tastare. Partea pură: `node --test test/note-search.test.js`; VS Code izolat: `node test/note-search.lab.mjs <folder de banc>` |
| `notes-manifest.js` | 🗂 manifestul notițelor, ca Victor Search să caute în ele **și cu VS Code închis**: fereastra fără folder scrie `~/.walkie-talkie/notes-manifest.json` (`VICTOR_NOTES_MANIFEST` îl mută, pentru banc) — `{version, writtenAt, pid, tabs: [{uri, label, kind: saved｜untitled, path?, backup?, text?, session, modified, dirty}]}` — la orice schimbare de taburi/text/salvare (cel mult o dată la 2,5 s), la 3 s după pornire și la `deactivate`; atomic (temporar + rename). `backup` = fișierul hot exit care ține textul unui untitled sau al unui fișier cu modificări nesalvate (numele lui e un hash, de-aia e nevoie de manifest; primul rând e antetul `<uri> {meta}`); `text` = textul însuși, doar când backup-ul e în urmă față de editor. Măsurat pe banc: VS Code scrie backup-ul la ~0,9 s după ultima tastă și îl golește pe disc la quit — cuvintele tastate chiar înainte de ⌘Q au ajuns în backup, iar toate backup-urile din manifest existau după închidere. Un untitled gol, fără backup, nu intră. Backup-urile se citesc din user-data-dir-ul **instanței** (`globalStorageUri/../../../Backups`), nu din cel fix al lui Code. Partea pură: `node --test test/notes-manifest.test.js`; VS Code izolat (scrie, quit, citește discul, repornește, reveal pe untitled): `node test/notes-manifest.lab.mjs <folder de banc>` |
| `open-notes.js` | Explorer-ul ferestrei **fără folder** (cea de notițe): view-ul „Open Files” (`victor-vsc.openNotes`, `when: workbenchState == empty`) cu toate taburile text, cel mai recent modificat sus, ca tabel: nume | dată la final (azi doar ora, altfel doar data, luna prima: `Nov 28`), cu lungimea sub ea ca 3 segmente orizontale subțiri pe lățimea coloanei (câte unul plin la 100 de linii, ca o bară de progres); notițele de sesiune (sub `###sesiuni/` din Drive) au numele galben; click = tab-ul în față; click pe rotiță = buton „Close” (roșu „Discard & close” pe un tab nesalvat, care se închide fără dialogul de salvare) în rând, centrat sub mouse, deci al doilea click pe rotiță închide tab-ul; plecat de pe rând / Esc / scroll = renunță, fără niciun X în listă; sub listă, secțiunea „Closed”: fișierele **salvate** închise de atunci (un untitled închis nu mai există), cel mai recent sus, estompate, click = redeschis, rotița = „Forget” (în `workspaceState`, max 30; Reload/quit nu închid taburi, deci nu o umplu); hover (150 ms) = tooltip propriu cu primele ~12 rânduri ale notiței (din document, backup-ul hot exit sau disc), cu fontul editorului; peste dată, doar numărul de linii. Îl desenează `vscode-patch/workbench.js` (`ensureNoteTips`) în dreapta sidebar-ului, ca să nu acopere lista: webview-ul nu poate ieși din cutia lui, deci îi spune extensiei rândul de sub mouse, iar workbench.js îl ia prin long-poll pe `victor-vsc.nextNoteTip` (puntea `__vicCommands`). E **webview**, nu TreeView: un TreeItem n-are coloane și nici aliniere la dreapta. Tot în fereastra asta bara de taburi nu există (`showTabs: none` în stratul MEMORY, pus de `presentation.js` prin `offValue` — altfel ieșirea din prezentare l-ar șterge). Panoul nativ „No Folder Opened” se scoate la activare (`workbench.explorer.emptyView.removeView`; click-dreapta pe antet îl aduce înapoi). Data = max(ștampila proprie pusă la fiecare editare și ținută în `workspaceState`, mtime-ul de pe disc). **Nu** mtime-ul backup-urilor hot exit: un Reload Window le rescrie pe toate (măsurat: 148 în 4 s). Fără dată ⇒ sub cele datate, cel mai mare `Untitled-NNN` întâi. Liniile vin din backup-uri (`Backups/<id numeric>/{untitled,file}/`, primul rând = uri-ul), fără să încarce 150 de documente. Partea pură: `node --test test/open-notes.test.js` |
| `window-cycle.js` | ⌃⌥Tab / ⌃⌥⇧Tab = ⌘` / ⌘⇧`: fereastra VS Code următoare / precedentă. VS Code n-are comanda (doar picker-ul `quickSwitchWindow`), iar un extension host nu vede celelalte ferestre — deci trece prin registrul din `~/.walkie-talkie/ide/`: `/ping` pe fiecare, ordonate după calea primului folder, și `/command?id=workbench.action.focusWindow` pe următoarea |
| `comment-close.js` | „×" în bara de titlu a unui thread de comentarii, în dreapta de tot: închide (collapse) thread-ul. ^-ul nativ al VS Code făcea același lucru dar nu se citea ca „închide", deci `vscode-patch/workbench.css` îl ascunde |
| `diff.js` | deschide un fișier ca **diff** (o revizie în stânga, working tree-ul în dreapta), folosit și de `/open-diff` și de handler |
| `update-patch.js` | butonul „🤖Update" din title bar, care îl înlocuiește pe cel albastru al VS Code (ăla rămâne în DOM, ascuns, și „🤖Update" îl apasă după armare): armează un marker, iar după repornire reaplică singur `vscode-patch/apply.sh` (și cheamă Claude dacă o ancoră s-a rupt). Îl reaplică și fără marker, când vede la pornire că patch-ul lipsește (update instalat la quit) — vezi `VSCODE-UPDATE.md` |
| `git-lines.js` | numără liniile schimbate pe grup de SCM și le publică într-o intrare de status bar ascunsă, de unde le ia `vscode-patch/workbench.js` |
| `git.js` | helper-e de git (rădăcină, remote, branșă) folosite de `github-link.js` și `open-file-reporter.js` |
| `github-link.js` | „Copy GitHub Link" din click-dreapta în Explorer, pe branșa curentă |
| `open-file-reporter.js` | raportează fișierul privit către Victor Mac — port al `OpenFileReporter.kt` din plugin-ul `live-coding` |
| `relay-terminal.js` | listener pe loopback prin care Walkie Talkie livrează dictarea în EXACT terminalul legat (`sendText`), în loc de clipboard + ⌘V care ateriza unde e cursorul. Cu tastatura în Copilot Chat, ⌘⌃B leagă **chatul** (`kind: "chat"`): `/send` merge prin `workbench.action.chat.open {query}` în ultimul chat focusat al ferestrei și îl trimite, fără să ridice fereastra; dacă focusul e în chat i-o spune `vscode-patch/workbench.js`, apăsând intrările ascunse `chatin`/`chatout` (o extensie nu poate citi cheia `inChat`); `POST /bind?target=chat` îl leagă fără mouse. `POST /command?id=…` rulează în fereastra aia o comandă dintr-un allowlist (Zen Mode, Vic Presentation, ridicarea ferestrei — `workbench.action.focusWindow`, pentru badge-ul VSC din Human Review; plus `revealInExplorer`, doar cu `&uri=file:…` dintr-un folder al ferestrei, pentru cutiile din tab-ul Structure) — așa se repară/testează o fereastră fără să-i atingi mouse-ul |
| `build-flower-font.py` | generează `icons/victor-icons.woff` (floarea din dropdown-ul de terminale, iconița de unwrap, …): `uv run --with fonttools python build-flower-font.py icons/victor-icons.woff [proof.svg]` |
| `intellij-icon-theme.json`, `icons/` | icon theme-ul expui |
| `app-icon/` | iconița aplicației (negru + margine subțire colorată, în cheia IntelliJ); o instalează `vscode-patch/apply.sh` |

## Ce NU poate o extensie — și unde se rezolvă

O extensie n-are acces la DOM-ul workbench-ului: fontul și densitatea din
Explorer, layout-ul title bar-ului, interceptat click-uri pe UI-ul VS Code.
Pentru astea Victor a ridicat restricția de a modifica aplicația: patch-ul stă
în `vscode-patch/` (`workbench.css`, `workbench.js`, `apply.sh`, `restore.sh`).

Reguli pentru zona asta:

- orice adaugi acolo trebuie să treacă prin `apply.sh`, ca să se reaplice după
  update-urile de VS Code — vezi `VSCODE-UPDATE.md`;
- dacă atingi un fișier din lista `checksums` din `product.json`, recalculează
  checksum-ul în `apply.sh`, altfel apare bannerul „installation appears to be
  corrupt";
- CSP-ul din `workbench.html` acceptă doar `'self'`, deci fișierele injectate se
  copiază în bundle, nu se linkuiesc din `~/workspace`.

Ce ține de setări oficiale rămâne în `package.json` → `configurationDefaults`;
patch-ul e ultima soluție, nu prima.

Excepție: setările citite de **procesul main** al Electron (`window.*` de
deschidere de ferestre — `openFoldersInNewWindow`, `openFilesInNewWindow`, …).
Main-ul parsează doar `settings.json`-ul utilizatorului, deci un
`configurationDefaults` acolo arată corect în UI și nu face nimic. Pentru ele,
`enforceMainProcessSettings()` din `extension.js` scrie valoarea în setările
globale la activare — sursa rămâne versionată aici.

## Deschiderea unui URL în fereastra „asta"

`./open-in-browser.py <url>` arată o pagină în browserul embedded al ferestrei VS Code
care are deschis folderul git curent (`--folder NAME` ca să țintești altul). Există
pentru rapoartele HTML pe care le produc skill-urile: `open` le dă pe mâna Chrome, pe
alt desktop, în timp ce terminalul care le-a construit e chiar în editor.

Trei lucruri măsurate, care arată de ce e scris exact așa:

- **ținta se alege după folder, nu după focus.** Cât timp lucrează un agent, fereastra
  focusată e de obicei alta (Victor se uită în altă parte). Din terminal fereastra
  proprie nu e observabilă — de-aia treaba asta trebuie făcută din interiorul editorului.
- **`env.openExternal` deschide Chrome, nu Browser View-ul nativ.** 1.134 are un browser
  intern, iar `workbench.browser.openLocalhostLinks` (pornit din `configurationDefaults`)
  trimite acolo orice link localhost **click-uit în workbench**. Dar acela e un opener
  contribuit în workbench; `openExternal` dintr-o extensie îl ocolește și ajunge în
  procesul main. Nativul se atinge doar prin API propus (`$openBrowserTab`), interzis unei
  extensii instalate. Deci endpoint-ul folosește `simpleBrowser.api.open` cu
  `ViewColumn.Beside`. Consecință: auto-open → Simple Browser, ⌘-click pe același URL în
  terminal → Browser View. Două browsere embedded pentru aceeași pagină.
- **`file://` nu merge în niciunul.** Iframe-ul Simple Browser e legat de un CSP
  `frame-src *`, iar wildcard-ul nu acoperă schemele non-network: iese panou alb, fără
  nicio eroare. Cine cheamă servește folderul și dă URL-ul de localhost.

## Deschiderea unui fișier în fereastra care îl conține

`./open-in-editor.py /cale/absolută/File.java:120` deschide fișierul în fereastra VS
Code al cărei **workspace folder conține calea**, și o ridică. Acceptă și un
`vscode://file/...` ca argument, deci un link din raport se poate da direct.

Măsurat pe 1.135, cu trei ferestre pe trei checkout-uri ale aceluiași proiect
(`petclinic`, `petclinic-main`, `petclinic-pr`):

- **`open vscode://file/<abs>` rutează deja corect.** Fiecare link a aterizat în
  fereastra care ținea acel checkout, chiar când alta era ultima activă, și forma cu
  slash dublu (`vscode://file//Users/...`, cea emisă efectiv de rapoarte) se comportă
  la fel. Deci scriptul **nu** e un patch pentru cazul obișnuit — nu strica ce merge.
- **Ce nu merge:** o cale pe care n-o deține nicio fereastră deschisă cade pe ultima
  activă. Fișierul e corect (URL-ul poartă calea absolută), dar se deschide într-o
  fereastră care ține alt proiect — iar referința `path:line` de lângă el, lipită în
  Quick Open, se rezolvă în *acel* proiect, unde aceeași cale relativă există cu alt
  conținut. Nu e o eroare, e un fișier plauzibil greșit.
- **Și a doua instanță de VS Code.** LaunchServices știe o singură aplicație; procesul
  main care răspunde rutează doar printre ferestrele *lui*. Registrul de sub
  `~/.walkie-talkie/ide/` e per extension host, deci acoperă instanțe care nu se văd
  între ele.
- **`/ping` publică acum căile absolute ale folderelor** (`folders`), nu doar numele
  primului. Un nume nu e o adresă: două checkout-uri se numesc amândouă `petclinic`.
  Alegerea e pe cel mai lung prefix care se potrivește — fereastra deschisă pe checkout
  bate fereastra deschisă pe folderul de deasupra.
- **`showTextDocument` nu ridică fereastra.** Măsurat: fișierul s-a deschis corect și
  aplicația din față n-a fost schimbată, deci click-ul părea că nu face nimic.
  `/open-file` rulează acum și `workbench.action.focusWindow` — exact ce rulează și
  handler-ul de URL-uri al lui VS Code după ce tratează un `vscode://`.

**Nu se pune mâna pe schema `vscode://` la nivel de OS.** VS Code o folosește pentru
callback-urile lui de OAuth (`vscode://vscode.github-authentication/...`); un alt
handler pe ea ar rupe login-urile în feluri imposibil de diagnosticat mai târziu.
Rutarea stă în afara schemei — în registru și în scriptul ăsta — iar schema rămâne
fallback-ul, cum era.

## `vscode://victorrentea.victor-vsc/…` — canalul unei pagini fără server

Raportul Human Review servit peste http își poate cere singur lucruri de la propria
origine (`/__open__`, `/__open_diff__`). Deschis direct de pe disc din Chrome — cum e
citit în realitate — o pagină `file://` n-are origine de întrebat și n-ajunge la
loopback, deci orice referință degradează la singurul lucru pe care-l mai poate face un
browser: dă un `vscode://file/…` sistemului. Ăla deschide **fișierul**. Nu poate deschide
un **diff**, fiindcă un diff cere partea „înainte" materializată din git, și nicio pagină
nu-și poate face asta singură. Așa a ieșit că un click care promitea un before/after
dădea în tăcere un fișier simplu, și feature-ul părea stricat, nu indisponibil.

`registerUriHandler` acoperă exact golul ăsta, **fără să atingă înregistrarea schemei**:
`vscode://` rămâne a lui VS Code, callback-urile lui de OAuth
(`vscode://vscode.github-authentication/…`) merg mai departe, LaunchServices nu e atins.
Suntem doar încă o extensie către care VS Code rutează o autoritate.

Rute: `/diff?file=<abs>&base=<sha>&line=<n>`, `/open?file=<abs>&line=<n>` și
`/review-open?file=<abs>&line=<n>&sha=<sha>&root=<checkout>&branch=<b>` (aceeași logică e și
`POST /review-open` pe listener, pentru pagina servită).

Ce a costat timp și trebuie știut:

- **Fereastra pe care o alege OS-ul nu e fereastra care deține fișierul.** VS Code livrează
  URI-ul unui singur extension host — în practică al ferestrei ultim-active — și exact
  asta era bug-ul de la care a pornit toată zona. Deci handler-ul **nu** presupune că el e
  cel bun: întreabă registrul din `~/.walkie-talkie/ide/` care fereastră conține calea
  (cel mai lung prefix câștigă) și, când nu e el, predă treaba prin `/open-diff` (sau
  `/open-file` pe calea de rezervă). Măsurat: URI livrat ferestrei `human-review`, diff-ul
  s-a deschis în `petclinic-pr`.
- **Și calea de rezervă trebuie rutată.** Prima variantă deschidea fișierul local când
  refuza diff-ul — adică fix bug-ul inițial cu altă pălărie: fișierul corect, într-o
  fereastră a altui checkout. Acum și rezerva trece prin proprietar.
- **VS Code cere confirmare pentru handler-ele de URI ale extensiilor care nu vin din
  Marketplace** și dialogul apare *în fereastra care primește URI-ul* — invizibil dintr-un
  terminal, deci `handleUri` pur și simplu nu se declanșa și nu scria nimic nicăieri. Nu e
  o eroare, e `dialogService.confirm` care așteaptă. Poarta e
  `didUserTrustExtension()` → storage-ul `extensionUrlHandler.confirmedExtensions` **sau**
  setarea `extensions.confirmedUriHandlerExtensionIds`. Extensia își pune singură id-ul în
  a doua, prin `configurationDefaults`, deci sursa rămâne versionată aici.
- **`base` se validează înainte să ajungă la `git`** (`^[0-9a-fA-F]{7,40}$`), în ambele
  capete. `git` e pornit fără shell, deci nu e vorba de ghilimele — e vorba de
  `--upload-pack=…` venit dintr-un query string pe care orice proces local îl poate
  compune. Verificat: un `base` cu `--upload-pack=touch /tmp/pwned` e respins și fișierul
  se deschide simplu, fără să execute nimic.
- **URL-ul nu e portabil, deci se emite doar unde merge.** Pe o mașină fără extensie un
  `vscode://<publisher>.<ext>/…` moare în loc să degradeze. `build-review-html.py` îl pune
  în `data-diff-uri` doar când găsește extensia instalată (`diff_uri_handler()`;
  `HUMAN_REVIEW_DIFF_URI_HANDLER` forțează în ambele sensuri), iar `href`-ul rămâne
  `vscode://file/…` pentru toată lumea.

**Intrări moarte în registru:** o fereastră care crapă nu apucă să-și șteargă fișierul.
O intrare e crezută doar după ce procesul pe care-l numește răspunde, pe portul lui, cu
token-ul lui. Portul *refuzat* → intrarea se șterge (dovadă că fereastra nu mai e);
timeout → nu se șterge nimic (nu dovedește nimic, iar o fereastră vie rămasă fără
fișier de registru e deconectată de Walkie Talkie până la următoarea activare).

## Memoria lui Claude

Memoria generală (cine e Victor, cum vrea să lucrezi) e în repo-ul privat `victorrentea/assistant`.
Într-o sesiune din cloud, atașează-l la sesiune și urmează-i `CLAUDE.md`-ul. Pe Mac se încarcă singură.
