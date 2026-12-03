#!/usr/bin/env bash
#
# Injectează workbench.css + workbench.js în VS Code și repară checksum-urile.
#
# De rulat DUPĂ FIECARE UPDATE DE VS CODE — update-ul rescrie tot `out/`, deci
# patch-ul dispare fără niciun mesaj. Vezi ../VSCODE-UPDATE.md.
#
#   ./apply.sh            aplică
#   ./apply.sh --watch    aplică + reîncarcă CSS-ul la fiecare 1.5s (pentru reglaje)
#
set -euo pipefail

APP="${VSCODE_APP:-/Applications/Visual Studio Code.app}"
RES="$APP/Contents/Resources/app"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WATCH=0
[[ "${1:-}" == "--watch" ]] && WATCH=1

[[ -f "$RES/product.json" ]] || { echo "Nu găsesc VS Code în $APP" >&2; exit 1; }
[[ -w "$RES/product.json" ]] || { echo "$RES nu e scriibil — rulează cu drepturi pe /Applications" >&2; exit 1; }

# Înălțimea rândului din Explorer, în px logici. VS Code o ține ca o constantă în
# JS și n-o expune ca setare; din fabrică e 23.4 (nu 22, cum era în versiunile mai
# vechi — de-aia rândurile păreau mai aerisite decât în IntelliJ). 22 e pasul măsurat
# în IntelliJ pe 26 aug 2026, cu cele două ferestre una lângă alta pe același monitor:
# 13 rânduri consecutive, (508-243)/12 = 22.08 la IntelliJ față de (537-279)/11 = 23.45
# la VS Code. Vezi ../COLORS.md.
TREE_ROW_HEIGHT="${TREE_ROW_HEIGHT:-22}"

# Marginea pe care layout-ul „floating panels" o adaugă sub status bar
# (`FLOATING_BOTTOM_PADDING = 10` în bundle). Bara e 22px + marginea asta; cu 0
# footerul ajunge la înălțimea celui din IntelliJ.
STATUS_BAR_FLOATING_PADDING="${STATUS_BAR_FLOATING_PADDING:-0}"

# Lățimea barei de activități (Explorer, Search, …) — doar cutia iconițelor; peste ea
# layout-ul „floating panels" mai adaugă un gutter de 8px, deci pe ecran banda are
# ACTIVITY_BAR_WIDTH + 8. Cu `workbench.activityBar.compact` pornit (cazul lui Victor)
# constanta citită e FLOATING_COMPACT_ACTIVITYBAR_WIDTH, nu cea normală.
# 28 e din fabrică: bandă de 36px cu iconiță de 16 => 10px de o parte și de alta.
# Măsurat pe 26 aug 2026, strip-ul de tool windows din IntelliJ are 34px cu aceleași
# iconițe de 16 => 9px, adică practic la fel; de-aia rămâne pe 28. Dacă vrei spațiul
# chiar la jumătate: ACTIVITY_BAR_WIDTH=18 ./apply.sh (bandă 26px, 5px de fiecare parte).
ACTIVITY_BAR_WIDTH="${ACTIVITY_BAR_WIDTH:-28}"

# Înălțimea title bar-ului cu command center pornit — 35px din fabrică, tot o
# constantă în bundle. 28 = -20%, cât încape fix pastila de 22px cu aer.
TITLE_BAR_HEIGHT="${TITLE_BAR_HEIGHT:-28}"

# Pasul cu care se schimbă `terminal.integrated.fontSize` la zoom (⌘+scroll în
# terminal, plus comenzile Increase/Decrease Font Size). Din fabrică e 1px, adică
# ~9% dintr-un corp de 11px — prea gros ca să nimerești mărimea potrivită la
# proiector. Setarea e `type:"number"` în schema VS Code, deci acceptă și fracții;
# singurul lucru codat în bundle e pasul.
TERMINAL_ZOOM_STEP="${TERMINAL_ZOOM_STEP:-0.5}"

VSCODE_RES="$RES" PATCH_DIR="$HERE" VICTOR_WATCH="$WATCH" ROW_H="$TREE_ROW_HEIGHT" SB_PAD="$STATUS_BAR_FLOATING_PADDING" ACT_W="$ACTIVITY_BAR_WIDTH" TITLE_H="$TITLE_BAR_HEIGHT" ZOOM_STEP="$TERMINAL_ZOOM_STEP" python3 - <<'PY'
import base64, collections, hashlib, json, os, re, shutil, sys

res   = os.environ['VSCODE_RES']
src   = os.environ['PATCH_DIR']
watch = os.environ['VICTOR_WATCH'] == '1'

