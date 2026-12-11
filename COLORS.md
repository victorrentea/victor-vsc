# De ce culorile astea

Valorile stau în `package.json`, la `contributes.configurationDefaults` →
`workbench.colorCustomizations`, pe temele **IntelliJ IDEA Islands Light / Dark**.
`package.json` e JSON strict, deci n-are unde ține comentarii — de-aia
raționamentul e aici. Au venit din `settings.json`-ul meu; extensia e acum
singura sursă, iar orice pun în `settings.json` bate extensia.

## Griul stă pe ramă, nu peste tot

Măsurat pe benzi întregi din screenshot-ul lui IntelliJ, nu ghicit: chrome-ul
(toolbar de sus, stripul de iconițe, status bar) e `#E8EAED` / `#ECEDF0`, iar
**conținutul** — panoul Project, tab-urile, editorul, terminalul — e alb curat
(`#FFFFFF`), respectiv `#1E1F22` pe dark. Contrastul ramă/conținut separă
panourile singur, deci bordurile scad la un fir abia vizibil în loc de liniile
negre de dinainte.

Pe dark asta înseamnă: tool windows `#2B2D30` **doar** pe titluri, headere de
secțiune și status bar; arborele Explorer, panoul de jos și terminalul stau pe
`#1E1F22`, aceeași culoare cu editorul. Bordurile: `#393B40`.

## Potrivirea curentă din Find: ramă, nu cutie (tema dark)

Islands Dark desenează potrivirea curentă ca o cutie opacă `#2B2D30`. Extensia de tokeni
(`gpt-token-counter-live`) colorează selecția în dungi deschise (`#B8D4FF` / `#FFE0A6`) cu
text închis `#1F1F1F` — iar potrivirea curentă e chiar selecția. Cutia opacă acoperea dunga
și rămânea text aproape negru pe gri închis: ilizibil. Acum `editor.findMatchBackground` e
transparent și potrivirea are doar o ramă portocalie (`#F0A030`, în familia portocaliului
celorlalte potriviri): dedesubt se vede dunga de token sau selecția albastră, după caz.

## Dungile de tokeni pe dark: două albastre, textul neatins

Din 11 dec 2026, pe o temă dark, `gpt-token-counter-live` nu mai pune dungile deschise
(albastru/galben, cu text inversat la `#1F1F1F`). În locul lor sunt două albastre închise și
apropiate, `#1E3A6E` / `#2A5190`, iar culoarea textului nu se mai atinge: albul rămâne alb și
culorile de sintaxă rămân. Galbenul lângă albastru obosea ochii și textul de dedesubt se citea
greu. Pe temele light dungile sunt cele deschise de dinainte. Secțiunile de mai sus și de mai jos
explică de ce text închis pe dunga deschisă cerea ramă la Find și word highlight translucid. Pe
dark capcana a dispărut, dar setările rămân, fiindcă sunt corecte în ambele cazuri.

## Word highlight translucid (tema dark)

Aceeași capcană, a doua oară (10 dec 2026): selectai o bucată dintr-un identificator, iar
textul selectat ieșea aproape negru pe gri. Gri-ul era `editor.wordHighlightBackground`
din Islands Dark (`#373B39`, opac) — aparițiile simbolului de sub cursor, adică exact
cuvântul selectat. VS Code desenează decorațiile sortate după `zIndex`, apoi după
`className`: dunga de token (`ced-…`) se pictează prima, `wordHighlight*` peste ea și o
acoperă, dar culoarea textului (`#1F1F1F`) a dungii rămâne. Acum toate trei
(`wordHighlight`, `…Text`, `…Strong`) sunt aceleași culori la alpha 20% (`#9BAB9533`,
`#C86F7733`): pe fundalul editorului (`#1E1F22`) dau exact `#373B39` / `#402F33` de
dinainte, iar peste dungă o nuanțează doar (`#B2CCEA`), deci textul închis se citește.

## Activity bar

Măsurat din stripul IntelliJ: butonul selectat e un pătrat plin `#D9D9DB`
(neselectat `#E9EAEE`) — și **nu** are bară-indicator în stânga, deci
`activityBar.activeBorder` e transparentă în loc s-o las să dubleze marcajul.

## Iconițele de simbol

