#!/usr/bin/env bash
# A bot kódjának karbantartása a Cybrancee (Pterodactyl) szerveren, a panel API-n át. A szerver src/ mappája mindig
# pontosan a GitHub audit ágát tükrözze: ez az egyetlen út, amin kód a szerverre kerülhet.
#
# Két mód:
#   MODE=deploy (alap) - telepítés: a megváltozott src/ és package*.json fájlok feltöltése, a szerver src/ mappájának
#                        egyeztetése (eltérő vagy hiányzó fájl újra fel, idegen fájl le), telepítési jegyzék
#                        (deploy-manifest.json), újraindítás, végül ellenőrzés, hogy a bot tényleg elindult-e, és hogy a
#                        szerver csomagjai (node_modules) a package-lock.json szerintiek-e.
#   MODE=check         - csak az egyeztetés, újraindítás nélkül (az ütemezett ellenőrzés futtatja). Ha eltérést talált és
#                        kijavított, a futás piros lesz, hogy a tulajdonos értesítést kapjon: valaki a GitHubot megkerülve
#                        módosította a szerver fájljait.
#
# A data/ mappa és az .env sosem kerül felülírásra; a src/data/ régi állapotfájlokat sem törli.
#
# Bemenet (környezeti változók):
#   PANEL_URL, SERVER_ID, PANEL_API_KEY   - a panel címe, a szerver azonosítója, a kliens API-kulcs (GitHub secret)
#   BEFORE, AFTER                         - a korábbi és az új commit (push esemény)
#   FULL=true                             - minden src/ fájl feltöltése (újraszinkron)
#   DRY_RUN=true                          - csak kiírja, mit tenne, nem hív API-t
set -euo pipefail

: "${PANEL_URL:?PANEL_URL hiányzik}"
: "${SERVER_ID:?SERVER_ID hiányzik}"
: "${AFTER:=HEAD}"
MODE="${MODE:-deploy}"
FULL="${FULL:-false}"
DRY_RUN="${DRY_RUN:-false}"

if [[ "$DRY_RUN" != "true" && -z "${PANEL_API_KEY:-}" ]]; then
  echo "::error::A PANEL_API_KEY secret nincs beállítva (GitHub repo -> Settings -> Secrets and variables -> Actions)."
  exit 1
fi

API="${PANEL_URL%/}/api/client/servers/${SERVER_ID}"
WATCHED=(src package.json package-lock.json)
# Ezek az indítási hibák azt jelentik, hogy a bot nem indult el rendesen (a többi hiba csak figyelmeztetés).
FATAL_ISSUES='["startup_step","deploy_integrity","discord_login_failed","discord_client_error","uncaught_exception","restart"]'