wb    = os.path.join(res, 'out/vs/code/electron-browser/workbench')
html  = os.path.join(wb, 'workbench.html')
if not os.path.isfile(html):
    sys.exit(f'Nu găsesc {html} — VS Code și-a mutat iar entry point-ul, patch-ul trebuie refăcut.')

# 1. fișierele noastre, copiate lângă workbench.html ca să fie 'self' pentru CSP.
#    Un <link href="file:///..."> ar fi respins de Content-Security-Policy.
css = open(os.path.join(src, 'workbench.css'), encoding='utf8').read()
open(os.path.join(wb, 'victor-workbench.css'), 'w', encoding='utf8').write(css)
js = open(os.path.join(src, 'workbench.js'), encoding='utf8').read()
js = js.replace('const VICTOR_WATCH = false;', f'const VICTOR_WATCH = {"true" if watch else "false"};')
open(os.path.join(wb, 'victor-workbench.js'), 'w', encoding='utf8').write(js)
#    Fundalul din „Vic Presentation" — tot lângă workbench.html, din același motiv.
bg = open(os.path.join(src, 'presentation-bg.jpg'), 'rb').read()
open(os.path.join(wb, 'victor-presentation-bg.jpg'), 'wb').write(bg)

# 1b. amprenta conținutului, pusă în URL. Fără ea renderer-ul servea CSS-ul din
#     cache la Reload Window (URL identic = același fișier pentru el), așa că
#     regulile noi „nu se aplicau" deși pe disc erau — ore pierdute căutând în
#     selectoare o problemă care era de cache.
stamp = hashlib.sha256((css + js).encode() + bg).hexdigest()[:8]

# 2. injectare idempotentă: întâi scoatem blocul vechi (dacă e), apoi îl punem la loc.
#    Așa nu ținem un backup care s-ar învechi la primul update de VS Code.
BEGIN, END = '<!-- victor-vsc:start -->', '<!-- victor-vsc:end -->'
doc = open(html, encoding='utf8').read()
#    Ștergerea ia și indentarea și newline-ul liniei, altfel fiecare rulare lăsa în
#    urmă o linie goală: fișierul creștea, checksum-ul ieșea altul, și `apply.sh`
#    rulat de două ori la rând raporta „checksum actualizat: workbench.html" fără
#    să se fi schimbat nimic real. `\n{3,}` de dinainte de `</html>` curăță ce au
#    adunat rulările vechi, ca rezultatul să fie identic la bit de-acum înainte.
doc = re.sub(r'[ \t]*' + re.escape(BEGIN) + r'.*?' + re.escape(END) + r'[ \t]*\n?', '', doc, flags=re.S)
doc = re.sub(r'\n{3,}(?=</html>)', '\n\n', doc).rstrip() + '\n'

block = (f'{BEGIN}\n'
         f'\t<link rel="stylesheet" href="./victor-workbench.css?v={stamp}" data-victor-css>\n'
         f'\t<script src="./victor-workbench.js?v={stamp}" type="module"></script>\n'
         f'\t{END}')
if '</html>' not in doc:
    sys.exit('workbench.html nu are </html> — nu ating nimic.')
doc = doc.replace('</html>', block + '\n</html>')
open(html, 'w', encoding='utf8').write(doc)

# 3. înălțimea rândului din Explorer, o constantă în bundle-ul minificat.
#    Ancora e string-ul de registry dinaintea ei — numele minificate (`Bgt`) se
#    schimbă la fiecare release, string-ul nu. Dacă ancora nu mai prinde, tace și
#    strigă, nu modifică la întâmplare.
row_h = os.environ['ROW_H']
bundle = os.path.join(res, 'out/vs/workbench/workbench.desktop.main.js')
src_js = open(bundle, encoding='utf8').read()
anchor = '"workbench.registry.explorer.fileContributions"'
at = src_js.find(anchor)
if at < 0:
    print('   ATENȚIE: nu găsesc delegatul Explorer-ului, înălțimea rândului rămâne cea din fabrică')
else:
    m = re.search(r'ITEM_HEIGHT=([\d.]+)', src_js[at:at + 4000])
    if not m:
        print('   ATENȚIE: ancora e acolo, dar ITEM_HEIGHT nu — înălțimea rândului rămâne neatinsă')
    elif m.group(1) != row_h:
        i = at + m.start(1)
        src_js = src_js[:i] + row_h + src_js[i + len(m.group(1)):]
        open(bundle, 'w', encoding='utf8').write(src_js)
        print(f'   rând Explorer: {m.group(1)} -> {row_h}')

