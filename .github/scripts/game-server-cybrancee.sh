#!/usr/bin/env bash
# A közösségi 1v1 CS2 játékszerver (Cybrancee, külön szerver a bottól) karbantartása a panel API-n át, kézzel indított
# GitHub-munkafolyamatból (.github/workflows/game-server-cybrancee.yml). A bot szerveréhez nem nyúl.
#
# Műveletek (ACTION):
#   status           - csak lekérdezés: fut-e a szerver, fent van-e a Metamod és a CounterStrikeSharp, be van-e írva a
#                      gameinfo.gi sor, és a CounterStrikeSharp legutóbbi naplósorai.
#   install-plugins  - a Metamod:Source 2.0 (Linux) és a CounterStrikeSharp (with-runtime, Linux) legfrissebb kiadásának
#                      telepítése a game/csgo mappába, a gameinfo.gi sor beírása, újraindítás és ellenőrzés. Többször is
#                      futtatható: a meglévő fájlokat frissíti, a gameinfo.gi sort csak egyszer írja be.
#   patch-gameinfo   - csak a gameinfo.gi sor visszaírása és újraindítás (ha egy CS2-frissítés felülírta).
#
# Bemenet (környezeti változók): PANEL_URL, SERVER_ID, PANEL_API_KEY (GitHub secret), ACTION, DRY_RUN.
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
POLL_SECONDS="${POLL_SECONDS:-10}"
VERIFY_TIMEOUT_SECONDS="${VERIFY_TIMEOUT_SECONDS:-180}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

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

state() { api GET "${API}/resources" | jq -r '.attributes.current_state // "unknown"'; }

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
download_metamod() {
  local name
  name="$(curl -fsSL --retry 3 --max-time 30 "${MMS_DROP}/mmsource-latest-linux" | tr -d '\r\n')"
  [[ "$name" =~ ^mmsource-2\.[0-9.]+-git[0-9]+-linux\.tar\.gz$ ]] || { echo "::error::Váratlan Metamod-fájlnév: '${name}'"; exit 1; }
  curl -fsSL --retry 3 --max-time 300 -o "${WORK}/${name}" "${MMS_DROP}/${name}"
  echo "$name"
}

download_css() {
  local release name url
  release="$(curl -fsSL --retry 3 --max-time 30 -H "Authorization: Bearer ${GITHUB_TOKEN:-}" \
    "${GITHUB_API}/repos/${CSS_REPO}/releases/latest")"
  name="$(jq -r '[.assets[] | select(.name | test("^counterstrikesharp-with-runtime-linux-[0-9.]+\\.zip$"))][0].name // empty' <<<"$release")"
  url="$(jq -r --arg n "$name" '.assets[] | select(.name == $n) | .browser_download_url' <<<"$release")"
  [[ -n "$name" && -n "$url" ]] || { echo "::error::Nem található a CounterStrikeSharp with-runtime Linux csomagja a legfrissebb kiadásban."; exit 1; }
  curl -fsSL --retry 3 --max-time 600 -o "${WORK}/${name}" "$url"
  echo "$name|$url"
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
  api GET "${API}/files/contents?file=$(uri "${css_log_dir}/${name}")" | tail -n 25 | sed 's/^/  | /'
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

status() {
  local mm css gi
  mm="nincs"; css="nincs"; gi="nincs beírva"
  exists "${CSGO_DIR}/addons" metamod && mm="fent van"
  exists "${CSGO_DIR}/addons" counterstrikesharp && css="fent van"
  gameinfo_patched && gi="beírva"
  echo "Metamod: ${mm} · CounterStrikeSharp: ${css} · gameinfo.gi sor: ${gi}"
  summary "- Metamod: ${mm} · CounterStrikeSharp: ${css} · gameinfo.gi: ${gi}"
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
  if [[ "$(state)" == "offline" ]]; then power start; else power restart; fi
  wait_state running 300 || true
  verify_plugins "$since"
}

# --- Futtatás -------------------------------------------------------------------------------------------------------
check_access
case "$ACTION" in
  status)
    status
    ;;
  install-plugins)
    mm_name="$(download_metamod)"
    css_info="$(download_css)"
    css_name="${css_info%%|*}"
    css_url="${css_info#*|}"
    summary "- Metamod: \`${mm_name}\`"
    summary "- CounterStrikeSharp: \`${css_name}\`"
    if [[ "$DRY_RUN" != "true" && "$(state)" != "offline" ]]; then
      power stop
      wait_state offline 120 || true
    fi
    install_archive "${WORK}/${mm_name}" "${MMS_DROP}/${mm_name}"
    install_archive "${WORK}/${css_name}" "$css_url"
    patch_gameinfo
    restart_and_verify
    status
    ;;
  patch-gameinfo)
    patch_gameinfo
    restart_and_verify
    ;;
  *)
    echo "::error::Ismeretlen művelet: ${ACTION}"
    exit 1
    ;;
esac
