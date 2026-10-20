#!/usr/bin/env bash
# A Cybrancee (Pterodactyl) szerveren lévő `.env` biztonságos, kulcsonkénti kezelése a panel API-n át.
# A fájl feldolgozását (listázás, szerkesztés, ellenőrzés) az env_config.py végzi; ez a szkript a hálózati részt, a mentést,
# a visszaállítást és az újraindítást intézi.
#
# Három művelet (ACTION):
#   list   - kilistázza a beállításokat; a titkos és nem szokványos értékeket SOHA nem írja ki, csak azt, hogy elrejtve, és a hosszát.
#   set    - egyetlen beállítás (KEY=VALUE) átírása vagy hozzáadása, a többi sorhoz nem nyúl.
#   unset  - egy vagy több beállítás törlése (KEY-ben vesszővel elválasztva; egy mentés, egy írás, mind vagy egyik sem).
#
# Biztonsági elvek:
#   * Csak a .env.example-ben felsorolt, nem titkos, nem védett kulcs módosítható, biztonságos alakú értékre (a részletek: env_config.py).
#     A titkos beállításokat a tulajdonos a panelen maga állítja: a futási napló és a beszélgetés is eltárolódik, titok nem kerülhet beléjük.
#   * Módosítás előtt mentés (`.env.bak-...`, az utolsó 5-öt tartja meg; a mentés visszaolvasva ellenőrzött), a mentés után, az írás előtt
#     újra beolvassa a fájlt (ha közben megváltozott, megáll), írás után visszaolvassa és ellenőrzi. Az írás ellenőrzéséig (írás,
#     visszaolvasás) bármilyen hibánál vagy megszakításnál visszaállítja az eredetit, és a visszaállítás sikerét is ellenőrzi; ha az
#     sem sikerül, hangosan jelzi, melyik mentésből kell kézzel helyreállítani. Ha az újraindítás sikertelen, az .env a módosított
#     értéken marad (az eredeti a mentésben van).
#   * A bemenetek (KEY, VALUE) csak környezeti változón át jutnak a szkriptbe, soha nem a parancssorba.
#
# Bemenet (környezeti változók):
#   PANEL_URL, SERVER_ID, PANEL_API_KEY - a panel címe, a szerver azonosítója, a kliens API-kulcs
#   ACTION=list|set|unset, KEY, VALUE, RESTART=true (írás után a bot újraindítása és ellenőrzése)
#   DRY_RUN=true                         - csak kiírja, mit tenne, nem ír (olvasni továbbra is olvas)
set -euo pipefail
set +x
umask 077
# A visszaállítás üzenetei megszakításkor (a futó curl átirányításán át) se vesszenek el.
exec 3>&1 4>&2

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY="${SCRIPT_DIR}/env_config.py"
export PYTHONUTF8=1 PYTHONIOENCODING=utf-8 PYTHONDONTWRITEBYTECODE=1
export ENV_EXAMPLE="${ENV_EXAMPLE:-${SCRIPT_DIR}/../../.env.example}"

: "${PANEL_URL:?PANEL_URL hianyzik}"
: "${SERVER_ID:?SERVER_ID hianyzik}"
ACTION="${ACTION:-list}"
export ACTION
export KEY="${KEY:-}"
export VALUE="${VALUE-}"
RESTART="${RESTART:-false}"
DRY_RUN="${DRY_RUN:-false}"
DRY_RUN="${DRY_RUN,,}"
if [[ "$DRY_RUN" != true && "$DRY_RUN" != false ]]; then
  echo "::error::A DRY_RUN értéke csak true vagy false lehet."
  exit 1
fi
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
export GITHUB_STEP_SUMMARY="$SUMMARY"

if [[ -z "${PANEL_API_KEY:-}" ]]; then
  echo "::error::A PANEL_API_KEY secret nincs beallitva."
  exit 1
fi

API="${PANEL_URL%/}/api/client/servers/${SERVER_ID}"
ENV_FILE_ENC="%2F.env"
BACKUPS_KEPT=5
BACKUP_NAME=""
# Ezek az indítási hibák azt jelentik, hogy a bot nem indult el rendesen (ugyanaz a lista, mint a deploy-cybrancee.sh-ban).
FATAL_ISSUES='["startup_step","deploy_integrity","discord_login_failed","discord_client_error","uncaught_exception","restart"]'
RESTORE_NEEDED=0

