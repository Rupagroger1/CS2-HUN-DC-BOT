#!/usr/bin/env bash
# A közösségi 1v1 CS2 játékszerver (Cybrancee, külön szerver a bottól) karbantartása a panel API-n át, kézzel indított
# GitHub-munkafolyamatból (.github/workflows/game-server-cybrancee.yml). A bot szerveréhez nem nyúl.
#
# Műveletek (ACTION):
#   status           - csak lekérdezés: fut-e a szerver, fent van-e a Metamod és a CounterStrikeSharp, be van-e írva a
#                      gameinfo.gi sor, a CounterStrikeSharp legutóbbi naplósorai, a szerver válasza a nyilvános
#                      lekérdezésre (A2S: pálya, játékosok) és az indítási parancs sablonja (titkos értékek nélkül).
#   install-plugins  - a Metamod:Source 2.0 (Linux) és a CounterStrikeSharp (with-runtime, Linux) legfrissebb kiadásának
#                      telepítése a game/csgo mappába, a gameinfo.gi sor beírása, újraindítás és ellenőrzés. Többször is
#                      futtatható: a meglévő fájlokat frissíti, a gameinfo.gi sort csak egyszer írja be. A telepített
#                      csomagok nevét a szerverre is feljegyzi (PLUGINS_VERSION_FILE), és törli a javítás jelölőjét.
#   patch-gameinfo   - csak a gameinfo.gi sor visszaírása és újraindítás (ha egy CS2-frissítés felülírta).
#   update           - CS2-frissítés, ha kell: ha a Steam a szervert elavultnak látja („bad_version”), nincs rajta
#                      játékos és más futás sem dolgozik a szerveren, újraindítja (a Cybrancee indításkor frissít),
#                      visszaírja a gameinfo.gi sort, ha a frissítés kivette, és ellenőrzi. Az ütemezett ellenőrzés is
#                      ezzel kezd (UPDATE_CHECK=true). Ha a szerver a frissítés után nem jön fel (a régi CounterStrikeSharp
#                      összeomlasztja), automatikus javítás: a Metamod és a CounterStrikeSharp legfrissebb kiadása, és
#                      újraindítás; ha még nincs javított kiadás, a következő ellenőrzések újrapróbálják.
#   install-arena    - a K4-Arenas aréna plugin legfrissebb kiadása (a K4-Arenas-Bots kiegészítővel: bot csak páratlan
#                      létszámnál lép be, hogy mindenkinek jusson ellenfél): MySQL-adatbázis a játékszervernek (a panelen, ha még
#                      nincs), a plugin feltöltése, első indítás (ekkor készül a beállítófájl), az adatbázis beírása, a
#                      2v2/3v3 körök kivétele (az ELO csak egy az egy elleni párbajt számol), újraindítás, ellenőrzés.
#   configure-arena  - az aréna beállításai a tulajdonos döntése szerint: csak a puska, AWP, pisztoly és Scout kör
#                      (a !guns menüben csak puska és pisztoly választható), a server.cfg bot_quota sorai kikerülnek
#                      (a botokat a K4-Arenas-Bots kezeli), magyar szövegek (game-server/lang), a
#                      [CS2-HUN] előtag minden nyelven, a CounterStrikeSharp alapnyelve magyar. Újraindítással,
#                      ellenőrzéssel. Az install-arena is alkalmazza (egy frissítés felülírná a nyelvi fájlokat).
#   install-addons   - a kiegészítő pluginok rögzített kiadásai: pályaszavazás (RockTheVote, a pályalista a Workshop-
#                      gyűjteményből), üdvözlő és hirdető üzenetek (Advertisement), admin (CS2-SimpleAdmin a
#                      MenuManager/PlayerSettings/AnyBaseLib függőségekkel, MySQL-lel). Magyar szövegek és üzenetek
#                      (game-server/), [CS2-HUN] előtag, a repó adminlistája (game-server/configs/admins.json), a
#                      játéknapló nem íródik a konzolba (server.cfg: sv_logecho 0). Újraindítással és ellenőrzéssel. Ismételt futtatásra frissíti a pályalistát és a beállításokat.
#   show-config      - csak lekérdezés: a beállítófájlok (server.cfg, a CounterStrikeSharp core.json, a K4-Arenas
#                      beállításai), a pluginok és beállítómappák listája, a letöltött Workshop-pályák, a .NET-futtató
#                      verziója és a lemezhasználat. A jelszavakat, tokeneket elrejti.
#   console          - csak lekérdezés: a panel konzoljának hibái szétválogatva (ismert, ártalmatlan motorzaj vagy
#                      figyelendő), és a CounterStrikeSharp mai naplójának hibái csoportosítva, az okukkal. Ütemezve
#                      3 óránként fut (FAIL_ON_NEW=true): piros, ha az utolsó 3 órában új hiba került a naplóba.
#                      Utána a napló teljesítménysorai (5 percenként), az akadások és a párosítási idők összesítve.
#                      VALUE: egy korábbi nap naplója (ÉÉÉÉHHNN, pl. 20261207), alapból a legfrissebb.
#   try-map          - Workshop-pályák kipróbálása (VALUE: egy vagy több azonosító, vesszővel), mielőtt a gyűjteménybe
#                      kerülnének: csak üres szerveren; egyenként betölti, kiírja az arénák számát (a CS2HUN naplójából)
#                      és a konzol hibáit (a navigációs háló hibája: ott nem lesz bot), utána visszavált a gyűjteményre.
#   load-test        - terheléses próba a létszámhoz (csak üres szerveren): ideiglenesen 64 hely, lépcsőnként N bot
#                      (VALUE, alapból 10,20,30,40,50,60), CPU, memória és a plugin tick-mérése; a végén vissza (set-slots)
#   shadow-test      - az árnyék önellenőrzése botokkal (docs/arnyek-proba.md): csak üres szerveren, újraindítás nélkül.
#                      VALUE: hány percig (1–15, alapból 5), és hány bottal, pl. „5x16” (2–24, alapból 2; 2 fölött a
#                      terhelést is méri). Ha közben játékos lép be, a plugin azonnal abbahagyja.
#   set-slots        - a létszám a game-server/configs/slots.json szerint: a panel MAX_PLAYERS-e = nyilvános + foglalt hely,
#                      a server.cfg-ben sv_visiblemaxplayers = nyilvános (a szerverlistában ennyi látszik); a foglalt helyekre
#                      csak VIP vagy admin léphet be (CS2HUN ReservedSlots.cs). Ha változott valami, újraindít és ellenőriz.
#   set-collection   - a Workshop-gyűjtemény (VALUE: a gyűjtemény azonosítója) beállítása a szerver indítási adatai közé:
#                      a szerver ennek a pályáiról indul. Újraindítással; utána megvárja, hogy a szerver (a pályák
#                      letöltése után) válaszoljon a lekérdezésre, és kiírja a futó pályát.
#   test-mode        - próbaüzem a dupla fegyverelővétel kereséséhez (docs/ujraepites.md, 2026-12-21). VALUE:
#                      csak-sajat: a CS2HUN-on kívül minden CounterStrikeSharp-plugin félrekerül (plugins/disabled,
#                      jelölőfájllal: TEST_MARKER), újraindítással; vissza: a félretett pluginok vissza, újraindítással.
#                      Semmit nem töröl. Próbaüzem alatt az install-addons nem fut (előbb: vissza).
#   backup           - mentés a szerver újraépítése előtt (és bármikor): a játékszerver adatbázisa (mysqldump), az addons
#                      és cfg mappa és a gameinfo.gi becsomagolva, mind a szerver BACKUP_DIR mappájába; ha a csomag enged,
#                      egy zárolt panel-mentés is erről a mappáról. Nem töröl, nem ír felül, nem indít újra. A naplóba
#                      csak nevek, méretek és sorszámok kerülnek (a repó nyilvános). VALUE: a mentés neve (pl. regi-szerver).
#
# A szerver lekérdezése (A2S_INFO, UDP) a GitHub-gépről megy, az a2s_info.py segédszkripttel (Python 3, csomag nélkül).
#
# Bemenet (környezeti változók): PANEL_URL, SERVER_ID, PANEL_API_KEY (GitHub secret), ACTION, VALUE, DRY_RUN.
# A titkokat (API-kulcs) sosem írja ki.
set -euo pipefail

: "${PANEL_URL:?PANEL_URL hiányzik}"
: "${SERVER_ID:?SERVER_ID hiányzik}"
ACTION="${ACTION:-status}"
DRY_RUN="${DRY_RUN:-false}"

if [[ -z "${PANEL_API_KEY:-}" ]]; then
  echo "::error::A PANEL_API_KEY secret nincs beállítva (GitHub repo -> Settings -> Secrets and variables -> Actions)."
  exit 1
fi

API="${PANEL_URL%/}/api/client/servers/${SERVER_ID}"
CSGO_DIR="/game/csgo"
GAMEINFO="${CSGO_DIR}/gameinfo.gi"
METAMOD_LINE="Game	csgo/addons/metamod"
# A letöltési címek és a várakozás üteme a próbához (kamu panel) felülírható; élesben az alapértékek kellenek.
MMS_DROP="${MMS_DROP:-https://mms.alliedmods.net/mmsdrop/2.0}"
GITHUB_API="${GITHUB_API:-https://api.github.com}"
CSS_REPO="roflmuffin/CounterStrikeSharp"
K4_REPO="KitsuneLab-Development/K4-Arenas"
CSS_DIR="${CSGO_DIR}/addons/counterstrikesharp"
# Az automatikus javítás jegyzetei a szerveren: a telepített Metamod- és CounterStrikeSharp-csomag neve (install-plugins
# írja), és a jelölő, ha egy CS2-frissítés után a szerver nem jött fel (a következő ellenőrzések ebből tudják, hogy
# újra kell próbálni).
PLUGINS_VERSION_FILE="${CSS_DIR}/cs2hun-installed.txt"
REPAIR_MARKER="${CSS_DIR}/cs2hun-repair-pending.txt"
K4_CONFIG="${CSS_DIR}/configs/plugins/K4-Arenas/K4-Arenas.json"
K4_LANG_DIR="${CSS_DIR}/plugins/K4-Arenas/lang"
CORE_CONFIG="${CSS_DIR}/configs/core.json"
POLL_SECONDS="${POLL_SECONDS:-10}"
VERIFY_TIMEOUT_SECONDS="${VERIFY_TIMEOUT_SECONDS:-180}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# A játékszerverre kerülő saját fájlok (pl. magyar nyelvi fájlok) a repóban: game-server/
GAME_FILES_DIR="${GAME_FILES_DIR:-$(cd "${SCRIPT_DIR}/../.." && pwd)/game-server}"
# Az aréna körei (a K4-Arenas round-settings TranslationName-jei) – a tulajdonos választása (2026-10-27).
K4_ROUNDS='["k4.rounds.rifle","k4.rounds.awp","k4.rounds.pistol","k4.rounds.scout"]'
# A !guns menüben választható fegyverfajták: csak a puska- és a pisztolykörben van választás (az AWP és a Scout fix).
K4_WEAPON_PREFS='{"rifle":true,"pistol":true,"sniper":false,"smg":false,"lmg":false,"shotgun":false}'
K4_PREFIX='{silver}[ {lime}CS2-HUN {silver}]'
# Ugyanez az előtag a pályaszavazás üzeneteinél (ott utána nincs szóköz, a plugin teszi hozzá).
PLUGIN_PREFIX='{silver}[ {lime}CS2-HUN {silver}]{default}'
SERVER_LANGUAGE="hu"
# A kiegészítő pluginok rögzített, kipróbált kiadásai (repó|címke|fájl): nem a „latest”, mert egy új kiadás szerkezete
# vagy a beállításai eltérhetnek. Frissítéskor itt kell átírni, és a próbát lefuttatni. A pályaszavazás a karbantartott
# M-archand-féle RockTheVote (CounterStrikeSharp 374+, CS2MenuManager kell hozzá): az eredeti (abnerfs, 2024) a mostani
# CounterStrikeSharp-pal nem töltődött be.
ADDONS=(
  "NickFox007/AnyBaseLibCS2|0.9.4|AnyBaseLib.zip"
  "NickFox007/PlayerSettingsCS2|0.9.4|PlayerSettings.zip"
  "NickFox007/MenuManagerCS2|1.4.1|MenuManager.zip"
  "daffyyyy/CS2-SimpleAdmin|build-1.9.1|CS2-SimpleAdmin-1.9.1.zip"
  "schwarper/CS2MenuManager|v1.0.43|CS2MenuManager-v43.zip"
  "M-archand/RockTheVote-CSS|v2.4.0|RockTheVote-v2.4.0.zip"
  "partiusfabaa/cs2-advertisement|v1.0.8-recompile|Advertisement.zip"
  # Skinek (!ws, !knife, !gloves): a tulajdonos döntése (2026-10-28), a Valve szabályaival ütközik, a kockázatot vállalja.
  # A függőségei (MenuManagerCS2, PlayerSettingsCS2, AnyBaseLibCS2) fent vannak; az adatbázisa a játékszerveré.
  "Nereziel/cs2-WeaponPaints|build-466|WeaponPaints.zip"
)
# A SimpleAdmin csomagjának nem kellő részei: szórakoztató parancsok (slap, noclip…) és a rejtőzködés (Metamod-modul kell hozzá).
ADDON_SKIP_PLUGINS=(CS2-SimpleAdmin_FunCommands CS2-SimpleAdmin_StealthModule)
# A kattintható pályaszavazó menü (a tulajdonos kérése, 2026-12-09; game-server/configs/vote_panorama.json): a menü
# kinézete egy Workshop-csomag (game-server/workshop/cs2hun_vote), amelyet a játékosok gépére a MultiAddonManager
# (Metamod-bővítmény) tölt le csatlakozáskor. Csak akkor kerül fel és kapcsol be, ha a WorkshopId be van írva; üresen a
# MultiAddonManager lekerül, és a szavazás a WASD-menüé (a CS2HUN számos szavazásával).
MAM_REPO="Source2ZE/MultiAddonManager"
MAM_TAG="v1.7.5"
MAM_FILE="MultiAddonManager-${MAM_TAG}-steamrt3.tar.gz"
MAM_VDF="${CSGO_DIR}/addons/metamod/multiaddonmanager.vdf"
MAM_CFG="${CSGO_DIR}/cfg/multiaddonmanager/multiaddonmanager.cfg"
GITHUB_DOWNLOAD="${GITHUB_DOWNLOAD:-https://github.com}"
ADDON_HASHES="${ADDON_HASHES:-${SCRIPT_DIR}/addons.sha256}"
STEAM_API="${STEAM_API:-https://api.steampowered.com}"
SA_DIR="${CSS_DIR}/plugins/CS2-SimpleAdmin"
SA_CONFIG="${CSS_DIR}/configs/plugins/CS2-SimpleAdmin/CS2-SimpleAdmin.json"
SA_COMMANDS="${CSS_DIR}/configs/plugins/CS2-SimpleAdmin/Commands.json"
RTV_DIR="${CSS_DIR}/plugins/RockTheVote"
# A saját plugin (game-server/plugin/CS2HUN): a munkafolyamat fordítja le (dotnet publish) a PLUGIN_BUILD_DIR mappába.
CS2HUN_CONFIG="${CSS_DIR}/configs/plugins/CS2HUN/CS2HUN.json"
RTV_CONFIG_DIR="${CSS_DIR}/configs/plugins/RockTheVote"
ADV_CONFIG="${CSS_DIR}/configs/plugins/Advertisement/Advertisement.json"
WP_DIR="${CSS_DIR}/plugins/WeaponPaints"
WP_CONFIG="${CSS_DIR}/configs/plugins/WeaponPaints/WeaponPaints.json"
# A skinválasztó oldala (ezt írja ki a !wsinfo), és a skin-nevek nyelve (a WeaponPaints data/skins_hu.json-ja).
WP_WEBSITE="cs2hun.hu/skins"
WP_LANGUAGE="hu"
ADMINS_CONFIG="${CSS_DIR}/configs/admins.json"
ADMIN_OVERRIDES_CONFIG="${CSS_DIR}/configs/admin_overrides.json"
WORK="$(mktemp -d)"
# A konzol rögzítése (újraindításkor, lásd start_console_capture): ha a futás közben hibával áll le (pl. a pluginok nem
# töltődtek be), a rögzített hibasorok akkor is kiíródnak – ilyenkor kellenek a leginkább.
CAPTURE_PID=""
# A telepítéshez leállított szerver (stop_for_install): ha a futás hibával áll le, mielőtt újraindult volna, a kilépéskor
# elindul, hogy ne maradjon leállítva (azelőtt a futó szerveren maradt a félkész telepítés; ez ugyanaz, csak leállás után).
STOPPED_FOR_INSTALL=""
on_exit() {
  local code=$?
  if [[ -n "$CAPTURE_PID" ]]; then CAPTURE_TAIL_SECONDS=1 stop_console_capture || true; fi
  if [[ -n "$STOPPED_FOR_INSTALL" && "$(state)" == "offline" ]]; then
    echo "::warning::A telepítés félbeszakadt: a leállított szerver elindul."
    power start || true
  fi
  rm -rf "$WORK"
  exit "$code"
}
trap on_exit EXIT