Culorile de nod din IntelliJ New UI, luate din SVG-urile expui din
[intellij-community](https://github.com/JetBrains/intellij-community)
(Apache-2.0) — nu ghicite. Colorează codicon-urile `symbol-*` pe care le
desenează view-ul JAVA PROJECTS, plus Outline, breadcrumbs și lista de
completare. Varianta dark folosește fișierele `_dark` din aceleași surse.

## Fundalurile din zona de cod

Măsurate din editorul IntelliJ, pe același monitor: fundalurile deschise
non-albe ies `#F5F8FE` (linia curentă) și `#EDEBFB` (identificatorul de sub
cursor). Al treilea din IntelliJ, `#EBFCEE` (highlight de limbaj injectat),
n-are echivalent în VS Code.

Numărul liniei cursorului e alb de tot pe Islands Dark
(`editorLineNumber.activeForeground: #FFFFFF`), mereu, nu doar în Vic Presentation:
pe proiector restul numerelor sunt gri, iar Victor vrea ca sala să găsească
imediat linia despre care vorbește. Pe Islands Light rămâne cel din temă — albul
n-ar avea contrast.

## Roșul de erori din arbore

Numele fișierelor/folderelor cu erori nu mai sunt roșii
(`list.errorForeground` / `list.warningForeground` → culoarea normală de text).
VS Code colorează eticheta **și** badge-ul din același token, deci badge-ul își
pierde și el roșul — nu se pot separa fără CSS. Culorile git rămân.

Decorațiile de Problems sunt de tot oprite în arbore
(`problems.decorations.enabled: false`). Motivul: au `weight` (100 × severitate),
cele git n-au, și ambele urcă la folderele părinte; pe un folder VS Code ia
culoarea decorației cu greutatea cea mai mare. Deci orice folder care conține
un warning oriunde dedesubt (ex. `src/test`) ieșea „alb" (culoarea neutralizată
de mai sus) în loc de albastrul schimbării git — calea până la fișierul modificat
se rupea exact la primul strămoș comun cu un warning. Badge-urile erau deja
oprite (`explorer.decorations.badges: false`), deci decorația de Problems nu mai
aducea nimic vizibil în afară de acest bug.

## Fișierele gitignored: gri, nu portocaliu

`gitDecoration.ignoredResourceForeground` e gri stins în ambele teme
(`#6F737A` pe Islands Dark, `#A0A0A0` pe Islands Light): ce e ignorat de git
(`target`, `.idea`, `.pytest_cache`…) trebuie să se retragă vizual, ca în
IntelliJ. Culoarea din tema Islands Dark era portocalie și se confunda cu
untracked — exact invers față de cât de important e fișierul.

## Culorile VCS