# 3b. marginea de sub status bar, tot o constantă în bundle. Ancora e numele ei,
#     dar CU `this.` în față: din 1.137 mai există una, `COMPACT_DENSITY_FLOATING_
#     BOTTOM_PADDING=4` (folosită când `window.density.layout` e "compact"), în
#     care numele cerut intră ca sufix. Aici e a doua în fișier, deci `search` a
#     nimerit-o pe cea bună din noroc — `this.` face alegerea explicită.
sb = os.environ['SB_PAD']
m = re.search(r'this\.FLOATING_BOTTOM_PADDING=([\d.]+)', src_js)
if not m:
    print('   ATENȚIE: nu găsesc FLOATING_BOTTOM_PADDING, footerul rămâne cel din fabrică')
elif m.group(1) != sb:
    src_js = src_js[:m.start(1)] + sb + src_js[m.end(1):]
    open(bundle, 'w', encoding='utf8').write(src_js)
    print(f'   margine sub status bar: {m.group(1)} -> {sb}')

# 3b-bis. lățimea barei de activități. Cu „floating panels" pornit layout-ul citește
#     FLOATING_*_ACTIVITYBAR_WIDTH, nu ACTIVITYBAR_WIDTH (ăla rămâne pentru layout-ul
#     clasic, deci nu-l atingem), iar cu bara compactă pornită pe cea COMPACT.
#     Numele constantei e destul de rar ca să fie ancoră.
act_w = os.environ['ACT_W']
m = re.search(r'FLOATING_COMPACT_ACTIVITYBAR_WIDTH=([\d.]+)', src_js)
if not m:
    print('   ATENȚIE: nu găsesc FLOATING_COMPACT_ACTIVITYBAR_WIDTH, bara de activități rămâne cea din fabrică')
elif m.group(1) != act_w:
    src_js = src_js[:m.start(1)] + act_w + src_js[m.end(1):]
    open(bundle, 'w', encoding='utf8').write(src_js)
    print(f'   lățime bară de activități: {m.group(1)} -> {act_w}')

# 3c. înălțimea title bar-ului. În bundle e o variabilă minificată (`mte=35` pe
#     1.134, `$oe=35` pe 1.137), al cărei nume se schimbă la fiecare release — o
#     găsim prin locul în care e folosită, care e stabil: title bar-ul o alege în
#     `minimumHeight`, cu `this.isCommandCenterVisible…?<nume>:<altceva>`.
#     Două lucruri despre `<nume>`, ambele plătite pe 1.137: poate conține `$`,
#     care NU e `\w` (de-aia clasa e `[\w$]`, și de-aia definiția nu se poate căuta
#     cu `\b` — între un spațiu și un `$` nu există graniță de cuvânt), și partea
#     de după `:` s-a schimbat din `30` într-un `this.macTitlebarSize` în varianta
#     nativă, deci nu mai e bună ca ancoră.
title_h = os.environ['TITLE_H']
m = re.search(r'this\.isCommandCenterVisible(?:\|\|[\w$]+)?\?([\w$]+):', src_js)
if not m:
    print('   ATENȚIE: nu găsesc înălțimea title bar-ului, rămâne cea din fabrică')
else:
    name = m.group(1)
    m2 = re.search(r'(?:^|[^\w$.])' + re.escape(name) + r'=(\d+(?:\.\d+)?)[,;]', src_js)
    if not m2:
        print(f'   ATENȚIE: {name} e folosit, dar nu găsesc unde e definit — title bar neatins')
    elif m2.group(1) != title_h:
        src_js = src_js[:m2.start(1)] + title_h + src_js[m2.end(1):]
        open(bundle, 'w', encoding='utf8').write(src_js)
        print(f'   înălțime title bar: {m2.group(1)} -> {title_h}')

# 3d. marginea pe care editorul o ține deasupra cursorului cât timp sticky scroll
#     e pornit. Din fabrică e `maxLineCount` — PLAFONUL configurat — nu numărul de
#     rânduri lipite chiar acum, deci cu plafonul urcat la 8 (nivelurile de ## din
#     .md, clasa + nested + metoda din .java) fiecare tastă apăsată sus în viewport
#     ar scrola 8 rânduri. Îl întrebăm întâi pe `__victorStickyLines` din
#     victor-workbench.js, care numără ce se vede; dacă lipsește, `??` cade înapoi
#     pe valoarea din fabrică, deci patch-ul e inofensiv fără scriptul injectat.
STICKY_OLD = 'this._stickyScrollEnabled?this._maxNumberStickyLines:0'
STICKY_NEW = 'this._stickyScrollEnabled?(globalThis.__victorStickyLines?.(this)??this._maxNumberStickyLines):0'
if '__victorStickyLines' in src_js:
    pass                       # deja aplicat (bundle nerescris de un update)
