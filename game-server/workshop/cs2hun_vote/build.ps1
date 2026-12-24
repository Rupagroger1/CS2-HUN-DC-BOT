# CS2 HUN – a középső panelek, a játékoslista (TAB), a kattintható pályaszavazó menü, a csapatlogó és a neon tábla Workshop-csomagjának fordítása (Windows, CS2 Workshop Tools).
#
# Mit csinál:
#   1. megkeresi a CS2 telepítését (Steam-könyvtárak), vagy a -Cs2Path paraméterből veszi;
#   2. a menü forrását (panorama\...) bemásolja ide: <CS2>\content\csgo_addons\cs2hun_vote\panorama\...;
#   3. a Valve saját fordítójával (game\bin\win64\resourcecompiler.exe) lefordítja:
#      <CS2>\game\csgo_addons\cs2hun_vote\panorama\layout\custom_game\cs2hun_vote, cs2hun_hud (.vxml_c)
#      <CS2>\game\csgo_addons\cs2hun_vote\panorama\styles\custom_game\cs2hun_vote, cs2hun_hud (.vcss_c)
#      <CS2>\game\csgo_addons\cs2hun_vote\panorama\images\tournaments\teams\cs2hun.vsvg_c (a csapatlogó)
#      <CS2>\game\csgo_addons\cs2hun_vote\panorama\images\custom_game\cs2hun\*.vsvg_c (a rangok jelvényei, a lista lapjai)
#      <CS2>\game\csgo_addons\cs2hun_vote\materials\cs2hun\neon_sign.vmat_c (+ a képe, .vtex_c) és
#      <CS2>\game\csgo_addons\cs2hun_vote\models\cs2hun\neon_sign.vmdl_c (a pályák neon táblája);
#   4. ellenőrzi, hogy minden fájl létrejött, és kitörli a fordító gyorsítótárát (az ne kerüljön a csomagba).
# Utána a Workshop Toolsban a „cs2hun_vote” kiegészítőt kell feltölteni (README.md).
#
# Futtatás: dupla kattintás a build.bat-ra, vagy PowerShellből: .\build.ps1 [-Cs2Path "D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"]
param([string]$Cs2Path = "")

$ErrorActionPreference = "Stop"
$Addon = "cs2hun_vote"
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Sources = @(
    "panorama\layout\custom_game\cs2hun_vote.xml",
    "panorama\styles\custom_game\cs2hun_vote.css",
    "panorama\layout\custom_game\cs2hun_hud.xml",
    "panorama\styles\custom_game\cs2hun_hud.css",
    "panorama\images\tournaments\teams\cs2hun.svg",
    "materials\cs2hun\neon_sign.vmat",
    "models\cs2hun\neon_sign.vmdl"
)
# A fordítandók mellé csak bemásolandók (a fenti anyag és modell ezekből készül).
$Inputs = @(
    "materials\cs2hun\neon_sign.png",
    "models\cs2hun\neon_sign.smd"
)
$Outputs = @(
    "panorama\layout\custom_game\cs2hun_vote.vxml_c",
    "panorama\styles\custom_game\cs2hun_vote.vcss_c",
    "panorama\layout\custom_game\cs2hun_hud.vxml_c",
    "panorama\styles\custom_game\cs2hun_hud.vcss_c",
    "panorama\images\tournaments\teams\cs2hun.vsvg_c",
    "materials\cs2hun\neon_sign.vmat_c",
    "models\cs2hun\neon_sign.vmdl_c"
)
# A felületek rajzai (jelvények, lapok, jelek, ikonok): a mappa minden SVG-je (90 darab, scripts/hud/build-images.js készíti).
$ImageDir = "panorama\images\custom_game\cs2hun"
$Images = @(Get-ChildItem -LiteralPath (Join-Path $Here $ImageDir) -File -Filter "*.svg" -ErrorAction SilentlyContinue | Sort-Object Name)
foreach ($image in $Images) {
    $Sources += "$ImageDir\$($image.Name)"
    $Outputs += "$ImageDir\$($image.BaseName).vsvg_c"
}
# A tábla képe: a fordító maga nevezi el és helyezi el (pl. materials\cs2hun\neon_sign_png_….vtex_c), ezért a csomagban
# bárhol keressük.
$TextureFilter = "neon_sign*.vtex_c"

