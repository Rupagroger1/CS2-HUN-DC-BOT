#!/usr/bin/env bash
# Hol megy el az idő a CS2HUN plugin játéktól független részeiben? (dotnet-trace, dotnet-counters)
#
#   bash scripts/quality/profile-plugin.sh              (a leglassabb függvények; a próba: scripts/arena-core-test)
#   bash scripts/quality/profile-plugin.sh counters     (memória, szemétgyűjtés, processzor a próba alatt)
#
# Az élő játékszerveren nem használható: a Cybrancee-panel nem ad parancssort. Ott a plugin saját teljesítménynaplója mér.
# Kell hozzá: .NET 10 SDK, és egyszer: dotnet tool install -g dotnet-trace; dotnet tool install -g dotnet-counters
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
dotnet build scripts/arena-core-test -c Release --nologo -v quiet > /dev/null
APP=(dotnet scripts/arena-core-test/bin/Release/net10.0/ArenaCoreTest.dll)
if [[ "${1:-}" == counters ]]; then
  dotnet-counters collect --format csv -o "$OUT/counters.csv" --refresh-interval 1 --counters System.Runtime -- "${APP[@]}" > /dev/null
  # Számlálónként a legnagyobb mért érték.
  awk -F, 'NR > 1 { v = $NF + 0; if (!($3 in max) || v > max[$3]) max[$3] = v } END { for (k in max) printf "%16.2f  %s\n", max[k], k }' "$OUT/counters.csv" | sort -k2
else
  dotnet-trace collect --profile dotnet-sampled-thread-time -o "$OUT/plugin.nettrace" -- "${APP[@]}" > /dev/null
  dotnet-trace report "$OUT/plugin.nettrace" topN -n 25
fi