elif src_js.count(STICKY_OLD) != 1:
    print('   ATENȚIE: nu găsesc marginea de reveal a sticky scroll-ului — '
          'lasă editor.stickyScroll.maxLineCount pe 1, altfel sare ecranul la tastat')
else:
    src_js = src_js.replace(STICKY_OLD, STICKY_NEW)
    open(bundle, 'w', encoding='utf8').write(src_js)
    print('   margine sticky scroll: maxLineCount -> numărul real de rânduri lipite')

# 3d-bis. rezultatele testelor, ierarhic — ca în IntelliJ.
#     `getTaskChildren` din panoul „Test Results" trece o singură dată prin lista
#     PLATĂ `result.tests` și scoate câte un rând pentru fiecare, deci clasele
#     @Nested de JUnit 5 și metodele lor ies frați, una sub alta. Rescriem
#     expresia ca să întrebe întâi `__victorNestTestResults` din
#     victor-workbench.js, care reconstruiește arborele din prefixele de extId;
#     `?.()` + `??` fac ca lipsa funcției (sau o excepție în ea) să cadă înapoi
#     pe `Iterable.map`, adică pe lista plată din fabrică.
#     Numele minificate se schimbă la fiecare release, deci ancora e forma
#     expresiei — element + incompressible + children —, nu numele.
#     Numele minificate pot fi și `$` sau `$e` — `\w` NU le prinde (aceeași
#     capcană ca la title bar pe 1.137.0), deci identificatorul se scrie cu ID.
ID = r'[A-Za-z_$][A-Za-z0-9_$]*'
NEST = re.compile(
    r'({0})=({0})\.map\(({0}),({0})=>\(\{{element:({0})\.getOrCreate\(\4,\(\)=>new ({0})'
    r'\(({0}),\4,({0})\)\),incompressible:!0,children:({0})\(\7,\4,\8\)\}}\)\)'.format(ID))
if '__victorNestTestResults' in src_js:
    pass                       # deja aplicat (bundle nerescris de un update)
else:
    m = NEST.search(src_js)
    if not m:
        print('   ATENȚIE: nu găsesc lista de rezultate din panoul Test Results — '
              'testele @Nested rămân plate')
    else:
        node = ('{0}=>({{element:{1}.getOrCreate({0},()=>new {2}({3},{0},{4})),'
                'incompressible:!0,children:{5}({3},{0},{4})}})').format(
                    m.group(4), m.group(5), m.group(6), m.group(7), m.group(8), m.group(9))
        new = '{ne}=globalThis.__victorNestTestResults?.({j},{node})??{It}.map({j},{node})'.format(
            ne=m.group(1), It=m.group(2), j=m.group(3), node=node)
        src_js = src_js[:m.start()] + new + src_js[m.end():]
        open(bundle, 'w', encoding='utf8').write(src_js)
        print('   rezultate de test: listă plată -> arbore (clasele @Nested devin părinți)')

# 3e. butoanele de markdown din bara de titlu. VS Code contribuie patru („Open
#     Preview to the Side", „Open as Preview", „Show Source", „Reopen as Source
#     File"), iar extensia are acum unul singur care le face pe toate — pe tab-ul
#     din față, în ambele sensuri. Trei dintre ele arătau spre aceeași direcție ca
#     al nostru, deci colțul avea trei butoane pentru două stări; și, pentru că
#     VS Code sortează un grup după `order` și, la egalitate, ALFABETIC după titlu,
#     „Open as Preview" cădea înaintea lui „Open Changes" (git) iar „Reopen as
#     Source File" după el — adică butonul sărea cu o lățime de icon la fiecare
#     click, și încă una după cum fișierul avea sau nu modificări în git.
#     Le scoatem din `editor/title`. Comenzile rămân înregistrate: paleta și
#     ⌘K V / ⌘⇧V merg mai departe, doar iconițele dispar din bară.
#     `restore.sh` le pune la loc exact cum erau.
md_manifest = os.path.join(res, 'extensions/markdown-language-features/package.json')
MD_HIDE = {'markdown.showPreviewToSide', 'markdown.reopenAsPreview',
           'markdown.showSource', 'markdown.reopenAsSource'}
if not os.path.isfile(md_manifest):
    print('   ATENȚIE: nu găsesc extensia markdown, butoanele ei rămân în bară')