api() {
  # api METHOD URL [curl args...]
  local method="$1" url="$2"
  shift 2
  curl -fsS --retry 3 --retry-all-errors --retry-delay 2 --max-time 60 \
    -X "$method" \
    -H "Authorization: Bearer ${PANEL_API_KEY}" \
    -H "Accept: Application/vnd.pterodactyl.v1+json" \
    "$@" "$url"
}

fetch_raw() {
  # fetch_raw TARGET_FILE - a szerveren lévő .env letöltése (nem lép ki hibánál, a hívó dönt)
  api GET "${API}/files/contents?file=${ENV_FILE_ENC}" > "$1" 2> /dev/null
}

fetch_checked() {
  # fetch_checked TARGET_FILE - letöltés + a fájl épségének ellenőrzése (a hibaüzenetet az env_config.py írja ki)
  if ! fetch_raw "$1"; then
    echo "::error::Az .env nem olvasható a szerverről (a panel API hibát adott, vagy nincs ilyen fájl a szerver gyökerében)."
    return 1
  fi
  python3 "$PY" check "$1"
}

write_env() {
  # write_env SOURCE_FILE - az .env felülírása a megadott tartalommal
  api POST "${API}/files/write?file=${ENV_FILE_ENC}" -H "Content-Type: text/plain" --data-binary "@$1" > /dev/null 2>&1
}

restore_original() {
  RESTORE_NEEDED=0
  echo "::warning::Az .env visszaállítása az eredeti tartalomra..."
  if write_env "$orig" && fetch_raw "$restore_check" && cmp -s "$orig" "$restore_check"; then
    echo "::notice::Az eredeti .env visszaállítva és ellenőrizve."
    return 0
  fi
  echo "::error::A VISSZAÁLLÍTÁS SIKERTELEN, az .env sérült lehet! Kézi helyreállítás a Cybrancee panelen: a(z) ${BACKUP_NAME:-.env.bak-...} fájl tartalmát másold vissza .env néven."
  {
    echo "### ⚠️ Az .env visszaállítása sikertelen"
    echo "Másold vissza a panelen a(z) \`${BACKUP_NAME:-.env.bak-...}\` fájl tartalmát \`.env\` néven, és indítsd újra a botot."
  } >> "$SUMMARY"
  return 1
}

on_exit() {
  local status=$?
  trap - EXIT
  exec 1>&3 2>&4
  if (( RESTORE_NEEDED )); then
    restore_original || true
  fi
  rm -rf "$workdir"
  exit "$status"
}

backup_env() {
  # backup_env SOURCE - a mentés megírása és visszaolvasással ellenőrzése
  local stamp check="$workdir/backup.check"
  stamp="$(date -u +%Y%m%d-%H%M%S)"
  BACKUP_NAME=".env.bak-${stamp}"
  if ! api POST "${API}/files/write?file=%2F${BACKUP_NAME}" -H "Content-Type: text/plain" --data-binary "@$1" > /dev/null 2>&1 \
    || ! api GET "${API}/files/contents?file=%2F${BACKUP_NAME}" > "$check" 2> /dev/null || ! cmp -s "$1" "$check"; then
    echo "::error::A mentés az eredeti .env-ről nem sikerült vagy nem ellenőrizhető, ezért nem módosítok semmit."
    return 1
  fi
  echo "Mentés készült az eredeti .env-ről: ${BACKUP_NAME}"
}