function Fail([string]$Message) {
    Write-Host ""
    Write-Host "HIBA: $Message" -ForegroundColor Red
    exit 1
}

function Test-Cs2([string]$Path) {
    return ($Path -and (Test-Path -LiteralPath (Join-Path $Path "game\csgo")))
}

# A Steam-könyvtárak (a fő telepítés és a libraryfolders.vdf többi könyvtára).
function Get-SteamLibraries {
    $roots = @()
    foreach ($key in @("HKCU:\Software\Valve\Steam", "HKLM:\SOFTWARE\WOW6432Node\Valve\Steam", "HKLM:\SOFTWARE\Valve\Steam")) {
        $props = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
        if ($props -and $props.SteamPath) { $roots += ($props.SteamPath -replace "/", "\") }
        if ($props -and $props.InstallPath) { $roots += $props.InstallPath }
    }
    $roots += "${env:ProgramFiles(x86)}\Steam"
    $libraries = @()
    foreach ($root in ($roots | Select-Object -Unique)) {
        if (-not (Test-Path -LiteralPath $root)) { continue }
        $libraries += $root
        $vdf = Join-Path $root "steamapps\libraryfolders.vdf"
        if (Test-Path -LiteralPath $vdf) {
            foreach ($match in [regex]::Matches((Get-Content -LiteralPath $vdf -Raw), '"path"\s+"([^"]+)"')) {
                $libraries += ($match.Groups[1].Value -replace "\\\\", "\")
            }
        }
    }
    return $libraries | Select-Object -Unique
}

function Find-Cs2 {
    if ($Cs2Path) {
        if (Test-Cs2 $Cs2Path) { return (Resolve-Path -LiteralPath $Cs2Path).Path }
        Fail "A megadott mappában nincs CS2 (nincs game\csgo): $Cs2Path"
    }
    foreach ($library in Get-SteamLibraries) {
        $candidate = Join-Path $library "steamapps\common\Counter-Strike Global Offensive"
        if (Test-Cs2 $candidate) { return $candidate }
    }
    Fail "Nem találom a CS2 telepítését. Add meg kézzel: .\build.ps1 -Cs2Path ""D:\SteamLibrary\steamapps\common\Counter-Strike Global Offensive"""
}

Write-Host "CS2 HUN – középső panelek, játékoslista, pályaszavazó menü, csapatlogó és neon tábla (cs2hun_vote) fordítása" -ForegroundColor Cyan
if ($Images.Count -eq 0) { Fail "Hiányoznak a rangok jelvényei: $ImageDir (az egész cs2hun_vote mappát másold le)" }
$cs2 = Find-Cs2
Write-Host "CS2: $cs2"

$compiler = Join-Path $cs2 "game\bin\win64\resourcecompiler.exe"
if (-not (Test-Path -LiteralPath $compiler)) {
    Fail "Nincs fent a Counter-Strike 2 Workshop Tools (hiányzik: $compiler). Steam → Counter-Strike 2 → jobb klikk → Tulajdonságok → DLC → pipáld be a „Counter-Strike 2 Workshop Tools”-t, várd meg a letöltést, és futtasd újra."
}

$contentDir = Join-Path $cs2 "content\csgo_addons\$Addon"
$gameDir = Join-Path $cs2 "game\csgo_addons\$Addon"
foreach ($source in ($Sources + $Inputs)) {
    $from = Join-Path $Here $source
    if (-not (Test-Path -LiteralPath $from)) { Fail "Hiányzik a forrásfájl: $from (az egész cs2hun_vote mappát másold le)" }
    $to = Join-Path $contentDir $source
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $to) | Out-Null
    Copy-Item -LiteralPath $from -Destination $to -Force
}
New-Item -ItemType Directory -Force -Path $gameDir | Out-Null
Write-Host "Forrás bemásolva: $contentDir"

# A régi fordítás törlése, hogy az ellenőrzés csak a mostanit lássa.
foreach ($output in $Outputs) {
    $old = Join-Path $gameDir $output
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force }
}
Get-ChildItem -LiteralPath $gameDir -Recurse -File -Filter $TextureFilter -ErrorAction SilentlyContinue | Remove-Item -Force

# Egy korábbi fordításból maradt rajz, ami már nincs a csomagban, ne kerüljön fel.
foreach ($dir in @((Join-Path $contentDir $ImageDir), (Join-Path $gameDir $ImageDir))) {
    if (-not (Test-Path -LiteralPath $dir)) { continue }
    Get-ChildItem -LiteralPath $dir -File | Where-Object { $Images.BaseName -notcontains $_.BaseName } | Remove-Item -Force
}

# A csomagból kikerült fájlok (2026-12-24: a saját TAB-tábla): egy korábbi fordításból se menjenek fel.
$Retired = @("panorama\layout\custom_game\cs2hun_tab", "panorama\styles\custom_game\cs2hun_tab")
foreach ($name in $Retired) {
    foreach ($path in @((Join-Path $contentDir "$name.xml"), (Join-Path $contentDir "$name.css"), (Join-Path $gameDir "$name.vxml_c"), (Join-Path $gameDir "$name.vcss_c"))) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
    }
}