else:
    man = json.load(open(md_manifest, encoding='utf8'))
    menus = man.get('contributes', {}).get('menus', {})
    items = menus.get('editor/title', [])
    dropped = [it['command'] for it in items if it.get('command') in MD_HIDE]
    if dropped:
        # Le punem deoparte ÎN manifest, nu în `restore.sh`: acolo ar însemna patru
        # `when`-uri copiate de mână, care rămân în urmă la primul release în care
        # VS Code le schimbă, și restaurarea ar reintroduce condiții vechi. Cheia e
        # necunoscută schemei, deci VS Code o ignoră; după un update al aplicației
        # nici nu mai există, și atunci nu e nimic de restaurat.
        man['_victorMarkdownTitleItems'] = [it for it in items if it.get('command') in MD_HIDE]
        menus['editor/title'] = [it for it in items if it.get('command') not in MD_HIDE]
        json.dump(man, open(md_manifest, 'w', encoding='utf8'), indent='\t')
        # Manifestele extensiilor built-in sunt citite dintr-un cache validat pe
        # mtime-ul FOLDERULUI extensiei; pe APFS o scriere în fișier nu-l atinge,
        # deci fără cele două linii de mai jos VS Code ar servi mai departe
        # varianta veche și patch-ul ar părea că n-a făcut nimic.
        os.utime(os.path.dirname(md_manifest))
        import glob as _glob
        for c in _glob.glob(os.path.expanduser(
                '~/Library/Application Support/Code*/Cached*/**/builtin'), recursive=True):
            os.remove(c)
        print('   butoane markdown scoase din bara de titlu:',
              ', '.join(c.split('.')[-1] for c in dropped))

# 3f. pasul de zoom al terminalului, tot o constantă din bundle. Din fabrică VS Code
#     sare cu 1px de `terminal.integrated.fontSize` la fiecare notch de ⌘+scroll și
#     la fiecare Increase/Decrease Font Size; cu TERMINAL_ZOOM_STEP=0.5 pasul se
#     înjumătățește. Setarea e `type:"number"` în schemă, deci fracțiile sunt legale.
#     Trei locuri, toate în jurul contribuției `terminal.mouseWheelZoom`:
#       - mouse fizic: fontSize + (±1) la fiecare notch;
#       - trackpad: notch-urile se acumulează întâi (`Math.ceil(|Δ|/5)`), deci se
#         înmulțește rezultatul acumulat, nu incrementul;
#       - comenzile `fontZoomIn` / `fontZoomOut`: fontSize ± 1.
#     Numele minificate se schimbă la fiecare release, deci ancora e forma expresiei
#     plus string-urile din jur, nu numele. Regexurile prind și varianta deja
#     patch-uită, ca să poți schimba pasul rulând scriptul din nou.
zoom_step = os.environ['ZOOM_STEP']
zoom_hits = []

def patch_zoom(pattern, repl, label):
    global src_js
    m = re.search(pattern, src_js, re.S)
    if not m:
        print(f'   ATENȚIE: nu găsesc {label} — pasul de zoom rămâne cel din fabrică')
        return
    new = m.expand(repl)
    if new != m.group(0):
        src_js = src_js[:m.start()] + new + src_js[m.end():]
        zoom_hits.append(label)

patch_zoom(r'(\w+)=(\w+)\.deltaY>0\?-1:1,(\w+)=this\._clampFontSize\(this\._getConfigFontSize\(\)\+\1(?:\*[\d.]+)?\)',
           r'\1=\2.deltaY>0?-1:1,\3=this._clampFontSize(this._getConfigFontSize()+\1*' + zoom_step + ')',
           'zoom-ul de wheel cu mouse fizic')

patch_zoom(r'(\w+)=Math\.ceil\(Math\.abs\((\w+)/5\)\),(\w+)=\2>0\?-1:1,(\w+)=\1\*\3(?:\*[\d.]+)?,',
           r'\1=Math.ceil(Math.abs(\2/5)),\3=\2>0?-1:1,\4=\1*\3*' + zoom_step + ',',
           'zoom-ul de wheel cu trackpad')

for _cmd, _sign in (('fontZoomIn', '+'), ('fontZoomOut', '-')):
    patch_zoom(r'("workbench\.action\.terminal\.' + _cmd + r'".{0,400}?getValue\("terminal\.integrated\.fontSize"\).{0,200}?\(\w+'
               + re.escape(_sign) + r')[\d.]+\)',
               r'\g<1>' + zoom_step + ')',
               f'comanda {_cmd}')

if zoom_hits:
    open(bundle, 'w', encoding='utf8').write(src_js)
    print(f'   pas de zoom la terminal -> {zoom_step}px:', ', '.join(zoom_hits))

