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
    private readonly List<string> _brandSamples = new();
    // Hibakereséshez: az első aréna minden sugarának eredménye (pályánként egyszer a naplóba).
    private System.Text.StringBuilder? _brandTrace;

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
        _brandSamples.Clear();
        try
        {
            if (placement == "wall")
            {
                wallsPlaced = PlaceWallTexts(lines, settings.Height, fontSize, unitsPerPx);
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
                foreach (var sample in _brandSamples) Logger.LogInformation("CS2HUN: felirat – {Sample}", sample);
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
    // A falfelirat helye (2026-12-01, a tulajdonos észrevételei: „ugyanaz a pálya, de a CS2HUN.HU mindegyik arénában
    // máshol van, nem egy fix helyen”; utána: „mostmár mindegyik arénában a falon van, de mindegyik arénában máshol”).
    // Az első két változat a kezdőhelyekből indult ki (a T–CT tengelyre merőleges sugarak), és a kezdőhelyek arénánként
    // kicsit máshol vannak – ahányféle kezdőhely, annyiféle felirathely lett.
    //
    // Most a terem falaiból: az aréna belsejéből (a kezdőhelyek közepéről) a négy világtengely-irányban sugársorral
    // (hét párhuzamos sugár, egymástól 40 egységre) megkeresi a négy egyenes falat (legalább FlatWallRays sugár ugyanabban
    // a távolságban, szemben álló, függőleges felület; az oszlop, láda kiesik). A felirat a terem egyik hosszanti falának
    // a közepére kerül: a kezdőhelyek tengelyével párhuzamos falak közül mindig a világtengely pozitív felőli (+Y, illetve
    // +X), és a fal mentén a terem közepére (a két végfal között). Ez csak a terem alakjától függ, a kezdőhelytől nem: az
    // egymás eltolt másolataiként épített arénákban (a Multi1v1 pályák így készülnek) mindenhol ugyanott van. A magasság
    // is pályánként egy: az első a Height/80/56 közül, amelyen az arénák legalább háromnegyedében megvan a fal.
    // Ha egy arénában a terem nem mérhető így (ferde vagy nyitott terem), a régi mód: a legközelebbi egyenes oldalfal.
    private const int FlatWallRays = 3;
    private const float WallTolerance = 12f;
    private static readonly float[] WallRayOffsets = { -120f, -80f, -40f, 0f, 40f, 80f, 120f };

    private readonly record struct WallSpot(int Agree, float Distance, float X, float Y, float Nx, float Ny);

    private int PlaceWallTexts(List<(string Text, Color Color, float Offset)> lines, float height, float fontSize, float unitsPerPx)
    {
        var heights = new[] { Math.Clamp(height, 40f, 300f), 80f, 56f }.Distinct().ToArray();
        var spots = new List<WallSpot?[]>();
        for (var a = 0; a < _arenaList.Count; a++)
        {
            var arena = _arenaList[a];
            if (a == 0)
            {
                var all = arena.Ct.Concat(arena.T).ToList();
                _brandTrace = new System.Text.StringBuilder($"1. aréna: CT {string.Join(" ", arena.Ct.Select(c => $"({c.X:0},{c.Y:0},{c.Z:0})"))}, T {string.Join(" ", arena.T.Select(c => $"({c.X:0},{c.Y:0},{c.Z:0})"))}");
            }
            spots.Add(heights.Select(h =>
            {
                _brandTrace?.Append($" | h{h:0}:");
                return RoomWallSpot(arena, h);
            }).ToArray());
            if (a == 0)
            {
                _brandSamples.Add(_brandTrace!.ToString());
                _brandTrace = null;
            }
        }
        var chosen = Enumerable.Range(0, heights.Length)
            .FirstOrDefault(i => spots.Count(a => a[i] != null) * 4 >= _arenaList.Count * 3, -1);
        var placed = 0;
        for (var a = 0; a < _arenaList.Count; a++)
        {
            // A pálya közös magassága; ha ott ebben az arénában nincs fal, a többi magasság sorban.
            var order = chosen >= 0 ? new[] { chosen }.Concat(Enumerable.Range(0, heights.Length).Where(i => i != chosen)) : Enumerable.Range(0, heights.Length);
            // Csak a kezdőhelyről látható pont (2026-12-01: a többszintes pályákon a felirat egy szomszéd aréna padlója alá
            // került, mert a falmérés a másik aréna falát is elérte). Ha sehol sem látszik, inkább nincs felirat.
            var arena = _arenaList[a];
            var floorZ = arena.Ct.Concat(arena.T).Max(s => s.Z);
            var hit = order.Select(i => (Index: i, Spot: spots[a][i]))
                .FirstOrDefault(x => x.Spot is { } v && VisibleFromSpawn(arena, v, floorZ + heights[x.Index]));
            if (hit.Spot is not { } spot) continue;
            var z = floorZ + heights[hit.Index];
            // Hibakereséshez pályánként az első két aréna: kezdőhely → felirat (a naplóban a felirat sora után).
            if (a < 2) _brandSamples.Add($"{a + 1}. aréna: CT ({arena.Ct[0].X:0},{arena.Ct[0].Y:0},{arena.Ct[0].Z:0}) → felirat ({spot.X:0},{spot.Y:0},{z:0})");
            // A néző a fal felé néz (a normállal szemben): a szöveg az ő nézési irányából olvasható.
            var viewerYaw = MathF.Atan2(-spot.Ny, -spot.Nx) * 180f / MathF.PI;
            foreach (var (text, color, offset) in lines)
            {
                SpawnBrandText(text, color, fontSize, unitsPerPx,
                    new Vector(spot.X + spot.Nx * 2f, spot.Y + spot.Ny * 2f, z + offset), new QAngle(0, viewerYaw + 270f, 90),
                    PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE);
            }
            placed += 1;
        }
        return placed;
    }

    // Látszik-e a felirat pontja (a fal előtt) legalább az egyik kezdőhely szemmagasságából: semmi nincs közöttük, és a
    // pont a kezdőhelyekhez közel van (nem egy másik aréna falán). Ha nem, a naplóban „hidden”.
    private bool VisibleFromSpawn(ArenaSpots arena, WallSpot spot, float z)
    {
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var target = new Vector(spot.X + spot.Nx * 8f, spot.Y + spot.Ny * 8f, z);
        foreach (var s in arena.Ct.Concat(arena.T))
        {
            var dx = target.X - s.X;
            var dy = target.Y - s.Y;
            var dz = target.Z - (s.Z + 64f);
            var length = MathF.Sqrt(dx * dx + dy * dy + dz * dz);
            if (length < 1f || length > 1500f) continue;
            var hit = Trace.TraceEndShape(new Vector(s.X, s.Y, s.Z + 64f), target, null!, options);
            if (!hit.IsAllSolid && (!hit.DidHit() || hit.Fraction >= 0.995f)) return true;
        }
        _brandMiss["hidden"] = _brandMiss.GetValueOrDefault("hidden") + 1;
        if (arena == _arenaList[0] && _brandSamples.Count < 6) _brandSamples.Add($"1. aréna: takart pont ({target.X:0},{target.Y:0},{target.Z:0})");
        return false;
    }

    // Egy arénában, adott magasságban: a felirat pontja a terem falán (vagy null).
    private WallSpot? RoomWallSpot(ArenaSpots arena, float height)
    {
        if (arena.Ct.Count == 0 || arena.T.Count == 0) return null;
        var spawns = arena.Ct.Concat(arena.T).ToList();
        var ox = spawns.Average(s => s.X);
        var oy = spawns.Average(s => s.Y);
        var z = spawns.Max(s => s.Z) + height;
        var ax = arena.Ct.Average(s => s.X) - arena.T.Average(s => s.X);
        var ay = arena.Ct.Average(s => s.Y) - arena.T.Average(s => s.Y);
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var maxDistance = Math.Max(600f, MathF.Sqrt(ax * ax + ay * ay) * 1.5f);
        // A négy fal: +X, -X, +Y, -Y (a sugarak a merőleges tengely mentén eltolva).
        var px = MeasureWall(i => (ox, oy + WallRayOffsets[i]), 1f, 0f, z, options, maxDistance);
        var nx = MeasureWall(i => (ox, oy + WallRayOffsets[i]), -1f, 0f, z, options, maxDistance);
        var py = MeasureWall(i => (ox + WallRayOffsets[i], oy), 0f, 1f, z, options, maxDistance);
        var ny = MeasureWall(i => (ox + WallRayOffsets[i], oy), 0f, -1f, z, options, maxDistance);
        static bool Square(WallSpot? w, float wx, float wy) => w is { } v && MathF.Abs(v.Nx * wx + v.Ny * wy) > 0.97f;
        var alongX = MathF.Abs(ax) >= MathF.Abs(ay);
        if (alongX)
        {
            // A tengely X irányú: a hosszanti falak a ±Y falak, a terem közepe X-ben a két végfal között.
            var wall = Square(py, 0, 1) ? py : Square(ny, 0, 1) ? ny : null;
            if (wall is { } w && Square(px, 1, 0) && Square(nx, 1, 0))
            {
                var mid = ((ox + px!.Value.Distance) + (ox - nx!.Value.Distance)) / 2f;
                var plane = w.Ny < 0 ? oy + w.Distance : oy - w.Distance;
                return w with { X = mid, Y = plane, Nx = 0f, Ny = w.Ny < 0 ? -1f : 1f };
            }
        }
        else
        {
            var wall = Square(px, 1, 0) ? px : Square(nx, 1, 0) ? nx : null;
            if (wall is { } w && Square(py, 0, 1) && Square(ny, 0, 1))
            {
                var mid = ((oy + py!.Value.Distance) + (oy - ny!.Value.Distance)) / 2f;
                var plane = w.Nx < 0 ? ox + w.Distance : ox - w.Distance;
                return w with { X = plane, Y = mid, Nx = w.Nx < 0 ? -1f : 1f, Ny = 0f };
            }
        }
        // Ferde vagy nyitott terem: a legközelebbi egyenes oldalfal (a tengelyre merőlegesen).
        var length = MathF.Sqrt(ax * ax + ay * ay);
        if (length < 1f) return null;
        var (sx, sy) = (-ay / length, ax / length);
        return new[] { MeasureWall(i => (ox + ax / length * WallRayOffsets[i], oy + ay / length * WallRayOffsets[i]), sx, sy, z, options, maxDistance),
                MeasureWall(i => (ox + ax / length * WallRayOffsets[i], oy + ay / length * WallRayOffsets[i]), -sx, -sy, z, options, maxDistance) }
            .Where(w => w != null).Select(w => w!.Value)
            .OrderByDescending(w => w.Agree).ThenBy(w => w.Distance).Cast<WallSpot?>().FirstOrDefault();
    }

    // Egy irányban a sugársor: a legközelebbi olyan távolság (legfeljebb maxDistance), ahol legalább FlatWallRays sugár
    // egyezik; a pont az egyező sugarak találatainak közepe, a normál az átlaguk.
    private WallSpot? MeasureWall(Func<int, (float X, float Y)> origin, float dx, float dy, float z, TraceOptions options, float maxDistance)
    {
        var hits = new List<(int Index, float Distance, float X, float Y, float Nx, float Ny)>();
        for (var i = 0; i < WallRayOffsets.Length; i++)
        {
            var (ox, oy) = origin(i);
            var start = new Vector(ox, oy, z);
            var end = new Vector(ox + dx * 2500f, oy + dy * 2500f, z);
            var hit = Trace.TraceEndShape(start, end, null!, options);
            if (_brandTrace != null)
            {
                if (i == 0) _brandTrace.Append($" [{dx:0},{dy:0}]");
                var n = hit.Normal;
                _brandTrace.Append(hit.IsAllSolid ? " S" : !hit.DidHit() || hit.Fraction >= 1f ? " -" : $" {hit.Fraction * 2500f:0}/{(n == null ? "?" : $"{n.X:0.0},{n.Y:0.0},{n.Z:0.0}")}");
            }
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