prune_backups() {
  local names count payload
  if ! names="$(api GET "${API}/files/list?directory=%2F" 2> /dev/null | jq -r '.data[]?.attributes | select(.is_file == true) | .name | select((contains("\n") | not) and test("^\\.env\\.bak-[0-9]{8}-[0-9]{6}\\z"))' | sort)"; then
    echo "::warning::A régi .env mentések listázása nem sikerült, a takarítás kimaradt."
    return 0
  fi
  count="$(printf '%s\n' "$names" | grep -c . || true)"
  if (( count > BACKUPS_KEPT )); then
    payload="$(printf '%s\n' "$names" | grep . | head -n "$((count - BACKUPS_KEPT))" | jq -R . | jq -sc '{root: "/", files: .}')"
    if api POST "${API}/files/delete" -H "Content-Type: application/json" -d "$payload" > /dev/null 2>&1; then
      echo "Régi .env mentések törölve: $((count - BACKUPS_KEPT))"
    else
      echo "::warning::A régi .env mentések törlése nem sikerült."
    fi
  fi
}

read_runtime_state() {
  api GET "${API}/files/contents?file=%2Fdata%2Fruntime-state.json" 2> /dev/null || true
}

session_id() { jq -r '.diagnostics.currentSession.sessionId // empty' 2> /dev/null <<<"$1" || true; }

# Az újraindítás utáni ellenőrzés ugyanúgy, mint a telepítőben (deploy-cybrancee.sh, verify_startup): a panel állapotjelzője
# ennél a szervernél akkor is "starting", amikor a bot már rendben fut, ezért a bot saját állapotfájlját (data/runtime-state.json)
# figyeljük. Megvárjuk, hogy az új munkamenet (új azonosító) készen álljon és betöltse a parancsokat; a friss indítási hibákat
# kiírjuk, a végzeteseknél a futás piros lesz.
restart_bot() {
  local hint="${BACKUP_NAME:+ Ha a változás az ok, az eredeti .env a(z) ${BACKUP_NAME} fájlban van.}"
  local previous_session state current started ready commands problems fatal seen_state=false deadline
  previous_session="$(session_id "$(read_runtime_state)")"
  echo "Bot újraindítása..."
  if ! api POST "${API}/power" -H "Content-Type: application/json" -d '{"signal":"restart"}' > /dev/null 2>&1; then
    echo "::error::Az újraindítás nem sikerült. Indítsd újra a botot a panelen.${BACKUP_NAME:+ Az .env módosult, az eredeti a(z) ${BACKUP_NAME} fájlban van.}"
    return 1
  fi
  deadline=$((SECONDS + ${VERIFY_TIMEOUT_SECONDS:-240}))
  while (( SECONDS < deadline )); do
    sleep "${RESTART_WAIT_SECONDS:-10}"
    state="$(read_runtime_state)"
    [[ -n "$state" ]] && seen_state=true
    current="$(session_id "$state")"
    # Még a régi munkamenet állapota (az új folyamat még nem írt).
    [[ -n "$current" && "$current" != "$previous_session" ]] || continue
    started="$(jq -r '.diagnostics.currentSession.startedAt // ""' <<<"$state" 2> /dev/null)" || started=""
    # Indulási idő nélkül a korábbi munkamenetek hibáit sem tudnánk kiszűrni: megvárjuk a következő írást.
    [[ -n "$started" ]] || continue

    problems="$(jq -r --arg since "$started" '[.diagnostics.history.issues[]?
      | select(.level == "error" and .timestampIso >= $since) | "\(.category): \(.message)"] | .[]' <<<"$state" 2> /dev/null)" || problems=""
    fatal="$(jq -r --arg since "$started" --argjson fatal "$FATAL_ISSUES" '[.diagnostics.history.issues[]?
      | select(.level == "error" and .timestampIso >= $since and (.category as $c | $fatal | index($c)))] | length' <<<"$state" 2> /dev/null)" || fatal=0
    if [[ -n "$problems" ]]; then
      while IFS= read -r line; do echo "::warning::Indítás közbeni hiba: $line"; done <<<"$problems"
    fi
    if (( ${fatal:-0} > 0 )); then
      echo "::error::A bot nem indult el rendesen (lásd a fenti hibákat és a panel konzolját).${hint}"
      echo "- ❌ A bot nem indult el rendesen: $(head -n 1 <<<"$problems")" >> "$SUMMARY"
      return 1
    fi

    ready="$(jq -r '.client.ready // false' <<<"$state" 2> /dev/null)" || ready=false
    commands="$(jq -r '.client.commandCount // 0' <<<"$state" 2> /dev/null)" || commands=0
    [[ "$commands" =~ ^[0-9]+$ ]] || commands=0
    if [[ "$ready" == "true" ]] && (( commands > 0 )); then
      echo "A bot elindult: kész, ${commands} parancs betöltve."
      echo "- ✅ A bot elindult (${commands} parancs betöltve)." >> "$SUMMARY"
      return 0
    fi
  done
  if [[ "$seen_state" != "true" ]]; then
    echo "::error::A data/runtime-state.json nem olvasható (RUNTIME_STATE_WRITE_FILE=false?), így nem ellenőrizhető az indulás. Nézd meg a panel konzolját."
  fi
  echo "::error::A bot ${VERIFY_TIMEOUT_SECONDS:-240} másodperc alatt nem jelezte, hogy elindult. Nézd meg a panel konzolját.${hint}"
  echo "- ❌ A bot ${VERIFY_TIMEOUT_SECONDS:-240} mp alatt nem jelezte, hogy elindult." >> "$SUMMARY"
  return 1
}