# 3g. Submeniul „Vic Presentation" în meniul View, lângă Appearance și Editor Layout:
#     înăuntru modul însuși (bifat cât e pornit) și „Circle Bullets" (bifa e setarea
#     `victorVsc.presentationCircleBullets`, citită de bullets.js).
#     Extensiile nu pot contribui în meniul View (singurul `menuBar/*` deschis lor
#     e `menuBar/home`, și acela propus), deci submeniul se adaugă direct în
#     registry, imediat după submeniul Appearance. Comenzile sunt ale extensiei
#     (presentation.js), iar bifele urmează cheia de context pe care o setează ea și
#     `config.*`, pe care VS Code o ține singur pentru orice setare.
#     Alias-urile minificate (`xe` = MenuRegistry, `P` = MenuId) le luăm din
#     ancoră; pe cel al lui ContextKeyExpr îl ia cel mai folosit `precondition:X.and(`.
#     O versiune veche a pasului punea „Vic Presentation" direct în View, ca intrare
#     simplă — o scoatem înainte, ca să nu apară de două ori.
VIC_ID = '"victor-vsc.togglePresentation"'
VIC_SUB = '"victor-vsc.toggleCircleBullets"'
if VIC_SUB in src_js:
    pass                       # deja aplicat
else:
    src_js = re.sub(r'[\w$]+\.appendMenuItem\([\w$]+\.MenubarViewMenu,\{group:"2_appearance",command:\{id:'
                    + re.escape(VIC_ID) + r'[^{}]*\}[^{}]*\}\);', '', src_js)
    m = re.search(r'([\w$]+)\.appendMenuItem\(([\w$]+)\.MenubarViewMenu,\{group:"2_appearance",title:[^{}]*?'
                  r'submenu:\2\.MenubarAppearanceMenu[^{}]*\}\);', src_js)
    ctx = collections.Counter(re.findall(r'precondition:([\w$]+)\.and\(', src_js)).most_common(1)
    if not m or not ctx:
        print('   ATENȚIE: nu găsesc submeniul Appearance din View — „Vic Presentation" rămâne doar pe ⌘F12')
    else:
        reg, ids, ck = m.group(1), m.group(2), ctx[0][0]
        sub = f'{ids}.for("victor-vsc.presentationMenu")'
        item = (f'{reg}.appendMenuItem({ids}.MenubarViewMenu,{{group:"2_appearance",title:"Vic Presentation",'
                f'submenu:{sub},order:3}});'
                f'{reg}.appendMenuItem({sub},{{group:"1_mode",command:{{id:{VIC_ID},'
                f'title:"Vic Presentation",toggled:{ck}.has("victorVsc.presentation")}},order:1}});'
                f'{reg}.appendMenuItem({sub},{{group:"2_options",command:{{id:{VIC_SUB},'
                f'title:"Circle Bullets",toggled:{ck}.equals("config.victorVsc.presentationCircleBullets",!0)}},order:1}});')
        src_js = src_js[:m.end()] + item + src_js[m.end():]
        open(bundle, 'w', encoding='utf8').write(src_js)
        print('   meniul View: + Vic Presentation › (Vic Presentation, Circle Bullets)')

# 3g-bis. „Centered Layout" scos din View › Appearance. E o acțiune din workbench,
#     cu meniul declarat în registerAction2, deci nicio extensie nu-l poate ascunde
#     (nu există `when` pe care să-l controlăm din afară). Golim doar `menu:[…]`
#     al acțiunii: comanda rămâne în paletă și în Customize Layout. Originalul îl
#     ținem lângă, într-un comentariu, ca `restore.sh` să-l pună la loc exact cum
#     era — fără să copiem de mână un `when` care se schimbă de la un release la altul.
m = None if '/*victor-vsc:menu:[' in src_js else re.search(
    r'("workbench\.action\.toggleCenteredLayout",title:.{0,400}?)'
    r'(menu:\[\{id:[\w$]+\.MenubarAppearanceMenu,[^\]]*\])', src_js, re.S)
if m:
    src_js = src_js[:m.start(2)] + 'menu:[]/*victor-vsc:' + m.group(2) + '*/' + src_js[m.end(2):]
    open(bundle, 'w', encoding='utf8').write(src_js)
    print('   meniul View › Appearance: - Centered Layout')
elif '/*victor-vsc:menu:[' not in src_js:
    print('   ATENȚIE: nu găsesc Centered Layout în View › Appearance — rămâne în meniu')

# 3h. stratul de configurare MEMORY, deschis pentru extensie. Fiecare fereastră
#     are în renderer și un strat MEMORY peste setările utilizatorului: per
#     fereastră, nescris pe disc, pierdut la Reload Window. API-ul de extensii
#     nu-l expune, deci „Vic Presentation" (presentation.js) aprindea modul prin
#     setările globale — adică în toate ferestrele deodată. Comanda de aici face
#     doar `configurationService.updateValue(cheie, valoare, 8)` (8 = MEMORY;
#     `null` scoate cheia) și rulează în renderer-ul ferestrei care o cheamă.
#     Alias-urile minificate le luăm din ancore stabile: KeybindingsRegistry din
#     înregistrarea lui `exitZenMode`, IConfigurationService din string-ul cu care
#     e creat decoratorul. Comanda se pune ÎNAINTEA lui `exitZenMode`, unde
#     începe o instrucțiune nouă.
MEM_ID = '"victor-vsc.memoryConfig"'
if MEM_ID in src_js:
    pass                       # deja aplicat