summary() { echo "$*" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"; }

api() {
  # api METHOD URL [curl args...]
  local method="$1" url="$2"
  shift 2
  curl -fsS --retry 3 --retry-all-errors --retry-delay 2 --max-time 60 \
    -X "$method" \
    -H "Authorization: Bearer ${PANEL_API_KEY:-}" \
    -H "Accept: Application/vnd.pterodactyl.v1+json" \
    "$@" "$url"
}

uri() { jq -rn --arg p "$1" '$p|@uri'; }

upload() {
  local path="$1"
  echo "Feltöltés: $path"
  [[ "$DRY_RUN" == "true" ]] && return 0
  api POST "${API}/files/write?file=$(uri "/$path")" -H "Content-Type: text/plain" --data-binary "@${path}" > /dev/null
}

delete_remote() {
  (( $# == 0 )) && return 0
  echo "Törlés a szerverről: $*"
  [[ "$DRY_RUN" == "true" ]] && return 0
  local payload
  payload="$(printf '%s\n' "$@" | jq -R . | jq -sc '{root: "/", files: .}')"
  api POST "${API}/files/delete" -H "Content-Type: application/json" -d "$payload" > /dev/null
}

# A szerver egy mappájának fájljai (rekurzívan), soronként "útvonal<TAB>méret".
list_remote() {
  local dir="$1" json kind name size
  json="$(api GET "${API}/files/list?directory=$(uri "$dir")")"
  while IFS=$'\t' read -r kind name size; do
    [[ -z "$name" ]] && continue
    case "$kind" in
      d) list_remote "${dir%/}/${name}" ;;
      f) printf '%s\t%s\n' "${dir#/}/${name}" "$size" ;;
    esac
  done < <(jq -r '.data[].attributes | select((.is_symlink // false) | not)
    | [(if .is_file then "f" else "d" end), .name, (.size | tostring)] | @tsv' <<<"$json")
}

# A szerver src/ mappájának egyeztetése az AFTER committal: a hiányzó vagy eltérő méretű fájl újra felkerül, az idegen
# fájl (ami a GitHubon nincs) lekerül. A javított fájlok számát a RECONCILED változóba teszi.
RECONCILED=0
reconcile() {
  local path size
  local -A want=() have=()
  local -a to_upload=() to_delete=()
  while IFS=$'\t' read -r path size; do want["$path"]="$size"; done \
    < <(git ls-tree -r -l "$AFTER" -- src | awk -F'\t' '{ n = split($1, a, " "); print $2 "\t" a[n] }')
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY_RUN: a szerver src/ mappájának egyeztetése kimarad (${#want[@]} fájl a GitHubon)."
    return 0
  fi
  while IFS=$'\t' read -r path size; do have["$path"]="$size"; done < <(list_remote /src)

  for path in "${!want[@]}"; do
    [[ "${have[$path]:-}" == "${want[$path]}" ]] || to_upload+=("$path")
  done
  for path in "${!have[@]}"; do
    [[ -n "${want[$path]+x}" || "$path" == src/data/* ]] || to_delete+=("$path")
  done

  if (( ${#to_upload[@]} == 0 && ${#to_delete[@]} == 0 )); then
    echo "A szerver src/ mappája egyezik a GitHubbal (${#want[@]} fájl)."
    return 0
  fi

  echo "::warning::A szerver src/ mappája eltért a GitHubtól: ${#to_upload[@]} eltérő vagy hiányzó, ${#to_delete[@]} idegen fájl. Javítás..."
  summary "- ⚠️ A szerver fájljai eltértek a GitHubtól, javítva:"
  local sorted
  if (( ${#to_upload[@]} > 0 )); then
    mapfile -t sorted < <(printf '%s\n' "${to_upload[@]}" | sort)
    summary "  - újra feltöltve: ${sorted[*]}"
    for path in "${sorted[@]}"; do upload "$path"; done
  fi
  if (( ${#to_delete[@]} > 0 )); then
    mapfile -t sorted < <(printf '%s\n' "${to_delete[@]}" | sort)
    summary "  - törölve (a GitHubon nincs ilyen): ${sorted[*]}"
    delete_remote "${sorted[@]}"
  fi
  RECONCILED=$(( ${#to_upload[@]} + ${#to_delete[@]} ))
}

# A telepítési jegyzék: a commit és minden src/ fájl SHA-256 ujjlenyomata. A bot induláskor ehhez méri a fájljait
# (src/services/deployIntegrity.js).
write_manifest() {
  local manifest
  manifest="$(mktemp)"
  git ls-tree -r -z --name-only "$AFTER" -- src | xargs -0 sha256sum \
    | jq -Rn --arg commit "$(git rev-parse "$AFTER")" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      '{commit: $commit, deployedAt: $at,
        files: ([inputs | capture("^(?<h>[0-9a-f]{64}) [ *](?<p>.+)$") | {(.p): .h}] | add // {})}' > "$manifest"
  echo "Telepítési jegyzék: $(jq '.files | length' "$manifest") fájl, commit $(git rev-parse --short "$AFTER")."
  [[ "$DRY_RUN" == "true" ]] && return 0
  api POST "${API}/files/write?file=$(uri /deploy-manifest.json)" -H "Content-Type: text/plain" \
    --data-binary "@${manifest}" > /dev/null
}

# A szerveren telepített csomagok összevetése a package-lock.json-nal (csak olvas). A szerver node_modules mappáját nem ez a
# szkript frissíti, hanem a panel NPM INSTALL kapcsolója, ezért egy csomagfrissítés könnyen félbemarad: itt derül ki, ha a
# szerver még a régi csomagokkal fut. Csak jelez, a futás ettől nem lesz piros. A napló nyilvános, ezért csak a darabszámot
# írja ki, a verziókat nem.
check_packages() {
  local name wanted actual total=0 outdated=0 unreadable=0
  while IFS=$'\t' read -r name wanted; do
    total=$((total + 1))
    actual="$(api GET "${API}/files/contents?file=$(uri "/node_modules/${name}/package.json")" 2>/dev/null \
      | jq -r '.version // empty' 2>/dev/null || true)"
    if [[ -z "$actual" ]]; then unreadable=$((unreadable + 1)); elif [[ "$actual" != "$wanted" ]]; then outdated=$((outdated + 1)); fi
  done < <(git show "${AFTER}:package-lock.json" | jq -r '.packages as $all
    | ((.packages[""].dependencies // {} | keys) + ["undici", "ws"]) | unique[]
    | [., ($all["node_modules/" + .].version // empty)] | select(length == 2) | @tsv')

  if (( total == unreadable )); then
    echo "A szerver csomagjai nem ellenőrizhetők (a node_modules nem olvasható a panelen át)."
  elif (( outdated + unreadable > 0 )); then
    echo "::warning::A szerveren ${total} ellenőrzött csomagból $((outdated + unreadable)) nem a package-lock.json szerinti változat. Kapcsold be a panel Startup oldalán az NPM INSTALL-t, indítsd újra a botot, majd kapcsold vissza (docs/deploy-cybrancee.md)."
    summary "- ⚠️ A szerver csomagjai nem frissek ($((outdated + unreadable)) / ${total}): NPM INSTALL kell egy indításra."
  else
    echo "A szerver csomagjai frissek (${total} ellenőrizve)."
    summary "- ✅ A szerver csomagjai frissek (${total} ellenőrizve)."
  fi
}

# A bot futási állapota (data/runtime-state.json); üres, ha nem olvasható.
read_runtime_state() {
  api GET "${API}/files/contents?file=$(uri /data/runtime-state.json)" 2>/dev/null || true
}

session_id() { jq -r '.diagnostics.currentSession.sessionId // empty' 2>/dev/null <<<"$1" || true; }

# Az újraindítás utáni ellenőrzés: a bot a data/runtime-state.json-ba írja az állapotát. Megvárjuk, hogy az új munkamenet
# (új azonosító) készen álljon és betöltse a parancsokat; a friss indítási hibákat kiírjuk, a végzeteseknél a futás
# piros lesz.
verify_startup() {
  local previous_session="$1" timeout="${VERIFY_TIMEOUT_SECONDS:-240}"
  local deadline=$((SECONDS + timeout)) state current started ready commands problems fatal seen_state=false
  while (( SECONDS < deadline )); do
    sleep 10
    state="$(read_runtime_state)"
    [[ -n "$state" ]] && seen_state=true
    current="$(session_id "$state")"
    # Még a régi munkamenet állapota (az új folyamat még nem írt).
    [[ -n "$current" && "$current" != "$previous_session" ]] || continue
    started="$(jq -r '.diagnostics.currentSession.startedAt // ""' <<<"$state")"
    # Indulási idő nélkül a korábbi munkamenetek hibáit sem tudnánk kiszűrni: megvárjuk a következő írást.
    [[ -n "$started" ]] || continue

    problems="$(jq -r --arg since "$started" '[.diagnostics.history.issues[]?
      | select(.level == "error" and .timestampIso >= $since) | "\(.category): \(.message)"] | .[]' <<<"$state")"
    fatal="$(jq -r --arg since "$started" --argjson fatal "$FATAL_ISSUES" '[.diagnostics.history.issues[]?
      | select(.level == "error" and .timestampIso >= $since and (.category as $c | $fatal | index($c)))] | length' <<<"$state")"
    if [[ -n "$problems" ]]; then
      while IFS= read -r line; do echo "::warning::Indítás közbeni hiba: $line"; done <<<"$problems"
    fi
    if (( ${fatal:-0} > 0 )); then
      echo "::error::A bot nem indult el rendesen (lásd a fenti hibákat és a panel konzolját)."
      summary "- ❌ A bot nem indult el rendesen: $(head -n 1 <<<"$problems")"
      return 1
    fi

    ready="$(jq -r '.client.ready // false' <<<"$state")"
    commands="$(jq -r '.client.commandCount // 0' <<<"$state")"
    if [[ "$ready" == "true" ]] && (( ${commands:-0} > 0 )); then
      echo "A bot elindult: kész, ${commands} parancs betöltve."
      summary "- ✅ A bot elindult (${commands} parancs betöltve)."
      return 0
    fi
  done
  if [[ "$seen_state" != "true" ]]; then
    echo "::error::A data/runtime-state.json nem olvasható (RUNTIME_STATE_WRITE_FILE=false?), így nem ellenőrizhető az indulás. Nézd meg a panel konzolját."
  fi
  echo "::error::A bot ${timeout} másodperc alatt nem jelezte, hogy elindult. Nézd meg a panel konzolját."
  summary "- ❌ A bot ${timeout} mp alatt nem jelezte, hogy elindult."
  return 1
}

# A parancshasználat összesítője (a tulajdonos kérése, 2026-11-18: látsszon, mit használnak és mit nem). A bot az indulás
# után kb. fél perccel írja a runtime-state.json-ba (extra.commandUsage), utána óránként frissíti. Csak tájékoztat: ha
# nem készül el időben, a futás ettől nem lesz piros.
print_command_usage() {
  local deadline=$((SECONDS + ${USAGE_WAIT_SECONDS:-120})) state usage
  while (( SECONDS < deadline )); do
    state="$(read_runtime_state)"
    usage="$(jq -c '.extra.commandUsage // empty' 2>/dev/null <<<"$state" || true)"
    if [[ -n "$usage" ]]; then
      echo "=== Parancshasználat: utolsó 30 nap (hívás / különböző tag), zárójelben a napló kezdete óta ==="
      # A megszűnt parancsok (active: false) régi hívásai külön sorban, hogy ne tűnjenek élő parancsnak.
      jq -r '"A napló kezdete: \(.firstAt // "–"), összesen \(.total) hívás, \(.users) különböző tag.",
        (.commands[] | select(.active != false) | "  /\(.name): \(.uses30) / \(.users30) (\(.uses))"),
        ([.commands[] | select(.active == false and .uses30 > 0) | "/\(.name) \(.uses30)"]
          | if length > 0 then "Megszűnt parancsok (régi hívások, 30 nap): \(join(", "))" else empty end)' <<<"$usage" || true
      {
        echo ""
        echo "### Parancshasználat (utolsó 30 nap)"
        echo ""
        echo "| Parancs | Hívás (30 nap) | Tag (30 nap) | Összesen |"
        echo "| --- | ---: | ---: | ---: |"
        jq -r '.commands[] | select(.active != false) | "| /\(.name) | \(.uses30) | \(.users30) | \(.uses) |"' <<<"$usage" || true
      } >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
      return 0
    fi
    sleep 15
  done
  echo "A parancshasználat összesítője még nem készült el (a bot az indulás után kb. fél perccel írja)."
}

# Ha az egyeztetés eltérést talált, a futás végül piros lesz (a GitHub e-mailt küld róla): a javítás megtörtént, de
# valaki vagy valami a GitHubot megkerülve módosította a szerver fájljait, és erről a tulajdonosnak tudnia kell.
report_drift() {
  echo "::error::A szerver fájljai eltértek a GitHubtól (${RECONCILED} fájl), kijavítva. Valaki vagy valami a GitHubot megkerülve módosította a szervert (a fájlok listája az összefoglalóban)."
  exit 1
}

# --- Ütemezett ellenőrzés -----------------------------------------------------
if [[ "$MODE" == "check" ]]; then
  summary "### A szerver fájljainak ellenőrzése"
  reconcile
  if (( RECONCILED > 0 )); then
    write_manifest
    summary "- A javított fájlok a következő újraindításkor lépnek életbe."
    report_drift
  fi
  summary "- ✅ A szerver src/ mappája egyezik a GitHubbal."
  check_packages || true
  exit 0
fi

# --- Mi változott? ------------------------------------------------------------
changes="$(mktemp)"
if [[ "$FULL" == "true" || -z "${BEFORE:-}" || "${BEFORE}" =~ ^0+$ ]] || ! git cat-file -e "${BEFORE}^{commit}" 2>/dev/null; then
  echo "Teljes szinkron: minden src/ fájl feltöltése."
  git ls-tree -r --name-only "$AFTER" -- "${WATCHED[@]}" | sed 's/^/A\t/' > "$changes"
else
  git diff --name-status --no-renames "$BEFORE" "$AFTER" -- "${WATCHED[@]}" > "$changes"
fi

summary "### Cybrancee telepítés"

if [[ ! -s "$changes" ]]; then
  echo "Nincs feltöltendő változás (src/ vagy package*.json), a bot nem indul újra."
  # A szerver fájljait ilyenkor is egyeztetjük (újraindítás nélkül).
  reconcile
  summary "- Nem volt feltöltendő változás, a bot nem indult újra."
  if (( RECONCILED > 0 )); then
    write_manifest
    report_drift
  fi
  exit 0
fi

echo "Változások:"
cat "$changes"

uploaded=0
deleted_files=()

while IFS=$'\t' read -r status path; do
  [[ -z "$path" ]] && continue
  if [[ "$status" == D* ]]; then
    deleted_files+=("$path")
    continue
  fi
  upload "$path"
  uploaded=$((uploaded + 1))
done < "$changes"

delete_remote "${deleted_files[@]}"
reconcile
write_manifest

summary "- Feltöltött fájlok: **${uploaded}**"
summary "- Törölt fájlok: **${#deleted_files[@]}**"

# --- Újraindítás és ellenőrzés --------------------------------------------------
if [[ "$DRY_RUN" == "true" ]]; then
  echo "DRY_RUN: ${uploaded} fájl feltöltése, majd újraindítás és ellenőrzés."
  exit 0
fi

previous_session="$(session_id "$(read_runtime_state)")"
echo "Bot újraindítása..."
api POST "${API}/power" -H "Content-Type: application/json" -d '{"signal":"restart"}' > /dev/null
# Ha a bot egy hiányzó csomag miatt nem indul el, a csomagok ellenőrzése ezt is megmutatja.
started=true
verify_startup "$previous_session" || started=false
check_packages || true
[[ "$started" == "true" ]] || exit 1
print_command_usage || true
if (( RECONCILED > 0 )); then
  report_drift
fi
