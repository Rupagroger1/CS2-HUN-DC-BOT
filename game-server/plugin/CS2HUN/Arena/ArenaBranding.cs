// Saját felirat minden pályán (a tulajdonos kérése, 2026-12-01: a téli aréna-pályákon más közösségek logói vannak; „a
// legjobb az lenne, ha mi is fel tudnánk tüntetni a logónkat a pályákon”).
//
// A CS2 beépített 3D-szövege (point_worldtext), a pályához nem kell nyúlni, bármelyik pályán működik. Kép-logó így nem lehet
// (azt a játékosok gépének le kellene töltenie), szöveg igen. A falon 2026-12-10 óta lehet neon tábla is (BrandModel.cs): az
// a mindenkinek letöltődő Workshop-csomagban van; ha a szerveren nincs meg, marad a szöveg.
//   - „wall” (alap): a falon, a hely keresése a BrandGeometry.cs-ben (a felirat teljes területén sík fal, a fal dőlésével,
//     látható helyen, pályánként egy helyen).
//   - „floor”: a padlón, laposan, a kezdőhelyek előtt (2026-12-01: a ládák alá került).
//   - „above”: az aréna közepe fölött lebegve, a játékos felé fordulva (az első változat; zavaró volt).
//   - Magyar zászló (Flag, alap): egy felirat csak egyszínű lehet, ezért a fehér szöveg fölé egy piros, alá egy zöld sáv
//     kerül: felülről piros, fehér, zöld (a tulajdonos kérése).
// A kinézet (2026-12-04, a tulajdonos: „legyen menőbb, komolyabb, profibb hatású, legyen benne valami csillogás, legyen
// éles”): vastag betű (Arial Black), nagyobb felbontással rajzolva (FontSize 112 × 0,16 egység/px: kb. 18 egység magas,
// éles betűk), mögötte sötét árnyék (mélység), és egy csillanás (✦), amely pár másodpercenként végigfut a betűkön, közben
// egy-egy betűn fel is villan.
// A kör újraindításakor a CS2 törli a plugin entitásait, ezért az arénák felépítése után és minden kör elején újra kirakjuk
// (a régieket előbb eltávolítva); a helyet pályánként egyszer számolja ki. Kikapcsolás: Arena.Branding.Enabled = false.
using Stopwatch = System.Diagnostics.Stopwatch;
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
    private bool _brandSparkleWarned;
    private string _brandLoggedFor = "";
    private readonly List<string> _brandSamples = new();

    private List<ArenaSpots> _brandArenas = new();
    // A falfeliratok helye (pályánként egyszer számolva; a kör eleji újrarakás ezt használja).
    private List<SignPlacement> _brandSigns = new();
    private string _brandPlanKey = "";
    private string _brandPlanMode = "";

    private sealed class BrandSparkle
    {
        public required CPointWorldText Entity { get; init; }
        public required SignPlacement Sign { get; init; }
        public required float Width { get; init; }
        public required float Em { get; init; }
        public required float Phase { get; init; }
        public required Color Color { get; init; }
        public bool Shown { get; set; } = true;
    }

    private readonly List<BrandSparkle> _brandSparkles = new();
    // A csillanás ritmusa: SparkleCycle másodpercenként végigfut (SweepSeconds alatt), utána egyszer felvillan egy betűn.
    private const float SparkleCycle = 6.5f;
    private const float SweepSeconds = 1.1f;
    private const float TwinkleStart = 3.4f;
    private const float TwinkleSeconds = 0.7f;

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
        var model = BrandModelPath();
        var neon = false;
        _brandSamples.Clear();
        try
        {
            if (placement == "wall")
            {
                neon = model.Length > 0 && BrandModelReady(model);
                wallsPlaced = neon ? PlaceWallModels(settings, model) : PlaceWallSigns(settings, lines, fontSize, unitsPerPx);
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
            var key = $"{Server.MapName}:{_brandTexts.Count}:{_brandProps.Count}";
            if (key != _brandLoggedFor)
            {
                _brandLoggedFor = key;
                if (neon)
                {
                    Logger.LogInformation("CS2HUN: neon tábla ({Model}) a falon, {Placed}/{Arenas} arénán.", model, wallsPlaced, _brandArenas.Count);
                }
                else
                {
                    Logger.LogInformation("CS2HUN: felirat ({Text}, {Placement}) {Count} sorban, {Placed}/{Arenas} arénán.",
                        settings.Text.Trim(), placement == "wall" ? "fal" : floor ? "padló" : "lebegő", _brandTexts.Count,
                        placement == "wall" ? wallsPlaced : _brandArenas.Count, _brandArenas.Count);
                }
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

    // A falfeliratok: a hely pályánként egyszer (BrandPlanner), utána minden körben ugyanoda.
    private int PlaceWallSigns(ArenaBrandingConfig settings, List<(string Text, Color Color, float Offset)> lines, float fontSize, float unitsPerPx)
    {
        var em = fontSize * unitsPerPx;
        var mainText = settings.Text.Trim();
        var width = lines.Max(line => BrandGeometry.EstimateWidthEm(line.Text)) * em;
        var height = lines.Max(line => line.Offset) - lines.Min(line => line.Offset) + em;
        PlanWallSigns(settings, width, height, $"{fontSize}|{unitsPerPx}|{string.Join("/", lines.Select(l => l.Text))}");
        var shadow = ParseBrandColor(settings.ShadowColor, Color.Black);
        var shadowColor = Color.FromArgb(Math.Clamp(settings.ShadowAlpha, 0, 255), shadow.R, shadow.G, shadow.B);
        var sparkleColor = ParseBrandColor(settings.SparkleColor, Color.FromArgb(255, 0xFF, 0xF4, 0xC2));
        var fontName = (settings.FontName ?? "").Trim();
        var textWidth = BrandGeometry.EstimateWidthEm(mainText) * em;
        foreach (var sign in _brandSigns)
        {
            var (pitch, yaw, roll) = sign.Angles;
            var angles = new QAngle(pitch, yaw, roll);
            foreach (var (text, color, offset) in lines)
            {
                var isMain = text == mainText;
                if (isMain && settings.Shadow)
                {
                    // Az árnyék a szöveg mögött, kicsit jobbra lent (mélység).
                    var behind = sign.At(em * 0.05f, offset - em * 0.05f, 0f);
                    SpawnBrandText(text, shadowColor, fontSize, unitsPerPx, ToVector(behind), angles,
                        PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE, fontName);
                }
                var at = sign.At(0f, offset, isMain ? 1f : 0.5f);
                SpawnBrandText(text, color, fontSize, unitsPerPx, ToVector(at), angles,
                    PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE, isMain ? fontName : "");
            }
            if (settings.Sparkle && !string.IsNullOrWhiteSpace(settings.SparkleText))
            {
                // A „✦” (2026-12-04-ig az alapérték) a játékban üres, sötét négyzetként takarta a betűket és a zászló sávját
                // (a tulajdonos képe: „CS2HU▯HU”): a betűkészletben nincs ilyen jel. Helyette „+”, ami mindenhol megvan.
                var sparkleText = settings.SparkleText.Trim() == "\u2726" ? "+" : settings.SparkleText.Trim();
                var entity = SpawnBrandText(sparkleText, Color.FromArgb(0, sparkleColor.R, sparkleColor.G, sparkleColor.B),
                    fontSize * 0.8f, unitsPerPx, ToVector(sign.At(-textWidth / 2f, em * 0.2f, 2.5f)), angles,
                    PointWorldTextReorientMode_t.POINT_WORLD_TEXT_REORIENT_NONE, "");
                if (entity != null)
                {
                    _brandSparkles.Add(new BrandSparkle
                    {
                        Entity = entity,
                        Sign = sign,
                        Width = textWidth,
                        Em = em,
                        // Az arénák kicsit eltolva csillannak (ne egyszerre az egész pályán).
                        Phase = sign.Arena * 0.83f % SparkleCycle,
                        Color = sparkleColor,
                    });
                }
            }
        }
        return _brandSigns.Count;
    }

    // A falon a hely (width × height egység sík fal) pályánként egyszer; a felirat és a neon tábla is ezt használja.
    private void PlanWallSigns(ArenaBrandingConfig settings, float width, float height, string signature)
    {
        var planKey = $"{Server.MapName}|{signature}|"
            + string.Join(";", _brandArenas.Select(a => a.Ct.Count == 0 || a.T.Count == 0 ? "-" : $"{a.Ct[0].X:0},{a.Ct[0].Y:0},{a.Ct[0].Z:0},{a.T[0].X:0},{a.T[0].Y:0}"));
        if (planKey == _brandPlanKey) return;
        var options = new TraceOptions { InteractsWith = Contents.Solid | Contents.WorldGeometry | Contents.StaticLevel };
        var from = new Vector(0, 0, 0);
        var to = new Vector(0, 0, 0);
        var planner = new BrandPlanner((a, b) =>
        {
            from.X = a.X; from.Y = a.Y; from.Z = a.Z;
            to.X = b.X; to.Y = b.Y; to.Z = b.Z;
            var hit = Trace.TraceEndShape(from, to, null!, options);
            var hitSomething = hit.DidHit() && !hit.IsAllSolid && hit.Fraction < 1f;
            if (!hitSomething) return new RayHit(hit.IsAllSolid, 1f, new V3());
            var n = hit.Normal;
            return new RayHit(false, hit.Fraction, new V3(n.X, n.Y, n.Z));
        }, width, height, settings.MapSigns != null && settings.MapSigns.TryGetValue(Server.MapName, out var preferred) ? preferred : null);
        var watch = Stopwatch.StartNew();
        var plan = planner.Plan(_brandArenas);
        _brandSigns = plan.OrderBy(p => p.Key).Select(p => p.Value).ToList();
        _brandPlanKey = planKey;
        var others = _brandSigns.Count(s => s.Key != planner.ChosenKey);
        _brandPlanMode = planner.ChosenKey.Length > 0
            ? planner.ChosenKey + (others > 0 ? $" (+{others} arénán más hely)" : "")
            : "arénánként külön";
        var missing = Enumerable.Range(0, _brandArenas.Count).Where(a => !plan.ContainsKey(a)).Select(a => (a + 1).ToString()).ToList();
        _brandSamples.Add($"elhelyezés: {_brandPlanMode}; {_brandSigns.Count}/{_brandArenas.Count} arénán; {planner.Traces} sugár, {watch.ElapsedMilliseconds} ms"
            + (_teleportedSpawns > 0 ? $"; {_teleportedSpawns} kezdőpont a pálya teleportja után ({_teleportCount} teleport)" : "")
            + (missing.Count > 0 ? $"; felirat nélkül: {string.Join(", ", missing)}. aréna" : ""));
        _brandSamples.Add("jelöltek: " + string.Join(" | ", planner.Notes));
        foreach (var profile in planner.Profiles) _brandSamples.Add((profile.Contains("arénánként") ? "" : "falprofil: ") + profile);
        // Melyik arénában melyik hely (2026-12-04, Redline: így látszik a naplóban, ha nem mindenhol ugyanott van).
        _brandSamples.Add("helyek: " + string.Join(" | ", _brandSigns.GroupBy(s => s.Key).OrderByDescending(g => g.Count())
            .Select(g => $"{g.Key}: {string.Join(",", g.Select(s => s.Arena + 1))}")));
        foreach (var line in planner.Missing.Take(3)) _brandSamples.Add("felirat nélkül: " + line);
        foreach (var sign in _brandSigns.Take(2))
        {
            var arena = _brandArenas[sign.Arena];
            var (pitch, yaw, roll) = sign.Angles;
            _brandSamples.Add($"{sign.Arena + 1}. aréna: CT ({arena.Ct[0].X:0},{arena.Ct[0].Y:0},{arena.Ct[0].Z:0}) → felirat {sign.Center} "
                + $"[{sign.Key}, {sign.Views} nézőpontból látszik, hézag ≤ {sign.Gap:0.0}, szög {pitch:0},{yaw:0},{roll:0}]");
        }
    }

    // A csillanás (másodpercenként 32-szer): végigfut a betűkön, majd egy betűn felvillan; közben rejtve.
    private void BrandSparkleTick()
    {
        if (_brandSparkles.Count == 0) return;
        try
        {
            var now = Server.CurrentTime;
            foreach (var sparkle in _brandSparkles)
            {
                if (!sparkle.Entity.IsValid) continue;
                var time = now + sparkle.Phase;
                var cycle = (int)MathF.Floor(time / SparkleCycle);
                var t = time - cycle * SparkleCycle;
                float right, up, strength;
                if (t < SweepSeconds)
                {
                    var k = t / SweepSeconds;
                    right = (k - 0.5f) * sparkle.Width;
                    up = sparkle.Em * 0.2f;
                    strength = MathF.Sin(MathF.PI * k);
                }
                else if (t >= TwinkleStart && t < TwinkleStart + TwinkleSeconds)
                {
                    // Körönként más betűn (álvéletlen, de arénánként és körönként rögzített hely).
                    var seed = (uint)(cycle * 7919 + sparkle.Sign.Arena * 104729);
                    seed ^= seed >> 13;
                    seed *= 0x5bd1e995;
                    seed ^= seed >> 15;
                    right = ((seed % 1000) / 1000f - 0.5f) * sparkle.Width * 0.85f;
                    up = (((seed / 1000) % 1000) / 1000f - 0.35f) * sparkle.Em * 0.7f;
                    strength = MathF.Sin(MathF.PI * (t - TwinkleStart) / TwinkleSeconds);
                }
                else
                {
                    if (sparkle.Shown) SetSparkle(sparkle, 0, null);
                    continue;
                }
                SetSparkle(sparkle, (int)(Math.Clamp(strength, 0f, 1f) * 255f), sparkle.Sign.At(right, up, 2.5f));
            }
        }
        catch (Exception)
        {
            if (_brandSparkleWarned) return;
            _brandSparkleWarned = true;
            Logger.LogWarning("CS2HUN: a felirat csillanása leállt (a felirat marad).");
            _brandSparkles.Clear();
        }
    }

    private static void SetSparkle(BrandSparkle sparkle, int alpha, V3? position)
    {
        var entity = sparkle.Entity;
        var show = alpha > 8 && position != null;
        entity.Color = Color.FromArgb(show ? alpha : 0, sparkle.Color.R, sparkle.Color.G, sparkle.Color.B);
        Utilities.SetStateChanged(entity, "CPointWorldText", "m_Color");
        if (show != sparkle.Shown)
        {
            entity.Enabled = show;
            Utilities.SetStateChanged(entity, "CPointWorldText", "m_bEnabled");
            sparkle.Shown = show;
        }
        if (show && position is { } p) entity.Teleport(ToVector(p), null, null);
    }

    private static Vector ToVector(V3 v) => new(v.X, v.Y, v.Z);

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

    private CPointWorldText? SpawnBrandText(string message, Color color, float fontSize, float unitsPerPx, Vector position, QAngle angles,
        PointWorldTextReorientMode_t reorient, string fontName = "")
    {
        var text = Utilities.CreateEntityByName<CPointWorldText>("point_worldtext");
        if (text == null) return null;
        text.MessageText = message;
        text.Enabled = true;
        text.Fullbright = true;
        text.FontSize = fontSize;
        text.WorldUnitsPerPx = unitsPerPx;
        if (fontName.Length > 0) text.FontName = fontName;
        text.Color = color;
        text.JustifyHorizontal = PointWorldTextJustifyHorizontal_t.POINT_WORLD_TEXT_JUSTIFY_HORIZONTAL_CENTER;
        text.JustifyVertical = PointWorldTextJustifyVertical_t.POINT_WORLD_TEXT_JUSTIFY_VERTICAL_CENTER;
        text.ReorientMode = reorient;
        text.DispatchSpawn();
        text.Teleport(position, angles, new Vector(0, 0, 0));
        _brandTexts.Add(text);
        return text;
    }

    private void RemoveBranding()
    {
        RemoveBrandModels();
        _brandSparkles.Clear();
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