else:
    m = re.search(r'(?<=;)([\w$]+)\.registerCommandAndKeybindingRule\(\{id:"workbench\.action\.exitZenMode"', src_js)
    cfg = re.findall(r'(?:^|[^\w$.])([\w$]+)=[\w$]+\("configurationService"\)', src_js)
    if not m or len(cfg) != 1:
        print('   ATENȚIE: nu găsesc ancorele pentru stratul MEMORY — „Vic Presentation" nu va porni')
    else:
        cmd = (f'{m.group(1)}.registerCommandAndKeybindingRule({{id:{MEM_ID},weight:0,handler(s,o){{'
               f'let c=s.get({cfg[0]});return Promise.all(Object.entries(o||{{}}).map(([k,v])=>c.updateValue(k,v??void 0,8)))}}}});')
        src_js = src_js[:m.start()] + cmd + src_js[m.start():]
        open(bundle, 'w', encoding='utf8').write(src_js)
        print('   comanda victor-vsc.memoryConfig (setări per fereastră)')

# 3i. ⌘-click = Quick Definition (hover plutitor, ca în IntelliJ), click pe rotiță =
#     salt la definiție. Ambele ajung în `gotoDefinition` al lui
#     GotoDefinitionAtPositionEditorContribution — rotița e un ⌘-click retrimis de
#     workbench.js. Le despărțim cu `globalThis.__vicDirectDef`, pe care workbench.js îl
#     ține aprins exact cât dispecerizează click-ul retrimis (`onExecute` →
#     `gotoDefinition` rulează sincron): fără flag (⌘-click adevărat) rulăm comanda
#     extensiei `victor-vsc.quickDefinition` (quick-definition.js) prin ICommandService,
#     luat din accesorul pe care `invokeWithinContext` îl dă oricum. ⌘⌥-click (openToSide)
#     rămâne cum era. Alias-ul lui ICommandService vine din string-ul decoratorului.
QUICK = '"victor-vsc.quickDefinition"'
if QUICK in src_js:
    pass                       # deja aplicat
else:
    src_js = src_js.replace('!globalThis.__vicDirectDef&&', '')   # varianta de dinainte, cu peek
    m = re.search(r'gotoDefinition\([\w$]+,([\w$]+)\)\{return this\.editor\.setPosition\([\w$]+\),'
                  r'this\.editor\.invokeWithinContext\(([\w$]+)=>\{(?=let [\w$]+=!\1&&this\.editor\.getOption\(\d+\)&&!this\.isInPeekEditor\()', src_js)
    cmd = re.findall(r'(?:^|[^\w$.])([\w$]+)=[\w$]+\("commandService"\)', src_js)
    if not m or len(cmd) != 1:
        print('   ATENȚIE: nu găsesc gotoDefinition / ICommandService — ⌘-click sare în fișier ca înainte')
    else:
        side, acc = m.group(1), m.group(2)
        hook = f'if(!{side}&&!globalThis.__vicDirectDef)return {acc}.get({cmd[0]}).executeCommand({QUICK});'
        src_js = src_js[:m.end()] + hook + src_js[m.end():]
        open(bundle, 'w', encoding='utf8').write(src_js)
        print('   ⌘-click: Quick Definition; click pe rotiță: salt la definiție')

# 3j. bannerul „Your Code installation appears to be corrupt", oprit de tot. Pasul 4
#     repară checksum-urile pe disc, dar procesul main le citește din product.json o
#     singură dată, la pornire: după orice apply.sh rulat cu VS Code deschis, fiecare
#     fereastră nouă le compară pe cele vechi din memorie cu bundle-ul nou și scoate
#     bannerul, până la ⌘Q. „Don't Show Again" din rotița lui ține doar pe commit-ul
#     curent. Ancora e numele metodei (nu se minifiază); verificarea rămâne, doar
#     notificarea dispare — logul „Installation has been modified on disk" rămâne.
NOTIFY = '||this._showNotification()}'
if src_js.count(NOTIFY) == 1:
    src_js = src_js.replace(NOTIFY, '}')
    open(bundle, 'w', encoding='utf8').write(src_js)
    print('   bannerul „installation appears to be corrupt" oprit')