summary() { echo "$*" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"; }

api() {
  # api METHOD URL [curl args...]
  local method="$1" url="$2"
  shift 2
  curl -fsS --retry 3 --retry-all-errors --retry-delay 3 --max-time "${API_MAX_TIME:-120}" \
    -X "$method" \
    -H "Authorization: Bearer ${PANEL_API_KEY}" \
    -H "Accept: Application/vnd.pterodactyl.v1+json" \
    "$@" "$url"
}

uri() { jq -rn --arg p "$1" '$p|@uri'; }

# Újraindítás közben a panel egyszer nem JSON-t adott vissza (jq: parse error): az ilyen átmeneti válasz „unknown”.
state() {
  local body
  body="$(api GET "${API}/resources" 2>/dev/null)" || { echo "unknown"; return 0; }
  jq -r '.attributes.current_state // "unknown"' <<<"$body" 2>/dev/null || echo "unknown"
}

wait_state() {
  # wait_state <állapot> <másodperc>
  local want="$1" timeout="$2" deadline=$((SECONDS + $2)) now
  while (( SECONDS < deadline )); do
    now="$(state)"
    [[ "$now" == "$want" ]] && return 0
    sleep "$POLL_SECONDS"
  done
  echo "::warning::A szerver ${timeout} mp alatt nem lett '${want}' állapotú (most: $(state))."
  return 1
}

power() {
  echo "Szerver: $1"
  [[ "$DRY_RUN" == "true" ]] && return 0
  api POST "${API}/power" -H "Content-Type: application/json" -d "{\"signal\":\"$1\"}" > /dev/null
}

wait_leave() {
  # wait_leave <állapot> <másodperc> – megvárja, hogy a szerver elhagyja ezt az állapotot (az átmeneti, nem értelmezhető
  # panelválasz is annak számít: az újraindítás közben jön)
  local from="$1" deadline=$((SECONDS + $2))
  while (( SECONDS < deadline )); do
    [[ "$(state)" != "$from" ]] && return 0
    sleep "$POLL_SECONDS"
  done
  echo "::warning::A szerver ${2} mp alatt sem hagyta el a '${from}' állapotot."
  return 1
}

# Indítás (leállított szervernél) vagy újraindítás, és a végének megvárása. Az újraindítás jele után a panel még néhány
# másodpercig a régi „running” állapotot mutatja: ha rögtön a „running”-ra várnánk, a régi futást látnánk (így jelzett a
# set-collection sikert, mielőtt a szerver ténylegesen újraindult). Ezért előbb azt várjuk meg, hogy elhagyja.
restart_server() {
  if [[ "$(state)" == "offline" ]]; then
    power start
    STOPPED_FOR_INSTALL=""
  else
    restart_countdown
    power restart
    [[ "$DRY_RUN" == "true" ]] && return 0
    wait_leave running "${LEAVE_TIMEOUT_SECONDS:-90}" || true
  fi
  [[ "$DRY_RUN" == "true" ]] && return 0
  wait_state running 300 || true
}

# Visszaszámlálás a chatben az újraindítás előtt (2026-12-06, a tulajdonos: „mindig mikor újraindul a szerver, a chaten
# számolj vissza 10-től … ez egy nagyon zavaró dolog”): ha van fent bárki (vagy nem tudni, mert a szerver nem válaszol),
# RESTART_COUNTDOWN_SECONDS (alap 10) mp-ig másodpercenként egy sor. Üres szervernél és próbafutásnál kimarad.
restart_countdown() {
  local seconds="${RESTART_COUNTDOWN_SECONDS:-10}" address info players bots humans="?" n next
  [[ "$DRY_RUN" == "true" ]] && return 0
  (( seconds > 0 )) || return 0
  address="$(server_address)"
  if [[ -n "$address" ]] && info="$(query_server "$address")"; then
    IFS=$'\t' read -r _ players _ bots _ <<<"$info"
    # A botokat nem vonjuk le: 2026-12-06-án 1 ember és 1 bot volt fent, a lekérdezés szerint mégis „0 ember” lett
    # (a CS2 a botokat nem mindig ugyanúgy számolja), és elmaradt a visszaszámlálás. Csak a teljesen üres szervernél marad ki.
    humans="${players:-0} (ebből bot: ${bots:-0})"
    if (( ${players:-0} <= 0 )); then
      echo "Visszaszámlálás: nincs fent senki, kimarad."
      return 0
    fi
  fi
  echo "Visszaszámlálás a chatben: ${seconds} mp (fent: ${humans})."
  chat_message "A szerver ${seconds} másodperc múlva újraindul (frissítés), utána csatlakozz vissza!"
  next=$(( $(date +%s) + 1 ))
  for (( n = seconds - 1; n >= 1; n-- )); do
    while (( $(date +%s) < next )); do sleep 0.2; done
    chat_message "Újraindítás: ${n}"
    next=$(( next + 1 ))
  done
  while (( $(date +%s) < next )); do sleep 0.2; done
}

# Leállítás a telepítés előtt (2026-12-06, a tulajdonos: „előbb egyszer kidob a szerverről és később számol vissza tehát
# nem az első kidobás előtt”): a futó szerverre kicsomagolt fájlok (a pluginok cseréje) már az újraindítás előtt kidobták
# a játékosokat, így a visszaszámlálás későn jött. Ezért előbb a visszaszámlálás, utána leállítás, és a fájlok a leállított
# szerverre kerülnek; a végén a restart_server (restart_and_verify) indítja el. Így egyetlen kidobás van, a visszaszámlálás
# után. Próbafutásnál és leállított szervernél nem csinál semmit.
stop_for_install() {
  [[ "$DRY_RUN" == "true" ]] && return 0
  [[ "$(state)" == "offline" ]] && return 0
  restart_countdown
  STOPPED_FOR_INSTALL=1
  power stop
  wait_state offline 120 || true
}

# --- A szerver lekérdezése (A2S_INFO) a GitHub-gépről ---------------------------------------------------------------
# A játékszerver címe a panel alapértelmezett foglalásából („ip:port”).
server_address() {
  api GET "${API}" 2>/dev/null \
    | jq -r '[.attributes.relationships.allocations.data[]?.attributes | select(.is_default)][0] // empty
             | "\(.ip_alias // .ip):\(.port)"' 2>/dev/null || true
}

# Egy lekérdezés: „pálya<TAB>játékosok<TAB>férőhely<TAB>botok<TAB>név”, vagy hiba, ha nem válaszol.
query_server() {
  local address="$1"
  python3 -I "${SCRIPT_DIR}/a2s_info.py" "${address%:*}" "${address##*:}" 3 2>/dev/null
}

# A gyári (Valve) pályák előtagjai: ha a szerver ilyenen fut, a Workshop-gyűjtemény pályája nem töltődött be.
STOCK_MAP_PATTERN='^(de|cs|ar|gd|dz)_'
QUERY_MAP=""

# wait_query <másodperc> [kötelező] – addig kérdezi a szervert, amíg válaszol (a Workshop-pályák letöltése után válaszol
# először), és kiírja, milyen pályán fut. „kötelező” esetén a válasz hiánya hiba (piros futás), különben csak figyelmeztetés.
wait_query() {
  local timeout="$1" required="${2:-}" address info deadline
  address="$(server_address)"
  if [[ -z "$address" ]]; then
    echo "::warning::A panel nem adta meg a szerver címét, a lekérdezés kimarad."
    return 0
  fi
  deadline=$((SECONDS + timeout))
  while :; do
    if info="$(query_server "$address")"; then
      IFS=$'\t' read -r QUERY_MAP QUERY_PLAYERS QUERY_MAX QUERY_BOTS QUERY_NAME <<<"$info"
      echo "A szerver válaszol (${address}): pálya: ${QUERY_MAP}, játékosok: ${QUERY_PLAYERS}/${QUERY_MAX} (ebből bot: ${QUERY_BOTS}), név: ${QUERY_NAME}"
      summary "- Szerver: \`${QUERY_MAP}\`, ${QUERY_PLAYERS}/${QUERY_MAX} játékos (bot: ${QUERY_BOTS})"
      return 0
    fi
    (( SECONDS < deadline )) || break
    sleep "$POLL_SECONDS"
  done
  if [[ "$required" == "kötelező" ]]; then
    echo "::error::A szerver ${timeout} mp alatt sem válaszolt a lekérdezésre (${address}). Nézd meg a panel konzolját."
    exit 1
  fi
  echo "::warning::A szerver nem válaszolt a lekérdezésre (${address})."
  return 0
}

# Az indítási beállítások: a parancs sablonja ({{VÁLTOZÓ}} helyőrzőkkel) és a pályákhoz tartozó változók értéke.
# A kitöltött parancsot és a többi változó értékét nem írjuk ki: köztük van a GSLT-token (STEAM_ACC) is.
show_startup() {
  local body
  body="$(api GET "${API}/startup" 2>/dev/null)" || { echo "Indítási beállítások: nem olvashatók."; return 0; }
  echo "Indítási parancs (sablon):"
  jq -r '.meta.raw_startup_command // "?"' <<<"$body" 2>/dev/null | sed 's/^/  | /' || true
  echo "Indítási változók (a pályákhoz tartozók értékkel):"
  # A pályás változóknál az is, hogy a panelen átírható-e, és milyen értéket fogad el (a panel szabálya).
  jq -r '.data[]?.attributes
         | .env_variable as $n
         | if ($n | test("MAP|WORKSHOP|PLAYERS|TICK|MODE|TYPE"; "i")) and ($n | test("TOKEN|ACC|PASS|KEY|SECRET|RCON|GSLT"; "i") | not)
           then "  - \($n) = \(.server_value // .default_value // "")  (átírható: \(if .is_editable then "igen" else "nem" end); szabály: \(.rules // "?"))"
           else "  - \($n) (érték elrejtve)" end' <<<"$body" 2>/dev/null || true
}

exists() {
  # exists <mappa> <név> – van-e ilyen fájl vagy mappa
  api GET "${API}/files/list?directory=$(uri "$1")" 2>/dev/null \
    | jq -e --arg n "$2" '[.data[].attributes.name] | index($n) != null' > /dev/null 2>&1
}

# --- Hozzáférés -----------------------------------------------------------------------------------------------------
check_access() {
  local info name
  if ! info="$(api GET "${API}" 2>/dev/null)"; then
    echo "::error::A PANEL_API_KEY nem fér hozzá a játékszerverhez (${SERVER_ID}). Ugyanahhoz a Cybrancee-fiókhoz tartozik?"
    exit 1
  fi
  name="$(jq -r '.attributes.name // "?"' <<<"$info")"
  echo "Játékszerver: ${name} (${SERVER_ID}), állapot: $(state)"
  summary "### Játékszerver: ${name}"
}

# --- Letöltés és telepítés --------------------------------------------------------------------------------------------
# A Metamod legfrissebb (2.0-s) Linuxos csomagjának neve, letöltés nélkül; ha nem kérdezhető le vagy váratlan, 1.
latest_metamod_name() {
  local name
  name="$(curl -fsSL --retry 3 --max-time 30 "${MMS_DROP}/mmsource-latest-linux" | tr -d '\r\n')" || return 1
  if [[ ! "$name" =~ ^mmsource-2\.[0-9.]+-git[0-9]+-linux\.tar\.gz$ ]]; then
    echo "::warning::Váratlan Metamod-fájlnév: '${name}'" >&2
    return 1
  fi
  echo "$name"
}

download_metamod() {
  local name
  name="$(latest_metamod_name)" || { echo "::error::A Metamod legfrissebb csomagjának neve nem kérdezhető le." >&2; exit 1; }
  curl -fsSL --retry 3 --max-time 300 -o "${WORK}/${name}" "${MMS_DROP}/${name}"
  echo "$name"
}

# A CounterStrikeSharp legfrissebb kiadásának with-runtime Linuxos csomagja, letöltés nélkül: „név|cím”; hibánál 1.
latest_css_release() {
  local release name url
  release="$(curl -fsSL --retry 3 --max-time 30 -H "Authorization: Bearer ${GITHUB_TOKEN:-}" \
    "${GITHUB_API}/repos/${CSS_REPO}/releases/latest")" || return 1
  name="$(jq -r '[.assets[] | select(.name | test("^counterstrikesharp-with-runtime-linux-[0-9.]+\\.zip$"))][0].name // empty' <<<"$release" 2>/dev/null)" || return 1
  url="$(jq -r --arg n "$name" '.assets[] | select(.name == $n) | .browser_download_url' <<<"$release" 2>/dev/null)" || return 1
  [[ -n "$name" && -n "$url" ]] || return 1
  echo "$name|$url"
}

download_css() {
  local info
  info="$(latest_css_release)" || { echo "::error::Nem található a CounterStrikeSharp with-runtime Linux csomagja a legfrissebb kiadásban." >&2; exit 1; }
  curl -fsSL --retry 3 --max-time 600 -o "${WORK}/${info%%|*}" "${info#*|}"
  echo "$info"
}

# A két csomag legfrissebb kiadásának neve egy sorban („mmsource-… counterstrikesharp-…”); ha nem kérdezhető le, 1.
latest_plugins() {
  local mm css
  mm="$(latest_metamod_name)" || return 1
  css="$(latest_css_release)" || return 1
  echo "${mm} ${css%%|*}"
}

# Feltöltés a panel aláírt feltöltési címére (közvetlenül a node-ra, a nagy fájl miatt).
upload_file() {
  local file="$1" dir="$2" signed
  signed="$(api GET "${API}/files/upload" | jq -r '.attributes.url')"
  curl -fsS --retry 2 --max-time 900 -F "files=@${file}" "${signed}&directory=$(uri "$dir")" > /dev/null
}

# Ha a közvetlen feltöltés nem megy (pl. méretkorlát), a szerver maga tölti le a fájlt.
pull_file() {
  local url="$1" dir="$2" name="$3"
  api POST "${API}/files/pull" -H "Content-Type: application/json" \
    -d "$(jq -cn --arg u "$url" --arg d "$dir" --arg f "$name" '{url: $u, directory: $d, filename: $f, foreground: true}')" > /dev/null
}

decompress() {
  local dir="$1" file="$2"
  API_MAX_TIME=900 api POST "${API}/files/decompress" -H "Content-Type: application/json" \
    -d "$(jq -cn --arg r "$dir" --arg f "$file" '{root: $r, file: $f}')" > /dev/null
}

delete_files() {
  local dir="$1"
  shift
  api POST "${API}/files/delete" -H "Content-Type: application/json" \
    -d "$(printf '%s\n' "$@" | jq -R . | jq -sc --arg r "$dir" '{root: $r, files: .}')" > /dev/null || true
}

install_archive() {
  # install_archive <helyi fájl> [letöltési cím a tartalék úthoz]
  local file="$1" url="${2:-}" name
  name="$(basename "$file")"
  echo "Feltöltés: ${name} ($(du -h "$file" | cut -f1)) → ${CSGO_DIR}"
  if [[ "$DRY_RUN" == "true" ]]; then return 0; fi
  if ! upload_file "$file" "$CSGO_DIR"; then
    [[ -n "$url" ]] || { echo "::error::A(z) ${name} feltöltése nem sikerült."; exit 1; }
    echo "::warning::A közvetlen feltöltés nem sikerült, a szerver maga tölti le: ${url}"
    pull_file "$url" "$CSGO_DIR" "$name"
  fi
  echo "Kicsomagolás: ${name}"
  decompress "$CSGO_DIR" "$name"
  delete_files "$CSGO_DIR" "$name"
}

# --- gameinfo.gi ----------------------------------------------------------------------------------------------------
# Előbb a teljes fájlt olvassuk be: a „curl | grep -q” csővezetéknél a grep az első találatnál kilép, a curl ettől
# írási hibát kap (curl: 23), és a pipefail miatt az egész hamisnak számítana.
gameinfo_patched() {
  local content
  content="$(api GET "${API}/files/contents?file=$(uri "$GAMEINFO")")" || return 1
  grep -q 'csgo/addons/metamod' <<<"$content"
}

patch_gameinfo() {
  local original patched
  original="${WORK}/gameinfo.gi"
  api GET "${API}/files/contents?file=$(uri "$GAMEINFO")" > "$original"
  if grep -q 'csgo/addons/metamod' "$original"; then
    echo "A gameinfo.gi-ben már benne van a Metamod sora."
    return 0
  fi
  if ! grep -q 'Game_LowViolence' "$original"; then
    echo "::error::A gameinfo.gi-ben nem található a Game_LowViolence sor; kézzel kell beírni a '${METAMOD_LINE}' sort."
    exit 1
  fi
  patched="${WORK}/gameinfo.patched"
  # A Game_LowViolence sor után, ugyanazzal a behúzással.
  awk -v line="$METAMOD_LINE" '{ print } /Game_LowViolence/ && !done { match($0, /^[ \t]*/); print substr($0, 1, RLENGTH) line; done = 1 }' \
    "$original" > "$patched"
  echo "A gameinfo.gi kiegészítése a Metamod sorával."
  [[ "$DRY_RUN" == "true" ]] && return 0
  api POST "${API}/files/write?file=$(uri "$GAMEINFO")" -H "Content-Type: text/plain" --data-binary "@${patched}" > /dev/null
  gameinfo_patched || { echo "::error::A gameinfo.gi mentése után sem található a Metamod sora."; exit 1; }
}

# --- Ellenőrzés -----------------------------------------------------------------------------------------------------
# A CounterStrikeSharp betöltéskor naplót ír (addons/counterstrikesharp/logs). Ha az indulás után friss naplófájl van,
# a Metamod és a CounterStrikeSharp is betöltődött.
css_log_dir="${CSGO_DIR}/addons/counterstrikesharp/logs"

newest_css_log() {
  api GET "${API}/files/list?directory=$(uri "$css_log_dir")" 2>/dev/null \
    | jq -r '[.data[].attributes | select(.is_file)] | sort_by(.modified_at) | last | "\(.name)\t\(.modified_at)"' 2>/dev/null || true
}

show_css_log() {
  local newest name
  newest="$(newest_css_log)"
  name="${newest%%$'\t'*}"
  [[ -n "$name" && "$name" != "null" ]] || { echo "Nincs CounterStrikeSharp-napló."; return 0; }
  echo "A CounterStrikeSharp legutóbbi naplója (${name}), utolsó sorok:"
  # Mindig a játékosok IP-címe nélkül: a SimpleAdmin a belépéskor kiírja („[BAN CHECK] … IP: …”), és a munkafolyamat
  # naplóját más is láthatja. (2026-11-07-ig ezt csak a watch rejtette el, a status és a telepítések kiírták.)
  api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" | tail -n 25 \
    | sed -E 's/\b[0-9]{1,3}(\.[0-9]{1,3}){3}\b/•.•.•.•/g' \
    | sed 's/^/  | /'
}

verify_plugins() {
  # since: az újraindítás ideje (Unix-másodperc). A napló idejét is átváltjuk, így a node időzónája nem számít.
  local since="$1" deadline=$((SECONDS + VERIFY_TIMEOUT_SECONDS)) newest modified modified_epoch
  while (( SECONDS < deadline )); do
    sleep "$POLL_SECONDS"
    newest="$(newest_css_log)"
    modified="${newest#*$'\t'}"
    modified_epoch="$(date -d "$modified" +%s 2>/dev/null || echo 0)"
    if [[ -n "$newest" && "$newest" != *null* ]] && (( modified_epoch >= since )); then
      echo "A CounterStrikeSharp betöltődött (friss napló: ${newest%%$'\t'*})."
      summary "- ✅ A Metamod és a CounterStrikeSharp betöltődött."
      show_css_log
      return 0
    fi
  done
  echo "::error::Az újraindítás után ${VERIFY_TIMEOUT_SECONDS} mp-en belül nem jelent meg friss CounterStrikeSharp-napló: a pluginok valószínűleg nem töltődtek be. Nézd meg a panel konzolját (meta list)."
  summary "- ❌ A CounterStrikeSharp nem jelezte, hogy betöltődött."
  show_css_log
  return 1
}

# --- K4-Arenas (aréna plugin) -------------------------------------------------------------------------------------------
# A plugin MySQL-t kér (a játékosok fegyver- és körbeállításai). A játékszerver saját adatbázisa a panelen jön létre
# (Databases fül); ha már van „arena” végű, azt használjuk. A jelszó csak a beállítófájlba kerül, a kimenetben maszkolva.
# A naplóban (a tároló nyilvános) az adatbázisnak nemcsak a jelszava, hanem a címe, neve és felhasználója sem jelenik meg.
mask_database() {
  local value
  for value in "$DB_PASS" "$DB_HOST" "$DB_NAME" "$DB_USER"; do
    if [[ -n "$value" && "$value" != "null" ]]; then echo "::add-mask::${value}"; fi
  done
}

ensure_database() {
  local list db
  list="$(api GET "${API}/databases?include=password")"
  db="$(jq -c '[.data[] | select(.attributes.name | test("arena$"))][0] // empty' <<<"$list")"
  if [[ -z "$db" ]]; then
    echo "MySQL-adatbázis létrehozása a játékszervernek (arena)..."
    if [[ "$DRY_RUN" == "true" ]]; then
      DB_HOST="dry-run"; DB_PORT=3306; DB_NAME="dry_arena"; DB_USER="dry"; DB_PASS="dry"
      return 0
    fi
    if ! db="$(api POST "${API}/databases?include=password" -H "Content-Type: application/json" \
      -d '{"database":"arena","remote":"%"}' 2>/dev/null)"; then
      echo "::error::Nem sikerült MySQL-adatbázist létrehozni a játékszervernek. Nézd meg a panel Databases fülén, enged-e még adatbázist a csomag."
      exit 1
    fi
    db="$(jq -c '.' <<<"$db")"
  fi
  DB_HOST="$(jq -r '.attributes.host.address' <<<"$db")"
  DB_PORT="$(jq -r '.attributes.host.port // 3306' <<<"$db")"
  DB_NAME="$(jq -r '.attributes.name' <<<"$db")"
  DB_USER="$(jq -r '.attributes.username' <<<"$db")"
  DB_PASS="$(jq -r '.attributes.relationships.password.attributes.password // empty' <<<"$db")"
  mask_database
  if [[ -z "$DB_HOST" || "$DB_HOST" == "null" || -z "$DB_PASS" ]]; then
    echo "::error::A játékszerver adatbázisának adatai nem olvashatók ki a panelből."
    exit 1
  fi
  echo "Adatbázis: megvan, az adatai olvashatók"
  summary "- Adatbázis: rendben"
}

# A kiadás zip-je K4-Arenas/{plugins,shared} szerkezetű: a CounterStrikeSharp mappájába átcsomagoljuk
# (addons/counterstrikesharp/plugins/K4-Arenas, addons/counterstrikesharp/shared/...), a macOS-szemét nélkül.
package_k4() {
  local release url tag stage out
  release="$(curl -fsSL --retry 3 --max-time 30 -H "Authorization: Bearer ${GITHUB_TOKEN:-}" \
    "${GITHUB_API}/repos/${K4_REPO}/releases/latest")"
  tag="$(jq -r '.tag_name // "?"' <<<"$release")"
  url="$(jq -r '[.assets[] | select(.name == "K4-Arenas.zip")][0].browser_download_url // empty' <<<"$release")"
  [[ -n "$url" ]] || { echo "::error::Nem található a K4-Arenas.zip a legfrissebb kiadásban."; exit 1; }
  curl -fsSL --retry 3 --max-time 300 -o "${WORK}/k4-orig.zip" "$url"
  stage="${WORK}/k4"
  mkdir -p "${stage}/addons/counterstrikesharp"
  unzip -q "${WORK}/k4-orig.zip" -d "${WORK}/k4-orig"
  [[ -d "${WORK}/k4-orig/K4-Arenas/plugins" ]] || { echo "::error::Váratlan K4-Arenas.zip szerkezet."; exit 1; }
  cp -r "${WORK}/k4-orig/K4-Arenas/plugins" "${WORK}/k4-orig/K4-Arenas/shared" "${stage}/addons/counterstrikesharp/"
  # A botok kiegészítője ugyanabból a kiadásból (így a K4-ArenaSharedApi verziója egyezik): bot csak akkor lép be, ha
  # valakinek nem jut ellenfél (páratlan létszám); páros létszámnál nincs bot. (A hibaüzenetek a hibakimenetre mennek:
  # a függvény kimenete a zip útvonala.)
  url="$(jq -r '[.assets[] | select(.name == "K4-Arenas-Bots.zip")][0].browser_download_url // empty' <<<"$release")"
  if [[ -z "$url" ]]; then
    echo "::warning::A K4-Arenas ${tag} kiadásában nincs K4-Arenas-Bots.zip, a bot-kiegészítő kimarad." >&2
  elif curl -fsSL --retry 3 --max-time 300 -o "${WORK}/k4-bots.zip" "$url" && unzip -q "${WORK}/k4-bots.zip" -d "${WORK}/k4-bots" 2>/dev/null \
    && [[ -d "${WORK}/k4-bots/K4-Arenas-Bots/plugins/K4-Arenas-Bots" ]]; then
    cp -r "${WORK}/k4-bots/K4-Arenas-Bots/plugins/K4-Arenas-Bots" "${stage}/addons/counterstrikesharp/plugins/"
    summary "- K4-Arenas-Bots: \`${tag}\`"
  else
    echo "::warning::A K4-Arenas-Bots.zip nem tölthető le vagy váratlan a szerkezete, a bot-kiegészítő kimarad." >&2
  fi
  out="${WORK}/k4-arenas-${tag}.zip"
  (cd "$stage" && zip -qr "$out" addons -x '*/__MACOSX/*' '*/._*')
  summary "- K4-Arenas: \`${tag}\`"
  echo "$out"
}

k4_config_exists() { exists "$(dirname "$K4_CONFIG")" "$(basename "$K4_CONFIG")"; }

# Az adatbázis beírása és a csapatos (2v2/3v3) körök kivétele a plugin beállítófájljából.
# A CounterStrikeSharp a generált fájl első sorába megjegyzést ír („// This configuration was automatically generated
# by CounterStrikeSharp…”), amit ő maga olvasáskor kihagy, a jq viszont csak tiszta JSON-t ért. Ezért a teljes soros
# megjegyzéseket félretesszük, és visszaíráskor a fájl elejére kerülnek. (JSON-szövegben nem lehet sortörés, így egy
# „//”-rel kezdődő sor biztosan megjegyzés.)
patch_k4_config() {
  local raw comments original patched err
  raw="${WORK}/k4.raw"
  comments="${WORK}/k4.comments"
  original="${WORK}/k4.json"
  api GET "${API}/files/contents?file=$(uri "$K4_CONFIG")" > "$raw"
  grep -E '^[[:space:]]*//' "$raw" > "$comments" || true
  grep -vE '^[[:space:]]*//' "$raw" > "$original" || true
  # A tartalmat nem írjuk ki (benne lehet az adatbázis-jelszó), csak a jq sor/oszlop üzenetét.
  if ! err="$(jq empty "$original" 2>&1)"; then
    echo "::error::A K4-Arenas beállítófájlja (${K4_CONFIG}) a megjegyzések nélkül sem olvasható JSON-ként: ${err}"
    exit 1
  fi
  patched="${WORK}/k4.patched.json"
  # A körök: csak az egyéniek (az ELO csak egy az egy elleni párbajt számol), és azok közül a választottak (K4_ROUNDS).
  # Ha a választottak közül egy sincs meg (pl. egy frissítés átnevezte őket), minden egyéni kör marad, figyelmeztetéssel.
  DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" DB_NAME="$DB_NAME" DB_USER="$DB_USER" DB_PASS="$DB_PASS" \
    jq --argjson rounds "$K4_ROUNDS" --argjson prefs "$K4_WEAPON_PREFS" '
    .["database-settings"] = ((.["database-settings"] // {}) + {
      host: env.DB_HOST, port: (env.DB_PORT | tonumber), database: env.DB_NAME,
      username: env.DB_USER, password: env.DB_PASS
    })
    | if (.["round-settings"] | type) == "array" then
        ([.["round-settings"][] | select(((.TeamSize // .teamSize // .["team-size"] // 1) | tonumber) <= 1)]) as $solo
        | ([$solo[] | select(.TranslationName as $n | $rounds | index($n) != null)]) as $chosen
        | .["round-settings"] = (if ($chosen | length) > 0 then $chosen else $solo end)
        | (.["default-weapon-settings"]["default-round"]? // "") as $default
        | if (.["default-weapon-settings"] | type) == "object"
             and ([.["round-settings"][].TranslationName] | index($default)) == null
          then .["default-weapon-settings"]["default-round"] = .["round-settings"][0].TranslationName
          else . end
      else . end
    | if (.["allowed-weapon-prefs"] | type) == "object" then .["allowed-weapon-prefs"] += $prefs else . end
  ' "$original" > "$patched"
  local kept
  kept="$(jq -r '[.["round-settings"][]?.TranslationName | sub("^k4\\.rounds\\."; "")] | join(", ")' "$patched")"
  echo "A K4-Arenas beállítása: adatbázis beírva, körök: ${kept}."
  summary "- Aréna körei: ${kept}"
  if [[ "$(jq --argjson rounds "$K4_ROUNDS" '[.["round-settings"][]?.TranslationName | select(. as $n | $rounds | index($n) != null)] | length' "$patched")" == "0" ]]; then
    echo "::warning::A választott körök (${K4_ROUNDS}) közül egy sincs a K4-Arenas beállításában; minden egyéni kör bekapcsolva maradt."
  fi
  [[ "$DRY_RUN" == "true" ]] && return 0
  cat "$comments" "$patched" > "${WORK}/k4.out"
  api POST "${API}/files/write?file=$(uri "$K4_CONFIG")" -H "Content-Type: text/plain" --data-binary "@${WORK}/k4.out" > /dev/null
}

wait_k4_config() {
  local deadline=$((SECONDS + VERIFY_TIMEOUT_SECONDS))
  while (( SECONDS < deadline )); do
    sleep "$POLL_SECONDS"
    k4_config_exists && return 0
  done
  return 1
}

install_arena() {
  local zip
  if ! exists "${CSGO_DIR}/addons" counterstrikesharp; then
    echo "::error::Előbb a CounterStrikeSharp kell (install-plugins)."
    exit 1
  fi
  check_repo_files
  ensure_database
  zip="$(package_k4)"
  install_archive "$zip"
  # A csomag felülírja a nyelvi fájlokat: a magyar szövegek és az előtag minden telepítés után újra.
  apply_arena_language
  apply_arena_gameconfig
  write_kitsune_menu
  remove_cfg_bot_quota
  set_cfg_no_hibernate
  set_cfg_no_log_echo
  if [[ "$DRY_RUN" == "true" ]]; then
    apply_arena_mode
    echo "DRY_RUN: első indítás, beállítás, újraindítás kimarad."
    return 0
  fi
  if ! k4_config_exists; then
    echo "Első indítás: a plugin elkészíti a beállítófájlját..."
    restart_server
    if ! wait_k4_config; then
      echo "::error::A K4-Arenas nem készítette el a beállítófájlját (${K4_CONFIG}). Nézd meg a panel konzolját."
      show_css_log
      exit 1
    fi
  fi
  patch_k4_config
  apply_arena_mode
  # Az első indítás (még adatbázis nélkül) hibáit ne nézzük: csak az újraindítás utáni naplósorok számítanak.
  local mark
  mark="$(css_log_mark)"
  restart_and_verify
  k4_check_log "$mark"
}

# A K4-Arenas magyar szövegei (game-server/lang/K4-Arenas/hu.json), a [CS2-HUN] előtag a többi nyelvi fájlban is (aki
# más nyelvet választ, annak se „K4-Arenas” álljon az üzenetek előtt), és a CounterStrikeSharp alapnyelve magyar: ezen
# a nyelven írnak a pluginok annak, aki nem választott mást (!lang).
write_text() {
  # write_text <útvonal a szerveren> <helyi fájl>
  api POST "${API}/files/write?file=$(uri "$1")" -H "Content-Type: text/plain" --data-binary "@$2" > /dev/null
}

# patch_lang_keys <nyelvi mappa> <JSON-objektum a kulcsokkal> [kihagyott fájl] – a mappa minden .json nyelvi fájljában
# átírja a megadott kulcsokat (pl. az előtagot). A gyári fájlokban lehet UTF-8 BOM (a jq elfogadja) és teljes soros
# „//” megjegyzés (a jq nem): ezek a sorok kimaradnak (JSON-szövegben nem lehet sortörés, így ez biztosan megjegyzés).
patch_lang_keys() {
  local dir="$1" values="$2" skip="${3:-}" names name content
  names="$(api GET "${API}/files/list?directory=$(uri "$dir")" 2>/dev/null \
    | jq -r '.data[].attributes | select(.is_file and (.name | endswith(".json"))) | .name' 2>/dev/null || true)"
  for name in $names; do
    [[ "$name" == "$skip" ]] && continue
    content="$(read_file "${dir}/${name}" | grep -vE '^[[:space:]]*//' || true)"
    if ! jq --argjson v "$values" '. + $v' <<<"$content" > "${WORK}/lang.json" 2>/dev/null; then
      echo "::warning::${dir}/${name}: nem érvényes JSON, nem változott."
      continue
    fi
    write_text "${dir}/${name}" "${WORK}/lang.json"
  done
}

# A CounterStrikeSharp a szövegekben előbb a színkódokat ({green}, {lime} …) cseréli, utána tölti ki a {0}-féle helyeket.
# Minden más kapcsos zárójeles szó (pl. egy lefordított „{zöldre}”) kivételt dob, és a plugin félbehagyja azt a lépést –
# a RockTheVote gyári magyar fordítása így akasztotta meg a pályaváltást. A repó nyelvi fájljaiban csak ez a kettő lehet.
CSS_COLORS='["default","white","darkred","green","lightyellow","lightblue","olive","lime","red","lightpurple","purple","grey","yellow","gold","silver","blue","darkblue","bluegrey","magenta","lightred","orange"]'
check_lang_file() {
  local file="$1" bad
  [[ -f "$file" ]] || { echo "::error::Hiányzik a repóból: ${file}"; exit 1; }
  bad="$(jq -r --argjson colors "$CSS_COLORS" '
    to_entries[] | select(.value | type == "string") | .key as $key
    | [.value | scan("\\{([^{}]*)\\}")[0]
       | select((test("^[0-9]+(,\\s*-?[0-9]+)?(:[^{}]*)?$") or ((ascii_downcase as $t | $colors | index($t)) != null)) | not)]
    | select(length > 0) | "\($key): {\(join("}, {"))}"' "$file")" \
    || { echo "::error::Nem érvényes JSON: ${file}"; exit 1; }
  if [[ -n "$bad" ]]; then
    echo "::error::${file}: ismeretlen kapcsos zárójeles szó (csak színkód vagy {0}-féle hely lehet):"
    sed 's/^/  - /' <<<"$bad"
    exit 1
  fi
}

# A K4-Arenas játékmód-fájlja („parancs érték” soronként): a K4 a sort az első szóköznél vágja, a megjegyzést csak
# külön sorban ismeri, és ha egy parancs kétszer szerepel, az egész fájlt eldobja (Dictionary) – ezért ezt előre nézzük.
check_cfg_file() {
  local file="$1" bad dup
  [[ -f "$file" ]] || { echo "::error::Hiányzik a repóból: ${file}"; exit 1; }
  bad="$(grep -nvE '^[[:space:]]*(//.*)?$|^[A-Za-z0-9_]+ [^[:space:]].*$' "$file" || true)"
  dup="$(grep -vE '^[[:space:]]*(//|$)' "$file" | awk '{print $1}' | sort | uniq -d || true)"
  if [[ -n "$bad" || -n "$dup" ]]; then
    echo "::error::${file}: hibás sor (csak „parancs érték” vagy külön soros // megjegyzés lehet), vagy kétszer szereplő parancs:"
    if [[ -n "$bad" ]]; then sed 's/^/  - sor /' <<<"$bad"; fi
    if [[ -n "$dup" ]]; then sed 's/^/  - kétszer: /' <<<"$dup"; fi
    exit 1
  fi
}

# Belépéskor egyetlen chat-sor (a tulajdonos kérése, 2026-11-07 este: „Csak egy sor legyen!”): a CS2HUN belépési üzenete
# („Rupa csatlakozott · Magyarország · 868 ELO · 11. hely”). Az Advertisement üdvözlése (WelcomeMessage) ezért ki van
# kapcsolva (null); ha valaki visszatenné, a telepítés még a feltöltés előtt piros. (A K4-Arenas saját belépési sorait a
# CS2HUN chat-szűrője nyeli el, lásd game-server/plugin/CS2HUN/ChatFilter.cs.)
check_welcome_message() {
  local file="$1"
  jq -e '.WelcomeMessage == null' "$file" > /dev/null || {
    echo "::error::${file}: az üdvözlés (WelcomeMessage) legyen kikapcsolva (null) – belépéskor csak egy sor jelenhet meg, a belépési üzenet."
    exit 1
  }
}

# A repó saját fájljai (nyelvi fájlok, admin- és hirdetéslista, játékmód): a hiba még a feltöltés előtt derüljön ki.
check_repo_files() {
  local file
  for file in "${GAME_FILES_DIR}/configs/admins.json" "${GAME_FILES_DIR}/configs/Advertisement.json" "${GAME_FILES_DIR}/configs/admin_overrides.json"; do
    [[ -f "$file" ]] || { echo "::error::Hiányzik a repóból: ${file}"; exit 1; }
    jq empty "$file" || { echo "::error::Nem érvényes JSON: ${file}"; exit 1; }
  done
  [[ -s "${GAME_FILES_DIR}/configs/admin_help.txt" ]] || { echo "::error::Hiányzik a repóból: ${GAME_FILES_DIR}/configs/admin_help.txt"; exit 1; }
  grep -qE '^https://[^[:space:]]+$' <(head -n 1 "${GAME_FILES_DIR}/configs/motd.txt" 2>/dev/null) \
    || { echo "::error::${GAME_FILES_DIR}/configs/motd.txt: az első sor egy https:// cím legyen (a tábla SZERVERHONLAP gombja)."; exit 1; }
  check_welcome_message "${GAME_FILES_DIR}/configs/Advertisement.json"
  for file in K4-Arenas CS2-SimpleAdmin RockTheVote WeaponPaints MenuManagerCore; do
    check_lang_file "${GAME_FILES_DIR}/lang/${file}/hu.json"
  done
  # A menük minden kulcsa magyarul is meglegyen (különben a menüben a nyers kulcs látszik).
  jq -e '[.["menumanager.footer"], .["menumanager.selected_item"], .["menumanager.disabled_item"], .["menumanager.back"],
          .["menumanager.empty"]] | all(type == "string" and length > 0)' "${GAME_FILES_DIR}/lang/MenuManagerCore/hu.json" > /dev/null \
    || { echo "::error::${GAME_FILES_DIR}/lang/MenuManagerCore/hu.json: hiányzik egy menü-szöveg (menumanager.*)."; exit 1; }
  grep -q '\[MENUITEM\]' <(jq -r '.["menumanager.selected_item"]' "${GAME_FILES_DIR}/lang/MenuManagerCore/hu.json") \
    || { echo "::error::${GAME_FILES_DIR}/lang/MenuManagerCore/hu.json: a menumanager.selected_item-ből hiányzik a [MENUITEM]."; exit 1; }
  check_kitsune_menu
  check_menu_controls
  check_vote_panorama
  for file in "${GAME_FILES_DIR}"/plugin/CS2HUN/lang/*.json; do
    check_lang_file "$file"
  done
  check_cfg_file "${GAME_FILES_DIR}/configs/k4-gameconfig.cfg"
  check_cfg_file "${GAME_FILES_DIR}/configs/cs2hun-arena.cfg"
  jq -e '.Mode == "k4" or .Mode == "instant"' "${GAME_FILES_DIR}/configs/arena.json" > /dev/null 2>&1 \
    || { echo "::error::${GAME_FILES_DIR}/configs/arena.json: a Mode „k4” vagy „instant” legyen."; exit 1; }
  # A rangképek ELO-határai (2026-12-01 óta a repóból kerülnek a szerverre): ha megvannak, 17 növekvő, nem negatív egész.
  jq -e '(.SkillGroupElo == null) or ((.SkillGroupElo | type) == "array" and (.SkillGroupElo | length) == 17
      and all(.SkillGroupElo[]; type == "number" and . >= 0 and . == floor)
      and (.SkillGroupElo == (.SkillGroupElo | sort)) and ((.SkillGroupElo | unique | length) == 17))' \
    "${GAME_FILES_DIR}/configs/arena.json" > /dev/null 2>&1 \
    || { echo "::error::${GAME_FILES_DIR}/configs/arena.json: a SkillGroupElo 17 növekvő, különböző, nem negatív egész szám legyen."; exit 1; }
  check_brand_model
}

# A neon CS2HUN.HU tábla (arena.json → BrandModel, 2026-12-10): üres (a régi felirat), vagy a Workshop-csomag egyik
# modellje (game-server/workshop/cs2hun_vote/models/….vmdl). A csomagot a MultiAddonManager tölti le a játékosoknak, ezért
# a szavazómenü WorkshopId-ja is kell. Az igazítás: BrandModelRotation [pitch, yaw, roll] fokban, BrandModelScale szorzó.
check_brand_model() {
  local f="${GAME_FILES_DIR}/configs/arena.json" model
  jq -e '((.BrandModel // "") | type == "string" and test("^(models/[a-z0-9_/]+\\.vmdl)?$"))
      and ((.BrandModelRotation == null) or ((.BrandModelRotation | type) == "array" and (.BrandModelRotation | length) == 3
           and all(.BrandModelRotation[]; type == "number" and . >= -360 and . <= 360)))
      and ((.BrandModelScale == null) or ((.BrandModelScale | type) == "number" and .BrandModelScale >= 0.25 and .BrandModelScale <= 4))' \
    "$f" > /dev/null 2>&1 \
    || { echo "::error::${f}: a BrandModel üres vagy models/<név>.vmdl, a BrandModelRotation 3 szám (fok, -360…360), a BrandModelScale 0,25…4 legyen."; exit 1; }
  model="$(jq -r '.BrandModel // ""' "$f")"
  [[ -z "$model" ]] && return 0
  [[ -f "${GAME_FILES_DIR}/workshop/cs2hun_vote/${model}" ]] \
    || { echo "::error::${f}: a BrandModel (${model}) nincs meg a game-server/workshop/cs2hun_vote mappában."; exit 1; }
  [[ -n "$(vote_panorama_id)" ]] \
    || { echo "::error::${f}: a BrandModel a Workshop-csomagban van, de a vote_panorama.json WorkshopId-ja üres (a játékosok nem töltenék le)."; exit 1; }
}

# A játékmód a repóból: tempó (2 mp fagyasztás), pályaváltás (csak a RockTheVote), márka (a tábla csapatnevei, a magyar
# zászló, a tábla felirata). A K4-Arenas induláskor olvassa be, ezért utána újraindítás kell (ezt a hívó végzi).
K4_GAMECONFIG="${CSS_DIR}/plugins/K4-Arenas/gameconfig.cfg"
apply_arena_gameconfig() {
  local cfg="${GAME_FILES_DIR}/configs/k4-gameconfig.cfg" count names
  count="$(grep -cvE '^[[:space:]]*(//|$)' "$cfg" || true)"
  names="$(sed -nE 's/^mp_teamname_[12] "(.*)"$/\1/p' "$cfg" | paste -sd '/' -)"
  echo "K4-Arenas játékmód: ${count} beállítás a repóból (csapatnevek: ${names:-nincs})"
  [[ "$DRY_RUN" == "true" ]] && return 0
  write_text "$K4_GAMECONFIG" "$cfg"
}

apply_arena_language() {
  local hu="${GAME_FILES_DIR}/lang/K4-Arenas/hu.json" content
  echo "K4-Arenas: magyar szövegek (hu.json), előtag minden nyelven: [CS2-HUN]; alapnyelv: ${SERVER_LANGUAGE}"
  [[ "$DRY_RUN" == "true" ]] && return 0
  write_text "${K4_LANG_DIR}/hu.json" "$hu"
  patch_lang_keys "$K4_LANG_DIR" "$(jq -cn --arg p "$K4_PREFIX" '{"k4.general.prefix": $p}')" hu.json
  content="$(read_file "$CORE_CONFIG")"
  if [[ -n "$content" ]] && jq --arg l "$SERVER_LANGUAGE" '.ServerLanguage = $l' <<<"$content" > "${WORK}/core.json" 2>/dev/null; then
    write_text "$CORE_CONFIG" "${WORK}/core.json"
  else
    echo "::warning::A CounterStrikeSharp core.json-ja nem olvasható, az alapnyelv nem változott."
  fi
}

# A botokat a K4-Arenas-Bots kezeli (csak páratlan létszámnál lép be egy): ehhez „normal” bot_quota_mode kell, amit a
# K4-Arenas állít be. A server.cfg bot_quota/bot_quota_mode sorai ezt felülírnák, ezért kikerülnek. A fájl többi
# sorához (pl. a napló-továbbítás kulcsához) nem nyúlunk, és a tartalmát nem írjuk ki.
SERVER_CFG="${CSGO_DIR}/cfg/server.cfg"
BOT_CFG_LINE='^[[:space:]]*bot_quota(_mode)?([[:space:]]|$)'
remove_cfg_bot_quota() {
  local content removed
  content="$(read_file "$SERVER_CFG")"
  [[ -n "$content" ]] || return 0
  removed="$(grep -cE "$BOT_CFG_LINE" <<<"$content" || true)"
  [[ "$removed" == "0" ]] && return 0
  echo "server.cfg: ${removed} bot-sor (bot_quota, bot_quota_mode) kivéve – a botokat a K4-Arenas-Bots kezeli."
  [[ "$DRY_RUN" == "true" ]] && return 0
  grep -vE "$BOT_CFG_LINE" <<<"$content" > "${WORK}/server.cfg" || true
  write_text "$SERVER_CFG" "${WORK}/server.cfg"
}

# set_cfg_value <cvar> <érték> <ok> – a server.cfg-ben pontosan egy „<cvar> <érték>” sor legyen (az esetleges régi sor(ok)
# helyett, a fájl végén). A fájl többi sorához (a napló-továbbítás kulcsához is) nem nyúl, és a tartalmát nem írja ki. Ha a
# fájl nem olvasható, inkább nem ír (különben egy üres server.cfg kerülne fel).
set_cfg_value() {
  local name="$1" value="$2" why="$3" content any
  any="^[[:space:]]*${name}([[:space:]]|$)"
  content="$(read_file "$SERVER_CFG")"
  [[ -n "$content" ]] || { echo "::warning::A server.cfg nem olvasható: a ${name} nem változott."; return 0; }
  if grep -qE "^[[:space:]]*${name}[[:space:]]+\"?${value}\"?[[:space:]]*$" <<<"$content" \
    && [[ "$(grep -cE "$any" <<<"$content")" == "1" ]]; then
    return 0
  fi
  echo "server.cfg: ${name} ${value} – ${why}"
  [[ "$DRY_RUN" == "true" ]] && return 0
  { grep -vE "$any" <<<"$content" || true; echo "${name} ${value}"; } > "${WORK}/server.cfg"
  write_text "$SERVER_CFG" "${WORK}/server.cfg"
}

# Üres szervernél nincs altatás (a tulajdonos döntése, 2026-10-27): a SimpleAdmin altatás közben nem működik rendesen
# („Detected setting sv_hibernate_when_empty true”).
set_cfg_no_hibernate() {
  set_cfg_value sv_hibernate_when_empty 0 "a szerver üresen is ébren marad (a SimpleAdmin így működik rendesen)."
}

# A játéknapló nem íródik a panel konzoljába (a tulajdonos döntése, 2026-10-30): a panel „Error” füle minden sort hibának
# számol, amiben „error” betűsor van, így a „TERRORIST” szót is – minden ölés, kör és pontszám 99+ „hibát” adott. A napló
# a bothoz (logaddress_add_http, ELO) és a naplófájlba ugyanúgy megy, csak a konzolban nem látszik.
set_cfg_no_log_echo() {
  set_cfg_value sv_logecho 0 "a játéknapló nem íródik a konzolba (a panel „Error” füle a „TERRORIST” szót hibának számolta); a bot ugyanúgy megkapja."
}

configure_arena() {
  if [[ "$(arena_mode)" == "instant" ]]; then
    echo "::error::A configure-arena a K4-Arenast állítja be, de az „instant” módban ki van kapcsolva (game-server/configs/arena.json). A saját arénát az install-addons teszi fel."
    exit 1
  fi
  if ! exists "${CSS_DIR}/plugins" K4-Arenas || ! k4_config_exists; then
    echo "::error::Előbb a K4-Arenas kell (install-arena)."
    exit 1
  fi
  check_repo_files
  ensure_database
  apply_arena_language
  apply_arena_gameconfig
  write_kitsune_menu
  remove_cfg_bot_quota
  set_cfg_no_hibernate
  set_cfg_no_log_echo
  patch_k4_config
  apply_arena_mode
  local mark
  mark="$(css_log_mark)"
  restart_and_verify
  k4_check_log "$mark"
}

# A CounterStrikeSharp legfrissebb naplója és a sorainak száma („név<TAB>sorok”), hogy később csak az új sorokat nézzük.
css_log_mark() {
  local newest name content
  newest="$(newest_css_log)"
  name="${newest%%$'\t'*}"
  [[ -n "$name" && "$name" != "null" ]] || { printf '\t0'; return 0; }
  content="$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" 2>/dev/null || true)"
  printf '%s\t%s' "$name" "$(printf '%s' "$content" | grep -c '' || true)"
}

# A plugin betöltésének és az adatbázis-kapcsolatnak az ellenőrzése a CounterStrikeSharp naplójából.
k4_check_log() {
  local mark="${1:-}" newest name content skip=0
  newest="$(newest_css_log)"
  name="${newest%%$'\t'*}"
  content="$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" 2>/dev/null || true)"
  # Ugyanabban a napi naplóban csak a jelölés utáni sorok.
  if [[ -n "$mark" && "${mark%%$'\t'*}" == "$name" ]]; then
    skip="${mark#*$'\t'}"
    content="$(printf '%s\n' "$content" | tail -n "+$((skip + 1))")"
  fi
  # (Nem „| grep -q”: a pipefail mellett a korán kilépő grep hamis hibát adna.)
  local errors
  errors="$(grep -i 'K4-Arenas' <<<"$content" | grep -iE 'error|fail|exception|unable|denied' || true)"
  if [[ -n "$errors" ]]; then
    echo "::error::A K4-Arenas hibát jelzett:"
    tail -n 15 <<<"$errors" | sed 's/^/  | /'
    return 1
  fi
  if grep -qi 'K4-Arenas' <<<"$content"; then
    echo "A K4-Arenas betöltődött."
    summary "- ✅ A K4-Arenas betöltődött."
  else
    echo "::warning::A naplóban nem látszik a K4-Arenas; ellenőrizd a konzolban: css_plugins list"
  fi
}

# --- Kiegészítő pluginok: pályaszavazás, hirdetések, admin ---------------------------------------------------------
# A csomagok többféle szerkezetűek (addons/counterstrikesharp/…, counterstrikesharp/…, verziós mappa/addons/…,
# plugins/ + shared/ a gyökérben, vagy csak a plugin mappája):
# mind a CounterStrikeSharp mappaszerkezetébe kerülnek, egy zipbe. A más rendszerekhez való natív könyvtárak és a
# hibakereső fájlok kimaradnak (kisebb feltöltés). A kimenet (stdout) csak a zip útvonala; a többi a hibakimenetre megy.
# Egy rögzített kiadás letöltése. Csak akkor használjuk, ha bájtra azonos a kipróbálttal (.github/scripts/addons.sha256): egy
# utólag kicserélt kiadás (pl. feltört GitHub-fiók) így nem kerülhet a szerverre.
fetch_addon() {
  local repo="$1" tag="$2" file="$3" expected actual
  curl -fsSL --retry 3 --max-time 300 -o "${WORK}/${file}" "${GITHUB_DOWNLOAD}/${repo}/releases/download/${tag}/${file}"
  expected="$(awk -v f="$file" '$2 == f { print $1 }' "$ADDON_HASHES" 2>/dev/null || true)"
  actual="$(sha256sum "${WORK}/${file}" | cut -d' ' -f1)"
  if [[ -z "$expected" || "$actual" != "$expected" ]]; then
    echo "::error::A letöltött ${file} (${repo} ${tag}) nem a kipróbált fájl: a lenyomata ${actual}, a várt ${expected:-hiányzik (addons.sha256)}. Nem települ." >&2
    exit 1
  fi
}

package_addons() {
  local stage="${WORK}/addons" entry repo tag file dir root skip out
  mkdir -p "${stage}/addons/counterstrikesharp"
  for entry in "${ADDONS[@]}"; do
    IFS='|' read -r repo tag file <<<"$entry"
    fetch_addon "$repo" "$tag" "$file"
    dir="${WORK}/unpacked-${file%.zip}"
    mkdir -p "$dir"
    unzip -q -o "${WORK}/${file}" -d "$dir"
    # A CounterStrikeSharp-mappa a csomagban: addons/counterstrikesharp, counterstrikesharp, vagy egy verziós mappán belül
    # (pl. RockTheVote-v2.4.0/addons/counterstrikesharp); ha nincs, a gyökérben lévő plugins/shared, végül a plugin mappája.
    root="$(find "$dir" -maxdepth 3 -type d -name counterstrikesharp ! -path '*/__MACOSX/*' | sort | head -n 1)"
    if [[ -n "$root" ]]; then
      :
    elif [[ -d "${dir}/plugins" || -d "${dir}/shared" ]]; then
      root="$dir"
    else
      root="${dir}.css"
      mkdir -p "${root}/plugins"
      find "$dir" -mindepth 1 -maxdepth 1 -type d ! -name '__MACOSX' -exec mv {} "${root}/plugins/" \;
    fi
    if [[ -z "$(find "$root" -name '*.dll' -print -quit)" ]]; then
      echo "::error::A(z) ${repo} ${tag} csomagjában (${file}) nincs plugin (.dll): megváltozott a szerkezete?" >&2
      exit 1
    fi
    cp -r "${root}/." "${stage}/addons/counterstrikesharp/"
    echo "Plugin: ${repo} ${tag}" >&2
    summary "- ${repo}: \`${tag}\`"
  done
  for skip in "${ADDON_SKIP_PLUGINS[@]}"; do rm -rf "${stage}/addons/counterstrikesharp/plugins/${skip}"; done
  if [[ -n "$(vote_panorama_id)" ]]; then package_multiaddonmanager "$stage"; fi
  # A WeaponPaints tárgy-adatai 28 nyelven (~90 MB): csak a magyar és az angol kell (6 MB).
  if [[ -d "${stage}/addons/counterstrikesharp/plugins/WeaponPaints/data" ]]; then
    find "${stage}/addons/counterstrikesharp/plugins/WeaponPaints/data" -type f -name '*.json' \
      ! -name "*_${WP_LANGUAGE}.json" ! -name '*_en.json' -delete
  fi
  # A saját plugin: csak a CS2HUN.dll és a nyelvi fájlok (a CounterStrikeSharp.API.dll a szerveré).
  if cs2hun_built; then
    mkdir -p "${stage}/addons/counterstrikesharp/plugins/CS2HUN/lang"
    # A plugin és a függőségei (MySqlConnector a weboldali skinekhez); a CounterStrikeSharp sajátja nem (a szerveré fut).
    find "${PLUGIN_BUILD_DIR}" -maxdepth 1 -name '*.dll' ! -name 'CounterStrikeSharp*' \
      -exec cp {} "${stage}/addons/counterstrikesharp/plugins/CS2HUN/" \;
    cp "${PLUGIN_BUILD_DIR}"/lang/*.json "${stage}/addons/counterstrikesharp/plugins/CS2HUN/lang/"
    echo "Plugin: CS2HUN (saját, a repóból fordítva)" >&2
    summary "- CS2HUN: saját plugin (a repóból)"
  else
    echo "::warning::A saját plugin (CS2HUN) nincs lefordítva (PLUGIN_BUILD_DIR), most kimarad." >&2
  fi
  find "$stage" -mindepth 1 -type d -path '*/runtimes/*' \( -name 'win*' -o -name 'osx*' -o -name 'browser*' -o -name 'android*' \
    -o -name 'ios*' -o -name 'maccatalyst*' -o -name 'tvos*' -o -name 'freebsd*' -o -name 'illumos*' -o -name 'solaris*' \
    -o -name 'linux-arm*' -o -name 'linux-musl*' -o -name 'linux-mips*' -o -name 'linux-s390x' -o -name 'linux-ppc*' \
    -o -name 'linux-x86' -o -name 'linux-loongarch*' -o -name 'linux-riscv*' \) -prune -exec rm -rf {} +
  find "$stage" \( -name '*.pdb' -o -name '__MACOSX' -o -name '._*' \) -prune -exec rm -rf {} +
  out="${WORK}/cs2hun-addons.zip"
  (cd "$stage" && zip -qr "$out" addons)
  echo "$out"
}

cs2hun_built() { [[ -n "${PLUGIN_BUILD_DIR:-}" && -f "${PLUGIN_BUILD_DIR}/CS2HUN.dll" ]]; }

# A saját plugin beállítása: a bot olvasó végpontja a server.cfg napló-továbbításából (ugyanaz a cím és kulcs, csak
# /cs2-log/ helyett /cs2-api/). Új titok nem kell; a kulcs nem kerül a kimenetbe. Ha nincs napló-továbbítás, a plugin
# ELO nélkül működik (parancsok, tiszta chat, sorozatok). A rangképek ELO-határai (SkillGroupElo) 2026-12-01 óta a
# repóból jönnek (game-server/configs/arena.json), hogy a bot és a weboldal határaival egyezzenek; 2026-12-10 óta a neon tábla
# is (BrandModel, BrandModelRotation, BrandModelScale → Arena.Branding). A plugin többi, szerveren átírt beállítása megmarad.
write_cs2hun_config() {
  local cfg url api token content
  cfg="$(read_file "$SERVER_CFG")"
  url="$(grep -oE '^[[:space:]]*logaddress_add_http[[:space:]]+"?https?://[^"[:space:]]+/cs2-log/[A-Za-z0-9_-]+' <<<"$cfg" \
    | head -n 1 | sed -E 's/^[[:space:]]*logaddress_add_http[[:space:]]+"?//' || true)"
  api=""
  if [[ -n "$url" ]]; then
    token="${url##*/}"
    echo "::add-mask::${token}"
    api="${url%/cs2-log/*}/cs2-api/${token}"
    echo "CS2HUN: az ELO a bottól jön (${url%/cs2-log/*}/cs2-api/••••)"
  else
    echo "::warning::A server.cfg-ben nincs napló-továbbítás (logaddress_add_http …/cs2-log/…): a CS2HUN plugin ELO nélkül megy."
  fi
  [[ "$DRY_RUN" == "true" ]] && return 0
  content="$(read_file "$CS2HUN_CONFIG" | grep -vE '^[[:space:]]*//' || true)"
  if jq -e 'type == "object"' <<<"$content" > /dev/null 2>&1; then
    jq --arg api "$api" --slurpfile arena "${GAME_FILES_DIR}/configs/arena.json" \
      '. + {ApiBase: $api} | .Arena = ((.Arena // {}) + {Mode: $arena[0].Mode})
       | if $arena[0].SkillGroupElo then .SkillGroupElo = $arena[0].SkillGroupElo else . end
       | .Arena.Branding = ((.Arena.Branding // {}) + {Model: ($arena[0].BrandModel // ""),
           ModelRotation: ($arena[0].BrandModelRotation // [0, 0, 0]), ModelScale: ($arena[0].BrandModelScale // 1)})' \
      <<<"$content" > "${WORK}/cs2hun.json"
  else
    jq -n --arg api "$api" --slurpfile arena "${GAME_FILES_DIR}/configs/arena.json" \
      '{ApiBase: $api, Arena: {Mode: $arena[0].Mode}, ConfigVersion: 1}
       | if $arena[0].SkillGroupElo then .SkillGroupElo = $arena[0].SkillGroupElo else . end
       | .Arena.Branding = {Model: ($arena[0].BrandModel // ""),
           ModelRotation: ($arena[0].BrandModelRotation // [0, 0, 0]), ModelScale: ($arena[0].BrandModelScale // 1)}' \
      > "${WORK}/cs2hun.json"
  fi
  write_text "$CS2HUN_CONFIG" "${WORK}/cs2hun.json"
}

# A szerver Workshop-gyűjteményének pályái a pályaszavazás listájához: „név:azonosító” soronként. A név a Workshop-cím
# rövidítése (zárójeles részek nélkül, kisbetűvel, aláhúzással), a pályát a szavazás az azonosítóval tölti be.
collection_maplist() {
  local collection details ids body i id args
  collection="$(api GET "${API}/startup" 2>/dev/null \
    | jq -r '[.data[]?.attributes | select(.env_variable == "HOST_WORKSHOP_COLLECTION") | .server_value][0] // empty' 2>/dev/null || true)"
  [[ "$collection" =~ ^[0-9]+$ ]] || { echo "::warning::Nincs beállítva Workshop-gyűjtemény (set-collection), a pályalista üres marad." >&2; return 0; }
  details="$(curl -fsS --retry 3 --max-time 30 -d "collectioncount=1&publishedfileids[0]=${collection}" \
    "${STEAM_API}/ISteamRemoteStorage/GetCollectionDetails/v1/")" || { echo "::warning::A gyűjtemény (${collection}) nem kérdezhető le a Steamtől." >&2; return 0; }
  # A gyűjtemény sorrendjében (a szavazás is ebben mutatja a pályákat, MenuGuard.cs).
  ids="$(jq -r '.response.collectiondetails[0].children // [] | sort_by(.sortorder // 0) | .[].publishedfileid' <<<"$details")"
  [[ -n "$ids" ]] || { echo "::warning::A gyűjtemény (${collection}) üres vagy nem nyilvános." >&2; return 0; }
  args=""; i=0
  for id in $ids; do args="${args}&publishedfileids[${i}]=${id}"; i=$((i + 1)); done
  body="$(curl -fsS --retry 3 --max-time 30 -d "itemcount=${i}${args}" "${STEAM_API}/ISteamRemoteStorage/GetPublishedFileDetails/v1/")" \
    || { echo "::warning::A gyűjtemény pályáinak adatai nem kérdezhetők le a Steamtől." >&2; return 0; }
  jq -r --arg ids "$ids" '($ids | split("\n")) as $order | .response.publishedfiledetails
    | sort_by(.publishedfileid as $id | $order | index($id) // 1e9)[] | select(.result == 1)
    | ((.title // "") | gsub("\\[[^]]*\\]|\\([^)]*\\)"; "") | ascii_downcase | gsub("[^a-z0-9]+"; "_") | gsub("^_+|_+$"; "")) as $name
    | "\(if $name == "" then "map" elif ($name | test("^[0-9]")) then "map_\($name)" else $name end):\(.publishedfileid)"' <<<"$body" \
    | awk -F: '{ n = $1; c[n]++; if (c[n] > 1) n = n "_" c[n]; print n ":" $2 }'
}

# A saját beállítások – mind az első indítás előtt: a hirdetés plugin csak akkor írja meg a sajátját, ha még nincs, a
# SimpleAdmin pedig így rögtön a MySQL-hez kapcsolódik (különben egy SQLite-fájlt kezdene).
write_addon_configs() {
  local admins="${GAME_FILES_DIR}/configs/admins.json" adverts="${GAME_FILES_DIR}/configs/Advertisement.json"
  local sa_hu="${GAME_FILES_DIR}/lang/CS2-SimpleAdmin/hu.json" rtv_hu="${GAME_FILES_DIR}/lang/RockTheVote/hu.json"
  local maplist content
  maplist="${WORK}/maplist.txt"
  { echo "// A Workshop-gyűjtemény pályái (a game-server-cybrancee.sh install-addons írja, kézzel ne szerkeszd)"; collection_maplist; } > "$maplist"
  echo "Pályaszavazás – pályák: $(grep -vc '^//' "$maplist" || true)"
  grep -v '^//' "$maplist" | sed 's/^/  - /' || true
  echo "Adminok: $(jq -r 'keys | join(", ")' "$admins")"
  [[ "$DRY_RUN" == "true" ]] && return 0

  # Adminok: a repó listája a meglévők mellé (a panelen kézzel felvettek megmaradnak).
  content="$(read_file "$ADMINS_CONFIG")"
  if [[ -n "$content" ]] && jq -s '.[0] + .[1]' <(printf '%s' "$content") "$admins" > "${WORK}/admins.json" 2>/dev/null; then
    write_text "$ADMINS_CONFIG" "${WORK}/admins.json"
  else
    write_text "$ADMINS_CONFIG" "$admins"
  fi
  # Parancsjogok a tulajdonos által jóváhagyott lépcső szerint (docs/admin-kezikonyv.md): a !rr és a !vote csak Admintól,
  # az átnevezés és az IP-kitiltás csak FőAdmintól (a SimpleAdmin gyárilag mindenkinek, illetve már Admintól engedné).
  # A szerveren felvett egyéb felülírások megmaradnak, a mieink a repóból jönnek.
  content="$(read_file "$ADMIN_OVERRIDES_CONFIG" | grep -vE '^[[:space:]]*//' || true)"
  if [[ -n "$content" ]] && jq -s '.[0] + .[1]' <(printf '%s' "$content") "${GAME_FILES_DIR}/configs/admin_overrides.json" > "${WORK}/admin_overrides.json" 2>/dev/null; then
    write_text "$ADMIN_OVERRIDES_CONFIG" "${WORK}/admin_overrides.json"
  else
    write_text "$ADMIN_OVERRIDES_CONFIG" "${GAME_FILES_DIR}/configs/admin_overrides.json"
  fi
  # Hirdetések: a repó a forrás.
  write_text "$ADV_CONFIG" "$adverts"
  # Pályaszavazás: a lista a plugin mappájába (innen olvassa) és a beállítómappába is. A beállításból csak ennyi a miénk
  # (a többi a plugin alapértéke): pályát ajánlani (!nominate) bárki tud (gyárilag csak VIP), és pályaváltást (!rtv) a
  # pálya indulása után 1 perccel már lehet kérni (gyárilag 3 perc). A régi (abnerfs-féle) beállítás helyére új kerül.
  write_text "${RTV_DIR}/maplist.txt" "$maplist"
  write_text "${RTV_CONFIG_DIR}/maplist.txt" "$maplist"
  content="$(read_file "${RTV_CONFIG_DIR}/RockTheVote.json" | grep -vE '^[[:space:]]*//' || true)"
  # Minden pálya választható (a tulajdonos kérése, 2026-12-01: „lehessen az összes pálya közül választani, ne
  # befolyásolja a legutóbbi 3 pálya”): nincs pihentetett pálya (MapsInCoolDown 0, gyárilag 3), és a szavazás az összes
  # pályát mutatja (MapsToShow = a lista mérete, gyárilag 6). A sorrend a gyűjteményé: a szavazó véletlenszerűen keverne,
  # a CS2HUN menüőre rendezi vissza (MenuGuard.cs).
  # A menük (menu_controls.json): a szavazó menü típusa mindenhol a WASD-menü (a CS2MenuManager config.toml-ja szerint),
  # és mivel a menü alatt a játékos áll, a szavazás legfeljebb MapVoteSeconds ideig tart (15 mp, a tulajdonos kérése, 2026-12-24; gyárilag 60, illetve 150 mp).
  local map_count
  map_count="$(grep -vc '^//' "$maplist" || true)"
  (( map_count > 0 )) || map_count=6
  if [[ -n "$(vote_panorama_id)" ]]; then
    echo "Pályaszavazás: kattintható menü (Workshop: $(vote_panorama_id)), egyszerre 9 pálya + „Maradjon”; a ${map_count} pálya többi !nominate-tel."
  else
    echo "Pályaszavazás: mind a ${map_count} pálya választható, a gyűjtemény sorrendjében."
  fi
  # A pálya végi szavazás a pálya idejének (15 perc) VÉGÉN indul, mindenkinek (a tulajdonos kérése, 2026-12-04: „a végén
  # minden felhasználó válasszon a pályák közül, mintha csak egy rtv lett volna; a mostani pályát is vissza lehessen
  # választani”): ForceMapChange false (a saját aréna köre nem ér véget magától: így a RockTheVote a 0:00-kor indít, és a
  # szavazás végén vált), a mostani pálya a „Maradjon ez a pálya” sor (IncludeExtendCurrentMap: +15 perc, akárhányszor:
  # MaxMapExtensions 0). Közben a CS2HUN plugin megállítja az arénát (Arena/InstantArena.cs, CheckMapTime).
  # A pálya végi szavazásban a „Maradjon” sor is egy hely a MapsToShow-ból: ezért eggyel több (különben egy pálya kimaradt).
  # A kattintható (panorámás) menü legfeljebb 10 sort rajzol: 9 pálya + „Maradjon”, a többi !nominate-tel jöhet be.
  # HideHudAfterVote false: aki szavazott, az is látja, hogyan áll a szavazás (az egerét a CS2HUN plugin felszabadítja).
  # A szavazás vége után a váltás (2026-12-10, a tulajdonos: „30 másodperc után egyből dobja is be őket a választott
  # pályára”): a RockTheVote 3 mp-cel később vált (ennyi idő alatt mindenki látja, melyik pálya nyert); az !rtv után eddig
  # ez elé jött még 5 mp (Rtv.MapChangeDelay, gyárilag 5): most 0, és nem a kör végén (a saját aréna köre nem ér véget).
  # A szavazás alatt a CS2HUN megállítja az arénát, és aki szavazott, a pályaváltásig nem mozoghat (Arena/MapVotePause.cs).
  local panorama_id
  panorama_id="$(vote_panorama_id)"
  jq -n --argjson seconds "$(jq '.MapVoteSeconds' "$MENU_CONTROLS")" --argjson shown "$map_count" \
    --arg panorama "$panorama_id" --slurpfile vp "$VOTE_PANORAMA" '{ConfigVersion: 26,
    General: {MapsInCoolDown: 0, ForceMapChange: false, MaxMapExtensions: 0, RoundTimeExtension: 15},
    Rtv: {MapStartDelay: 60, MapVoteDuration: $seconds, MapsToShow: $shown, MapChangeDelay: 0, ChangeAtRoundEnd: false},
    Nominate: {Permission: "", MenuType: "WasdMenu"},
    EndOfMapVote: {Enabled: true, MenuType: "WasdMenu", VoteDuration: $seconds, MapsToShow: ($shown + 1), IncludeExtendCurrentMap: true, ChangeMapImmediately: false},
    Votemap: {MenuType: "WasdMenu"}, MapChooser: {MenuType: "WasdMenu"}}
    | if $panorama == "" then . else
        .EndOfMapVote.MenuType = "panorama" | .EndOfMapVote.MapsToShow = ([$shown + 1, 10] | min)
        | .Rtv.MapsToShow = ([$shown, 10] | min)
        | .General.HideHudAfterVote = false
        | .PanoramaMenu = {AddonName: $vp[0].Layout, EnableClickVoting: true, MapVoteMenuPosition: $vp[0].Position}
      end' \
    > "${WORK}/rtv.ours.json"
  if jq -e '(.ConfigVersion // 0) >= 26' <<<"$content" > /dev/null 2>&1; then
    jq -s '.[0] * .[1]' <(printf '%s' "$content") "${WORK}/rtv.ours.json" > "${WORK}/rtv.json"
  else
    cp "${WORK}/rtv.ours.json" "${WORK}/rtv.json"
  fi
  write_text "${RTV_CONFIG_DIR}/RockTheVote.json" "${WORK}/rtv.json"
  # A szavazó magyar szövegei a repóból (a gyári gépi fordításban „{zöldre}” állt a {green} helyén, és a pályaváltás
  # üzenete kivételt dobott: a pálya nem váltott, az !rtv pedig a pálya végéig letiltva maradt).
  write_text "${RTV_DIR}/lang/hu.json" "$rtv_hu"
  patch_lang_keys "${RTV_DIR}/lang" "$(jq -c '{"rtv.prefix", "votemap.prefix", "extendtime.prefix"}' "$rtv_hu")" hu.json
  # Admin: MySQL a játékszerver adatbázisában, magyar idő; a meglévő beállítások megmaradnak. A belépő büntetéseit a CS2HUN
  # írja ki az adminoknak (Chat.cs), egyszer, csak ha van mit: a SimpleAdmin a párhuzamos betöltései miatt kétszer írta
  # (NotifyPenaltiesToAdminOnConnect; docs/chat-uzenetek.md).
  content="$(read_file "$SA_CONFIG")"
  printf '%s\n' "$content" | grep -vE '^[[:space:]]*//' > "${WORK}/sa.in.json" || true
  # Ha még nincs (vagy nem olvasható), a plugin a hiányzó beállításokat alapértékkel tölti ki. (Üres bemenetre a jq
  # semmit nem ír ki, ezért nem elég a „jq empty”: objektumnak kell lennie.)
  if ! jq -e 'type == "object"' "${WORK}/sa.in.json" > /dev/null 2>&1; then
    echo '{"ConfigVersion": 25}' > "${WORK}/sa.in.json"
  fi
  # Az !admin „Pályaváltás” menüje (a tulajdonos kérése, 2026-12-01: „az adminoknak lehessen bármikor pályát váltani”):
  # a SimpleAdmin csak a beállításában felsorolt pályákat mutatja (WorkshopMaps: név → Workshop-azonosító), ez eddig
  # üres volt. A gyűjtemény pályái, a szavazáséval azonos sorrendben; gyári pálya nincs (DefaultMaps üres).
  grep -v '^//' "$maplist" | jq -R -s 'split("\n") | map(select(length > 0) | split(":") | {key: .[0], value: (.[1] | tonumber)}) | from_entries' \
    > "${WORK}/sa.maps.json"
  echo "Admin pályaváltás (!admin): $(jq -r 'keys_unsorted | join(", ")' "${WORK}/sa.maps.json")"
  DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" DB_NAME="$DB_NAME" DB_USER="$DB_USER" DB_PASS="$DB_PASS" jq --slurpfile maps "${WORK}/sa.maps.json" '
    .WorkshopMaps = $maps[0] | .DefaultMaps = []
    | .DatabaseConfig = ((.DatabaseConfig // {}) + {
      DatabaseType: "MySQL", DatabaseHost: env.DB_HOST, DatabasePort: (env.DB_PORT | tonumber),
      DatabaseUser: env.DB_USER, DatabasePassword: env.DB_PASS, DatabaseName: env.DB_NAME,
      DatabaseSSlMode: (.DatabaseConfig.DatabaseSSlMode // "preferred")
    })
    | .Timezone = "Europe/Budapest"
    | .OtherSettings = ((.OtherSettings // {}) + {NotifyPenaltiesToAdminOnConnect: false})
    | .MenuConfigs = ((.MenuConfigs // {}) + {MenuType: "dynamic"})' "${WORK}/sa.in.json" > "${WORK}/sa.json"
  write_text "$SA_CONFIG" "${WORK}/sa.json"
  # Az !admin a CS2HUN adminpaneljéé (Menu/AdminDesk.cs; a tulajdonos kérése, 2026-12-24): a SimpleAdmin saját menüje
  # !saadmin néven marad meg, tartaléknak (a CS2HUN nyitja meg annál, akinél az új menü nem megy). A többi parancsnév
  # változatlan: ami ebben a fájlban nincs, azt a SimpleAdmin a gyári nevén veszi fel.
  echo "Admin menü: !admin a CS2HUN adminpanelje (a SimpleAdmin sajátja: !saadmin)"
  read_file "$SA_COMMANDS" > "${WORK}/sa.commands.in.json" || true
  jq -e 'type == "object"' "${WORK}/sa.commands.in.json" > /dev/null 2>&1 || echo '{}' > "${WORK}/sa.commands.in.json"
  jq '(if has("Commands") then "Commands" else "commands" end) as $key
    | .[$key] = ((.[$key] // {}) + {css_admin: {aliases: ["css_saadmin"]}})' "${WORK}/sa.commands.in.json" > "${WORK}/sa.commands.json"
  write_text "$SA_COMMANDS" "${WORK}/sa.commands.json"
  write_text "${SA_DIR}/lang/hu.json" "$sa_hu"
  patch_lang_keys "${SA_DIR}/lang" "$(jq -c '{sa_prefix: .sa_prefix}' "$sa_hu")" hu.json
  # A !adminhelp magyar súgója (a SimpleAdmin a plugin mappájából olvassa; gyárilag egy angol mintaszöveg).
  write_text "${SA_DIR}/admin_help.txt" "${GAME_FILES_DIR}/configs/admin_help.txt"
  write_weaponpaints_lang
  write_menumanager_lang
  write_menu_controls
  write_vote_panorama
}

# Skinek (WeaponPaints): a játékszerver MySQL-adatbázisa (a táblákat a plugin maga hozza létre: wp_player_*), magyar
# skin-nevek, a weboldal címe; !ws (és !skins) a skinmenü, !wsinfo a tudnivalók, és nincs !kill (az arénában a saját
# halál a másiknak adná a kört). A szerveren átírt egyéb beállítások megmaradnak. A CounterStrikeSharp
# FollowCS2ServerGuidelines kapcsolója nélkül a plugin nem adhat skint – ezt a tulajdonos döntése szerint kikapcsoljuk.
# A csomag kicsomagolása ELŐTT fut: a CounterStrikeSharp az új plugint azonnal betölti, és beállítás (adatbázis) nélkül
# hibát dobna („You need to setup Database credentials”; élesben így volt 2026-10-28-án, az újraindítás után rendben).
write_weaponpaints_config() {
  local content
  echo "Skinek: !ws, !skins, !knife, !gloves, !agents a CS2HUN menüjében (a WeaponPaints sajátja: !wpskins, !wpknife, !wpgloves, !wpagents); skin-nevek: ${WP_LANGUAGE}; weboldal: ${WP_WEBSITE}"
  echo "CounterStrikeSharp: FollowCS2ServerGuidelines = false (a skinekhez kell; a Valve szabályaival ütközik, a tulajdonos vállalta)"
  [[ "$DRY_RUN" == "true" ]] && return 0
  content="$(read_file "$WP_CONFIG" | grep -vE '^[[:space:]]*//' || true)"
  printf '%s\n' "$content" > "${WORK}/wp.in.json"
  if ! jq -e 'type == "object"' "${WORK}/wp.in.json" > /dev/null 2>&1; then
    echo '{"ConfigVersion": 10}' > "${WORK}/wp.in.json"
  fi
  # Ha a WeaponPaints egy újabb kiadása átnevezi ezeket a beállításokat, a régi menü is megnyílna az új mellett.
  content="$(jq -r '(.Additional // {}) | if length > 0 then (["CommandSkinSelection", "CommandKnife", "CommandGlove", "CommandAgent"] - keys | join(", ")) else "" end' "${WORK}/wp.in.json")"
  if [[ -n "$content" ]]; then echo "::warning::A WeaponPaints beállításában nincs ilyen: ${content}. A !knife, !gloves, !agents két menüt is nyithat."; fi
  DB_HOST="$DB_HOST" DB_PORT="$DB_PORT" DB_NAME="$DB_NAME" DB_USER="$DB_USER" DB_PASS="$DB_PASS" \
    jq --arg web "$WP_WEBSITE" --arg lang "$WP_LANGUAGE" '
    .DatabaseHost = env.DB_HOST | .DatabasePort = (env.DB_PORT | tonumber) | .DatabaseName = env.DB_NAME
    | .DatabaseUser = env.DB_USER | .DatabasePassword = env.DB_PASS
    | .SkinsLanguage = $lang | .Website = $web
    | .Additional = ((.Additional // {}) + {
        CommandSkinSelection: ["wpskins"], CommandKnife: ["wpknife"], CommandGlove: ["wpgloves"], CommandAgent: ["wpagents"],
        CommandSkin: ["wsinfo", "skininfo"], CommandKillEnabled: false
      })
    | .MenuType = "dynamic"' "${WORK}/wp.in.json" > "${WORK}/wp.json"
  # A !ws, !skin, !skins, !knife, !gloves és !agents a CS2HUN-é (SkinMenu.cs): az új kattintható menüben nyílnak (a
  # tulajdonos kérése, 2026-12-24). A WeaponPaints saját WASD-menüi a tartalék, wp-előtaggal: a CS2HUN nyitja meg őket
  # annál, akinél az új menü nem megy.
  write_text "$WP_CONFIG" "${WORK}/wp.json"
  content="$(read_file "$CORE_CONFIG")"
  if [[ -n "$content" ]] && jq '.FollowCS2ServerGuidelines = false' <<<"$content" > "${WORK}/core.json" 2>/dev/null; then
    write_text "$CORE_CONFIG" "${WORK}/core.json"
  else
    echo "::warning::A CounterStrikeSharp core.json-ja nem olvasható: a FollowCS2ServerGuidelines nem változott, a skinek nem fognak működni."
  fi
}

# A tábla (TAB) SZERVERHONLAP gombja: a CS2 a motd.txt-ben (motdfile, alapból motd.txt) lévő címre visz
# (a tulajdonos kérése, 2026-11-07: a cs2hun.hu-ra).
write_motd() {
  echo "Szerverhonlap (a tábla gombja): $(head -n 1 "${GAME_FILES_DIR}/configs/motd.txt")"
  [[ "$DRY_RUN" == "true" ]] && return 0
  write_text "${CSGO_DIR}/motd.txt" "${GAME_FILES_DIR}/configs/motd.txt"
}

# A menük (a skinek !ws, !knife, !gloves menüje: MenuManagerCore) magyar szövegei. A csomagban nincs magyar nyelvi fájl,
# és a szerver nyelve magyar: 2026-11-07-ig a menüben a nyers kulcsok látszottak („menumanager.selected_item”,
# „menumanager.footer”), a kiválasztott elem helyén is.
write_menumanager_lang() {
  [[ "$DRY_RUN" == "true" ]] && return 0
  write_text "${CSS_DIR}/plugins/MenuManagerCore/lang/hu.json" "${GAME_FILES_DIR}/lang/MenuManagerCore/hu.json"
}

# Egységes menüvezérlés (a tulajdonos kérése, 2026-12-01: „ez a dolog mindegyik parancsnál egyformán működjön … ha a
# !knife parancsban a w-vel viszed felfele az s-el meg lefele akkor ez a többi parancsban is igy működjön”; és amíg a
# menüben választasz, a karakter ne mozogjon). A szerveren három menükönyvtár rajzol:
#   - MenuManagerCore (NickFox): a skinek (!knife, !gloves, !agents, !skins), a CS2HUN !ws és !guns menüje, az admin
#     menü (SimpleAdmin) – beállítása: configs/plugins/MenuManagerCore/MenuManagerCore.json (ButtonsConfig, számokkal);
#   - CS2MenuManager (schwarper): a pályaszavazás (!rtv, !nominate, a pálya végi szavazás) – shared/CS2MenuManager/config.toml
#     (a repóból: game-server/configs/CS2MenuManager/config.toml);
#   - KitsuneMenu: a K4-Arenas menüje (ha a K4 aréna fut) – game-server/configs/KitsuneMenu.
# Az egyetlen forrás a game-server/configs/menu_controls.json (CounterStrikeSharp PlayerButtons nevek): ebből lesz a
# MenuManagerCore gombkiosztása, és a telepítő ellenőrzi, hogy a másik kettő ugyanazt mondja.
MENU_CONTROLS="${GAME_FILES_DIR}/configs/menu_controls.json"
CS2MM_CONFIG_REPO="${GAME_FILES_DIR}/configs/CS2MenuManager/config.toml"
CS2MM_CONFIG="${CSS_DIR}/shared/CS2MenuManager/config.toml"
MMC_CONFIG="${CSS_DIR}/configs/plugins/MenuManagerCore/MenuManagerCore.json"
# A PlayerButtons értékei (MenuManagerCore) és a CS2MenuManager gombnevei.
MENU_BUTTON_VALUES='{"Attack":1,"Jump":2,"Duck":4,"Forward":8,"Back":16,"Use":32,"Moveleft":512,"Moveright":1024,"Attack2":2048,"Reload":8192,"Speed":65536,"Walk":131072}'
MENU_BUTTON_KEYS='{"Forward":"W","Back":"S","Moveleft":"A","Moveright":"D","Use":"E","Reload":"R","Speed":"Shift","Duck":"Duck","Jump":"Space","Attack":"Attack","Attack2":"Attack2","Walk":"Walk"}'

# --- Kattintható pályaszavazó menü (vote_panorama.json) ------------------------------------------------------------------
# A RockTheVote „panorama” menüje egy custom_hud_layout panel: a szerver csak a sorok szövegét és a kattintást kezeli, a
# panel kinézetét (cs2hun_vote.xml/.css) a játékos gépének kell ismernie. Ezt a Workshop-csomagot (WorkshopId) a
# MultiAddonManager tölti le a játékosoknak (mm_extra_addons; csatlakozáskor és pályaváltáskor egy gyors újracsatlakozás,
# a kilépés-üzenet ilyenkor néma). A tulajdonos jóváhagyta (2026-12-09). Visszaállítás: a WorkshopId üresre, és
# install-addons (a MultiAddonManager lekerül, a szavazás újra WASD-menü).
VOTE_PANORAMA="${GAME_FILES_DIR}/configs/vote_panorama.json"

# A Workshop-azonosító, vagy üres (kikapcsolva).
vote_panorama_id() { jq -r '.WorkshopId // ""' "$VOTE_PANORAMA"; }

check_vote_panorama() {
  local f="$VOTE_PANORAMA"
  [[ -f "$f" ]] || { echo "::error::Hiányzik a repóból: ${f}"; exit 1; }
  jq -e '(.WorkshopId | type == "string" and test("^([0-9]{6,12})?$"))
      and (.Layout | type == "string" and test("^panorama/layout/custom_game/[a-z0-9_]+\\.xml$"))
      and (.Position | IN("CenterTop", "CenterMiddle", "CenterBottom", "TopLeftCorner", "TopRightCorner",
                          "BottomLeftCorner", "BottomRightCorner", "CenterLeft", "CenterRight"))' "$f" > /dev/null 2>&1 \
    || { echo "::error::${f}: a WorkshopId üres vagy csak számjegy, a Layout panorama/layout/custom_game/<név>.xml, a Position a RockTheVote egyik helye legyen."; exit 1; }
  # A Layout a repó csomagjának fájlja legyen (ugyanazzal a névvel kerül a Workshopra).
  [[ -f "${GAME_FILES_DIR}/workshop/cs2hun_vote/$(jq -r '.Layout' "$f")" ]] \
    || { echo "::error::${f}: a Layout ($(jq -r '.Layout' "$f")) nincs meg a game-server/workshop/cs2hun_vote mappában."; exit 1; }
}

# A MultiAddonManager (Metamod-bővítmény) a csomagba: addons/metamod/multiaddonmanager.vdf és a Linuxos .so.
package_multiaddonmanager() {
  local stage="$1" dir="${WORK}/unpacked-mam"
  fetch_addon "$MAM_REPO" "$MAM_TAG" "$MAM_FILE"
  mkdir -p "$dir"
  tar -xzf "${WORK}/${MAM_FILE}" -C "$dir"
  if [[ ! -f "${dir}/addons/metamod/multiaddonmanager.vdf" || -z "$(find "${dir}/addons/multiaddonmanager" -name '*.so' -print -quit 2>/dev/null)" ]]; then
    echo "::error::A(z) ${MAM_REPO} ${MAM_TAG} csomagjában (${MAM_FILE}) nincs addons/metamod/multiaddonmanager.vdf vagy .so: megváltozott a szerkezete?" >&2
    exit 1
  fi
  cp -r "${dir}/addons/." "${stage}/addons/"
  echo "Metamod-bővítmény: ${MAM_REPO} ${MAM_TAG} (a kattintható szavazómenü csomagjához)" >&2
  summary "- ${MAM_REPO}: \`${MAM_TAG}\`"
}

# A MultiAddonManager beállítása (bekapcsolva), vagy a lekerülése (kikapcsolva). A beállítófájlt a bővítmény induláskor
# egyszer olvassa (a játékszerver újraindul utána).
write_vote_panorama() {
  local id
  id="$(vote_panorama_id)"
  if [[ -z "$id" ]]; then
    if exists "${CSGO_DIR}/addons/metamod" multiaddonmanager.vdf || exists "${CSGO_DIR}/addons" multiaddonmanager; then
      echo "Kattintható szavazómenü: kikapcsolva, a MultiAddonManager lekerül."
      [[ "$DRY_RUN" == "true" ]] || { delete_files "${CSGO_DIR}/addons/metamod" multiaddonmanager.vdf; delete_files "${CSGO_DIR}/addons" multiaddonmanager; }
    fi
    return 0
  fi
  cat > "${WORK}/mam.cfg" <<CFG
// A CS2 HUN telepítője írja (game-server/configs/vote_panorama.json); kézzel ne írd át, a következő install-addons felülírja.
// mm_extra_addons: a kattintható pályaszavazó menü Workshop-csomagja (a játékosok csatlakozáskor letöltik).
mm_extra_addons					"${id}"
mm_client_extra_addons			""
mm_extra_addons_timeout			10
mm_addon_connection_timeout		30
// Pályaváltáskor a már letöltött csomag frissítését is kéri a Steamtől (2026-12-10: e nélkül a Workshop-frissítés, pl. a
// neon tábla, nem jutott el a szerverre: a régi csomag maradt). A frissítés a következő pályától él, újraindítás nélkül.
mm_addon_mount_download			1
mm_cache_clients_with_addons	0
mm_cache_clients_duration		0
// Az addon miatti gyors újracsatlakozásnál ne jelenjen meg „kilépett” üzenet.
mm_block_disconnect_messages	1
mm_addon_debug					0
CFG
  echo "Kattintható szavazómenü: bekapcsolva (Workshop: ${id}, MultiAddonManager ${MAM_TAG}, mm_extra_addons)."
  [[ "$DRY_RUN" == "true" ]] || write_text "$MAM_CFG" "${WORK}/mam.cfg"
}

# Az újraindítás konzoljából: betöltődött-e a MultiAddonManager, és letöltötte-e a csomagot. Hiba esetén piros.
check_vote_panorama_console() {
  local id capture="${CONSOLE_CAPTURE:-}" lines
  id="$(vote_panorama_id)"
  [[ -n "$id" && -n "$capture" && -f "$capture" ]] || return 0
  lines="$(grep -aF '[MultiAddonManager]' "$capture" | tail -n 20 || true)"
  echo "--- MultiAddonManager (a konzolból)"
  if [[ -z "$lines" ]]; then
    echo "::warning::A konzolban nincs MultiAddonManager-sor: nézd meg a panelen a „meta list” kimenetét."
    return 0
  fi
  sed 's/^/  | /' <<<"$lines"
  # Hiba az, amit nem követ sikeres letöltés vagy a csomag betöltése (2026-12-10 élesben: indításkor, a Steam-bejelentkezés
  # előtt egyszer „failed to start … server is not logged on Steam”, utána magától újrapróbálta, és letöltötte).
  local fail_at ok_at
  fail_at="$(grep -naiE 'download failed|failed to start|not found at|Unable to open|Failed to lookup' <<<"$lines" | tail -n 1 | cut -d: -f1 || true)"
  ok_at="$(grep -naE "Addon ${id} downloaded successfully|Adding search path: .*/${id}/" <<<"$lines" | tail -n 1 | cut -d: -f1 || true)"
  if [[ -n "$fail_at" && ( -z "$ok_at" || "$ok_at" -lt "$fail_at" ) ]]; then
    echo "::error::A MultiAddonManager hibát jelzett (fent). A szavazás a WASD-menüre áll vissza, ha a WorkshopId-t üresre írod és újra futtatod az install-addons-t."
    exit 1
  fi
  grep -qF 'Plugin loaded successfully' <<<"$lines" \
    || echo "::warning::A MultiAddonManager betöltése nem látszik a konzolban."
}

# toml_value <fájl> <szakasz> <kulcs> – egy egyszerű TOML-érték (idézőjel nélkül), vagy üres.
toml_value() {
  awk -v section="[$2]" -v key="$3" '
    /^\[/ { in_section = ($0 == section); next }
    in_section && $0 ~ "^"key"[[:space:]]*=" { sub(/^[^=]*=[[:space:]]*/, ""); gsub(/"/, ""); print; exit }' "$1"
}

check_menu_controls() {
  local c="$MENU_CONTROLS" bad kit="${GAME_FILES_DIR}/${KITSUNE_FILES_DIR_NAME}/menu_config.jsonc" want got k
  [[ -f "$c" ]] && jq empty "$c" 2>/dev/null || { echo "::error::Hiányzik vagy hibás: ${c}"; exit 1; }
  bad="$(jq -r --argjson v "$MENU_BUTTON_VALUES" --argjson keys "$MENU_BUTTON_KEYS" '. as $c
    | ["Up","Down","PageUp","PageDown","Select","Back","Exit"][] as $k
    | select(($c[$k] | type) != "string" or $v[$c[$k]] == null or $keys[$c[$k]] == null) | "\($k): \($c[$k] // "nincs")"' "$c")"
  if [[ -n "$bad" ]]; then
    echo "::error::${c}: ismeretlen vagy hiányzó gomb:"
    sed 's/^/  - /' <<<"$bad"
    exit 1
  fi
  if [[ "$(jq '[.Up, .Down, .PageUp, .PageDown, .Select, .Back, .Exit] | unique | length' "$c")" != "7" ]]; then
    echo "::error::${c}: minden funkciónak (fel, le, lapozás, kiválasztás, vissza, kilépés) más gomb kell."
    exit 1
  fi
  jq -e '(.FreezePlayer | type) == "boolean" and (.MapVoteSeconds | type) == "number" and .MapVoteSeconds >= 15 and .MapVoteSeconds <= 120' "$c" > /dev/null \
    || { echo "::error::${c}: a FreezePlayer igaz/hamis, a MapVoteSeconds 15–120 közötti szám legyen."; exit 1; }
  [[ -f "$CS2MM_CONFIG_REPO" ]] || { echo "::error::Hiányzik a repóból: ${CS2MM_CONFIG_REPO}"; exit 1; }
  for k in "ScrollUp:Up" "ScrollDown:Down" "Select:Select" "Prev:Back" "Exit:Exit"; do
    want="$(jq -r --argjson keys "$MENU_BUTTON_KEYS" --arg f "${k#*:}" '$keys[.[$f]]' "$c")"
    got="$(toml_value "$CS2MM_CONFIG_REPO" Buttons "${k%%:*}")"
    if [[ "$got" != "$want" ]]; then
      echo "::error::${CS2MM_CONFIG_REPO}: [Buttons] ${k%%:*} = \"${got}\", de a menu_controls.json szerint \"${want}\" kell (minden menü egyformán)."
      exit 1
    fi
  done
  want="$(jq -r '.FreezePlayer' "$c")"
  got="$(toml_value "$CS2MM_CONFIG_REPO" WasdMenu FreezePlayer)"
  [[ "$got" == "$want" ]] || { echo "::error::${CS2MM_CONFIG_REPO}: [WasdMenu] FreezePlayer = ${got}, a menu_controls.json szerint ${want}."; exit 1; }
  [[ "$(toml_value "$CS2MM_CONFIG_REPO" DefaultMenuType DefaultMenuType)" == "WasdMenu" ]] \
    || { echo "::error::${CS2MM_CONFIG_REPO}: a DefaultMenuType WasdMenu legyen."; exit 1; }
  [[ "$(toml_value "$CS2MM_CONFIG_REPO" ForceConfigSettings ForceConfigSettings)" == "true" ]] \
    || { echo "::error::${CS2MM_CONFIG_REPO}: a ForceConfigSettings true legyen (különben a pluginok felülírhatják a gombokat)."; exit 1; }
  bad="$(jq -r -s '.[0] as $c | .[1] as $k
    | [["Up","Up"],["Down","Down"],["Left","PageUp"],["Right","PageDown"],["Select","Select"],["Back","Back"],["Exit","Exit"]][]
    | select($k[.[0]] != $c[.[1]]) | "\(.[0]): \($k[.[0]]) (kell: \($c[.[1]]))"' "$c" "$kit")"
  if [[ -n "$bad" ]]; then
    echo "::error::${kit}: a gombok nem egyeznek a menu_controls.json-nal:"
    sed 's/^/  - /' <<<"$bad"
    exit 1
  fi
}

# A MenuManagerCore gombjai és a fagyasztás (a meglévő egyéb beállítás megmarad), meg a CS2MenuManager config.toml-ja.
# Mindkét könyvtár csak induláskor olvassa: az install-addons utána újraindít.
write_menu_controls() {
  local c="$MENU_CONTROLS" content
  echo "Menük (!knife, !ws, !guns, admin, !rtv): $(jq -r --argjson keys "$MENU_BUTTON_KEYS" '"mozgás \($keys[.Up])/\($keys[.Down]), lapozás \($keys[.PageUp])/\($keys[.PageDown]), kiválasztás \($keys[.Select]), vissza \($keys[.Back]), kilépés \($keys[.Exit]); a játékos \(if .FreezePlayer then "nem mozog" else "mozoghat" end) a menüben; szavazás \(.MapVoteSeconds) mp"' "$c")"
  [[ "$DRY_RUN" == "true" ]] && return 0
  content="$(read_file "$MMC_CONFIG" | grep -vE '^[[:space:]]*//' || true)"
  printf '%s\n' "$content" > "${WORK}/mmc.in.json"
  jq -e 'type == "object"' "${WORK}/mmc.in.json" > /dev/null 2>&1 || echo '{"ConfigVersion": 1}' > "${WORK}/mmc.in.json"
  jq --slurpfile c "$c" --argjson v "$MENU_BUTTON_VALUES" '$c[0] as $c
    | .DefaultMenu = "ButtonMenu" | .MoveWhileOpenMenu = ($c.FreezePlayer | not)
    | .ButtonsConfig = ((.ButtonsConfig // {}) + {UpButton: $v[$c.Up], DownButton: $v[$c.Down], LeftButton: $v[$c.PageUp],
        RightButton: $v[$c.PageDown], SelectButton: $v[$c.Select], BackButton: $v[$c.Back], ExitButton: $v[$c.Exit]})' \
    "${WORK}/mmc.in.json" > "${WORK}/mmc.json"
  write_text "$MMC_CONFIG" "${WORK}/mmc.json"
  write_text "$CS2MM_CONFIG" "$CS2MM_CONFIG_REPO"
}

# A K4-Arenas menüje (!guns, !rounds) a KitsuneMenu könyvtárral rajzol (shared/KitsuneMenu), angolul és más gombokkal,
# mint a !ws menü (MenuManagerCore). A tulajdonos kérése (2026-11-07): legyen olyan, mint a !ws: W/S mozgás, E kiválasztás,
# R kilépés (a fegyvermenü almenüjéből Shift vissza), magyar lábléccel. A KitsuneMenu a két fájlt a saját dll-je mellől
# olvassa, csak a szerver indulásakor; ha nincs meg, a gyári tartalommal létrehozza. A gombok nevei a CounterStrikeSharp
# PlayerButtons nevei (KITSUNE_BUTTONS); ismeretlen névnél a KitsuneMenu csak a konzolba ír, és a funkció gomb nélkül marad.
KITSUNE_DIR="${CSS_DIR}/shared/KitsuneMenu"
KITSUNE_FILES_DIR_NAME="configs/KitsuneMenu"
KITSUNE_BUTTONS='["Attack","Jump","Duck","Forward","Back","Use","Cancel","Left","Right","Moveleft","Moveright","Attack2","Run","Reload","Alt1","Alt2","Speed","Walk","Zoom","Weapon1","Weapon2","Bullrush","Grenade1","Grenade2","Attack3","Scoreboard","Inspect"]'
check_kitsune_menu() {
  local dir="${GAME_FILES_DIR}/${KITSUNE_FILES_DIR_NAME}" bad file
  for file in menu_config.jsonc menu_translations.jsonc; do
    [[ -f "${dir}/${file}" ]] || { echo "::error::Hiányzik a repóból: ${dir}/${file}"; exit 1; }
    jq empty "${dir}/${file}" 2>/dev/null || { echo "::error::Nem érvényes JSON: ${dir}/${file}"; exit 1; }
  done
  bad="$(jq -r --argjson ok "$KITSUNE_BUTTONS" '. as $c | ["Select","Back","Up","Down","Left","Right","Exit"][] as $k
    | select(($c[$k] | type) != "string" or ($ok | index($c[$k])) == null) | "\($k): \($c[$k] // "nincs")"' "${dir}/menu_config.jsonc")"
  if [[ -n "$bad" ]]; then
    echo "::error::${dir}/menu_config.jsonc: ismeretlen vagy hiányzó gomb:"
    sed 's/^/  - /' <<<"$bad"
    exit 1
  fi
  if [[ "$(jq '[.Select, .Back, .Up, .Down, .Exit] | unique | length' "${dir}/menu_config.jsonc")" != "5" ]]; then
    echo "::error::${dir}/menu_config.jsonc: a kiválasztás, vissza, fel, le és kilépés gombja mind más legyen."
    exit 1
  fi
  jq -e '[.EmptyMenu, .FooterMain, .FooterSubMenu, .Items] | all(type == "string" and length > 0)' "${dir}/menu_translations.jsonc" > /dev/null \
    || { echo "::error::${dir}/menu_translations.jsonc: hiányzik egy menü-szöveg (EmptyMenu, FooterMain, FooterSubMenu, Items)."; exit 1; }
}

write_kitsune_menu() {
  local dir="${GAME_FILES_DIR}/${KITSUNE_FILES_DIR_NAME}" before="nem volt meg"
  exists "$KITSUNE_DIR" menu_config.jsonc && before="megvolt"
  echo "K4-Arenas menü (!guns, !rounds): $(jq -r '"kiválasztás: \(.Select), kilépés: \(.Exit), vissza: \(.Back), mozgás: \(.Up)/\(.Down)"' "${dir}/menu_config.jsonc"), magyar lábléc (a KitsuneMenu beállítófájlja eddig: ${before})"
  [[ "$DRY_RUN" == "true" ]] && return 0
  write_text "${KITSUNE_DIR}/menu_config.jsonc" "${dir}/menu_config.jsonc"
  write_text "${KITSUNE_DIR}/menu_translations.jsonc" "${dir}/menu_translations.jsonc"
}

# Az aréna üzemmódja (game-server/configs/arena.json, a tulajdonos döntése, 2026-11-08):
#   - „k4”: a K4-Arenas (körönként párosít); a saját aréna ki van kapcsolva;
#   - „instant”: a CS2HUN saját arénája (azonnali új ellenfél, Arena/InstantArena.cs). Ilyenkor a K4-Arenas és a
#     bot-kiegészítője a plugins/disabled mappába kerül (a CounterStrikeSharp az ottani pluginokat nem tölti be), „k4”-re
#     visszaállítva onnan vissza. A saját aréna játékmódja (cs2hun-arena.cfg) mindkét módban fent van, csak „instant”-ban fut.
K4_PLUGIN_DIRS=(K4-Arenas K4-Arenas-Bots)
arena_mode() { jq -r '.Mode' "${GAME_FILES_DIR}/configs/arena.json"; }
rename_path() {
  # rename_path <mappa> <régi név> <új név (a mappán belül, lehet alkönyvtárban)>
  api PUT "${API}/files/rename" -H "Content-Type: application/json" \
    -d "$(jq -cn --arg r "$1" --arg f "$2" --arg t "$3" '{root: $r, files: [{from: $f, to: $t}]}')" > /dev/null
}
apply_arena_mode() {
  local mode name plugins="${CSS_DIR}/plugins"
  mode="$(arena_mode)"
  if [[ "$mode" == "instant" ]]; then
    echo "Aréna: saját (azonnali új ellenfél, hasonló ELO-jú ellenféllel); a K4-Arenas kikapcsolva (plugins/disabled)."
  else
    echo "Aréna: K4-Arenas (körönként párosít)."
  fi
  summary "- Aréna: ${mode}"
  [[ "$DRY_RUN" == "true" ]] && return 0
  write_text "${CSGO_DIR}/cfg/cs2hun-arena.cfg" "${GAME_FILES_DIR}/configs/cs2hun-arena.cfg"
  if [[ "$mode" == "instant" ]]; then
    api POST "${API}/files/create-folder" -H "Content-Type: application/json" \
      -d "$(jq -cn --arg r "$plugins" '{root: $r, name: "disabled"}')" > /dev/null 2>&1 || true
    for name in "${K4_PLUGIN_DIRS[@]}"; do
      exists "$plugins" "$name" || continue
      if exists "${plugins}/${name}" "${name}.dll"; then
        # Friss telepítés (pl. install-arena után): egy korábbi kikapcsolt példány helyére.
        delete_files "${plugins}/disabled" "$name"
        rename_path "$plugins" "$name" "disabled/${name}"
      else
        # Dll nélküli maradék (pl. csak nyelvi fájl): a kikapcsolt, teljes példány marad, ez törlődik.
        delete_files "$plugins" "$name"
      fi
    done
  else
    for name in "${K4_PLUGIN_DIRS[@]}"; do
      if ! exists "$plugins" "$name" && exists "${plugins}/disabled" "$name"; then
        rename_path "$plugins" "disabled/${name}" "$name"
      fi
    done
  fi
}

# A magyar szövegek a kicsomagolás UTÁN (a csomag a gyári nyelvi fájlokat hozza, ezek előtagját írjuk át).
write_weaponpaints_lang() {
  local wp_hu="${GAME_FILES_DIR}/lang/WeaponPaints/hu.json"
  [[ "$DRY_RUN" == "true" ]] && return 0
  write_text "${WP_DIR}/lang/hu.json" "$wp_hu"
  patch_lang_keys "${WP_DIR}/lang" "$(jq -c '{wp_prefix: .wp_prefix}' "$wp_hu")" hu.json
}

# A kiegészítő pluginok betöltésének ellenőrzése a CounterStrikeSharp naplójából (csak a jelölés utáni sorok).
ADDON_LOG_NAMES=(CS2-SimpleAdmin RockTheVote Advertisement MenuManager PlayerSettings AnyBaseLib CS2MenuManager CS2HUN WeaponPaints)
addons_check_log() {
  local mark="${1:-}" newest name content skip errors plugin missing=""
  newest="$(newest_css_log)"
  name="${newest%%$'\t'*}"
  content="$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" 2>/dev/null || true)"
  if [[ -n "$mark" && "${mark%%$'\t'*}" == "$name" ]]; then
    skip="${mark#*$'\t'}"
    content="$(printf '%s\n' "$content" | tail -n "+$((skip + 1))")"
  fi
  # A hibasor után a következő néhány sor is (ott áll az oka, pl. a kivétel szövege).
  local names
  names="$(IFS='|'; echo "${ADDON_LOG_NAMES[*]}")"
  # Kivétel: a SimpleAdmin induláskor megnézi, van-e újabb kiadása (a saját weboldalán); ha az 3 mp alatt nem válaszol,
  # „An error occurred while checking version” hibát ír. Ártalmatlan, a plugin ettől működik (2026-11-08: ettől lett piros
  # egy egyébként sikeres telepítés).
  errors="$(awk -v names="${names,,}" '
    { line = tolower($0) }
    line ~ /an error occurred while checking version/ { extra = 0; next }
    line ~ names && line ~ /error|fail|exception|unable|denied/ { print; extra = 4; next }
    extra > 0 { print "    " $0; extra-- }' <<<"$content")"
  if grep -qi "an error occurred while checking version" <<<"$content"; then
    echo "Megjegyzés: a SimpleAdmin nem érte el a frissítés-ellenőrzés címét (ártalmatlan, a plugin működik)."
  fi
  if [[ -n "$errors" ]]; then
    echo "::error::Egy kiegészítő plugin hibát jelzett:"
    tail -n 40 <<<"$errors" | sed 's/^/  | /'
    exit 1
  fi
  local expected=(CS2-SimpleAdmin RockTheVote Advertisement WeaponPaints)
  if cs2hun_built; then expected+=(CS2HUN); fi
  for plugin in "${expected[@]}"; do
    grep -qi "Finished loading plugin ${plugin}" <<<"$content" || missing="${missing} ${plugin}"
  done
  if [[ -n "$missing" ]]; then
    echo "::warning::A naplóban nem látszik a betöltésük:${missing} (ellenőrizd a konzolban: css_plugins list)"
  else
    if cs2hun_built; then
      echo "A pályaszavazás, a hirdetések, az admin, a skinek és a saját plugin (CS2HUN) betöltődött."
    else
      echo "A pályaszavazás, a hirdetések, az admin és a skinek betöltődtek."
    fi
    summary "- ✅ Kiegészítők betöltődtek:$(printf ' %s' "${expected[@]}")"
  fi
}

install_addons() {
  local zip mark
  # Próbaüzemben a telepítés a félretett pluginokat újra feltenné (a jelölő szerint a vissza is összekeveredne).
  if test_mode_active; then
    echo "::error::A szerver próbaüzemben van (test-mode csak-sajat): előbb a test-mode vissza, utána a telepítés."
    exit 1
  fi
  if ! exists "${CSGO_DIR}/addons" counterstrikesharp; then
    echo "::error::Előbb a CounterStrikeSharp kell (install-plugins)."
    exit 1
  fi
  check_repo_files
  ensure_database
  zip="$(package_addons)"
  stop_for_install
  write_weaponpaints_config
  install_archive "$zip"
  write_addon_configs
  set_cfg_no_log_echo
  write_motd
  # Az aréna magyar szövegei (a belépéskor kiírt sorok jelölése a CS2HUN chat-szűrőjének) és játékmódja (a tábla
  # csapatnevei) is, ha az aréna fent van (2026-11-07).
  # Előbb az üzemmód („k4”: a K4-Arenas vissza a helyére; „instant”: ki), utána a K4 szövegei, de csak ha a K4 a helyén
  # van – különben a nyelvi fájl írása egy csonka plugins/K4-Arenas mappát hozna létre.
  apply_arena_mode
  if k4_config_exists && exists "${CSS_DIR}/plugins" K4-Arenas; then
    apply_arena_language
    apply_arena_gameconfig
    write_kitsune_menu
  fi
  if cs2hun_built; then write_cs2hun_config; fi
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY_RUN: újraindítás és ellenőrzés kimarad."
    return 0
  fi
  mark="$(css_log_mark)"
  restart_and_verify
  addons_check_log "$mark"
  check_vote_panorama_console
}

# --- Terheléses próba (load-test) ----------------------------------------------------------------------------------------
# A tulajdonos kérése (2026-12-03): „mennyi a max, amennyit meg lehet adni, és mennyit bírna meg a szerver … a legprofibban
# letesztelnéd, és a végén be is állítanád a tökéletes felhasználókorlátot”. Csak üres szerveren fut:
#   1. a MAX_PLAYERS ideiglenesen 64 (a CS2 felső határa), újraindítással;
#   2. lépcsőnként (VALUE, alapból 10,20,30,40,50,60) N bot a szerveren (a CS2HUN plugin css_terheles parancsa; a botok
#      egymással párbajoznak az arénákban, mint a játékosok); LOADTEST_SETTLE_SECONDS (75) beállás után
#      LOADTEST_SAMPLES (6) mérés LOADTEST_SAMPLE_SECONDS (10) mp-enként a panelről (CPU, memória);
#   3. a plugin 15 mp-es tick-mérései a CounterStrikeSharp-naplóból („terhelés:” sorok: tényleges tick/s, leghosszabb
#      tick, akadások);
#   4. a végén a bot vége (css_terheles 0), és a létszám vissza a slots.json szerint (set-slots, újraindítással).
# A bot a gépnek többet dolgoztat, mint egy ember (mesterséges intelligencia, útkeresés), a hálózatnak kevesebbet: a
# próba a CPU felől inkább szigorúbb.
load_test() {
  local steps="${VALUE:-10,20,30,40,50,60}" address info players bots humans server limits cpu_limit mem_limit current
  local n i res cpu mem cpu_sum cpu_max mem_max rows="" log_name content
  if [[ ! "$steps" =~ ^[0-9]{1,2}(,[0-9]{1,2})*$ ]]; then
    echo "::error::A „value” mezőbe a lépcsők kellenek (botok száma), vesszővel, pl. 10,20,30,40,50,60."
    exit 1
  fi
  for n in ${steps//,/ }; do
    (( n >= 1 && n <= 63 )) || { echo "::error::Egy lépcső 1 és 63 között lehet (most: ${n})."; exit 1; }
  done
  if [[ "$(state)" != "running" ]]; then
    echo "::error::A szerver nem fut: a próbához futnia kell."
    exit 1
  fi
  address="$(server_address)"
  if ! info="$(query_server "$address")"; then
    echo "::error::A szerver nem válaszol a lekérdezésre (${address})."
    exit 1
  fi
  IFS=$'\t' read -r _ players _ bots _ <<<"$info"
  humans=$(( ${players:-0} - ${bots:-0} ))
  if (( humans > 0 )); then
    echo "::error::${humans} játékos van fent: a terheléses próba újraindítással jár, ezért csak üres szerveren futok."
    exit 1
  fi
  if other_runs_active; then
    echo "::error::Egy másik futás épp a szerveren dolgozik (vagy nem tudni); próbáld később."
    exit 1
  fi
  server="$(api GET "${API}" 2>/dev/null || true)"
  cpu_limit="$(jq -r '.attributes.limits.cpu // 0' <<<"$server" 2>/dev/null || echo 0)"
  mem_limit="$(jq -r '.attributes.limits.memory // 0' <<<"$server" 2>/dev/null || echo 0)"
  echo "A szerver csomagja: CPU-korlát ${cpu_limit}% (100% = egy mag; 0 = nincs), memória ${mem_limit} MB."
  summary "### Terheléses próba (lépcsők: ${steps//,/, } bot)"
  summary "- Csomag: CPU-korlát ${cpu_limit}% (100% = egy mag), memória ${mem_limit} MB"
  current="$(api GET "${API}/startup" 2>/dev/null | jq -r '[.data[]?.attributes | select(.env_variable == "MAX_PLAYERS") | .server_value][0] // empty' 2>/dev/null || true)"
  echo "MAX_PLAYERS: ${current} → 64 (ideiglenesen, a próba végén vissza a slots.json szerint)"
  [[ "$DRY_RUN" == "true" ]] && { echo "DRY_RUN: a próba kimarad."; return 0; }
  api PUT "${API}/startup/variable" -H "Content-Type: application/json" -d '{"key":"MAX_PLAYERS","value":"64"}' > /dev/null
  restart_server
  wait_query "${QUERY_TIMEOUT_SECONDS:-900}" kötelező
  sleep 20
  for n in ${steps//,/ }; do
    echo "=== ${n} bot ==="
    send_command "css_terheles ${n}"
    sleep "${LOADTEST_SETTLE_SECONDS:-75}"
    cpu_sum=0; cpu_max=0; mem_max=0
    for (( i = 0; i < ${LOADTEST_SAMPLES:-6}; i++ )); do
      res="$(api GET "${API}/resources" 2>/dev/null || true)"
      cpu="$(jq -r '.attributes.resources.cpu_absolute // 0 | floor' <<<"$res" 2>/dev/null || echo 0)"
      mem="$(jq -r '(.attributes.resources.memory_bytes // 0) / 1048576 | floor' <<<"$res" 2>/dev/null || echo 0)"
      cpu_sum=$(( cpu_sum + cpu )); (( cpu > cpu_max )) && cpu_max=$cpu; (( mem > mem_max )) && mem_max=$mem
      sleep "${LOADTEST_SAMPLE_SECONDS:-10}"
    done
    info="$(query_server "$address" || true)"
    IFS=$'\t' read -r _ players _ bots _ <<<"$info"
    echo "${n} bot: a szerveren ${players:-?} (${bots:-?} bot) · CPU átlag $(( cpu_sum / ${LOADTEST_SAMPLES:-6} ))%, csúcs ${cpu_max}% · memória ${mem_max} MB"
    rows="${rows}| ${n} | ${players:-?} | $(( cpu_sum / ${LOADTEST_SAMPLES:-6} ))% | ${cpu_max}% | ${mem_max} MB |"$'\n'
  done
  send_command "css_terheles 0"
  sleep 5
  echo "=== A plugin tick-mérései (CounterStrikeSharp-napló) ==="
  log_name="$(newest_css_log)"; log_name="${log_name%%$'\t'*}"
  content="$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${log_name}")" 2>/dev/null || true)"
  grep -E "terhelés:" <<<"$content" | sed -E 's/^.*CS2HUN: //' | tail -n 80 | sed 's/^/  | /' || true
  summary "| Botok | A szerveren | CPU átlag | CPU csúcs | Memória |"
  summary "| --- | --- | --- | --- | --- |"
  summary "${rows%$'\n'}"
  summary '```'
  summary "$(grep -E "terhelés:" <<<"$content" | sed -E 's/^.*CS2HUN: //' | tail -n 80 || true)"
  summary '```'
  echo "=== Vissza a rendes létszámra (slots.json) ==="
  set_slots
}

# --- Az árnyék-próba önellenőrzése (shadow-test) ---------------------------------------------------------------------------
# A botok párbajoznak (css_arnyekteszt, Arena/Shadow.cs): az egyiket a plugin felveszi, a másik az ő árnyéka. A plugin a
# mérést a naplóba írja; itt csak elindítjuk, megvárjuk, és kiírjuk. Nem indít újra.
shadow_test() {
  local value="${VALUE:-5}" minutes test_bots=2 address info players bots humans mark name skip content="" lines="" until
  if [[ ! "$value" =~ ^([0-9]{1,2})(x([0-9]{1,2}))?$ ]] || (( 10#${BASH_REMATCH[1]} < 1 || 10#${BASH_REMATCH[1]} > 15 )); then
    echo "::error::A „value” mezőbe a percek száma kell, 1 és 15 között, utána lehet a botok száma, pl. 5x16 (most: '${value}')."
    exit 1
  fi
  minutes=$(( 10#${BASH_REMATCH[1]} ))
  [[ -n "${BASH_REMATCH[3]:-}" ]] && test_bots=$(( 10#${BASH_REMATCH[3]} ))
  if (( test_bots < 2 || test_bots > 24 )); then
    echo "::error::A botok száma 2 és 24 között lehet (most: '${value}')."
    exit 1
  fi
  if [[ "$(state)" != "running" ]]; then
    echo "::error::A szerver nem fut: a próbához futnia kell."
    exit 1
  fi
  address="$(server_address)"
  if ! info="$(query_server "$address")"; then
    echo "::error::A szerver nem válaszol a lekérdezésre (${address})."
    exit 1
  fi
  IFS=$'\t' read -r _ players _ bots _ <<<"$info"
  humans=$(( ${players:-0} - ${bots:-0} ))
  if (( humans > 0 )); then
    echo "::error::${humans} játékos van fent: az önellenőrzés csak üres szerveren fut."
    exit 1
  fi
  if other_runs_active; then
    echo "::error::Egy másik futás épp a szerveren dolgozik (vagy nem tudni); próbáld később."
    exit 1
  fi
  mark="$(test_mode_mark)"
  send_command "css_arnyekteszt $(( minutes * 60 ))$( (( test_bots > 2 )) && echo " ${test_bots}" || true)"
  [[ "$DRY_RUN" == "true" ]] && { echo "DRY_RUN: a próba kimarad."; return 0; }
  until=$(( SECONDS + minutes * 60 + ${SHADOWTEST_EXTRA_SECONDS:-60} ))
  while (( SECONDS < until )); do
    sleep "${SHADOWTEST_POLL_SECONDS:-15}"
    name="$(newest_all_log)"
    content="$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" 2>/dev/null || true)"
    # Ugyanabban a napi naplóban csak a parancs utáni sorok (éjfélkor új napló kezdődik).
    skip=0
    [[ "${mark%%$'\t'*}" == "$name" ]] && skip="${mark#*$'\t'}"
    lines="$(printf '%s\n' "$content" | tail -n "+$(( skip + 1 ))" | grep -E 'CS2HUN: (árnyék|terhelés|aréna-hiba)' || true)"
    grep -E 'árnyék: (önellenőrzés vége|az önellenőrzés kimarad)' <<<"$lines" > /dev/null && break
  done
  echo "=== Az árnyék önellenőrzése ==="
  if [[ -z "$lines" ]]; then
    echo "::error::A naplóban nincs nyoma a próbának: fent van a szerveren az új plugin (install-addons)?"
    exit 1
  fi
  sed -E 's/^.*CS2HUN: //' <<<"$lines" | mask_secrets | cut -c1-900 | sed 's/^/  | /'
  summary "### Az árnyék önellenőrzése"
  summary '```'
  summary "$(grep -F 'árnyék: önellenőrzés' <<<"$lines" | sed -E 's/^.*CS2HUN: árnyék: //' | cut -c1-600 || true)"
  summary '```'
  if ! grep -F 'árnyék: önellenőrzés vége (letelt az idő)' <<<"$lines" > /dev/null; then
    echo "::warning::Az önellenőrzés nem futott végig (lásd a sorokat)."
  fi
}

# --- Workshop-gyűjtemény ------------------------------------------------------------------------------------------------
set_collection() {
  local id="${VALUE:-}"
  [[ "$id" =~ ^[0-9]{6,12}$ ]] || { echo "::error::A Workshop-gyűjtemény azonosítója csak számjegy lehet (VALUE), most: '${id}'."; exit 1; }
  echo "Workshop-gyűjtemény: ${id}"
  summary "- Workshop-gyűjtemény: \`${id}\`"
  [[ "$DRY_RUN" == "true" ]] && return 0
  api PUT "${API}/startup/variable" -H "Content-Type: application/json" \
    -d "$(jq -cn --arg v "$id" '{key: "HOST_WORKSHOP_COLLECTION", value: $v}')" > /dev/null
  restart_server
  # A szerver a gyűjtemény pályáinak letöltése után válaszol először; addig várunk (több száz MB is lehet).
  wait_query "${QUERY_TIMEOUT_SECONDS:-900}" kötelező
  if [[ "$QUERY_MAP" =~ $STOCK_MAP_PATTERN ]]; then
    echo "::warning::A szerver gyári pályán fut (${QUERY_MAP}), nem a gyűjtemény egyik pályáján. Nyilvános a gyűjtemény?"
  else
    echo "A gyűjtemény pályája betöltődött: ${QUERY_MAP}"
  fi
}

# --- Létszám: nyilvános és foglalt helyek (set-slots) ---------------------------------------------------------------
# A tulajdonos döntése (2026-11-15): 2 foglalt hely a VIP-eknek és az adminoknak (a VIP a támogatók köszönete). A
# game-server/configs/slots.json szerint: a panel MAX_PLAYERS-e = nyilvános + foglalt (22), a server.cfg-ben
# sv_visiblemaxplayers = nyilvános (20; a szerverlistában és a weboldalon ennyi hely látszik). Ha a nyilvános helyek
# betelnek, csak VIP vagy admin maradhat (a CS2HUN plugin ReservedSlots.cs-e léptet ki mást). Foglalt hely nélkül
# (ReservedSlots: 0) az sv_visiblemaxplayers -1 (nincs külön látható létszám). Ha változott valami, újraindít.
SLOTS_MAX=64
set_slots() {
  local file="${GAME_FILES_DIR}/configs/slots.json" public reserved total body current editable visible changed=0
  [[ -f "$file" ]] && jq empty "$file" 2>/dev/null || { echo "::error::Hiányzik vagy hibás: ${file}"; exit 1; }
  public="$(jq -r '.PublicSlots' "$file")"
  reserved="$(jq -r '.ReservedSlots' "$file")"
  if ! [[ "$public" =~ ^[0-9]+$ && "$reserved" =~ ^[0-9]+$ ]] || (( public < 1 || reserved > 10 || public + reserved > SLOTS_MAX )); then
    echo "::error::${file}: a PublicSlots 1–${SLOTS_MAX}, a ReservedSlots 0–10 közötti egész szám legyen, és együtt legfeljebb ${SLOTS_MAX} (most: ${public}, ${reserved})."
    exit 1
  fi
  total=$(( public + reserved ))
  visible=$(( reserved > 0 ? public : -1 ))
  echo "Létszám: ${public} nyilvános + ${reserved} foglalt hely (VIP-eknek és adminoknak) = MAX_PLAYERS ${total}, sv_visiblemaxplayers ${visible}."
  summary "- Létszám: ${public} nyilvános + ${reserved} foglalt hely (MAX_PLAYERS ${total})"
  body="$(api GET "${API}/startup" 2>/dev/null)" || { echo "::error::Az indítási beállítások nem olvashatók."; exit 1; }
  current="$(jq -r '[.data[]?.attributes | select(.env_variable == "MAX_PLAYERS") | .server_value][0] // empty' <<<"$body")"
  editable="$(jq -r '[.data[]?.attributes | select(.env_variable == "MAX_PLAYERS") | .is_editable][0] // false' <<<"$body")"
  [[ -n "$current" ]] || { echo "::error::A panelen nincs MAX_PLAYERS indítási változó."; exit 1; }
  if [[ "$current" != "$total" && "$editable" != "true" ]]; then
    echo "::error::A MAX_PLAYERS a panelen nem írható át (most: ${current}); a Cybrancee támogatásánál kérhető."
    exit 1
  fi
  local cfg_before
  cfg_before="$(read_file "$SERVER_CFG")"
  set_cfg_value sv_visiblemaxplayers "$visible" "a szerverlistában ${public} hely látszik, a többi ${reserved} a VIP-eké és az adminoké."
  [[ "$(read_file "$SERVER_CFG")" == "$cfg_before" ]] || changed=1
  if [[ "$current" != "$total" ]]; then
    echo "MAX_PLAYERS: ${current} → ${total}"
    if [[ "$DRY_RUN" != "true" ]]; then
      api PUT "${API}/startup/variable" -H "Content-Type: application/json" \
        -d "$(jq -cn --arg v "$total" '{key: "MAX_PLAYERS", value: $v}')" > /dev/null
    fi
    changed=1
  else
    echo "MAX_PLAYERS: ${current} (nem változik)"
  fi
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY_RUN: semmi nem változott, újraindítás nincs."
    return 0
  fi
  if (( changed == 0 )); then
    echo "Minden a helyén, újraindítás nem kell."
    return 0
  fi
  restart_and_verify
  if [[ -n "$QUERY_MAX" && "$QUERY_MAX" != "$public" && "$reserved" -gt 0 ]]; then
    echo "::warning::A szerver lekérdezése szerint ${QUERY_MAX} hely látszik (${public} kellene): az sv_visiblemaxplayers nem érvényesült?"
  elif [[ -n "$QUERY_MAX" ]]; then
    echo "A szerverlistában ${QUERY_MAX} hely látszik; a foglalt helyek: ${reserved}."
  fi
}

# --- Beállítások megtekintése (csak olvasás) -----------------------------------------------------------------------
read_file() { api GET "${API}/files/contents?file=$(uri "$1")" 2>/dev/null || true; }

# A jelszó, token, kulcs jellegű értékek elrejtése: JSON-kulcsoknál ("password": "…", "DatabasePassword": "…"), az adatbázis
# címe, neve és felhasználója, a napló-továbbítás címe a kulccsal (…/cs2-log/<kulcs>) és a cfg-k jelszavas parancsai.
mask_secrets() {
  sed -E \
    -e 's/("[A-Za-z_-]*([Pp]assword|[Tt]oken|[Ss]ecret|[Aa]pi[Kk]ey|[Ww]ebhook)[A-Za-z_-]*"[[:space:]]*:[[:space:]]*")[^"]*"/\1••••"/g' \
    -e 's/("(([Dd]atabase|[Dd]b)[_-]?([Hh]ost|[Uu]ser|[Nn]ame)|[Hh]ost|[Uu]ser([Nn]ame)?)"[[:space:]]*:[[:space:]]*")[^"]*"/\1••••"/g' \
    -e 's/("[Dd]atabase"[[:space:]]*:[[:space:]]*")[^"]*"/\1••••"/g' \
    -e 's#https?://[^/"[:space:]]*(/cs2-log/)[^"[:space:]]*#••••\1••••#g' \
    -e 's#(/cs2-log/)[^"[:space:]]*#\1••••#g' \
    -e 's/^([[:space:]]*(rcon_password|sv_password|sv_setsteamaccount)[[:space:]]+).*/\1"••••"/'
}

show_file() {
  # show_file <útvonal> [legfeljebb ennyi sor]
  local file="$1" max="${2:-150}" content
  content="$(read_file "$file")"
  echo "--- ${file#/game/csgo/}"
  if [[ -z "$content" ]]; then echo "  (nincs ilyen fájl, vagy üres)"; return 0; fi
  printf '%s\n' "$content" | mask_secrets | head -n "$max" | sed 's/^/  | /'
}

list_dir() {
  # list_dir <mappa> – a mappa elemei („/” a mappák végén), vagy jelzés, ha nincs
  local body
  if ! body="$(api GET "${API}/files/list?directory=$(uri "$1")" 2>/dev/null)"; then
    echo "  (nincs: $1)"
    return 0
  fi
  jq -r '.data[].attributes | "  - \(.name)\(if .is_file then "  (\(.size) bájt)" else "/" end)"' <<<"$body" 2>/dev/null | sort || true
}

# A szerver által letöltött Workshop-pályák: elemenként a .vpk fájlok neve (= a pálya neve, ezt kell a pályalistába írni).
WORKSHOP_DIR="/game/bin/linuxsteamrt64/steamapps/workshop/content/730"
show_workshop_maps() {
  local body ids id
  echo "--- Letöltött Workshop-pályák (${WORKSHOP_DIR})"
  if ! body="$(api GET "${API}/files/list?directory=$(uri "$WORKSHOP_DIR")" 2>/dev/null)"; then
    echo "  (nincs ilyen mappa)"
    return 0
  fi
  ids="$(jq -r '.data[].attributes | select(.is_file | not) | .name' <<<"$body" 2>/dev/null || true)"
  for id in $ids; do
    api GET "${API}/files/list?directory=$(uri "${WORKSHOP_DIR}/${id}")" 2>/dev/null \
      | jq -r --arg id "$id" '[.data[].attributes | select(.is_file and (.name | endswith(".vpk"))) | "\(.name | rtrimstr(".vpk"))  (\(.size / 1048576 | floor) MB)"]
                             | "  - \($id): \(if length == 0 then "(nincs .vpk)" else join(", ") end)"' 2>/dev/null || echo "  - ${id}: (nem olvasható)"
  done
}

show_disk() {
  local info resources limit used
  info="$(api GET "${API}" 2>/dev/null || true)"
  resources="$(api GET "${API}/resources" 2>/dev/null || true)"
  limit="$(jq -r '.attributes.limits.disk // empty' <<<"$info" 2>/dev/null || true)"
  used="$(jq -r '.attributes.resources.disk_bytes // empty' <<<"$resources" 2>/dev/null || true)"
  if [[ -n "$used" ]]; then used="$((used / 1048576)) MB"; else used="?"; fi
  if [[ -z "$limit" ]]; then limit="?"; elif [[ "$limit" == "0" ]]; then limit="korlátlan"; else limit="${limit} MB"; fi
  echo "Lemez: ${used} használatban, keret: ${limit}"
  summary "- Lemez: ${used} / ${limit}"
}

show_config() {
  show_disk
  echo "--- A CounterStrikeSharp .NET-futtatója (addons/counterstrikesharp/dotnet/shared/Microsoft.NETCore.App)"
  list_dir "${CSS_DIR}/dotnet/shared/Microsoft.NETCore.App"
  echo "--- Pluginok (addons/counterstrikesharp/plugins)"
  list_dir "${CSS_DIR}/plugins"
  echo "--- Megosztott könyvtárak (addons/counterstrikesharp/shared)"
  list_dir "${CSS_DIR}/shared"
  echo "--- Plugin-beállítások (addons/counterstrikesharp/configs/plugins)"
  list_dir "${CSS_DIR}/configs/plugins"
  echo "--- A K4-Arenas nyelvi fájljai"
  list_dir "${CSS_DIR}/plugins/K4-Arenas/lang"
  echo "--- A K4-Arenas menüje (KitsuneMenu)"
  list_dir "$KITSUNE_DIR"
  show_file "${CSGO_DIR}/cfg/server.cfg"
  show_file "${CSS_DIR}/configs/core.json"
  show_file "${CSS_DIR}/configs/admins.json"
  show_file "$K4_CONFIG" 250
  show_file "${CSS_DIR}/plugins/K4-Arenas/gameconfig.cfg"
  show_workshop_maps
}

# --- Konzol és napló ---------------------------------------------------------------------------------------------------
# A panel konzoljának utolsó ~150 sora (a panel websocketjén át, mint a böngészőben) szétválogatva: mi ismert, ártalmatlan
# motorzaj (a dedikált szervernek nincs grafikája és játékosfiókja), és mi figyelendő; utána a CounterStrikeSharp mai
# naplójának hibái (a pluginoké is) csoportosítva, az okukkal. Csak olvas. Ütemezett futásnál (FAIL_ON_NEW=true) piros,
# ha a naplóban az utolsó NEW_HOURS órában új hiba van – a tulajdonos ilyenkor e-mailt kap a GitHubtól.
# Az indítási változók titkai (RCON-jelszó, GSLT), soronként: a konzol kiírja az indítási parancsot, ezek ne kerüljenek a
# naplóba (a GitHub is elrejti őket).
console_secrets() {
  api GET "${API}/startup" 2>/dev/null | jq -r '.data[]?.attributes
    | select(.env_variable | test("TOKEN|ACC|PASS|KEY|SECRET|RCON|GSLT"; "i")) | (.server_value // "") | select(length >= 4)' 2>/dev/null || true
}

add_masks() {
  local value
  while IFS= read -r value; do
    if [[ -n "$value" ]]; then echo "::add-mask::${value}"; fi
  done <<<"$1"
}

# --- A konzol rögzítése újraindításkor ------------------------------------------------------------------------------
# A panel a konzolnak csak az utolsó ~150 sorát őrzi, az indulás hibái így később nem látszanak. Ezért újraindításkor az
# elejétől rögzítjük (a panel websocketjén, ahogy a böngésző kapja), és a végén kiírjuk azokat a sorokat, amelyeket a panel
# az „Error” fülre tesz (a panel szabályával: „error” betűsor a sorban), fajtánként, egy példával.
CONSOLE_CAPTURE=""
start_console_capture() {
  local ready i
  [[ "$DRY_RUN" == "true" ]] && return 0
  CONSOLE_CAPTURE="${WORK}/console-capture.txt"
  ready="${WORK}/console-capture.ready"
  rm -f "$ready" "$CONSOLE_CAPTURE"
  CAPTURE_READY="$ready" CAPTURE_SECONDS="${CAPTURE_SECONDS:-900}" \
    python3 -I "${SCRIPT_DIR}/panel_console.py" capture > "$CONSOLE_CAPTURE" 2> "${WORK}/console-capture.err" &
  CAPTURE_PID=$!
  for i in $(seq 1 40); do
    [[ -f "$ready" ]] && return 0
    kill -0 "$CAPTURE_PID" 2>/dev/null || break
    sleep 0.5
  done
  kill "$CAPTURE_PID" 2>/dev/null || true
  wait "$CAPTURE_PID" 2>/dev/null || true
  CAPTURE_PID=""
  echo "::warning::A konzol rögzítése nem indult el ($(head -c 300 "${WORK}/console-capture.err" 2>/dev/null | tr '\n' ' ')): az indulás hibasorainak listája kimarad."
}

stop_console_capture() {
  local secrets out total
  [[ -n "$CAPTURE_PID" ]] || return 0
  # A pálya betöltése utáni sorok is kellenek (pl. a pluginok késői üzenetei).
  sleep "${CAPTURE_TAIL_SECONDS:-20}"
  kill "$CAPTURE_PID" 2>/dev/null || true
  wait "$CAPTURE_PID" 2>/dev/null || true
  CAPTURE_PID=""
  secrets="$(console_secrets)"
  add_masks "$secrets"
  echo "=== ${CAPTURE_TITLE:-Az újraindítás konzolja}: a panel „Error” fülére került sorok ==="
  out="$(REDACT="$secrets" python3 -I "${SCRIPT_DIR}/panel_console.py" errors < "$CONSOLE_CAPTURE" | mask_secrets || true)"
  printf '%s\n' "$out"
  total="$(sed -nE 's/^A panel „Error” fülére került sorok: ([0-9]+).*/\1/p' <<<"$out" | head -n 1)"
  summary "- Konzol az újraindítás alatt: ${total:-?} sor a panel „Error” fülén"
}

# --- Konzol figyelése csatlakozás közben (watch) ---------------------------------------------------------------------
# A „console” csak a panel utolsó ~150 sorát látja, egy összeomlás után (offline szerver) pedig semmit; a
# CounterStrikeSharp naplója a CS2 összeomlásáról nem ír. A watch a „value” mezőben megadott percig (alapból 10,
# legfeljebb 25) élőben rögzíti a konzolt – ezalatt kell csatlakozni és azt csinálni, amitől a gond jön. Ha a szerver
# közben leáll, a rögzítés még CAPTURE_TAIL_SECONDS-ig fut (a panel üzenetei), utána kiírja a konzol utolsó sorait
# (titkok és IP-címek nélkül) és a hibasorokat. Leállított szervert elindít (az indulás is rögzül); mást nem ír.
watch_console() {
  local minutes="${VALUE:-10}" seconds deadline now capture stopped=""
  [[ "$minutes" =~ ^[0-9]+$ ]] || minutes=10
  (( minutes < 1 )) && minutes=1
  (( minutes > 25 )) && minutes=25
  seconds="${WATCH_SECONDS:-$((minutes * 60))}"
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY_RUN: a konzol figyelése kimarad."
    return 0
  fi
  CAPTURE_SECONDS=$((seconds + 120)) start_console_capture
  [[ -n "$CAPTURE_PID" ]] || { echo "::error::A konzol rögzítése nem indult el (lásd fent)."; exit 1; }
  capture="$CONSOLE_CAPTURE"
  now="$(state)"
  if [[ "$now" == "offline" ]]; then
    echo "A szerver nem futott (offline): elindítom, az indulás is rögzül."
    power start
    wait_state running 300 || true
  fi
  echo "A konzol rögzítése fut, $(( seconds / 60 )) perc $(( seconds % 60 )) mp-ig: most csatlakozz a szerverre."
  summary "- Konzol figyelése: $(( seconds / 60 )) perc $(( seconds % 60 )) mp"
  deadline=$((SECONDS + seconds))
  while (( SECONDS < deadline )); do
    sleep "$POLL_SECONDS"
    now="$(state)"
    if [[ "$now" != "running" && "$now" != "unknown" ]]; then
      stopped="$now"
      break
    fi
    kill -0 "$CAPTURE_PID" 2>/dev/null || { echo "::warning::A konzol rögzítése idő előtt leállt."; break; }
  done
  if [[ -n "$stopped" ]]; then
    echo "::warning::A szerver figyelés közben leállt (állapot: ${stopped}) – a konzol utolsó sorai lent."
    summary "- ❌ A szerver figyelés közben leállt (állapot: ${stopped})"
  else
    echo "A szerver a figyelés végéig futott."
    summary "- ✅ A szerver a figyelés végéig futott"
  fi
  CAPTURE_TITLE="A figyelt konzol" MASK_IPS=1 stop_console_capture
  echo "=== A figyelt konzol utolsó sorai (titkok és IP-címek nélkül) ==="
  REDACT="$(console_secrets)" TAIL_LINES="${WATCH_TAIL_LINES:-200}" python3 -I "${SCRIPT_DIR}/panel_console.py" tail < "$capture" \
    | mask_secrets
  show_css_log
}

console_report() {
  local secrets out logs name content new_css=0 unknown=0
  secrets="$(console_secrets)"
  add_masks "$secrets"

  echo "=== Konzol (a panel „Console” oldala) ==="
  if out="$(REDACT="$secrets" python3 -I "${SCRIPT_DIR}/panel_console.py" report)"; then
    printf '%s\n' "$out"
    unknown="$(sed -nE 's/.*figyelendő: ([0-9]+).*/\1/p' <<<"$out" | head -n 1)"
    summary "- Konzol: $(head -n 1 <<<"$out")"
  else
    echo "::warning::A konzol nem olvasható (lásd fent)."
    summary "- Konzol: nem olvasható"
  fi

  echo "=== CounterStrikeSharp-napló ==="
  local day=""
  if [[ "${VALUE:-}" =~ ^20[0-9]{6}$ ]]; then
    day="$VALUE"
  elif [[ -n "${VALUE:-}" ]]; then
    echo "::warning::A VALUE a console műveletnél egy nap (ÉÉÉÉHHNN, pl. 20261207); most: '${VALUE}' – a legfrissebb napló jön."
  fi
  logs="$(api GET "${API}/files/list?directory=$(uri "$css_log_dir")" 2>/dev/null \
    | jq -r --arg day "$day" '[.data[].attributes | select(.is_file and (.name | startswith("log-all")))
        | select($day == "" or .name == ("log-all" + $day + ".txt"))] | sort_by(.modified_at) | last | .name // empty' 2>/dev/null || true)"
  if [[ -z "$logs" ]]; then
    echo "  (nincs napló: ${css_log_dir}${day:+, log-all${day}.txt})"
  else
    name="$logs"
    content="$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" 2>/dev/null || true)"
    echo "Napló: ${name}"
    out="$(NEW_HOURS="${NEW_HOURS:-3}" python3 -I "${SCRIPT_DIR}/panel_console.py" csslog <<<"$content" | mask_secrets)"
    printf '%s\n' "$out"
    summary "- $(head -n 1 <<<"$out")"
    if grep -q '^::warning::' <<<"$out"; then new_css=1; fi
    show_cs2hun_lines "$content"
    show_hud_lines "$content"
    show_entry_lines "$content"
    show_brand_lines "$content"
    show_erasure_lines "$content"
    show_skin_lines "$content"
    show_vote_lines "$content"
    show_probe_lines "$content"
    show_shadow_lines "$content"
    python3 -I "${SCRIPT_DIR}/panel_console.py" perf <<<"$content" | mask_secrets || echo "::warning::A teljesítménysorok nem összesíthetők."
  fi

  if [[ "${FAIL_ON_NEW:-false}" == "true" && "$new_css" == "1" ]]; then
    echo "::error::Új hiba a játékszerver naplójában az utolsó ${NEW_HOURS:-3} órában (lásd fent)."
    exit 1
  fi
  if [[ "${unknown:-0}" != "0" ]]; then
    echo "A konzol figyelendő sorai nem teszik pirossá a futást (a konzol nem jelzi, mikor írták őket)."
  fi
}

# A CS2HUN plugin saját naplósorai (pl. „a chat-szűrő bekapcsolt”, „a bemelegítés kimarad”) a mai naplóból, az utolsók: a
# hibalista ezeket nem mutatja, mert nem hibák. IP-cím és a bot végpontjának kulcsa nélkül. A próba sorai külön: show_probe_lines.
show_cs2hun_lines() {
  local lines
  lines="$(grep -F 'CS2HUN:' <<<"$1" | grep -vE 'CS2HUN: (próba|árnyék|új középső panelek|új felület|új menü|belépési választó|I billentyű|adminpanel|belépés):' | tail -n 15 || true)"
  echo "--- A CS2HUN plugin legutóbbi sorai"
  if [[ -z "$lines" ]]; then
    echo "  (nincs CS2HUN-sor a mai naplóban)"
    return 0
  fi
  sed -E -e 's/\b[0-9]{1,3}(\.[0-9]{1,3}){3}\b/•.•.•.•/g' -e 's#(/cs2-(api|log)/)[^[:space:])]+#\1••••#g' <<<"$lines" \
    | mask_secrets | sed 's/^/  | /'
}

# A pályák felirata a mai naplóból (2026-12-10, neon tábla): pályánként a döntés (neon tábla vagy a régi felirat, és ha a
# régi, miért), és hány arénában került ki. A tervező mintasorai („felirat – …”) nélkül, azok a fenti sorok között vannak.
show_brand_lines() {
  local lines
  lines="$(grep -E 'CS2HUN: (neon tábla|felirat \(|csapatlogó)' <<<"$1" | tail -n 14 || true)"
  echo "--- Felirat és neon tábla (a mai napló)"
  if [[ -z "$lines" ]]; then
    echo "  (nincs ilyen sor a mai naplóban)"
    return 0
  fi
  sed -E 's/\b[0-9]{1,3}(\.[0-9]{1,3}){3}\b/•.•.•.•/g' <<<"$lines" | mask_secrets | sed 's/^/  | /'
}

# Egy játékos adatainak törlése a mai naplóból (PlayerErasure.cs, 2026-12-16): táblánként mi törlődött / névtelenedett.
show_erasure_lines() {
  local lines
  lines="$(grep -F 'CS2HUN: adattörlés' <<<"$1" | tail -n 40 || true)"
  [[ -n "$lines" ]] || return 0
  echo "--- Adattörlés (a mai napló)"
  cut -c1-700 <<<"$lines" | sed 's/^/  | /'
}

# A weboldali skinek betöltése a mai naplóból (2026-12-15, a tulajdonos: „A weboldalon beállított kesztyűskinemet nem mindig
# tölti be”): oldalanként a kesztyűvel, és a kör végei (a WeaponPaints addig nem frissít).
show_skin_lines() {
  local lines
  lines="$(grep -E 'CS2HUN: (weboldali skinek|a weboldali skinek|aréna: kör vége)' <<<"$1" | tail -n 25 || true)"
  echo "--- Skinek: weboldali betöltés (a mai napló)"
  if [[ -z "$lines" ]]; then
    echo "  (nincs ilyen sor a mai naplóban)"
    return 0
  fi
  sed -E 's/\b[0-9]{1,3}(\.[0-9]{1,3}){3}\b/•.•.•.•/g' <<<"$lines" | mask_secrets | cut -c1-700 | sed 's/^/  | /'
}

# A dupla fegyverelővétel próbája a mai naplóból (RoundTest.cs, csak !proba után ír): az utolsó állás, utána a
# kiosztások, a jelzések és a mérések. A napló egész napos: újraindítás után a számozás elölről kezdődik.
show_probe_lines() {
  local lines
  lines="$(grep -F 'CS2HUN: próba:' <<<"$1" || true)"
  [[ -n "$lines" ]] || return 0
  echo "--- Dupla fegyverelővétel: próba (a mai napló)"
  echo "  Állás: $(sed -nE 's/.*CS2HUN: próba: állás: //p' <<<"$lines" | tail -n 1 | grep . || echo 'még nincs (10 kiosztásonként és minden jelzésnél)')"
  grep -vF 'próba: állás:' <<<"$lines" | tail -n 400 | mask_secrets | cut -c1-1400 | sed 's/^/  | /'
}

# A saját felület (középső panelek) a mai naplóból (2026-12-24, a tulajdonos: „egyetlen játékos sem látja az új
# tartalmakat”): pályánként elindult-e a kör, létrejött-e a felület, és hány játékos kapja (Hud/HudPanels.cs, MatchStart.cs);
# az új menü, az I billentyű és az adminpanel műveletei (Menu/; ezekben a sorokban nincs név).
show_hud_lines() {
  local lines
  lines="$(grep -E 'CS2HUN: (új középső panelek|új felület|új menü|belépési választó|I billentyű|adminpanel|a pálya első köre)' <<<"$1" | tail -n 80 || true)"
  echo "--- Új felület: panelek, menü, I billentyű, adminpanel (a mai napló)"
  if [[ -z "$lines" ]]; then
    echo "  (nincs ilyen sor a mai naplóban)"
    return 0
  fi
  mask_secrets <<<"$lines" | cut -c1-400 | sed 's/^/  | /'
}

# A belépési választó a mai naplóból (2026-12-24, Arena/EntryFlow.cs): ki mit választott, mivel (panel, chat, csapatválasztó),
# mennyi idő után, és ragadt-e valaki a választónál. A játékosok neve nélkül: a futás naplója nyilvános.
show_entry_lines() {
  local lines
  lines="$(grep -F 'CS2HUN: belépés: ' <<<"$1" | tail -n 60 || true)"
  [[ -n "$lines" ]] || return 0
  echo "--- Belépés: játék vagy nézés (a mai napló)"
  sed -E 's/(CS2HUN: belépés: ).+ (választott:|váltott:|nem kért játékot|nincs csapatban|néző, amíg)/\1(játékos) \2/' <<<"$lines" | mask_secrets | cut -c1-300 | sed 's/^/  | /'
}

# Az árnyék a mai naplóból (Arena/Shadow.cs): félóránként egy összesítő; párbajonként csak a zárt próba és az önellenőrzés ír.
show_shadow_lines() {
  local lines
  lines="$(grep -F 'CS2HUN: árnyék:' <<<"$1" | tail -n 200 || true)"
  [[ -n "$lines" ]] || return 0
  echo "--- Árnyék-próba (a mai napló)"
  mask_secrets <<<"$lines" | cut -c1-900 | sed 's/^/  | /'
}

# A pályaszavazás és a pályaváltások a mai naplóból (2026-12-14, a tulajdonos: „nem sikerült pályát választaniuk a
# játékosoknak”): a pályák indulása sorban (a pálya eleji „felszerelés-osztói” sor), a CS2HUN szavazással kapcsolatos
# sorai (az idő vége, !rtv, a szavazás vége, elmaradt pályaváltás) és a RockTheVote saját sorai.
show_vote_lines() {
  local starts lines
  starts="$(grep -F 'a pálya felszerelés-osztói' <<<"$1" \
    | sed -E 's/^([0-9-]+ )?([0-9]{2}:[0-9]{2}).*CS2HUN: ([^:]+):.*/\2 \3/' | tail -n 30 | paste -sd ',' - | sed 's/,/, /g' || true)"
  lines="$(grep -E 'CS2HUN: (a pálya ideje|pályaszavazás|a szavazás|kattintható szavazás|a pályaszavazás|aréna: egy játékos|aréna: pályaváltás|aréna: a pályaváltás|aréna: a\(z\) .* pályán)|plugin:[^ ]*([Rr]ock[Tt]he[Vv]ote|[Rr][Tt][Vv])' <<<"$1" \
    | tail -n 60 || true)"
  echo "--- Pályaszavazás és pályaváltás (a mai napló)"
  echo "  Pályaindulások (UTC): ${starts:-nincs}"
  if [[ -z "$lines" ]]; then
    echo "  (nincs szavazással kapcsolatos sor a mai naplóban)"
    return 0
  fi
  sed -E 's/\b[0-9]{1,3}(\.[0-9]{1,3}){3}\b/•.•.•.•/g' <<<"$lines" | mask_secrets | cut -c1-400 | sed 's/^/  | /'
}

status() {
  local mm css gi
  mm="nincs"; css="nincs"; gi="nincs beírva"
  exists "${CSGO_DIR}/addons" metamod && mm="fent van"
  exists "${CSGO_DIR}/addons" counterstrikesharp && css="fent van"
  if k4_config_exists 2>/dev/null; then summary "- K4-Arenas: beállítva"; echo "K4-Arenas: beállítófájl megvan"; fi
  gameinfo_patched && gi="beírva"
  echo "Metamod: ${mm} · CounterStrikeSharp: ${css} · gameinfo.gi sor: ${gi}"
  summary "- Metamod: ${mm} · CounterStrikeSharp: ${css} · gameinfo.gi: ${gi}"
  if [[ "$(state)" == "running" ]]; then wait_query 10; fi
  show_startup
  if [[ "$css" == "fent van" ]]; then
    echo "Telepített CounterStrikeSharp-pluginok:"
    api GET "${API}/files/list?directory=$(uri "${CSGO_DIR}/addons/counterstrikesharp/plugins")" 2>/dev/null \
      | jq -r '.data[].attributes | select(.is_file | not) | "  - \(.name)"' || true
    show_css_log
  fi
}

restart_and_verify() {
  local since
  since="$(date +%s)"
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY_RUN: újraindítás és ellenőrzés kimarad."
    return 0
  fi
  # Leállított szervernél indítás, futónál újraindítás.
  start_console_capture
  restart_server
  verify_plugins "$since"
  wait_query "${VERIFY_TIMEOUT_SECONDS}"
  stop_console_capture
}

# --- CS2-frissítés (update; az ütemezett ellenőrzés is ezzel kezd) --------------------------------------------------
# Egy CS2-frissítés után a Steam a régi változatú szervert nem listázza („reject: bad_version”): nem látszik a
# szerverböngészőben, és a frissített játékkal nem lehet rá csatlakozni. A Cybrancee szerver az új változatot csak
# újraindításkor tölti le. Háromszor fordult elő (1.41.9.3, 1.41.9.4, 1.41.9.6), és napokig senki nem vette észre.
# Ezért az ütemezett ellenőrzés 3 óránként megkérdezi a Steamet; ha a szerver elavult, nincs rajta játékos, és más
# (kézi) futás sem dolgozik épp a szerveren, újraindítja, visszaírja a gameinfo.gi Metamod-sorát, ha a frissítés
# kivette, és ellenőrzi, hogy a pluginok betöltődtek és a Steam már listázza. Ha nem sikerül, a futás piros (e-mail).

# A Steam listája a szerverről: „ok”, az elutasítás oka (pl. „bad_version”), „nincs” (nem tud róla) vagy „?” (nem válaszolt).
steam_listing() {
  local address="$1" body
  body="$(curl -fsS --retry 3 --max-time 30 "${STEAM_API}/ISteamApps/GetServersAtAddress/v1/?addr=${address%:*}" 2>/dev/null)" \
    || { echo "?"; return 0; }
  jq -r --arg addr "$address" --arg port "${address##*:}" '
      [.response.servers[]? | select(.appid == 730 and (.addr == $addr or (.gameport | tostring) == $port))][0]
      | if . == null then "nincs" elif (.reject // "") != "" then .reject else "ok" end' <<<"$body" 2>/dev/null || echo "?"
}

# A Steam szerint szükséges CS2-változat (pl. „1.41.9.6”), vagy üres.
steam_required_version() {
  curl -fsS --retry 2 --max-time 30 "${STEAM_API}/ISteamApps/UpToDateCheck/v1/?appid=730&version=0" 2>/dev/null \
    | jq -r '.response.message // "" | sub("^[^0-9]*"; "")' 2>/dev/null || true
}

# Dolgozik-e (vagy vár) épp egy másik futás ezen a munkafolyamaton (pl. egy kézi telepítés)? Ha nem tudni, igennek
# vesszük: inkább marad ki egy frissítés 3 órára, mint hogy két futás egyszerre indítsa újra a szervert.
other_runs_active() {
  local runs
  [[ -n "${GITHUB_REPOSITORY:-}" ]] || return 1
  runs="$(curl -fsS --retry 2 --max-time 30 -H "Authorization: Bearer ${GITHUB_TOKEN:-}" -H "Accept: application/vnd.github+json" \
    "${GITHUB_API}/repos/${GITHUB_REPOSITORY}/actions/workflows/game-server-cybrancee.yml/runs?per_page=30" 2>/dev/null)" || return 0
  # A 3 óránál régebben sorban álló futást nem számolja (2026-12-08: egy 2026-12-07-i futás feladat nélkül „queued”
  # maradt a GitHubon, és minden try-map/update elutasítva volt miatta); a ténylegesen futót (in_progress) mindig igen.
  jq -e --arg me "${GITHUB_RUN_ID:-0}" --argjson now "$(date +%s)" '[.workflow_runs[]?
      | select((.status == "in_progress"
                or ((.status == "queued" or .status == "waiting" or .status == "pending")
                    and (.created_at == null or ($now - (.created_at | fromdateiso8601) < 10800))))
               and ((.id | tostring) != $me))] | length > 0' <<<"$runs" > /dev/null 2>&1 || {
    jq -e '.workflow_runs | type == "array"' <<<"$runs" > /dev/null 2>&1 && return 1
    return 0
  }
}

update_check() {
  local address listing required info players bots humans since i up=""
  address="$(server_address)"
  if [[ -z "$address" ]]; then
    echo "::warning::A panel nem adta meg a szerver címét: a CS2-frissítés ellenőrzése kimarad."
    return 0
  fi
  # Ha egy korábbi frissítés után a szerver nem jött fel, előbb az újrapróbálás.
  if exists "$CSS_DIR" "$(basename "$REPAIR_MARKER")"; then
    retry_repair "$address"
    if [[ -n "$REPAIR_HANDLED" ]]; then return 0; fi
  fi
  listing="$(steam_listing "$address")"
  case "$listing" in
    ok)
      echo "CS2-változat: friss (a Steam listázza a szervert)."
      summary "- CS2-változat: friss"
      return 0
      ;;
    nincs)
      echo "::warning::A Steam most nem tud a szerverről (${address}): épp indul vagy nem fut. A frissítés ellenőrzése kimarad."
      return 0
      ;;
    "?")
      echo "::warning::A Steam listája most nem kérdezhető le: a CS2-frissítés ellenőrzése kimarad."
      return 0
      ;;
    bad_version) ;;
    *)
      echo "::warning::A Steam elutasítja a szervert (${listing}): ez nem a CS2-változat, újraindítás nem segít (nézd meg a GSLT-t)."
      summary "- ⚠️ A Steam elutasítja a szervert: ${listing}"
      return 0
      ;;
  esac
  required="$(steam_required_version)"
  echo "::warning::A szerver CS2-változata elavult (a Steam szerint ${required:-újabb} kell): a Steam nem listázza, és a frissített játékkal nem lehet rá csatlakozni."
  summary "- ⚠️ A CS2-változat elavult (${required:-újabb} kell)"
  if info="$(query_server "$address")"; then
    IFS=$'\t' read -r _ players _ bots _ <<<"$info"
    humans=$(( ${players:-0} - ${bots:-0} ))
    if (( humans > 0 )); then
      # Kényszerített frissítés (kézzel, value: force; a tulajdonos döntése, 2026-12-01, az 1v1 nyitásakor): egy forgalmas
      # estén a szerver órákig elavult maradna (új játékos nem tud belépni), ezért a fent lévők figyelmeztetést kapnak a
      # chatben, és FORCE_WARN_SECONDS (alap 60) mp múlva újraindul. Az ütemezett ellenőrzés sosem kényszerít.
      if [[ "${VALUE:-}" == "force" && "${UPDATE_CHECK:-false}" != "true" ]]; then
        local warn="${FORCE_WARN_SECONDS:-60}"
        echo "Kényszerített frissítés: ${humans} játékos van fent; figyelmeztetés a chatben, ${warn} mp múlva újraindítás."
        summary "- Kényszerített frissítés: ${humans} játékos volt fent, figyelmeztetve"
        if [[ "$DRY_RUN" == "true" ]]; then
          echo "DRY_RUN: a figyelmeztetés és a frissítő újraindítás kimarad."
          return 0
        fi
        chat_message "CS2-frissítés: a szerver ${warn} másodperc múlva újraindul (kb. 2 perc). Utána csatlakozz vissza!"
        sleep "$warn"
      else
        echo "::warning::${humans} játékos van fent: most nem indítom újra. A következő ellenőrzéskor újra megnézem. (Kézzel: update, value: force – figyelmeztetéssel újraindít.)"
        summary "- Frissítés elhalasztva: ${humans} játékos van fent"
        return 0
      fi
    fi
  fi
  if other_runs_active; then
    echo "::warning::Egy másik futás épp a szerveren dolgozik (vagy nem tudni): most nem indítom újra. A következő ellenőrzéskor újra megnézem."
    summary "- Frissítés elhalasztva: másik futás dolgozik a szerveren"
    return 0
  fi
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY_RUN: a frissítő újraindítás kimarad."
    return 0
  fi
  echo "Frissítés: újraindítás (a Cybrancee indításkor letölti az új CS2-t)."
  since="$(date +%s)"
  start_console_capture
  restart_server
  # A frissítés felülírhatja a gameinfo.gi-t: ilyenkor a Metamod nem töltődik be. Visszaírjuk, és még egyszer indítunk.
  if ! gameinfo_patched; then
    echo "A frissítés kivette a gameinfo.gi Metamod-sorát: visszaírom, és még egyszer újraindítom."
    patch_gameinfo
    since="$(date +%s)"
    restart_server
  fi
  if came_up "$since" "${UPDATE_VERIFY_TIMEOUT_SECONDS:-600}"; then up=true; fi
  stop_console_capture
  show_css_log
  if [[ -z "$up" ]]; then
    # Automatikus javítás (2026-11-12): az 1.41.9.7-es CS2 után a CounterStrikeSharp 1.0.378 a pálya betöltésekor
    # összeomlasztotta a szervert, a panel a második gyors összeomlás után nem indította újra, és a szerver fél napig
    # állt. A javított CounterStrikeSharp (1.0.380) addigra kint volt.
    echo "::warning::A frissítés után a szerver nem jött fel: automatikus javítás (a Metamod és a CounterStrikeSharp legfrissebb kiadása)."
    # A jelölő már most felkerül: ha a futás közben megszakad (pl. a munkafolyamat időkorlátja), a következő ellenőrzés folytatja.
    mark_repair_pending "a CS2-frissítés${required:+ (${required})} után nem jött fel; javítás folyamatban"
    repair_attempt "frissítés után"
    if [[ "$REPAIR_RESULT" != "ok" ]]; then
      repair_failed "a CS2-frissítés${required:+ (${required})} után"
      exit 1
    fi
    clear_repair_marker
    summary "- ✅ Automatikus javítás: a legfrissebb Metamod és CounterStrikeSharp felkerült, a szerver újra fut"
  fi
  # A szerver az indulás után jelentkezik be újra a Steamnél; ez eltarthat egy-két percig.
  for (( i = 0; i < ${STEAM_RECHECK_TRIES:-12}; i++ )); do
    listing="$(steam_listing "$address")"
    [[ "$listing" == "ok" ]] && break
    sleep "${STEAM_RECHECK_SECONDS:-15}"
  done
  if [[ "$listing" != "ok" ]]; then
    echo "::error::A szerver újraindult, de a Steam még mindig nem listázza (${listing}). Lehet, hogy a Cybrancee automatikus frissítése (AUTO_UPDATE) ki van kapcsolva, vagy a Steam még nem adta ki a frissítést a szervereknek."
    summary "- ❌ Frissítés után is: ${listing}"
    exit 1
  fi
  echo "A szerver frissült (${required:-új CS2}), a pluginok betöltődtek, és a Steam újra listázza."
  summary "- ✅ A szerver frissült (${required:-új CS2}), a Steam újra listázza"
}

# --- Automatikus javítás --------------------------------------------------------------------------------------------
# A Metamod és a CounterStrikeSharp a CS2 belső felépítésére épül: egy CS2-frissítés után a régi változatuk összeomlaszthatja
# a szervert (az 1.41.9.7 után így állt fél napig). A javított kiadás általában órákon belül megjelenik. Ezért ha a
# frissítés után a szerver nem jön fel, a munkafolyamat felteszi a legfrissebb kiadásukat, és újraindít; ha még nincs
# újabb, a szerveren jelölőt hagy (REPAIR_MARKER), és minden ütemezett ellenőrzés újra megnézi. Jelölő nélkül egy leállított
# szervert sosem indít el (lehet, hogy szándékosan áll).

# A szerverre utoljára telepített két csomag neve (install-plugins jegyzi fel), vagy üres, ha nem tudni.
installed_plugins() {
  local content
  exists "$CSS_DIR" "$(basename "$PLUGINS_VERSION_FILE")" || return 0
  content="$(read_file "$PLUGINS_VERSION_FILE")"
  content="${content%%$'\n'*}"
  echo "${content//$'\r'/}"
}

# A Metamod és a CounterStrikeSharp legfrissebb kiadásának feltöltése (futó szervert előbb leállít), a gameinfo.gi sor, és
# a telepített csomagok nevének feljegyzése. A szervert nem indítja el.
install_plugins() {
  local mm_name css_info css_name css_url note
  mm_name="$(download_metamod)"
  css_info="$(download_css)"
  css_name="${css_info%%|*}"
  css_url="${css_info#*|}"
  summary "- Metamod: \`${mm_name}\`"
  summary "- CounterStrikeSharp: \`${css_name}\`"
  if [[ "$DRY_RUN" != "true" && "$(state)" != "offline" ]]; then
    # Játékosokkal előbb visszaszámlálás, a leállítás is kidobja őket (2026-12-06).
    restart_countdown
    power stop
    wait_state offline 120 || true
  fi
  install_archive "${WORK}/${mm_name}" "${MMS_DROP}/${mm_name}"
  install_archive "${WORK}/${css_name}" "$css_url"
  patch_gameinfo
  [[ "$DRY_RUN" == "true" ]] && return 0
  note="${WORK}/plugins-version.txt"
  printf '%s %s\n' "$mm_name" "$css_name" > "$note"
  write_text "$PLUGINS_VERSION_FILE" "$note"
}

mark_repair_pending() {
  local note="${WORK}/repair-pending.txt"
  [[ "$DRY_RUN" == "true" ]] && return 0
  printf '%s: %s\n' "$(date -u '+%Y-%m-%d %H:%M UTC')" "$1" > "$note"
  write_text "$REPAIR_MARKER" "$note"
}

clear_repair_marker() {
  [[ "$DRY_RUN" == "true" ]] && return 0
  exists "$CSS_DIR" "$(basename "$REPAIR_MARKER")" || return 0
  delete_files "$CSS_DIR" "$(basename "$REPAIR_MARKER")"
  echo "A javítás jelölője törölve."
}

# Feljött-e a szerver az indítás után: friss CounterStrikeSharp-napló és válasz a lekérdezésre. Ha közben leáll, és
# OFFLINE_GIVEUP_SECONDS-ig leállva marad (a panel egy gyors második összeomlás után nem indítja újra: „Aborting automatic
# restart”), nem vár tovább. 0: feljött; 1: nem. (Feltételben hívjuk: belül minden hibát maga kezel.)
came_up() {
  local since="$1" timeout="$2" deadline address newest modified modified_epoch css="" info offline_since=-1
  address="$(server_address)"
  deadline=$((SECONDS + timeout))
  while (( SECONDS < deadline )); do
    sleep "$POLL_SECONDS"
    if [[ -z "$css" ]]; then
      newest="$(newest_css_log)"
      modified="${newest#*$'\t'}"
      modified_epoch="$(date -d "$modified" +%s 2>/dev/null || echo 0)"
      if [[ -n "$newest" && "$newest" != *null* ]] && (( modified_epoch >= since )); then
        css="${newest%%$'\t'*}"
        echo "A CounterStrikeSharp betöltődött (friss napló: ${css})."
        summary "- ✅ A Metamod és a CounterStrikeSharp betöltődött."
      fi
    fi
    if [[ -n "$css" ]]; then
      [[ -n "$address" ]] || return 0
      if info="$(query_server "$address")"; then
        IFS=$'\t' read -r QUERY_MAP QUERY_PLAYERS QUERY_MAX QUERY_BOTS QUERY_NAME <<<"$info"
        echo "A szerver válaszol (${address}): pálya: ${QUERY_MAP}, játékosok: ${QUERY_PLAYERS}/${QUERY_MAX} (ebből bot: ${QUERY_BOTS}), név: ${QUERY_NAME}"
        summary "- Szerver: \`${QUERY_MAP}\`, ${QUERY_PLAYERS}/${QUERY_MAX} játékos (bot: ${QUERY_BOTS})"
        return 0
      fi
    fi
    if [[ "$(state)" == "offline" ]]; then
      (( offline_since >= 0 )) || offline_since=$SECONDS
      if (( SECONDS - offline_since >= ${OFFLINE_GIVEUP_SECONDS:-60} )); then
        echo "::warning::A szerver az indítás után leállt, és leállva maradt: összeomlott (a panel nem indítja újra)."
        return 1
      fi
    else
      offline_since=-1
    fi
  done
  if [[ -n "$css" ]]; then
    echo "::warning::A CounterStrikeSharp betöltődött, de a szerver ${timeout} mp alatt sem válaszolt a lekérdezésre (${address})."
  else
    echo "::warning::Az indítás után ${timeout} mp-en belül nem jelent meg friss CounterStrikeSharp-napló."
  fi
  return 1
}

# Válaszol-e a szerver a lekérdezésre legfeljebb <mp> másodpercen belül (közben ha leáll, nem).
server_answers() {
  local address="$1" deadline=$((SECONDS + $2))
  while :; do
    query_server "$address" > /dev/null && return 0
    (( SECONDS < deadline )) || return 1
    [[ "$(state)" != "offline" ]] || return 1
    sleep "$POLL_SECONDS"
  done
}

# A javítás egy kísérlete. $1: „frissítés után” (ha nincs újabb kiadás, nem indít újra: a szerver épp most nem jött fel
# vele) vagy „újrapróbálás” (akkor is elindítja: a Cybrancee indításkor a CS2-t is frissíti, egy CS2-javítás is segíthet).
# Eredmény a REPAIR_RESULT-ban: ok, nincs-újabb, újabbal-sem, nem-tudni (a legfrissebb kiadás nem volt lekérdezhető) vagy
# kimaradt (próbafutás).
REPAIR_RESULT=""
REPAIR_LATEST=""
repair_attempt() {
  local mode="$1" installed newer="" since
  REPAIR_RESULT=""
  installed="$(installed_plugins)"
  if ! REPAIR_LATEST="$(latest_plugins)"; then
    echo "::warning::A Metamod vagy a CounterStrikeSharp legfrissebb kiadása most nem kérdezhető le."
    REPAIR_RESULT="nem-tudni"
    return 0
  fi
  if [[ "$REPAIR_LATEST" != "$installed" ]]; then
    newer=true
    echo "Javítás: a Metamod és a CounterStrikeSharp legfrissebb kiadása kerül fel (most fent: ${installed:-nem tudni}; legfrissebb: ${REPAIR_LATEST})."
  else
    echo "A legfrissebb Metamod és CounterStrikeSharp már fent van (${installed}): még nincs javított kiadás."
    if [[ "$mode" != "újrapróbálás" ]]; then
      REPAIR_RESULT="nincs-újabb"
      return 0
    fi
    echo "Újrapróbálás: elindítom a szervert (a Cybrancee indításkor a CS2-t is frissíti)."
  fi
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY_RUN: a javítás kimarad."
    REPAIR_RESULT="kimaradt"
    return 0
  fi
  if [[ -n "$newer" ]]; then install_plugins; fi
  since="$(date +%s)"
  start_console_capture
  restart_server
  if ! gameinfo_patched; then
    echo "Az indítás kivette a gameinfo.gi Metamod-sorát: visszaírom, és még egyszer újraindítom."
    patch_gameinfo
    since="$(date +%s)"
    restart_server
  fi
  if came_up "$since" "${UPDATE_VERIFY_TIMEOUT_SECONDS:-600}"; then REPAIR_RESULT="ok"; fi
  stop_console_capture
  show_css_log
  [[ "$REPAIR_RESULT" == "ok" ]] && return 0
  if [[ -n "$newer" ]]; then REPAIR_RESULT="újabbal-sem"; else REPAIR_RESULT="nincs-újabb"; fi
}

# A sikertelen javítás: jelölő a szerveren (a következő ellenőrzések újrapróbálják) és érthető hibaüzenet.
repair_failed() {
  local when="$1" why
  case "$REPAIR_RESULT" in
    nincs-újabb) why="a legfrissebb Metamod és CounterStrikeSharp már fent van (${REPAIR_LATEST}), még nincs javított kiadás" ;;
    újabbal-sem) why="a legfrissebb Metamoddal és CounterStrikeSharp-pal (${REPAIR_LATEST}) sem jött fel" ;;
    *) why="a Metamod és a CounterStrikeSharp legfrissebb kiadása most nem volt lekérdezhető" ;;
  esac
  mark_repair_pending "${when} nem jött fel: ${why}"
  echo "::error::A szerver ${when} nem jött fel, és ${why}. A szerver áll. Minden ütemezett ellenőrzés újrapróbálja: ha megjelenik újabb kiadás, felteszi és elindítja. Kézzel: install-plugins (vagy watch az összeomlás soraiért)."
  summary "- ❌ A szerver ${when} nem jött fel: ${why}. A következő ellenőrzések újrapróbálják."
}

# A jelölő megléte esetén (update_check eleje): ha a szerver azóta rendbe jött (kézzel vagy magától), a jelölőt törli, és a
# szokásos ellenőrzés jön; különben újrapróbálja a javítást (REPAIR_HANDLED=true: a szokásos ellenőrzés kimarad).
REPAIR_HANDLED=""
retry_repair() {
  local address="$1" note
  REPAIR_HANDLED=""
  note="$(read_file "$REPAIR_MARKER")"
  echo "Egy korábbi CS2-frissítés után a szerver nem jött fel (${note%%$'\n'*})."
  if [[ "$(state)" != "offline" ]] && server_answers "$address" "${REPAIR_PROBE_SECONDS:-120}"; then
    echo "A szerver azóta fut és válaszol."
    summary "- A szerver újra fut (a korábbi frissítés utáni javítás jelölője törölve)"
    clear_repair_marker
    return 0
  fi
  REPAIR_HANDLED=true
  if other_runs_active; then
    echo "::warning::Egy másik futás épp a szerveren dolgozik (vagy nem tudni): az újrapróbálás most kimarad."
    summary "- Javítás elhalasztva: másik futás dolgozik a szerveren"
    return 0
  fi
  repair_attempt "újrapróbálás"
  case "$REPAIR_RESULT" in
    ok)
      clear_repair_marker
      echo "A javítás sikerült: a szerver újra fut."
      summary "- ✅ Javítás: a szerver újra fut (${REPAIR_LATEST})"
      ;;
    újabbal-sem)
      repair_failed "a frissítés után (újrapróbálás)"
      exit 1
      ;;
    kimaradt) ;;
    *)
      echo "::warning::A szerver még mindig nem jön fel, és még nincs javított Metamod vagy CounterStrikeSharp. A következő ellenőrzés újra megnézi."
      summary "- ⚠️ A szerver áll: még nincs javított CounterStrikeSharp (a következő ellenőrzés újrapróbálja)"
      ;;
  esac
}

# --- Workshop-pályák kipróbálása (try-map) ---------------------------------------------------------------------------
# A tulajdonos döntése (2026-11-13): decemberre havas aréna-pályák kerülhetnek a gyűjteménybe, de előbb ki kell próbálni őket
# (a gyűjteményt csak ő szerkesztheti a Steamen). Egy rossz pálya: kevés vagy nincs aréna (a CS2HUN a kezdőpontokból
# keresi őket), vagy hiányzik a navigációs háló (nav mesh), és akkor nem lép be bot (mint az am_anubis_p-n).

# Üzenet a chatbe, ékezethelyesen (2026-12-06, a tulajdonos képe: a „say”-jel küldött „Újraindítás: 8” a játékban
# „jraindts: 8” lett, a panel konzolja elhagyja a nem ASCII betűket). A szöveg base64-ben megy a CS2HUN css_uzenet
# parancsának (ServerAnnounce.cs), az írja ki a „[CS2-HUN]” előtaggal.
chat_message() {
  send_command "css_uzenet $(printf '%s' "$1" | base64 -w0)" || true
}

# Egy konzolparancs a panelen át (a Pterodactyl „command” végpontja; a kimenete a konzolban látszik).
send_command() {
  echo "Konzolparancs: $1"
  [[ "$DRY_RUN" == "true" ]] && return 0
  api POST "${API}/command" -H "Content-Type: application/json" -d "$(jq -cn --arg c "$1" '{command: $c}')" > /dev/null
}

# A CS2HUN aréna-sora a legfrissebb naplóban az adott pályára („CS2HUN: am_x: 16 aréna (96 kezdőpontból).”), vagy üres.
arena_line() {
  local map="$1" newest name
  newest="$(newest_css_log)"
  name="${newest%%$'\t'*}"
  [[ -n "$name" && "$name" != "null" ]] || return 0
  read_file "${css_log_dir}/${name}" | grep -F "CS2HUN: ${map}: " | grep -E ' aréna \(' | tail -n 1 | sed -E 's/^.*CS2HUN: //' || true
}

# A CS2HUN.HU felirat naplósorai az adott pálya legutóbbi betöltése után (elhelyezés, jelöltek, falprofil), IP-címek nélkül.
# 2026-12-05: a „console” csak a napló utolsó 25 sorát mutatja, és a kipróbálás utáni visszaváltás ezeket kitolta onnan.
brand_lines() {
  local map="$1" newest name
  newest="$(newest_css_log)"
  name="${newest%%$'\t'*}"
  [[ -n "$name" && "$name" != "null" ]] || return 0
  read_file "${css_log_dir}/${name}" \
    | awk -v key="CS2HUN: ${map}: " '/CS2HUN: [^ ]+: [0-9]+ aréna \(/ { on = index($0, key) > 0; if (on) n = 0 } on { buf[++n] = $0 } END { for (i = 1; i <= n; i++) print buf[i] }' \
    | grep -F "CS2HUN: felirat" | head -n 45 | sed -E 's/^.*CS2HUN: //' | cut -c1-3000 \
    | sed -E 's/\b[0-9]{1,3}(\.[0-9]{1,3}){3}\b/•.•.•.•/g' | sed 's/^/    | /' || true
}

try_map() {
  local ids="$VALUE" address info players bots humans id map from deadline line arenas collection nav problems
  if [[ ! "$ids" =~ ^[0-9]{6,12}(,[0-9]{6,12})*$ ]]; then
    echo "::error::A „value” mezőbe a kipróbálandó Workshop-pályák azonosítója kell, vesszővel elválasztva (pl. 3148936897,3231391250)."
    exit 1
  fi
  if [[ "$(state)" != "running" ]]; then
    echo "::error::A szerver nem fut: a pályák kipróbálásához futnia kell."
    exit 1
  fi
  address="$(server_address)"
  if ! info="$(query_server "$address")"; then
    echo "::error::A szerver nem válaszol a lekérdezésre (${address}); most nem próbálok pályát."
    exit 1
  fi
  IFS=$'\t' read -r from players _ bots _ <<<"$info"
  humans=$(( ${players:-0} - ${bots:-0} ))
  if (( humans > 0 )); then
    echo "::error::${humans} játékos van fent: a pályák kipróbálása pályaváltással jár, ezért csak üres szerveren futok. Próbáld később."
    exit 1
  fi
  if other_runs_active; then
    echo "::error::Egy másik futás épp a szerveren dolgozik (vagy nem tudni); próbáld később."
    exit 1
  fi
  collection="$(api GET "${API}/startup" 2>/dev/null \
    | jq -r '[.data[]?.attributes | select(.env_variable == "HOST_WORKSHOP_COLLECTION") | .server_value][0] // empty' 2>/dev/null || true)"
  echo "A mostani pálya: ${from}. Kipróbálandó: ${ids//,/, }"
  summary "### Pályák kipróbálása (a szerver üres volt, a pálya előtte: \`${from}\`)"
  for id in ${ids//,/ }; do
    echo "=== ${id} ==="
    start_console_capture
    send_command "host_workshop_map ${id}"
    if [[ "$DRY_RUN" == "true" ]]; then continue; fi
    # A szerver előbb letölti a pályát (akár több száz MB), utána tölti be: addig a régi pályán válaszol, vagy sehogy.
    map=""
    deadline=$((SECONDS + ${TRYMAP_TIMEOUT_SECONDS:-600}))
    while (( SECONDS < deadline )); do
      sleep "$POLL_SECONDS"
      if info="$(query_server "$address")"; then
        IFS=$'\t' read -r map _ <<<"$info"
        [[ -n "$map" && "$map" != "$from" ]] && break
        map=""
      fi
    done
    if [[ -z "$map" ]]; then
      CAPTURE_TITLE="A(z) ${id} pálya betöltésének konzolja" stop_console_capture
      echo "::warning::A(z) ${id} pálya ${TRYMAP_TIMEOUT_SECONDS:-600} mp alatt sem töltődött be (nem létezik, nem nyilvános, vagy a letöltés elakadt)."
      summary "- ❌ \`${id}\`: nem töltődött be"
      continue
    fi
    # A CS2HUN az indulás után egy másodperccel keresi az arénákat.
    line=""
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      line="$(arena_line "$map")"
      [[ -n "$line" ]] && break
      sleep "$POLL_SECONDS"
    done
    CAPTURE_TITLE="A(z) ${id} pálya betöltésének konzolja" stop_console_capture
    arenas="$(sed -nE 's/^[^:]*: ([0-9]+) aréna.*/\1/p' <<<"$line")"
    # A navigációs háló hibája az am_anubis_p-n: „Nav mesh … differ from defaults. Please re-export the map” (a bot-útkeresés
    # „CNavMesh::TestRayToMesh error” sora ártalmatlan, az nem számít).
    nav="$(grep -ciE 're-export|nav ?mesh.*(differ|fail|missing|not found|out of date)|\.nav[^a-z].*(fail|missing|not found)' "$CONSOLE_CAPTURE" 2>/dev/null || true)"
    problems=""
    [[ -z "$arenas" || "$arenas" -lt 4 ]] && problems+=" kevés aréna;"
    (( ${nav:-0} > 0 )) && problems+=" navigációs háló hibája (nem lép be bot);"
    echo "Pálya: ${map} (${id}) · ${line:-a CS2HUN nem írt aréna-sort} · navigációs háló hibasora: ${nav:-0}"
    brand_lines "$map"
    # A talált sorok (legfeljebb 3, IP-címek nélkül), hogy látsszon, valódi hiba-e.
    if (( ${nav:-0} > 0 )); then
      grep -iE 're-export|nav ?mesh.*(differ|fail|missing|not found|out of date)|\.nav[^a-z].*(fail|missing|not found)' "$CONSOLE_CAPTURE" \
        | head -n 3 | cut -c1-220 | sed -E 's/\b[0-9]{1,3}(\.[0-9]{1,3}){3}\b/•.•.•.•/g' | sed 's/^/    | /' || true
    fi
    if [[ -z "$problems" ]]; then
      summary "- ✅ \`${map}\` (\`${id}\`): ${line}"
    else
      summary "- ⚠️ \`${map}\` (\`${id}\`): ${line:-nincs aréna-sor} –${problems}"
    fi
    from="$map"
  done
  # Vissza a gyűjteményre (a szokásos pályakörbe).
  if [[ "$collection" =~ ^[0-9]+$ ]]; then
    start_console_capture
    send_command "host_workshop_collection ${collection}"
    if [[ "$DRY_RUN" != "true" ]]; then
      deadline=$((SECONDS + ${TRYMAP_TIMEOUT_SECONDS:-600}))
      while (( SECONDS < deadline )); do
        sleep "$POLL_SECONDS"
        if info="$(query_server "$address")"; then
          IFS=$'\t' read -r map _ <<<"$info"
          [[ -n "$map" && "$map" != "$from" ]] && break
        fi
      done
      CAPTURE_TITLE="Visszaváltás a gyűjteményre" stop_console_capture
      echo "Vissza a gyűjteményre: ${map:-?}"
      summary "- Vissza a gyűjteményre: \`${map:-?}\`"
    fi
  else
    echo "::warning::Nincs beállítva Workshop-gyűjtemény: a szerver a kipróbált pályán maradt (a következő pályaváltásig)."
  fi
}

# --- Próbaüzem (test-mode) ------------------------------------------------------------------------------------------
# A dupla fegyverelővétel keresése (a tulajdonos döntése, 2026-12-21, docs/ujraepites.md): a csupasz próba első köre
# csak a saját pluginnal (CS2HUN), a külső CounterStrikeSharp-pluginok (WeaponPaints, SimpleAdmin, RockTheVote, menük,
# Advertisement) nélkül. Az aréna közben megy tovább. A pluginok nem törlődnek: a plugins/disabled mappába kerülnek (a
# CounterStrikeSharp azt nem tölti be), és hogy mi került oda, a jelölőfájl őrzi; a „vissza” ez alapján teszi vissza.
# A Metamod-bővítmények (MultiAddonManager) maradnak.
TEST_MARKER="${CSS_DIR}/plugins/disabled/cs2hun-proba.txt"
TEST_KEEP_RE='^(CS2HUN|disabled)$'

test_mode_active() { exists "${CSS_DIR}/plugins/disabled" "$(basename "$TEST_MARKER")"; }

test_mode_own() {
  local names name mark marker="${WORK}/proba.txt"
  if test_mode_active; then
    echo "::error::A szerver már próbaüzemben van (${TEST_MARKER#"${CSGO_DIR}"/} megvan): előbb a test-mode vissza."
    exit 1
  fi
  if ! exists "${CSS_DIR}/plugins" CS2HUN; then
    echo "::error::A CS2HUN plugin nincs fent: a próbaüzemben csak az futna (előbb install-addons)."
    exit 1
  fi
  names="$(api GET "${API}/files/list?directory=$(uri "${CSS_DIR}/plugins")" \
    | jq -r '.data[].attributes | select(.is_file | not) | .name' | grep -vE "$TEST_KEEP_RE" | sort || true)"
  if [[ -z "$names" ]]; then
    echo "Nincs mit félretenni: a CS2HUN-on kívül nincs más plugin."
    return 0
  fi
  for name in $names; do
    if exists "${CSS_DIR}/plugins/disabled" "$name"; then
      echo "::error::A plugins/disabled mappában már van ${name}: nem írom felül, nézd meg kézzel."
      exit 1
    fi
  done
  echo "Próbaüzem: csak a CS2HUN fut. Félrekerül (plugins/disabled): $(paste -sd, - <<<"$names" | sed 's/,/, /g')"
  summary "- Próbaüzem: csak a CS2HUN; félre: $(paste -sd, - <<<"$names" | sed 's/,/, /g')"
  if [[ "$DRY_RUN" == "true" ]]; then echo "DRY_RUN: semmi nem mozdul, nincs újraindítás."; return 0; fi
  # Előbb a jelölő (ha közben megszakadna, a „vissza” akkor is tudja, mit keressen).
  api POST "${API}/files/create-folder" -H "Content-Type: application/json" \
    -d "$(jq -cn --arg r "${CSS_DIR}/plugins" '{root: $r, name: "disabled"}')" > /dev/null 2>&1 || true
  printf '%s\n' "$names" > "$marker"
  write_text "$TEST_MARKER" "$marker"
  for name in $names; do
    rename_path "${CSS_DIR}/plugins" "$name" "disabled/${name}"
  done
  mark="$(test_mode_mark)"
  restart_and_verify
  test_mode_loaded "$mark"
}

test_mode_restore() {
  local names name mark missing=()
  if ! test_mode_active; then
    echo "Nincs próbaüzem (nincs jelölő): nincs mit visszatenni."
    return 0
  fi
  names="$(read_file "$TEST_MARKER" | tr -d '\r' | grep -E '^[A-Za-z0-9._-]+$' || true)"
  echo "Vissza a helyére: $(paste -sd, - <<<"$names" | sed 's/,/, /g')"
  summary "- Próbaüzem vége: vissza: $(paste -sd, - <<<"$names" | sed 's/,/, /g')"
  if [[ "$DRY_RUN" == "true" ]]; then echo "DRY_RUN: semmi nem mozdul, nincs újraindítás."; return 0; fi
  for name in $names; do
    if ! exists "${CSS_DIR}/plugins/disabled" "$name"; then
      missing+=("$name")
      continue
    fi
    if exists "${CSS_DIR}/plugins" "$name"; then
      echo "::warning::A(z) ${name} már a helyén van: a félretett példány a plugins/disabled mappában marad."
      continue
    fi
    rename_path "${CSS_DIR}/plugins" "disabled/${name}" "$name"
  done
  delete_files "${CSS_DIR}/plugins/disabled" "$(basename "$TEST_MARKER")"
  if (( ${#missing[@]} > 0 )); then
    echo "::warning::Nem volt a plugins/disabled mappában: ${missing[*]} (ezt az install-addons teszi fel újra)."
  fi
  mark="$(test_mode_mark)"
  restart_and_verify
  test_mode_loaded "$mark"
}

# A CounterStrikeSharp két naplót ír (log-all… és log-cssharp…), és a legutóbb írt nem mindig ugyanaz: a plugin-sorok a
# log-all…-ban vannak, ezért a jelölő és a kiolvasás is azt nézi (2026-12-21: a jelölő a log-cssharp…-ra esett, a
# kiolvasás a log-all…-ra, és az egész napi betöltések látszottak). Ha nincs log-all…, a legutóbbi napló.
newest_all_log() {
  api GET "${API}/files/list?directory=$(uri "$css_log_dir")" 2>/dev/null \
    | jq -r '[.data[].attributes | select(.is_file)] | sort_by(.modified_at) | ([.[] | select(.name | startswith("log-all"))] | last) // last | .name // empty' 2>/dev/null || true
}

test_mode_mark() {
  local name
  name="$(newest_all_log)"
  [[ -n "$name" ]] || { printf '\t0'; return 0; }
  printf '%s\t%s' "$name" "$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" 2>/dev/null | grep -c '' || true)"
}

# Melyik plugin töltődött be az újraindítás után: a log-all… napló „Finished loading plugin” sorai a jelölő
# (test_mode_mark, az újraindítás előtt) utánról; ha közben új nap (új fájl) kezdődött, az egész új fájl.
test_mode_loaded() {
  local mark="$1" name content loaded
  name="$(newest_all_log)"
  [[ -n "$name" ]] || return 0
  content="$(api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" 2>/dev/null || true)"
  if [[ "${mark%%$'\t'*}" == "$name" ]]; then content="$(printf '%s\n' "$content" | tail -n "+$((${mark#*$'\t'} + 1))")"; fi
  loaded="$(sed -nE 's/.*Finished loading plugin ([A-Za-z0-9._-]+).*/\1/p' <<<"$content" | sort -u | paste -sd, - | sed 's/,/, /g' || true)"
  echo "Az újraindítás után betöltött pluginok: ${loaded:-nem látszik a naplóban}"
  summary "- Betöltött pluginok: ${loaded:-?}"
}

test_mode() {
  case "${VALUE:-}" in
    csak-sajat) test_mode_own ;;
    vissza) test_mode_restore ;;
    *)
      echo "::error::A test-mode értéke: csak-sajat (csak a CS2HUN fut, a többi plugin félrekerül) vagy vissza."
      exit 1
      ;;
  esac
}

# --- Mentés (backup) ------------------------------------------------------------------------------------------------
# A tulajdonos kérése (2026-12-21): a szerver újraépítése előtt mentés, és leltár arról, mi van most a szerveren. Semmit
# nem töröl és nem ír felül, a szervert nem indítja újra. A mentés a szerveren marad, a BACKUP_DIR mappában: a repó
# nyilvános, ezért az adatbázis tartalma nem kerülhet a GitHub naplójába vagy letölthető fájlba.
#  1. A játékszerver MySQL-adatbázisa (skinválasztások, tiltások, némítások…) mysqldump-pal, tömörítve, feltöltve – a
#     naplóba csak a táblák neve és a soraik száma kerül.
#  2. Az addons és a cfg mappa és a gameinfo.gi a szerveren becsomagolva (a panel tömörítésével).
#  3. Ha a csomag enged panel-mentést, és van szabad helye, egy zárolt (véletlenül nem törölhető) panel-mentés, csak a
#     BACKUP_DIR mappáról (a CS2 játékfájljai a Steamről bármikor letölthetők). Régi panel-mentést nem töröl.
# A plugin- és beállításváltozat a repóban van: a futás commitja (GITHUB_SHA) a mentés mellé kerül (a .txt fájlba).
BACKUP_DIR="/cs2hun-mentes"
MYSQLDUMP="${MYSQLDUMP:-mysqldump}"
MYSQL_CLIENT="${MYSQL_CLIENT:-mysql}"
BACKUP_TIMEOUT_SECONDS="${BACKUP_TIMEOUT_SECONDS:-1200}"
BACKUP_PROBLEMS=()

# A játékszerver adatbázisának adatai (DB_*), létrehozás nélkül (az ensure_database létrehozná); 1, ha nincs.
read_database() {
  local list db
  list="$(api GET "${API}/databases?include=password" 2>/dev/null)" || return 1
  db="$(jq -c '[.data[] | select(.attributes.name | test("arena$"))][0] // empty' <<<"$list")"
  [[ -n "$db" ]] || return 1
  DB_HOST="$(jq -r '.attributes.host.address' <<<"$db")"
  DB_PORT="$(jq -r '.attributes.host.port // 3306' <<<"$db")"
  DB_NAME="$(jq -r '.attributes.name' <<<"$db")"
  DB_USER="$(jq -r '.attributes.username' <<<"$db")"
  DB_PASS="$(jq -r '.attributes.relationships.password.attributes.password // empty' <<<"$db")"
  mask_database
  [[ -n "$DB_HOST" && "$DB_HOST" != "null" && -n "$DB_PASS" ]]
}

backup_problem() {
  echo "::warning::$1"
  BACKUP_PROBLEMS+=("$1")
}

# A mysqldump/mysql beállítófájlja (a jelszó így nem látszik a folyamatlistában); a fájl csak a futás mappájában van.
backup_mysql_cnf() {
  local pass="${DB_PASS//\\/\\\\}"
  pass="${pass//\"/\\\"}"
  ( umask 077; printf '[client]\nhost=%s\nport=%s\nuser=%s\npassword="%s"\n' "$DB_HOST" "$DB_PORT" "$DB_USER" "$pass" > "$1" )
}

backup_database() {
  local stamp="$1" cnf dump name last tables count query counts extra=()
  if ! read_database; then
    echo "Adatbázis: a játékszervernek nincs adatbázisa a panelen – kimarad."
    summary "- Adatbázis: nincs"
    return 0
  fi
  echo "Adatbázis: megvan, az adatai olvashatók"
  if ! command -v "$MYSQLDUMP" > /dev/null; then
    backup_problem "Az adatbázis mentése kimaradt: nincs mysqldump a gépen."
    return 0
  fi
  cnf="${WORK}/mentes.cnf"
  backup_mysql_cnf "$cnf"
  # A MySQL 8-as mysqldump MariaDB-szervernél a hiányzó oszlopstatisztikán elakadna.
  if "$MYSQLDUMP" --help 2>/dev/null | grep -q -- '--column-statistics'; then extra+=(--column-statistics=0); fi
  name="${stamp}-adatbazis.sql.gz"
  dump="${WORK}/${name}"
  if ! timeout 600 "$MYSQLDUMP" --defaults-extra-file="$cnf" --single-transaction --quick --no-tablespaces --skip-lock-tables \
      "${extra[@]}" "$DB_NAME" 2> "${WORK}/mysqldump.err" | gzip -9 > "$dump"; then
    rm -f "$cnf" "$dump"
    backup_problem "Az adatbázis mentése nem sikerült: $(head -n 3 "${WORK}/mysqldump.err" | tr '\n' ' ' | cut -c1-300)"
    return 0
  fi
  # Ép-e: a tömörítés hibátlan, és a mysqldump végig ért (az utolsó sora „-- Dump completed …”).
  last="$(gzip -dc "$dump" | tail -n 1)"
  if ! gzip -t "$dump" || [[ "$last" != *"Dump completed"* ]]; then
    rm -f "$cnf" "$dump"
    backup_problem "Az adatbázis mentése hiányos (a mysqldump nem ért a végére)."
    return 0
  fi
  tables="$(gzip -dc "$dump" | sed -nE 's/^CREATE TABLE `([^`]+)`.*/\1/p' | sort)"
  count="$(grep -c . <<<"$tables" || true)"
  echo "Adatbázis-mentés: ${name} ($(du -h "$dump" | cut -f1)), ${count} tábla"
  # A táblák sorainak száma (pontos COUNT(*)), hogy a leltárban látsszon, mi mennyi; tartalom nem kerül a naplóba.
  if [[ -n "$tables" ]] && command -v "$MYSQL_CLIENT" > /dev/null; then
    query="$(sed -E "s/.*/SELECT '&', COUNT(*) FROM \`&\`/" <<<"$tables" | awk 'NR > 1 { printf " UNION ALL " } { printf "%s", $0 }')"
    if counts="$(timeout 120 "$MYSQL_CLIENT" --defaults-extra-file="$cnf" -N -B -e "$query" "$DB_NAME" 2>/dev/null)"; then
      awk -F'\t' '{ printf "  - %s: %s sor\n", $1, $2 }' <<<"$counts"
    else
      sed 's/^/  - /' <<<"$tables"
    fi
  else
    sed 's/^/  - /' <<<"$tables"
  fi
  rm -f "$cnf"
  summary "- Adatbázis-mentés: \`${BACKUP_DIR}/${name}\` (${count} tábla)"
  if [[ "$DRY_RUN" == "true" ]]; then echo "Próbafutás: a(z) ${name} nem kerül fel a szerverre."; rm -f "$dump"; return 0; fi
  if ! upload_file "$dump" "$BACKUP_DIR"; then
    backup_problem "Az adatbázis-mentés feltöltése nem sikerült."
  fi
  rm -f "$dump"
}

backup_files() {
  local stamp="$1" body name target
  target="${stamp}-addons-cfg.tar.gz"
  echo "Becsomagolás a szerveren: addons, cfg, gameinfo.gi → ${BACKUP_DIR}/${target}"
  [[ "$DRY_RUN" == "true" ]] && return 0
  if ! body="$(API_MAX_TIME=1800 api POST "${API}/files/compress" -H "Content-Type: application/json" \
      -d "$(jq -cn --arg r "$CSGO_DIR" '{root: $r, files: ["addons", "cfg", "gameinfo.gi"]}')")"; then
    backup_problem "Az addons/cfg becsomagolása nem sikerült."
    return 0
  fi
  name="$(jq -r '.attributes.name // empty' <<<"$body" 2>/dev/null || true)"
  if [[ -z "$name" ]]; then
    backup_problem "A becsomagolt fájl neve nem olvasható ki a panel válaszából (a ${CSGO_DIR} mappában maradt)."
    return 0
  fi
  if ! rename_path "/" "${CSGO_DIR#/}/${name}" "${BACKUP_DIR#/}/${target}"; then
    backup_problem "A becsomagolt fájl (${name}) nem került át a ${BACKUP_DIR} mappába (a ${CSGO_DIR} mappában maradt)."
    return 0
  fi
  summary "- Beállítások: \`${BACKUP_DIR}/${target}\`"
}

# A mentés mellé egy rövid leírás: mikor, melyik repóváltozatból (a pluginok és beállítások forrása), mi van benne.
backup_note() {
  local stamp="$1" file="${BACKUP_DIR}/${1}-leiras.txt" note="${WORK}/leiras.txt"
  [[ "$DRY_RUN" == "true" ]] && return 0
  printf '%s\n' "CS2HUN mentés: ${stamp} (UTC)" \
    "A repó változata (audit): ${GITHUB_SHA:-ismeretlen}" \
    "A telepített Metamod és CounterStrikeSharp: $(installed_plugins)" \
    "${stamp}-adatbazis.sql.gz: a játékszerver MySQL-adatbázisa (mysqldump)" \
    "${stamp}-addons-cfg.tar.gz: az addons és a cfg mappa és a gameinfo.gi (a game/csgo mappából)" \
    "Visszaállítás: docs/ujraepites.md" > "$note"
  write_text "$file" "$note" || backup_problem "A leírás (${file}) nem íródott ki."
}

backup_panel() {
  local stamp="$1" info limit list count ignored body uuid deadline backup finished
  info="$(api GET "${API}" 2>/dev/null || echo '{}')"
  limit="$(jq -r '.attributes.feature_limits.backups // 0' <<<"$info" 2>/dev/null || echo 0)"
  list="$(api GET "${API}/backups" 2>/dev/null || echo '{"data":[]}')"
  count="$(jq '.data | length' <<<"$list" 2>/dev/null || echo 0)"
  echo "Panel-mentések: ${count} (a csomag legfeljebb ${limit}-et enged)"
  jq -r '.data[].attributes | "  - \(.name): \((.bytes // 0) / 1048576 | floor) MB, \(.created_at // "?")\(if .is_locked then ", zárolt" else "" end)\(if .is_successful == false then ", SIKERTELEN" else "" end)"' \
    <<<"$list" 2>/dev/null || true
  if (( limit == 0 )); then
    echo "A csomag nem enged panel-mentést: a mentés a szerver ${BACKUP_DIR} mappájában van."
    summary "- Panel-mentés: a csomag nem enged"
    return 0
  fi
  if (( count >= limit )); then
    backup_problem "Nincs szabad hely panel-mentésnek (${count}/${limit}); régit nem törlök – a mentés a ${BACKUP_DIR} mappában van."
    return 0
  fi
  # Csak a mentés mappája: minden más gyökérbeli elem kimarad (a CS2 játékfájljai több tíz GB-ot tennének ki).
  ignored="$(api GET "${API}/files/list?directory=$(uri "/")" 2>/dev/null \
    | jq -r --arg keep "${BACKUP_DIR#/}" '.data[].attributes.name | select(. != $keep) | "/" + .' 2>/dev/null || true)"
  echo "Panel-mentés: cs2hun-${stamp} (csak a ${BACKUP_DIR} mappa, zárolva)"
  [[ "$DRY_RUN" == "true" ]] && return 0
  if ! body="$(api POST "${API}/backups" -H "Content-Type: application/json" \
      -d "$(jq -cn --arg n "cs2hun-${stamp}" --arg i "$ignored" '{name: $n, ignored: $i, is_locked: true}')")"; then
    backup_problem "A panel-mentés nem indult el."
    return 0
  fi
  uuid="$(jq -r '.attributes.uuid // empty' <<<"$body")"
  deadline=$((SECONDS + BACKUP_TIMEOUT_SECONDS))
  while (( SECONDS < deadline )); do
    backup="$(api GET "${API}/backups/${uuid}" 2>/dev/null || echo '{}')"
    finished="$(jq -r '.attributes.completed_at // empty' <<<"$backup" 2>/dev/null || true)"
    if [[ -n "$finished" ]]; then
      if [[ "$(jq -r '.attributes.is_successful' <<<"$backup")" == "true" ]]; then
        echo "Panel-mentés kész: $(jq -r '(.attributes.bytes // 0) / 1048576 | floor' <<<"$backup") MB"
        summary "- Panel-mentés: \`cs2hun-${stamp}\` (zárolt)"
      else
        backup_problem "A panel-mentés nem sikerült (a panel szerint)."
      fi
      return 0
    fi
    sleep "$POLL_SECONDS"
  done
  backup_problem "A panel-mentés ${BACKUP_TIMEOUT_SECONDS} mp alatt nem készült el (a panelen még befejeződhet)."
}

# Leltár: ami most a szerveren van (pluginok, könyvtárak, Metamod-bővítmények, plugin-beállítások).
backup_inventory() {
  echo "=== Leltár (a szerveren most) ==="
  echo "Metamod és CounterStrikeSharp: $(installed_plugins)"
  echo "--- Metamod-bővítmények (addons/metamod)"
  list_dir "${CSGO_DIR}/addons/metamod"
  echo "--- CounterStrikeSharp-pluginok (plugins)"
  list_dir "${CSS_DIR}/plugins"
  echo "--- Kikapcsolt pluginok (plugins/disabled)"
  list_dir "${CSS_DIR}/plugins/disabled"
  echo "--- Megosztott könyvtárak (shared)"
  list_dir "${CSS_DIR}/shared"
  echo "--- Plugin-beállítások (configs/plugins)"
  list_dir "${CSS_DIR}/configs/plugins"
  echo "--- A cfg mappa saját fájljai"
  list_dir "${CSGO_DIR}/cfg" | grep -viE '^  - (gamemode_|game_mode|default|config_default|cs2_|valve)' || true
}

backup() {
  local stamp label
  # A név a VALUE-ból, ékezet nélkül, kisbetűvel, a többi jel helyén kötőjel (a sed bájtsorként cserél, nyelvi beállítástól függetlenül).
  label="$(printf '%s' "${VALUE:-mentes}" \
    | sed -e 's/á/a/g; s/Á/a/g; s/é/e/g; s/É/e/g; s/í/i/g; s/Í/i/g; s/ó/o/g; s/Ó/o/g; s/ö/o/g; s/Ö/o/g; s/ő/o/g; s/Ő/o/g' \
          -e 's/ú/u/g; s/Ú/u/g; s/ü/u/g; s/Ü/u/g; s/ű/u/g; s/Ű/u/g' \
    | tr 'A-Z' 'a-z' | tr -c 'a-z0-9-' '-' | sed -E 's/-+/-/g; s/^-|-$//g' | cut -c1-40)"
  stamp="$(date -u +%Y%m%d-%H%M%S)-${label:-mentes}"
  echo "Mentés: ${stamp} → a szerver ${BACKUP_DIR} mappája"
  summary "### Mentés: \`${stamp}\`"
  show_disk
  [[ "$DRY_RUN" == "true" ]] || api POST "${API}/files/create-folder" -H "Content-Type: application/json" \
    -d "$(jq -cn --arg n "${BACKUP_DIR#/}" '{root: "/", name: $n}')" > /dev/null 2>&1 || true
  backup_database "$stamp"
  backup_files "$stamp"
  backup_note "$stamp"
  backup_panel "$stamp"
  echo "--- A mentés mappája (${BACKUP_DIR})"
  list_dir "$BACKUP_DIR"
  backup_inventory
  if (( ${#BACKUP_PROBLEMS[@]} > 0 )); then
    echo "::error::A mentés nem teljes: $(IFS='; '; echo "${BACKUP_PROBLEMS[*]}")"
    exit 1
  fi
  echo "A mentés kész."
}

# --- Futtatás -------------------------------------------------------------------------------------------------------
check_access
case "$ACTION" in
  status)
    status
    ;;
  show-config)
    show_config
    ;;
  console)
    # Ütemezve (UPDATE_CHECK=true) előbb a CS2-frissítés ellenőrzése.
    if [[ "${UPDATE_CHECK:-false}" == "true" ]]; then update_check; fi
    console_report
    ;;
  update)
    update_check
    ;;
  watch)
    watch_console
    ;;
  configure-arena)
    configure_arena
    ;;
  install-addons)
    install_addons
    ;;
  install-plugins)
    install_plugins
    restart_and_verify
    clear_repair_marker
    status
    ;;
  patch-gameinfo)
    patch_gameinfo
    restart_and_verify
    ;;
  install-arena)
    install_arena
    status
    ;;
  set-collection)
    set_collection
    ;;
  try-map)
    try_map
    ;;
  load-test)
    load_test
    ;;
  shadow-test)
    shadow_test
    ;;
  set-slots)
    set_slots
    ;;
  backup)
    backup
    ;;
  test-mode)
    test_mode
    ;;
  *)
    echo "::error::Ismeretlen művelet: ${ACTION}"
    exit 1
    ;;
esac
