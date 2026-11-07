#!/usr/bin/env bash
# A SZERVERHONLAP gomb motorhívásainak próbája: lefordítja a kamu motort (g++), és lefuttatja rajta a plugin InfoPanel.cs-ét.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/website-button-test"
mkdir -p "$out"
g++ -shared -fPIC -O1 -o "${out}/libfake-engine.so" "${here}/fake-engine.cpp"
dotnet run --project "${here}/WebsiteButtonTest.csproj" -c Release -- "${out}/libfake-engine.so"