elif 'Installation has been modified on disk' in src_js and '_showNotification(){' in src_js \
        and 'this._showNotification()' in src_js:
    print('   ATENȚIE: nu găsesc apelul _showNotification din IntegrityService — bannerul „corrupt" rămâne')

# 3k. puntea workbench.js → extensie. Din DOM, workbench.js putea doar APĂSA intrări de
#     status bar, fără niciun text — dar căsuța de filtrare din antetul „Explorer: Open
#     Files" trebuie să-i trimită extensiei ce tastează Victor. Comanda de aici rulează în
#     renderer și lasă ICommandService în `globalThis.__vicCommands`; extensia o cheamă o
#     dată la activare (open-notes.js), iar de acolo workbench.js execută comenzi cu
#     argumente. Ancorele sunt cele de la 3h (exitZenMode) și 3i (decoratorul commandService).
BRIDGE = '"victor-vsc.exposeCommands"'
if BRIDGE in src_js:
    pass                       # deja aplicat
else:
    m = re.search(r'(?<=;)([\w$]+)\.registerCommandAndKeybindingRule\(\{id:"workbench\.action\.exitZenMode"', src_js)
    cmd = re.findall(r'(?:^|[^\w$.])([\w$]+)=[\w$]+\("commandService"\)', src_js)
    if not m or len(cmd) != 1:
        print('   ATENȚIE: nu găsesc ancorele pentru puntea de comenzi — filtrul din „Open Files" nu merge')
    else:
        src_js = src_js[:m.start()] + (f'{m.group(1)}.registerCommandAndKeybindingRule({{id:{BRIDGE},weight:0,'
                 f'handler(s){{globalThis.__vicCommands=s.get({cmd[0]})}}}});') + src_js[m.start():]
        open(bundle, 'w', encoding='utf8').write(src_js)
        print('   puntea de comenzi workbench.js → extensie')

# 4. checksum-urile din product.json, recalculate din ce e efectiv pe disc.
#    Fără pasul ăsta VS Code arată la fiecare pornire „Your Code installation
#    appears to be corrupt". Algoritmul e cel din sursă: base64(sha256(fișier)),
#    fără '=' la coadă. (Se aplică la pornirea aplicației, nu la reload de
#    fereastră — deci bannerul mai apare o dată, până la următorul ⌘Q.)
pj = os.path.join(res, 'product.json')
prod = json.load(open(pj, encoding='utf8'))
changed = []
for key in list(prod.get('checksums', {})):
    f = os.path.join(res, 'out', key)
    if not os.path.isfile(f):
        continue
    digest = base64.b64encode(hashlib.sha256(open(f, 'rb').read()).digest()).decode().rstrip('=')
    if prod['checksums'][key] != digest:
        prod['checksums'][key] = digest
        changed.append(key.split('/')[-1])
if changed:
    json.dump(prod, open(pj, 'w', encoding='utf8'), indent='\t')
    print('   checksum actualizat:', ', '.join(changed))

print(f'   injectat în {html}' + ('  [watch pornit]' if watch else ''))
PY

# 5. Iconița aplicației: pătrat negru cu margine subțire colorată (vezi
#    ../app-icon/build-icon.py). Update-ul de VS Code rescrie Code.icns, deci
#    pasul ăsta trebuie să treacă pe aici, nu făcut o dată de mână.
ICON_SRC="$HERE/../app-icon/Code.icns"
ICON_DST="$APP/Contents/Resources/Code.icns"
if [[ -f "$ICON_SRC" ]]; then
  if [[ ! -f "$ICON_DST.orig" ]]; then
    cp "$ICON_DST" "$ICON_DST.orig"
  fi
  if ! cmp -s "$ICON_SRC" "$ICON_DST"; then
    cp "$ICON_SRC" "$ICON_DST"
    # LaunchServices ține iconițele într-un cache legat de mtime-ul bundle-ului;
    # fără touch + repornirea Dock-ului, în Dock rămâne cea veche la nesfârșit.
    touch "$APP"
    rm -rf "$HOME/Library/Caches/com.apple.iconservices.store" 2>/dev/null || true
    killall Dock 2>/dev/null || true
    echo "   iconița aplicației înlocuită (original în Code.icns.orig)"
  fi
fi

# 6. Patch-ul mai vechi care golește logo-ul din editorul gol, dacă mai există.
LETTERPRESS="$HOME/.vscode/letterpress-patch/apply.sh"
if [[ -x "$LETTERPRESS" ]]; then
  "$LETTERPRESS" >/dev/null && echo "   letterpress reaplicat"
fi

echo "Gata. Reload Window din paleta de comenzi ca să se vadă (⌘R e legat doar în build-urile de development)."