Luate din `DefaultColorSchemesManager.xml` din intellij-community — sursa pe
care o citește IntelliJ însuși. IntelliJ: modificat = albastru, adăugat = verde,
netracked („Unknown") = cărămiziu, ignorat = oliv.

---

## Nu doar culori: sticky scroll pe mai multe niveluri, ca-n IntelliJ

`editor.stickyScroll.maxLineCount` e **8**, nu 1 și nici 5 din fabrică: în `.md`
vrem lipite `#` + `##` + `###`, în `.java` clasa + clasa nested + metoda. Nu e un
număr fix de rânduri, ci un plafon — widget-ul arată doar câte niveluri are
contextul curent, exact ca panoul din IntelliJ. Modelul e `outlineModel`, singurul
care dă ierarhia asta (cel de indentare ar lipi rânduri, nu simboluri).

Plafonul nu putea fi urcat direct, și de-aia stătuse pe 1: cu sticky scroll pornit
editorul refuză să lase cursorul mai sus de o margine calculată în `revealRange`

```js
I = Math.max(cursorSurroundingLines, stickyScrollEnabled ? maxNumberStickyLines : 0)
```

adică din **plafonul configurat**, nu din câte rânduri se văd chiar atunci. Cu 5
din fabrică, orice tastă apăsată pe o linie aflată sus în viewport scrola până la
5 rânduri; cu 8 ar fi fost și mai rău.

Marginea în sine e corectă — fără ea cursorul ajunge sub widget. Greșit e doar de
unde își ia numărul. `vscode-patch/apply.sh` (pasul 3d) rescrie expresia din
bundle în `globalThis.__victorStickyLines?.(this) ?? this._maxNumberStickyLines`,
iar funcția, definită în `vscode-patch/workbench.js`, numără `.sticky-line-content`
din widget-ul editorului respectiv. Într-un fișier plat răspunsul e 0 sau 1, deci
ecranul stă la fel de fix ca pe vremea lui `maxLineCount: 1`; adâncimea o plătim
doar unde widget-ul chiar e adânc.

Dacă un update de VS Code strică ancora, `apply.sh` strigă și `??` cade înapoi pe
comportamentul din fabrică — nu se rupe nimic, doar revine săritura, iar leacul de
urgență e `editor.stickyScroll.maxLineCount: 1`.

---

## Lista de fișiere, potrivită peste IntelliJ

Două valori, ambele măsurate, nu alese din ochi:

| | valoare | unde |
|---|---|---|
| font | Inter **14.3px**, `-webkit-text-stroke: 0.40px` | `vscode-patch/workbench.css` |
| înălțime rând | **22px** | `vscode-patch/apply.sh`, `TREE_ROW_HEIGHT` |
| spațiu iconiță → nume | `padding-right: 4px` | `vscode-patch/workbench.css` |

VS Code ține înălțimea rândului ca o constantă în JS (`ITEM_HEIGHT`, între timp
urcată din fabrică la **23.4**, nu 22 ca în versiunile vechi — de-aia rândurile
începuseră să pară mai aerisite decât în IntelliJ fără să fi schimbat nimic; în
delegatul Explorer-ului) și n-o expune ca setare — de-aia se patchează bundle-ul,
ancorat pe string-ul `"workbench.registry.explorer.fileContributions"`, care
supraviețuiește update-urilor, spre deosebire de numele minificate din jur.

**Cum s-a măsurat**, fiindcă metoda evidentă dă răspunsuri greșite: înălțimea
benzii de cerneală a unui rând include iconița fișierului, care e mai mare decât
textul și diferă între cele două IDE-uri — de trei ori mi-a spus că IntelliJ are
textul mai mare, când de fapt îl avea mai mic. Ce funcționează: **diferența de
lățime dintre două nume din același arbore** (ex. `petclinic-observability` minus
`openspec`). Aia e lățime de text curată — fără iconițe, fără indentare, fără
scala ecranului. Rândurile îngroșate (modulele, în IntelliJ) se sar.

Rezultat, VS Code vs IntelliJ: 102.0 / 101.5 px, 42.0 / 41.0, 60.0 / 60.5, pas
de rând 28.0 / 28.0.

⚠️ Cifrele sunt pentru fereastra cu **zoom-ul curent** (un pas de ⌘+, adică 1.2).
Zoom-ul înmulțește și fontul, și rândul, deci un ⌘0 le micșorează pe amândouă cu
20% și potrivirea se pierde. Dacă schimbi zoom-ul, se remăsoară.

**Remăsurat pe 26 aug 2026**, de data asta cu ambele ferestre pe același monitor
extern de 1x și cu VS Code la zoom 1 — singura configurație în care cifrele se
compară direct, fără scalări de mijloc. Pasul rândului: IntelliJ (508−243)/12 =
**22.08**, VS Code (537−279)/11 = **23.45**. De-aia `TREE_ROW_HEIGHT` a coborât de
la 23.4 la 22. Pe ecranul Retina al laptopului IntelliJ desenează rândul altfel
(acolo ieșise 23.4), deci potrivirea e ținută pentru monitorul extern, cel pe care
stau ferestrele una lângă alta.

### Grosimea și culoarea, nu doar mărimea

Mărimea potrivită nu ajunge — textul tot „nu arată la fel". Celelalte două axe,
măsurate cu ambele ferestre pe **același ecran și aceeași scală** (altfel 1x vs
2x falsifică totul):

| | VS Code | IntelliJ |
|---|---|---|
| culoarea textului (max pe rând) | 210 | 211 |
| acoperire de cerneală | 21.2% | 21.5% |

Reluat pe 26 aug 2026 pe monitorul extern, pe același cuvânt („docs") în ambii
arbori: culoare identică (209,211,217 vs 208,210,216), lățime 32 vs 33px — dar
**masa de cerneală a IntelliJ-ului era cu 26% mai mare** (24256 vs 19190). Adică
nu mărimea era problema, ci grosimea. Randând Inter 14.3px în Chrome headless cu
`-webkit-text-stroke: 0.17px` iese exact cerneala VS Code-ului de atunci (19248),
deci se poate calibra offline, fără reload-uri: 0.40px urcă la 23613, la 3% de
IntelliJ. Peste 0.45 literele se îngroașă vizibil în loc să se umple.
| lățimi pe aceleași nume | 117 / 101 / 118 / 99 | 116 / 99 / 116 / 99 |

- **Culoarea**: `sideBar.foreground: #D0D2D8` — măsurată din IntelliJ, nu luată din
  documentația New UI, care zice `#DFE1E5` și e vizibil mai deschis decât ce
  desenează IDE-ul de fapt.
- **Grosimea**: greyscale-ul workbench-ului dă cu 15% mai puțină cerneală decât
  IntelliJ, iar `subpixel-antialiased` sare cu 10% peste. Niciuna nu nimerește,
  deci: greyscale + `-webkit-text-stroke: 0.17px`, singura pârghie continuă.
  Rezultat: raport 1.015, sub pragul de zgomot al măsurătorii.

Două capcane de măsurare, ambele m-au trimis pe piste greșite:
- **percentila ca „vârf"**: numele lungi au mai mulți pixeli de antialias, care
  trag percentila în jos și fac rândurile să pară mai închise. Max-ul pe rând e
  210 peste tot — nu există nicio inconsistență. Folosește max, nu p99.
- **acoperirea pe o casetă lată**: normalizată pe toată lățimea panoului include
  spațiul gol din dreapta, care diferă între cele două IDE-uri. Se calculează
  strict pe caseta strânsă a cuvântului.

### Footerul (status bar)

`STATUS_BAR_FLOATING_PADDING = 0` în `vscode-patch/apply.sh`. Rezultat măsurat:
**33 px la VS Code, 33 px la IntelliJ**.

Înălțimea footerului nu e nici setare, nici CSS pe care să-l poți bate: în bundle,
partea de status bar are `HEIGHT = 22` **plus** `FLOATING_BOTTOM_PADDING = 10`, o
margine pe care layout-ul nou cu panouri „plutitoare" o adaugă dedesubt, iar
`minimumHeight`/`maximumHeight` returnează suma. Un `height` din CSS n-ar ajuta:
grila workbench-ului pune dimensiunea pe container din JS, deci ai obține o bară
mică într-un spațiu rămas mare. Se patchează constanta, ancorată chiar pe numele
ei — e destul de rar ca să nu se confunde cu altceva.

### `NO_COLOR` scos din terminalele integrate

`"terminal.integrated.env.osx": { "NO_COLOR": null }` în `configurationDefaults`.

VS Code copiază în fiecare terminal integrat mediul procesului **main**, iar acela
e mediul din care a fost pornită aplicația. Dacă VS Code e lansat dintr-un tool
Bash de-al lui Claude Code (`open -a "Visual Studio Code"`, `code .`), moștenește
`NO_COLOR=1` — variabila cu care Claude își ține curată ieșirea uneltelor — și o
predă mai departe la orice shell din panou. Efectul: tot ce respectă `NO_COLOR`
(inclusiv Claude Code în TUI, git, ls, npm) scrie monocrom pe `terminal.foreground`
(#CCCCCC), și rămâne așa până când aplicația e închisă complet și repornită din
Dock — un reload de fereastră nu schimbă mediul procesului main.

`null` înseamnă „șterge variabila", nu „setează pe gol", deci terminalele ies
curate indiferent cum a fost pornit VS Code. Se aplică doar terminalelor **noi**;
cele deja deschise păstrează mediul cu care au pornit.

---

## Gherkin: parametrii pașilor, ca-n IntelliJ

În `.feature`, valorile (`"Potter"`, celulele de tabel, numerele din pași) ies
**verzi**, iar `<placeholder>`-ele din Scenario Outline și capul tabelului din
Examples ies **mov** — aceeași culoare pe ambele capete, ca să se vadă că
`<search>` din pas e coloana `search` din tabel. Pipe-urile sunt gri stins.
Verdele și movul sunt culorile de string și de câmp din tema Islands.

Extensia oficială (`CucumberOpen.cucumber-official`) **n-are gramatică
TextMate deloc**: limbajul `cucumber` e colorat doar prin semantic tokens de la
language server. Fără gramatică, ghilimelele dintr-un pas nu erau nimic, iar
`<search>` venea ca `variable`, pe care tema îl vopsește cu culoarea textului.
Deci:

- `syntaxes/gherkin.tmLanguage.json` e o gramatică întreagă pentru `cucumber`
  (scope `text.gherkin.victor`), culorile ei în
  `editor.tokenColorCustomizations`;
- `editor.semanticTokenColorCustomizations` suprascrie `variable:cucumber`
  (mov) și `parameter:cucumber` (verde — argumentele potrivite cu glue-ul, prin
  `cucumber.glue`), altfel semantic tokens-urile ar acoperi gramatica cu
  culoarea textului;
- `gherkin-params.injection.json` / `gherkin-table.injection.json` pun aceleași
  scope-uri în gramatica lui `alexkrechik.cucumberautocomplete`, pentru când un
  fișier e în modul `feature`. Injecția de tabel exclude `markup.table.cell`:
  fără asta se re-aplica în propria captură, la infinit.

---

## Hint-uri de parametri și conflicte de merge, ca-n IntelliJ New UI

Luate din tema `compassak.intellij-idea-new-ui` (dezinstalată pe 3 dec 2026; Islands
rămâne tema de bază, are mult mai multe reguli de sintaxă), pentru că Islands nu le setează:

- `editorInlayHint.parameter*`: numele parametrilor apar pe o „pastilă” gri, ca
  hint-urile din IntelliJ, nu ca text plutind pe fundalul editorului.
- `merge.*`: la un conflict, blocul „current” e verde, iar „incoming” albastru.
  Pe dark sunt valorile din compassak; pe light, aceleași nuanțe mai deschise.