$number = 0
foreach ($source in $Sources) {
    $sourceFile = Join-Path $contentDir $source
    $number += 1
    Write-Host ""
    Write-Host "Fordítás ($number / $($Sources.Count)): $source" -ForegroundColor Cyan
    & $compiler -nop4 -i $sourceFile
    if ($LASTEXITCODE -ne 0) { Fail "A resourcecompiler hibával állt le ($LASTEXITCODE) ennél: $source" }
}

$missing = @()
foreach ($output in $Outputs) {
    $path = Join-Path $gameDir $output
    if (Test-Path -LiteralPath $path) {
        Write-Host ("Kész: {0} ({1} bájt)" -f $path, (Get-Item -LiteralPath $path).Length) -ForegroundColor Green
    } else {
        $missing += $path
    }
}
$vtex = @(Get-ChildItem -LiteralPath $gameDir -Recurse -File -Filter $TextureFilter -ErrorAction SilentlyContinue)
if ($vtex.Count -gt 0) {
    foreach ($file in $vtex) { Write-Host ("Kész: {0} ({1} bájt)" -f $file.FullName, $file.Length) -ForegroundColor Green }
} else {
    $missing += (Join-Path $gameDir "materials\cs2hun\$TextureFilter (a tábla képe)")
}
if ($missing.Count -gt 0) { Fail ("Nem jött létre: " + ($missing -join ", ")) }

# A fordító és az eszközök gyorsítótára ne kerüljön a Workshop-csomagba.
foreach ($junk in @("_bakeresourcecache", "tools_thumbnail_cache.sqlite3")) {
    $path = Join-Path $gameDir $junk
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
}

Write-Host ""
Write-Host "Minden kész. A csomag mappája: $gameDir" -ForegroundColor Green
Write-Host "A Workshop Manager Contents listájában $($Outputs.Count + $vtex.Count) fájlnak kell lennie."
Write-Host "Következő lépés (README.md): Steam → Counter-Strike 2 → Indítás → Workshop Tools → a listában a cs2hun_vote →"
Write-Host "Launch Tools → Asset Browser → Workshop Manager (Tools menü) → New (mindig új tétel, nem a régi frissítése)."
Write-Host "Előnézeti kép: $(Join-Path $Here 'preview.png')"
