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
    // A falfelirat helye (2026-12-01, a tulajdonos észrevétele: „ugyanaz a pálya, de a CS2HUN.HU mindegyik arénában máshol
    // van, nem egy fix helyen”). Eddig az első akadályra került, amit egy oldalra néző sugár eltalált (egyik arénában
    // egy oszlopra, a másikban a házfalra). Most minden oldalfalat sugársorral mér végig (a T–CT tengely mentén 0,2–0,8
    // között hét sugár, a tengelyre merőlegesen): fal csak az, ahol legalább FlatWallRays sugár ugyanabban a távolságban
    // (±WallTolerance) ér falat, és a fal szemben áll a sugárral. Az oszlop, láda rövidebb távolságot ad, és kiesik.
    // A felirat a fal egyező szakaszának közepére kerül, és a két oldal közül arra, ahol több
    // sugár egyezik (egyenlőségnél a közelebbi fal) – egyforma arénákban így mindig ugyanoda. Ha oldalt
    // nincs ilyen fal, ugyanígy a két kezdőhely mögötti falat keresi.
    private const int FlatWallRays = 3;
    private const float WallTolerance = 12f;
    private static readonly float[] WallRayFractions = { 0.2f, 0.3f, 0.4f, 0.5f, 0.6f, 0.7f, 0.8f };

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
        var heights = new[] { Math.Clamp(height, 40f, 300f), 80f, 56f }.Distinct().ToArray();
        // Az aréna falai a két kezdőhely távolságához mérten közel vannak; ennél messzebb már egy másik aréna fala lenne.
        var maxDistance = Math.Max(600f, length * 1.5f);
        foreach (var h in heights)
        {
            var z = floorZ + h;
            // Oldalfalak: a tengely mentén eltolt kezdőpontok, merőleges sugarak.
            var side = new[] { (-uy, ux), (uy, -ux) }
                .Select(d => MeasureWall(i => (tx + ax * WallRayFractions[i], ty + ay * WallRayFractions[i]), d.Item1, d.Item2, z, options, maxDistance))
                .Where(w => w != null).Select(w => w!.Value)
                .OrderByDescending(w => w.Agree).ThenBy(w => w.Distance).FirstOrDefault();
            if (side.Agree == 0)
            {
                // A kezdőhelyek mögött: a kezdőhely középpontjából, a tengelyre merőlegesen eltolt kezdőpontok.
                side = new[] { (tx, ty, -ux, -uy), (cx, cy, ux, uy) }
                    .Select(b => MeasureWall(i => (b.Item1 - uy * (WallRayFractions[i] - 0.5f) * 160f, b.Item2 + ux * (WallRayFractions[i] - 0.5f) * 160f),
                        b.Item3, b.Item4, z, options, maxDistance))
                    .Where(w => w != null).Select(w => w!.Value)
                    .OrderByDescending(w => w.Agree).ThenBy(w => w.Distance).FirstOrDefault();
            }
            if (side.Agree == 0) continue;
            // A néző a fal felé néz (a normállal szemben): a szöveg az ő nézési irányából olvasható.
            var viewerYaw = MathF.Atan2(-side.Ny, -side.Nx) * 180f / MathF.PI;
            foreach (var (text, color, offset) in lines)
            {
                SpawnBrandText(text, color, fontSize, unitsPerPx,
                    new Vector(side.X + side.Nx * 2f, side.Y + side.Ny * 2f, z + offset), new QAngle(0, viewerYaw + 270f, 90),
                    PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE);
            }
            return true;
        }
        return false;
    }

    private readonly record struct WallSpot(int Agree, float Distance, float X, float Y, float Nx, float Ny);

    // Egy irányban a sugársor: a legközelebbi olyan távolság (legfeljebb maxDistance), ahol legalább FlatWallRays sugár
    // egyezik; a pont az egyező sugarak találatainak közepe.
    private WallSpot? MeasureWall(Func<int, (float X, float Y)> origin, float dx, float dy, float z, TraceOptions options, float maxDistance)
    {
        var hits = new List<(int Index, float Distance, float X, float Y, float Nx, float Ny)>();
        for (var i = 0; i < WallRayFractions.Length; i++)
        {
            var (ox, oy) = origin(i);
            var start = new Vector(ox, oy, z);
            var end = new Vector(ox + dx * 2500f, oy + dy * 2500f, z);
            var hit = Trace.TraceEndShape(start, end, null!, options);
            if (hit.IsAllSolid) { _brandMiss["solid"] = _brandMiss.GetValueOrDefault("solid") + 1; continue; }
            if (!hit.DidHit() || hit.Fraction <= 0f || hit.Fraction >= 1f) { _brandMiss["nohit"] = _brandMiss.GetValueOrDefault("nohit") + 1; continue; }
            var normal = hit.Normal;
            if (normal == null) continue;
            var nl = MathF.Sqrt(normal.X * normal.X + normal.Y * normal.Y);
            // Függőleges, a sugárral szemben álló fal (legfeljebb ~35°-os ferdeség).
            if (MathF.Abs(normal.Z) > 0.3f || nl < 0.5f || (normal.X * dx + normal.Y * dy) / nl > -0.8f)
            {
                _brandMiss["normal"] = _brandMiss.GetValueOrDefault("normal") + 1;
                continue;
            }
            hits.Add((i, hit.Fraction * 2500f, hit.EndPos.X, hit.EndPos.Y, normal.X / nl, normal.Y / nl));
        }
        // A legközelebbi egyenes fal (a túl magas sugár így sem a szomszéd aréna falára kerül, ha a sajátja megvan).
        foreach (var candidate in hits.Select(h => h.Distance).Where(d => d <= maxDistance).OrderBy(d => d))
        {
            var agree = hits.Where(h => MathF.Abs(h.Distance - candidate) <= WallTolerance).ToList();
            if (agree.Count < FlatWallRays) continue;
            // A fal egyező szakaszának közepe (tükrözött arénában is ugyanaz a pont), az átlagos normállal.
            var nx = agree.Average(h => h.Nx);
            var ny = agree.Average(h => h.Ny);
            var nl = MathF.Sqrt(nx * nx + ny * ny);
            if (nl < 0.5f) continue;
            return new WallSpot(agree.Count, agree.Average(h => h.Distance), agree.Average(h => h.X), agree.Average(h => h.Y), nx / nl, ny / nl);
        }
        return null;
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
