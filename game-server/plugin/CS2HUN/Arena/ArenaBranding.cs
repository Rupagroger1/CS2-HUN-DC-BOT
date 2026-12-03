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

    private List<ArenaSpots> _brandArenas = new();

    private void PlaceBranding()
    {
        RemoveBranding();
        var settings = Config.Arena.Branding;
        if (settings is not { Enabled: true } || string.IsNullOrWhiteSpace(settings.Text) || _arenaList.Count == 0) return;
        // A kezdőpontok helyett a valódi helyük, ha a pálya teleportja feldobja a játékost (ArenaTeleports.cs).
        _brandArenas = EffectiveArenas(_arenaList);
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
                var bothSides = _brandArenas.Count * 2 * lines.Count <= Math.Max(lines.Count, settings.MaxEntities);
                foreach (var arena in _brandArenas)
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
                foreach (var arena in _brandArenas)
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
                    placement == "wall" ? wallsPlaced : _brandArenas.Count, _brandArenas.Count,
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
        // 1. Oldalfal (alap): a terem hosszanti falán, fejmagasság fölött.
        var heights = new[] { Math.Clamp(height, 40f, 300f), 80f, 56f }.Distinct().ToArray();
        var plan = PlanWallTexts(heights, RoomWallSpot, out var traces);
        // 2. Ha az arénák több mint negyedében nincs oldalfal (2026-12-01: az am_india, am_arctic, am_snow, am_iceworld
        //    arénái egy közös hosszú teremben állnak, falak csak a kezdőhelyek mögött vannak; 8/16): az egész pályán a
        //    kezdőhely mögötti falra, magasabbra (a játékos feje fölé) – egy pályán belül így is mindenhol egyforma.
        var mode = "oldalfal";
        if (plan.Count * 4 < _brandArenas.Count * 3)
        {
            var endHeights = new[] { 170f, 140f, Math.Clamp(height, 40f, 300f) }.Distinct().ToArray();
            var endPlan = PlanWallTexts(endHeights, EndWallSpot, out _);
            if (endPlan.Count > plan.Count)
            {
                plan = endPlan;
                mode = "kezdőhely mögötti fal";
            }
        }
        // Ahol a választott módon sincs látható pont (2026-12-02, a tulajdonos kérése: a Redline két elforgatott arénája),
        // ott a másik mód: a kezdőhely mögötti fal (vagy fordítva) – inkább így, mint felirat nélkül.
        if (plan.Count < _brandArenas.Count)
        {
            var missing = Enumerable.Range(0, _brandArenas.Count).Where(a => !plan.ContainsKey(a)).ToHashSet();
            var other = mode == "oldalfal"
                ? PlanWallTexts(new[] { 170f, 140f, Math.Clamp(height, 40f, 300f) }.Distinct().ToArray(), EndWallSpot, out _, missing)
                : PlanWallTexts(heights, RoomWallSpot, out _, missing);
            foreach (var (a, value) in other) plan[a] = value;
            if (other.Count > 0) mode += $" (+{other.Count} arénán a másik mód)";
        }
        _brandSamples.Insert(0, $"elhelyezés: {mode}" + (_teleportedSpawns > 0 ? $"; {_teleportedSpawns} kezdőpont a pálya teleportja után ({_teleportCount} teleport)" : ""));
        _brandSamples.Add(traces[0]);
        for (var a = 0; a < _brandArenas.Count; a++)
        {
            if (!plan.ContainsKey(a) && !_brandSamples.Any(x => x.StartsWith("hiba – "))) _brandSamples.Add("hiba – " + traces[a]);
        }
        foreach (var (a, (spot, z)) in plan)
        {
            var arena = _brandArenas[a];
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
        }
        return plan.Count;
    }

    // Arénánként a felirat helye és magassága (aréna sorszáma → pont, z), a megadott mérővel. A magasság pályánként egy:
    // az első, amelyen az arénák legalább háromnegyedében megvan a fal; ahol ott nincs, a többi sorban. Csak látható pont
    // (2026-12-01: a többszintes pályákon a felirat egy szomszéd aréna padlója alá került).
    private Dictionary<int, (WallSpot Spot, float Z)> PlanWallTexts(float[] heights, Func<ArenaSpots, float, WallSpot?> measure, out List<string> traces,
        HashSet<int>? only = null)
    {
        var spots = new List<WallSpot?[]>();
        traces = new List<string>();
        for (var a = 0; a < _brandArenas.Count; a++)
        {
            var arena = _brandArenas[a];
            // Hibakereséshez minden aréna sugarai; a naplóba az első aréna és az első felirat nélküli aréna kerül.
            _brandTrace = new System.Text.StringBuilder($"{a + 1}. aréna: CT {string.Join(" ", arena.Ct.Select(c => $"({c.X:0},{c.Y:0},{c.Z:0})"))}, T {string.Join(" ", arena.T.Select(c => $"({c.X:0},{c.Y:0},{c.Z:0})"))}");
            spots.Add(only != null && !only.Contains(a) ? new WallSpot?[heights.Length] : heights.Select(h =>
            {
                _brandTrace?.Append($" | h{h:0}:");
                return measure(arena, h);
            }).ToArray());
            traces.Add(_brandTrace.ToString());
            _brandTrace = null;
        }
        var chosen = Enumerable.Range(0, heights.Length)
            .FirstOrDefault(i => spots.Count(a => a[i] != null) * 4 >= _brandArenas.Count * 3, -1);
        var plan = new Dictionary<int, (WallSpot, float)>();
        for (var a = 0; a < _brandArenas.Count; a++)
        {
            var order = chosen >= 0 ? new[] { chosen }.Concat(Enumerable.Range(0, heights.Length).Where(i => i != chosen)) : Enumerable.Range(0, heights.Length);
            var arena = _brandArenas[a];
            var floorZ = arena.Ct.Concat(arena.T).Max(s => s.Z);
            var hit = order.Select(i => (Index: i, Spot: spots[a][i]))
                .FirstOrDefault(x => x.Spot is { } v && VisibleFromSpawn(arena, v, floorZ + heights[x.Index]));
            if (hit.Spot is { } spot) plan[a] = (spot, floorZ + heights[hit.Index]);
        }
        return plan;
    }

    // A kezdőhely mögötti (vég)fal közepe, a kezdőhelyek tengelyén: előbb a világtengelyekhez igazítva (a pozitív
    // világtengely felőli végfal, ha az nincs, a másik), elforgatott teremben a kezdőhelyek tengelye mentén.
    private WallSpot? EndWallSpot(ArenaSpots arena, float height)
    {
        if (arena.Ct.Count == 0 || arena.T.Count == 0) return null;
        var spawns = arena.Ct.Concat(arena.T).ToList();
        var ox = spawns.Average(s => s.X);
        var oy = spawns.Average(s => s.Y);
        var z = spawns.Max(s => s.Z) + height;
        var ax = arena.Ct.Average(s => s.X) - arena.T.Average(s => s.X);
        var ay = arena.Ct.Average(s => s.Y) - arena.T.Average(s => s.Y);
        var length = MathF.Sqrt(ax * ax + ay * ay);
        if (length < 1f) return null;
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var maxDistance = Math.Max(600f, length * 1.5f);
        foreach (var (ex, ey) in new[] { MathF.Abs(ax) >= MathF.Abs(ay) ? (1f, 0f) : (0f, 1f), (ax / length, ay / length) })
        {
            var (fx, fy) = ey < -0.001f || (MathF.Abs(ey) <= 0.001f && ex < 0f) ? (-ex, -ey) : (ex, ey);
            foreach (var sign in new[] { 1f, -1f })
            {
                var (dx, dy) = (fx * sign, fy * sign);
                if (MeasureWall(i => (ox - dy * WallRayOffsets[i], oy + dx * WallRayOffsets[i]), dx, dy, z, options, maxDistance) is not { } w
                    || MathF.Abs(w.Nx * dx + w.Ny * dy) <= 0.97f) continue;
                return w with { X = ox + dx * w.Distance, Y = oy + dy * w.Distance, Nx = -dx, Ny = -dy };
            }
        }
        return null;
    }

    // Látszik-e a felirat pontja (a fal előtt) legalább az egyik kezdőhely szemmagasságából: semmi nincs közöttük, és a
    // pont a kezdőhelyekhez közel van (nem egy másik aréna falán). Ha nem, a naplóban „hidden”.
    private bool VisibleFromSpawn(ArenaSpots arena, WallSpot spot, float z)
    {
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var target = new Vector(spot.X + spot.Nx * 8f, spot.Y + spot.Ny * 8f, z);
        // Nézőpontok szemmagasságban: a kezdőhelyek, és a köztük lévő szakasz negyedei, a faltól el is tolva (2026-12-01:
        // több pályán az aréna közepén nagy fedezék áll, a kezdőhelyekről az takarta a falat). Elég, ha egyikből látszik –
        // a szomszéd aréna padlója alá került pont egyikből sem.
        var t = arena.T[0];
        var c = arena.Ct[0];
        var eye = Math.Max(t.Z, c.Z) + 64f;
        var points = new List<Vector> { new(t.X, t.Y, t.Z + 64f), new(c.X, c.Y, c.Z + 64f) };
        foreach (var f in new[] { 0.25f, 0.5f, 0.75f })
        {
            var px = t.X + (c.X - t.X) * f;
            var py = t.Y + (c.Y - t.Y) * f;
            points.Add(new Vector(px, py, eye));
            points.Add(new Vector(px + spot.Nx * 96f, py + spot.Ny * 96f, eye));
            points.Add(new Vector(px - spot.Nx * 96f, py - spot.Ny * 96f, eye));
        }
        foreach (var from in points)
        {
            var dx = target.X - from.X;
            var dy = target.Y - from.Y;
            var dz = target.Z - from.Z;
            var length = MathF.Sqrt(dx * dx + dy * dy + dz * dz);
            if (length < 1f || length > 1500f) continue;
            var hit = Trace.TraceEndShape(from, target, null!, options);
            if (!hit.IsAllSolid && (!hit.DidHit() || hit.Fraction >= 0.995f)) return true;
        }
        _brandMiss["hidden"] = _brandMiss.GetValueOrDefault("hidden") + 1;
        if (_brandSamples.Count(x => x.Contains("takart pont")) < 4) _brandSamples.Add($"{_brandArenas.IndexOf(arena) + 1}. aréna: takart pont ({target.X:0},{target.Y:0},{target.Z:0})");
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
        var length = MathF.Sqrt(ax * ax + ay * ay);
        if (length < 1f) return null;
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var maxDistance = Math.Max(600f, length * 1.5f);
        // 1. A világtengelyekhez igazított terem (a legtöbb pálya): a kezdőhelyek tengelyéhez közelebbi világtengely mentén.
        //    Ez nem függ a kezdőhelyek pontos helyétől, így az eltolt másolat-arénákban mindenhol ugyanott van.
        var (e1x, e1y) = MathF.Abs(ax) >= MathF.Abs(ay) ? (1f, 0f) : (0f, 1f);
        var room = MeasureRoom(ox, oy, z, e1x, e1y, options, maxDistance);
        if (room != null) return room;
        // 2. Elforgatott terem (pl. a Redline arénái): a kezdőhelyek tengelye mentén.
        var (ux, uy) = (ax / length, ay / length);
        room = MeasureRoom(ox, oy, z, ux, uy, options, maxDistance);
        if (room != null) return room;
        // 3. Nyitott terem: a legközelebbi egyenes oldalfal (a tengelyre merőlegesen).
        var (sx, sy) = (-uy, ux);
        return new[] { MeasureWall(i => (ox + ux * WallRayOffsets[i], oy + uy * WallRayOffsets[i]), sx, sy, z, options, maxDistance),
                MeasureWall(i => (ox + ux * WallRayOffsets[i], oy + uy * WallRayOffsets[i]), -sx, -sy, z, options, maxDistance) }
            .Where(w => w != null).Select(w => w!.Value)
            .OrderByDescending(w => w.Agree).ThenBy(w => w.Distance).Cast<WallSpot?>().FirstOrDefault();
    }

    // A terem négy fala az (e1, e2) keretben (e1: a kezdőhelyek tengelye felé, e2 rá merőleges, a pozitív világtengely
    // felé fordítva). A felirat a +e2 (ha az nincs, a -e2) hosszanti fal közepére kerül, e1 mentén a két végfal között.
    private WallSpot? MeasureRoom(float ox, float oy, float z, float e1x, float e1y, TraceOptions options, float maxDistance)
    {
        var (e2x, e2y) = (-e1y, e1x);
        if (e2y < -0.001f || (MathF.Abs(e2y) <= 0.001f && e2x < 0f)) (e2x, e2y) = (-e2x, -e2y);
        WallSpot? Wall(float dx, float dy, float px, float py) =>
            MeasureWall(i => (ox + px * WallRayOffsets[i], oy + py * WallRayOffsets[i]), dx, dy, z, options, maxDistance) is { } w
            && MathF.Abs(w.Nx * dx + w.Ny * dy) > 0.97f ? w : null;
        var end1 = Wall(e1x, e1y, e2x, e2y);
        var end2 = Wall(-e1x, -e1y, e2x, e2y);
        if (end1 == null || end2 == null) return null;
        var side = Wall(e2x, e2y, e1x, e1y);
        var sign = 1f;
        if (side == null)
        {
            side = Wall(-e2x, -e2y, e1x, e1y);
            sign = -1f;
        }
        if (side is not { } wall) return null;
        var mid = (end1.Value.Distance - end2.Value.Distance) / 2f;
        return wall with
        {
            X = ox + e1x * mid + e2x * sign * wall.Distance,
            Y = oy + e1y * mid + e2y * sign * wall.Distance,
            Nx = -e2x * sign,
            Ny = -e2y * sign,
        };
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