workdir="$(mktemp -d)"
trap on_exit EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
orig="$workdir/env.orig"
fresh="$workdir/env.fresh"
updated="$workdir/env.new"
verify="$workdir/env.verify"
restore_check="$workdir/env.restore"
msgfile="$workdir/message.txt"

case "$ACTION" in
  list|set|unset) ;;
  *) echo "::error::Ismeretlen művelet: ${ACTION} (list / set / unset)."; exit 1 ;;
esac

fetch_checked "$orig" || exit 1

if [[ "$ACTION" == list ]]; then
  python3 "$PY" list "$orig"
  exit 0
fi

# Az env_config.py ellenőrzi a kulcsot és az értéket is, és előállítja az új tartalmat (kilépési kód: 0 = módosít, 10 = nincs teendő).
edit_status=0
python3 "$PY" edit "$orig" "$updated" "$msgfile" || edit_status=$?
if [[ "$edit_status" == 10 ]]; then
  cat "$msgfile"
  echo
  { cat "$msgfile"; echo; } >> "$SUMMARY"
  if [[ "$RESTART" == "true" && "$DRY_RUN" != "true" ]]; then
    restart_bot
  fi
  exit 0
fi
[[ "$edit_status" == 0 ]] || exit 1

msg="$(cat "$msgfile")"
echo "Módosítás: ${msg}"

if [[ "$DRY_RUN" == "true" ]]; then
  echo "DRY_RUN: nem írok, az .env változatlan marad."
  exit 0
fi

backup_env "$orig" || exit 1

# Ha az .env közben megváltozott (pl. a panelen szerkesztették), nem írom felül. (A mentés után, közvetlenül az írás előtt
# olvassuk újra: a pár másodperces ablakot a panel API nem teszi teljesen kizárhatóvá.)
if ! fetch_raw "$fresh" || ! cmp -s "$orig" "$fresh"; then
  echo "::error::Az .env közben megváltozott (vagy nem olvasható újra), ezért nem írok. Futtasd újra a műveletet."
  exit 1
fi

RESTORE_NEEDED=1
if ! write_env "$updated"; then
  echo "::error::Az .env írása nem sikerült, az eredeti visszaállítása következik."
  exit 1
fi

# Visszaolvasás és ellenőrzés: ha a szerveren lévő fájl nem az, amit írtunk, az eredetit visszaállítjuk (a kilépéskor).
if ! fetch_raw "$verify" || ! cmp -s "$updated" "$verify"; then
  echo "::error::Az írás utáni ellenőrzés sikertelen, az eredeti .env visszaállítása következik."
  exit 1
fi
RESTORE_NEEDED=0

{
  echo "### .env módosítva"
  echo "- ${msg}"
  echo "- Mentés az eredetiről: \`${BACKUP_NAME}\`"
} >> "$SUMMARY"
echo "Az .env módosítva és ellenőrizve."

prune_backups

if [[ "$RESTART" == "true" ]]; then
  restart_bot
else
  echo "A bot nem lett újraindítva: a változás a következő újraindításkor lép életbe."
  echo "- A bot nem lett újraindítva, a változás a következő újraindításkor lép életbe." >> "$SUMMARY"
fi
