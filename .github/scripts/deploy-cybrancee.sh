#!/usr/bin/env bash
# A megvaltozott forrasfajlokat feltolti a Cybrancee (Pterodactyl) szerverre a panel API-n at,
# majd ujrainditja a botot. Csak a src/ mappat es a package.json / package-lock.json fajlokat
# erinti: a data/ mappa (kredit-allapot, mentesek) es az .env sosem kerul felulirasra.
#
# Bemenet (kornyezeti valtozok):
#   PANEL_URL, SERVER_ID, PANEL_API_KEY   - a panel cime, a szerver azonositoja, a kliens API-kulcs
#   BEFORE, AFTER                         - a korabbi es az uj commit (push esemeny)
#   FULL=true                             - minden src/ fajl feltoltese (elso telepites / ujraszinkron)
#   DRY_RUN=true                          - csak kiirja, mit tenne, nem hiv API-t
set -euo pipefail

: "${PANEL_URL:?PANEL_URL hianyzik}"
: "${SERVER_ID:?SERVER_ID hianyzik}"
: "${AFTER:=HEAD}"
FULL="${FULL:-false}"
DRY_RUN="${DRY_RUN:-false}"

if [[ "$DRY_RUN" != "true" && -z "${PANEL_API_KEY:-}" ]]; then
  echo "::error::A PANEL_API_KEY secret nincs beallitva (GitHub repo -> Settings -> Secrets and variables -> Actions)."
  exit 1
fi

API="${PANEL_URL%/}/api/client/servers/${SERVER_ID}"
WATCHED=(src package.json package-lock.json)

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

# --- Mi valtozott? ----------------------------------------------------------
changes="$(mktemp)"
if [[ "$FULL" == "true" || -z "${BEFORE:-}" || "${BEFORE}" =~ ^0+$ ]] || ! git cat-file -e "${BEFORE}^{commit}" 2>/dev/null; then
  echo "Teljes szinkron: minden src/ fajl feltoltese."
  git ls-tree -r --name-only "$AFTER" -- "${WATCHED[@]}" | sed 's/^/A\t/' > "$changes"
else
  git diff --name-status --no-renames "$BEFORE" "$AFTER" -- "${WATCHED[@]}" > "$changes"
fi

if [[ ! -s "$changes" ]]; then
  echo "Nincs feltoltendo valtozas (src/ vagy package*.json), a bot nem indul ujra."
  exit 0
fi

echo "Valtozasok:"
cat "$changes"

uploaded=0
deleted_files=()
package_changed=false

while IFS=$'\t' read -r status path; do
  [[ -z "$path" ]] && continue
  [[ "$path" == package.json || "$path" == package-lock.json ]] && package_changed=true

  if [[ "$status" == D* ]]; then
    deleted_files+=("$path")
    continue
  fi

  echo "Feltoltes: $path"
  if [[ "$DRY_RUN" != "true" ]]; then
    encoded="$(jq -rn --arg p "/$path" '$p|@uri')"
    api POST "${API}/files/write?file=${encoded}" \
      -H "Content-Type: text/plain" --data-binary "@${path}" > /dev/null
  fi
  uploaded=$((uploaded + 1))
done < "$changes"

if (( ${#deleted_files[@]} > 0 )); then
  echo "Torles a szerverrol: ${deleted_files[*]}"
  if [[ "$DRY_RUN" != "true" ]]; then
    payload="$(printf '%s\n' "${deleted_files[@]}" | jq -R . | jq -sc '{root: "/", files: .}')"
    api POST "${API}/files/delete" -H "Content-Type: application/json" -d "$payload" > /dev/null
  fi
fi

if [[ "$package_changed" == "true" ]]; then
  echo "::warning::A package.json / package-lock.json megvaltozott. A szerveren az NPM INSTALL kapcsolo (Startup oldal) kikapcsolt, ezert az uj csomagok nem telepulnek: kapcsold be az NPM INSTALL-t, kulonben a bot hianyzo modul miatt leallhat."
fi

# --- Ujrainditas ------------------------------------------------------------
if [[ "$DRY_RUN" == "true" ]]; then
  echo "DRY_RUN: ${uploaded} fajl feltoltese, majd ujrainditas."
  exit 0
fi

echo "Bot ujrainditasa..."
api POST "${API}/power" -H "Content-Type: application/json" -d '{"signal":"restart"}' > /dev/null

sleep "${RESTART_WAIT_SECONDS:-25}"
state="$(api GET "${API}/resources" | jq -r '.attributes.current_state // "ismeretlen"')" || state="ismeretlen"
echo "Szerver allapota: ${state}"
{
  echo "### Cybrancee telepites"
  echo "- Feltoltott fajlok: **${uploaded}**"
  echo "- Torolt fajlok: **${#deleted_files[@]}**"
  echo "- Szerver allapota az ujrainditas utan: **${state}**"
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
