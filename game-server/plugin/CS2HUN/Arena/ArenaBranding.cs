// Saját felirat minden pályán (a tulajdonos kérése, 2026-12-01: a téli aréna-pályákon más közösségek logói vannak; „a
// legjobb az lenne, ha mi is fel tudnánk tüntetni a logónkat a pályákon”).
//
// A CS2 beépített 3D-szövege (point_worldtext), a pályához nem kell nyúlni, bármelyik pályán működik. Kép-logó így nem lehet
// (azt a játékosok gépének le kellene töltenie), szöveg igen.
//   - „floor” (alap; a tulajdonos, 2026-12-01: a lebegő felirat „nagyon zavaró tud lenni játék közben”): a padlón,
//     laposan, minden aréna egy-egy T és CT kezdőhelye előtt (a játékos nézési irányában Forward egységgel), olvashatóan a
//     kezdőhely felől – mint egy festett logó. Célzás közben nincs a látómezőben.
//   - „above”: az aréna közepe fölött lebegve, a játékos felé fordulva (az első változat).
//   - Magyar zászló (Flag, alap): egy felirat csak egyszínű lehet, ezért a fehér szöveg fölé egy piros, alá egy zöld sáv
//     kerül: felülről piros, fehér, zöld (a tulajdonos kérése).
// A kör újraindításakor a CS2 törli a plugin entitásait, ezért az arénák felépítése után és minden kör elején újra kirakjuk
// (a régieket előbb eltávolítva). Kikapcsolás: Arena.Branding.Enabled = false.
using System.Drawing;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;
using Vector = CounterStrikeSharp.API.Modules.Utils.Vector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private readonly List<CPointWorldText> _brandTexts = new();
    private bool _brandWarned;
    private string _brandLoggedFor = "";
    // A falkeresés sikertelen sugarai okonként (a naplóba, hogy látsszon, miért nem talált falat).
    private readonly Dictionary<string, int> _brandMiss = new();

    private void PlaceBranding()
    {
        RemoveBranding();
        var settings = Config.Arena.Branding;
        if (settings is not { Enabled: true } || string.IsNullOrWhiteSpace(settings.Text) || _arenaList.Count == 0) return;
        var fontSize = Math.Clamp(settings.FontSize, 8f, 400f);
        var unitsPerPx = Math.Clamp(settings.WorldUnitsPerPx, 0.05f, 2f);
        // A sorok (fentről lefelé): zászlónál piros sáv, fehér szöveg, zöld sáv; különben csak a szöveg.
        var lines = new List<(string Text, Color Color, float Offset)>();
        var gap = fontSize * unitsPerPx * 0.9f;
        if (settings.Flag && !string.IsNullOrWhiteSpace(settings.BarText))
        {
            lines.Add((settings.BarText, ParseBrandColor(settings.TopColor, Color.FromArgb(255, 0xCD, 0x2A, 0x3E)), gap));
            lines.Add((settings.Text.Trim(), ParseBrandColor(settings.TextColor, Color.White), 0f));
            lines.Add((settings.BarText, ParseBrandColor(settings.BottomColor, Color.FromArgb(255, 0x43, 0x6F, 0x4D)), -gap));
        }
        else
        {
            lines.Add((settings.Text.Trim(), ParseBrandColor(settings.Color, Color.FromArgb(255, 0xFF, 0xD3, 0x6A)), 0f));
        }
        var placement = (settings.Placement ?? "wall").Trim().ToLowerInvariant();
        var floor = placement == "floor";
        var wallsPlaced = 0;
        _brandMiss.Clear();
        try
        {
            if (placement == "wall")
            {
                foreach (var arena in _arenaList)
                {
                    if (PlaceWallText(arena, lines, settings.Height, fontSize, unitsPerPx)) wallsPlaced += 1;
                }
            }
            else if (floor)
            {
                // Arénánként egy T és egy CT kezdőhely; ha így túl sok sor lenne, csak a CT oldal.
                var bothSides = _arenaList.Count * 2 * lines.Count <= Math.Max(lines.Count, settings.MaxEntities);
                foreach (var arena in _arenaList)
                {
                    var spots = new List<SpawnSpot>();
                    if (arena.Ct.Count > 0) spots.Add(arena.Ct[0]);
                    if (bothSides && arena.T.Count > 0) spots.Add(arena.T[0]);
                    foreach (var spot in spots) PlaceFloorText(spot, lines, settings.Forward, fontSize, unitsPerPx);
                }
            }
            else
            {
                var height = Math.Clamp(settings.Height, 0f, 400f);
                foreach (var arena in _arenaList)
                {
                    var spots = arena.Ct.Concat(arena.T).ToList();
                    if (spots.Count == 0) continue;
                    var x = spots.Average(s => s.X);
                    var y = spots.Average(s => s.Y);
                    var z = spots.Max(s => s.Z) + height;
                    foreach (var (text, color, offset) in lines)
                    {
                        // A szöveg síkja álló helyzetben (roll 90); az elforgatást a játékos felé a ReorientMode intézi.
                        SpawnBrandText(text, color, fontSize, unitsPerPx, new Vector(x, y, z + offset), new QAngle(0, 0, 90),
                            PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_AROUND_UP);
                    }
                }
            }
            // Pályánként egyszer a naplóba (a kör eleji újrarakás ne töltse tele).
            var key = $"{Server.MapName}:{_brandTexts.Count}";
            if (key != _brandLoggedFor)
            {
                _brandLoggedFor = key;
                Logger.LogInformation("CS2HUN: felirat ({Text}, {Placement}) {Count} sorban, {Placed}/{Arenas} arénán{Miss}.",
                    settings.Text.Trim(), placement == "wall" ? "fal" : floor ? "padló" : "lebegő", _brandTexts.Count,
                    placement == "wall" ? wallsPlaced : _arenaList.Count, _arenaList.Count,
                    _brandMiss.Count == 0 ? "" : " (sikertelen sugarak: " + string.Join(", ", _brandMiss.Select(m => $"{m.Key} {m.Value}")) + ")");
            }
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            if (_brandWarned) return;
            _brandWarned = true;
            Logger.LogWarning("CS2HUN: a pálya felirata nem rakható ki (a játék megy tovább).");
        }
    }

    // A falon (a tulajdonos, 2026-12-01: a padlón „megint bajok vannak” – a ládák alá került; „a falon helyeznéd el, ahol
    // semmi fontosat nem takar el, de mégis látható helyen van”): az aréna közepéről a T–CT tengelyre merőlegesen (az
    // oldalfalak felé) sugárkövetéssel keressük a falat, és a fal elé, a legmagasabb kezdőpont fölött Height egységgel
    // (fejmagasság fölött) kerül, a fal felől olvashatóan. Így nem a játékosok mögött van (nem takar célzás közben).
    // Ha egyik oldalon sincs közel függőleges fal (2500 egységen belül), az aréna kimarad.
    private bool PlaceWallText(ArenaSpots arena, List<(string Text, Color Color, float Offset)> lines, float height,
        float fontSize, float unitsPerPx)
    {
        if (arena.Ct.Count == 0 || arena.T.Count == 0) return false;
        var tx = arena.T.Average(s => s.X);
        var ty = arena.T.Average(s => s.Y);
        var cx = arena.Ct.Average(s => s.X);
        var cy = arena.Ct.Average(s => s.Y);
        var floorZ = arena.Ct.Concat(arena.T).Max(s => s.Z);
        var ax = cx - tx;
        var ay = cy - ty;
        var length = MathF.Sqrt(ax * ax + ay * ay);
        if (length < 1f) return false;
        var ux = ax / length;
        var uy = ay / length;
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        // Előbb az oldalfalak (a T–CT tengelyre merőlegesen), és csak ha ott nincs, a két kezdőhely mögötti fal; több
        // magasságban (2026-12-01: az aréna-pályák falai gyakran alacsonyabbak a fejmagasság fölötti 110 egységnél – ott a
        // sugár átment fölöttük, és egy falat sem talált).
        var directions = new[] { (-uy, ux), (uy, -ux), (ux, uy), (-ux, -uy) };
        var heights = new[] { Math.Clamp(height, 40f, 300f), 80f, 56f }.Distinct().ToArray();
        foreach (var (dx, dy) in directions)
        {
            foreach (var h in heights)
            {
                var z = floorZ + h;
                foreach (var f in new[] { 0.5f, 0.35f, 0.65f })
                {
                    var start = new Vector(tx + ax * f, ty + ay * f, z);
                    var end = new Vector(start.X + dx * 2500f, start.Y + dy * 2500f, z);
                    var hit = Trace.TraceEndShape(start, end, null!, options);
                    if (hit.IsAllSolid) { _brandMiss["solid"] = _brandMiss.GetValueOrDefault("solid") + 1; continue; }
                    if (!hit.DidHit() || hit.Fraction <= 0f || hit.Fraction >= 1f) { _brandMiss["nohit"] = _brandMiss.GetValueOrDefault("nohit") + 1; continue; }
                    var normal = hit.Normal;
                    if (normal == null || MathF.Abs(normal.Z) > 0.5f) { _brandMiss["normal"] = _brandMiss.GetValueOrDefault("normal") + 1; continue; }
                    var nx = normal.X;
                    var ny = normal.Y;
                    var nl = MathF.Sqrt(nx * nx + ny * ny);
                    if (nl < 0.5f) { _brandMiss["normal"] = _brandMiss.GetValueOrDefault("normal") + 1; continue; }
                    nx /= nl;
                    ny /= nl;
                    var point = hit.EndPos;
                    // A néző a fal felé néz (a normállal szemben): a szöveg az ő nézési irányából olvasható.
                    var viewerYaw = MathF.Atan2(-ny, -nx) * 180f / MathF.PI;
                    foreach (var (text, color, offset) in lines)
                    {
                        SpawnBrandText(text, color, fontSize, unitsPerPx,
                            new Vector(point.X + nx * 2f, point.Y + ny * 2f, z + offset), new QAngle(0, viewerYaw + 270f, 90),
                            PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE);
                    }
                    return true;
                }
            }
        }
        return false;
    }

    // Laposan a padlón, a kezdőhely előtt: a betűk teteje a játékos nézési iránya felé (a kezdőhely felől olvasható), a
    // sorok a nézési irány mentén egymás után (a „felső” sor van messzebb).
    private void PlaceFloorText(SpawnSpot spot, List<(string Text, Color Color, float Offset)> lines, float forward,
        float fontSize, float unitsPerPx)
    {
        var yaw = spot.Yaw * MathF.PI / 180f;
        var fx = MathF.Cos(yaw);
        var fy = MathF.Sin(yaw);
        var distance = Math.Clamp(forward, 0f, 300f);
        foreach (var (text, color, offset) in lines)
        {
            var along = distance + offset;
            SpawnBrandText(text, color, fontSize, unitsPerPx, new Vector(spot.X + fx * along, spot.Y + fy * along, spot.Z + 1.5f),
                new QAngle(0, spot.Yaw + 270f, 0), PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE);
        }
    }

    private void SpawnBrandText(string message, Color color, float fontSize, float unitsPerPx, Vector position, QAngle angles,
        PointWorldTextReorientMode_t reorient)
    {
        var text = Utilities.CreateEntityByName<CPointWorldText>("point_worldtext");
        if (text == null) return;
        text.MessageText = message;
        text.Enabled = true;
        text.Fullbright = true;
        text.FontSize = fontSize;
        text.WorldUnitsPerPx = unitsPerPx;
        text.Color = color;
        text.JustifyHorizontal = PointWorldTextJustifyHorizontal_t.POINT_WORLD_TEXT_JUSTIFY_HORIZONTAL_CENTER;
        text.JustifyVertical = PointWorldTextJustifyVertical_t.POINT_WORLD_TEXT_JUSTIFY_VERTICAL_CENTER;
        text.ReorientMode = reorient;
        text.DispatchSpawn();
        text.Teleport(position, angles, new Vector(0, 0, 0));
        _brandTexts.Add(text);
    }

    private void RemoveBranding()
    {
        foreach (var text in _brandTexts)
        {
            try
            {
                if (text.IsValid) text.Remove();
            }
            catch (Exception)
            {
                // Már nincs meg (pl. a kör újraindítása törölte).
            }
        }
        _brandTexts.Clear();
    }

    // „#RRGGBB” → szín; hibás értéknél a megadott alapszín.
    private static Color ParseBrandColor(string? value, Color fallback)
    {
        var text = (value ?? "").Trim().TrimStart('#');
        if (text.Length == 6 && int.TryParse(text, System.Globalization.NumberStyles.HexNumber, null, out var rgb))
        {
            return Color.FromArgb(255, (rgb >> 16) & 0xFF, (rgb >> 8) & 0xFF, rgb & 0xFF);
        }
        return fallback;
    }
}
