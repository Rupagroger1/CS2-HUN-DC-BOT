// A CS2HUN.HU falfelirat helyének próbája kamu pályákon (Arena/BrandGeometry.cs). A pálya domború testekből (síkokkal
// határolt „brush”-okból) áll, a sugárkövetés ezeken fut, mint a játékban. A három hibás eset (2026-12-04, a tulajdonos
// képei): mélyedés és kiugrás az oldalfalon, ferde (dőlő és görbe) havas fal, a középső nagy fedezék.
using CS2HUN.Arena;

internal sealed class Brush
{
    public readonly List<(V3 N, float D)> Planes = new();

    public Brush Plane(V3 normal, V3 point)
    {
        var n = normal.Normalized();
        Planes.Add((n, n.Dot(point)));
        return this;
    }

    public static Brush Box(float x0, float y0, float z0, float x1, float y1, float z1) => new Brush()
        .Plane(new V3(1, 0, 0), new V3(x1, 0, 0)).Plane(new V3(-1, 0, 0), new V3(x0, 0, 0))
        .Plane(new V3(0, 1, 0), new V3(0, y1, 0)).Plane(new V3(0, -1, 0), new V3(0, y0, 0))
        .Plane(new V3(0, 0, 1), new V3(0, 0, z1)).Plane(new V3(0, 0, -1), new V3(0, 0, z0));

    public bool Contains(V3 p) => Planes.All(pl => pl.N.Dot(p) <= pl.D + 0.01f);

    // A sugár (a → b) belépése: t ∈ [0, 1] és a belépő sík normálja, vagy null.
    public (float T, V3 N)? Enter(V3 a, V3 b)
    {
        var d = b - a;
        float enter = 0f, exit = 1f;
        V3? normal = null;
        foreach (var (n, dist) in Planes)
        {
            var denom = n.Dot(d);
            var gap = dist - n.Dot(a);
            if (MathF.Abs(denom) < 1e-6f)
            {
                if (gap < 0f) return null;
                continue;
            }
            var t = gap / denom;
            if (denom < 0f)
            {
                if (t > enter) { enter = t; normal = n; }
            }
            else if (t < exit) exit = t;
            if (enter > exit) return null;
        }
        return normal is { } hitNormal ? (enter, hitNormal) : null;
    }
}

internal sealed class FakeWorld
{
    public readonly List<Brush> Brushes = new();
    public int Rays;

    public FakeWorld Add(Brush brush)
    {
        Brushes.Add(brush);
        return this;
    }

    public RayHit Trace(V3 a, V3 b)
    {
        Rays++;
        if (Brushes.Any(brush => brush.Contains(a))) return new RayHit(true, 0f, new V3());
        var best = 1f;
        var normal = new V3();
        foreach (var brush in Brushes)
        {
            if (brush.Enter(a, b) is { } hit && hit.T < best)
            {
                best = hit.T;
                normal = hit.N;
            }
        }
        return new RayHit(false, best, normal);
    }

    // Egy téglalap alakú terem (x: ±halfWidth, y: ±halfLength) a (cx, cy) körül: padló, négy fal, a kezdőhelyek az y
    // tengelyen. A falak 32 vastagok; a walls dönti el, melyik falat rakja ki (a ferde/görbe falat a próba külön adja).
    public FakeWorld Room(float cx, float cy, float halfWidth, float halfLength, float wallHeight = 320f, bool plusX = true,
        bool minusX = true, float sideHeight = -1f)
    {
        var side = sideHeight < 0 ? wallHeight : sideHeight;
        Add(Brush.Box(cx - halfWidth - 64, cy - halfLength - 64, -32, cx + halfWidth + 64, cy + halfLength + 64, 0));
        if (plusX) Add(Brush.Box(cx + halfWidth, cy - halfLength - 32, 0, cx + halfWidth + 32, cy + halfLength + 32, side));
        if (minusX) Add(Brush.Box(cx - halfWidth - 32, cy - halfLength - 32, 0, cx - halfWidth, cy + halfLength + 32, side));
        Add(Brush.Box(cx - halfWidth - 32, cy + halfLength, 0, cx + halfWidth + 32, cy + halfLength + 32, wallHeight));
        Add(Brush.Box(cx - halfWidth - 32, cy - halfLength - 32, 0, cx + halfWidth + 32, cy - halfLength, wallHeight));
        return this;
    }
}

internal static class BrandScenarios
{
    // A felirat mérete a játék alapbeállításával (112 × 0,16; zászlós sávokkal), ahogy az ArenaBranding.cs számolja.
    private const float Em = 112f * 0.16f;
    private static readonly float Width = MathF.Max(BrandGeometry.EstimateWidthEm("CS2HUN.HU"), BrandGeometry.EstimateWidthEm("▬▬▬▬▬▬▬")) * Em;
    private static readonly float Height = 2f * Em * 0.9f + Em;

    private static ArenaSpots Arena(int number, float x, float y, float halfLength, float spawnInset = 100f) =>
        new(number, new[] { new SpawnSpot(number * 2, true, x, y + halfLength - spawnInset, 8f, 270f) },
            new[] { new SpawnSpot(number * 2 + 1, false, x, y - halfLength + spawnInset, 8f, 90f) });

    // A felirat nem lóg bele a falba (a síkja előtt a felirat területén semmi), és legfeljebb maxGap-re van a faltól.
    private static (bool Ok, string Detail) Flush(FakeWorld world, SignPlacement sign, float maxGap)
    {
        for (var i = 0; i <= 10; i++)
        {
            for (var j = 0; j <= 4; j++)
            {
                var u = (i / 10f - 0.5f) * Width;
                var v = (j / 4f - 0.5f) * Height;
                var front = sign.At(u, v, 30f);
                var behind = world.Trace(front, sign.At(u, v, 0f));
                if (behind.StartSolid || behind.Hit) return (false, $"belelóg ({u:0},{v:0})");
                var wall = world.Trace(front, sign.At(u, v, -maxGap));
                if (!wall.Hit) return (false, $"messze a faltól ({u:0},{v:0})");
            }
        }
        return (true, "");
    }

    private static string Describe(SignPlacement? sign) => sign == null ? "nincs" : $"{sign.Key} {sign.Center} n{sign.Normal.X:0.00},{sign.Normal.Y:0.00},{sign.Normal.Z:0.00} views {sign.Views} gap {sign.Gap:0.0}";

    public static void Run(Action<string, bool, string> check)
    {
        // Szögek: a felirat síkjából számolt szög visszaadja ugyanazt a síkot (a játék így forgatja a point_worldtextet).
        var angleOk = true;
        var random = new Random(3);
        for (var k = 0; k < 200 && angleOk; k++)
        {
            var right = new V3((float)random.NextDouble() * 2 - 1, (float)random.NextDouble() * 2 - 1, ((float)random.NextDouble() * 2 - 1) * 0.3f).Normalized();
            var guess = new V3(0, 0, 1);
            var up = (guess - right * guess.Dot(right)).Normalized();
            var normal = right.Cross(up);
            var (pitch, yaw, roll) = BrandGeometry.AnglesFor(right, up, normal);
            var (f, l, u) = BrandGeometry.VectorsFor(pitch, yaw, roll);
            angleOk = (f - right).Length < 1e-3f && (l - up).Length < 1e-3f && (u - normal).Length < 1e-3f;
        }
        var (wp, wy, wr) = BrandGeometry.AnglesFor(new V3(0, -1, 0), new V3(0, 0, 1), new V3(-1, 0, 0));
        check("felirat: a szög visszaadja a felirat síkját; az x+ falon (néző +x felé) 0, -90, 90 (mint a régi változatban)",
            angleOk && MathF.Abs(wp) < 0.01f && MathF.Abs(wy + 90f) < 0.01f && MathF.Abs(wr - 90f) < 0.01f, $"{wp} {wy} {wr}");

        // 1. Sima terem, 16 egyforma aréna (4 × 4, 3000 egységenként): mindenhol ugyanott, az x+ oldalfal közepén.
        {
            var world = new FakeWorld();
            var arenas = new List<ArenaSpots>();
            for (var a = 0; a < 16; a++)
            {
                var (cx, cy) = (a % 4 * 3000f, a / 4 * 3000f);
                world.Room(cx, cy, 200f, 800f);
                arenas.Add(Arena(a + 1, cx, cy, 800f));
            }
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var plan = planner.Plan(arenas);
            var first = plan.GetValueOrDefault(0);
            var same = plan.Count == 16 && plan.All(p => MathF.Abs(p.Value.Center.X - (p.Key % 4 * 3000f + 198.5f)) < 0.6f
                && MathF.Abs(p.Value.Center.Y - p.Key / 4 * 3000f) < 0.6f && MathF.Abs(p.Value.Center.Z - 110f) < 0.6f
                && p.Value.Key == "oldalfal+ közép 110");
            check("felirat: sima teremben mind a 16 arénán ugyanott (az x+ oldalfal közepén, 110 magasan, 1,5-re a faltól)",
                same && planner.ChosenKey == "oldalfal+ közép 110", Describe(first) + " / " + string.Join(" | ", planner.Notes));
            var (ok, detail) = first == null ? (false, "nincs") : Flush(world, first, 4f);
            check("felirat: sima falon a falra simul, nem lóg bele", ok, detail);
            check($"felirat: a keresés gyors (16 arénán {planner.Traces} sugár)", planner.Traces < 20000, planner.Traces.ToString());
        }

        // 2. Az 1. kép: az oldalfalak alsó része 24 egységgel kiugrik (a lépcső 125 magasan), a fal közepén egy mélyedés,
        //    a kezdőhely és a közép között egy pillér. A felirat nem lóghat át a lépcsőn, a mélyedésen vagy a pilléren.
        {
            var world = new FakeWorld().Room(0, 0, 200f, 800f);
            foreach (var sign in new[] { 1f, -1f })
            {
                world.Add(Brush.Box(sign > 0 ? 176f : -200f, -800f, 0f, sign > 0 ? 200f : -176f, 800f, 125f));
                // Pillér 300 egységre a középtől (mindkét irányban).
                world.Add(Brush.Box(sign > 0 ? 170f : -200f, 280f, 0f, sign > 0 ? 200f : -170f, 330f, 320f));
                world.Add(Brush.Box(sign > 0 ? 170f : -200f, -330f, 0f, sign > 0 ? 200f : -170f, -280f, 320f));
            }
            // A felső fal közepén egy 120 széles, 40 mély mélyedés (a falat kivágni nem tudjuk: a mélyedés két oldala
            // kiugrásként: a közép 40-nel hátrébb van, mint a két szél).
            var world2 = new FakeWorld().Room(0, 0, 240f, 800f);
            world2.Add(Brush.Box(200f, -800f, 0f, 240f, -60f, 320f)).Add(Brush.Box(200f, 60f, 0f, 240f, 800f, 320f));
            world2.Add(Brush.Box(-240f, -800f, 0f, -200f, -60f, 320f)).Add(Brush.Box(-240f, 60f, 0f, -200f, 800f, 320f));
            foreach (var (name, w) in new[] { ("lépcsős fal + pillérek", world), ("mélyedés a fal közepén", world2) })
            {
                var planner = new BrandPlanner(w.Trace, Width, Height);
                var plan = planner.Plan(new[] { Arena(1, 0, 0, 800f) });
                var sign = plan.GetValueOrDefault(0);
                var (ok, detail) = sign == null ? (false, "nincs felirat") : Flush(w, sign, 4f);
                check($"felirat ({name}): sík falrészre kerül, nem lóg át a lépcsőn/mélyedésen", ok,
                    Describe(sign) + " " + detail + " / " + string.Join(" | ", planner.Notes));
            }
        }

        // 3. A 2. kép: ferde (dőlő) havas fal: az x+ fal alja jön be a terembe (alul 100-nál, 300 magasan 205-nél), és egy
        //    görbe fal (sokszögként, a közepe 40-nel bejjebb) a másik oldalon. A felirat a dőlő falra simul, nem lóg bele.
        {
            var world = new FakeWorld().Room(0, 0, 200f, 800f, plusX: false, minusX: false);
            // Dőlő fal: a fal síkja x = 100 + 0,35·z (alul van közelebb, mint egy hófal).
            world.Add(new Brush().Plane(new V3(-1f, 0f, 0.35f), new V3(100f, 0f, 0f)).Plane(new V3(1, 0, 0), new V3(400f, 0, 0))
                .Plane(new V3(0, 1, 0), new V3(0, 832f, 0)).Plane(new V3(0, -1, 0), new V3(0, -832f, 0))
                .Plane(new V3(0, 0, 1), new V3(0, 0, 320f)).Plane(new V3(0, 0, -1), new V3(0, 0, 0)));
            // Görbe fal a -x oldalon: 20 széles függőleges darabok, x = -200 + y²/(2·400) (a közepe jön legjobban be).
            for (var y = -800f; y < 800f; y += 20f)
            {
                var mid = y + 10f;
                var face = -160f - MathF.Min(mid * mid / 800f, 40f);
                world.Add(Brush.Box(-420f, y, 0f, face, y + 20f, 320f));
            }
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var plan = planner.Plan(new[] { Arena(1, 0, 0, 800f) });
            var sign = plan.GetValueOrDefault(0);
            var (ok, detail) = sign == null ? (false, "nincs felirat") : Flush(world, sign, 6f);
            check("felirat (ferde és görbe havas fal): a falra simul, nem lóg bele", ok, Describe(sign) + " " + detail + " / " + string.Join(" | ", planner.Notes));
            check("felirat (dőlő fal): a felirat a fallal együtt dől (a teteje hátrébb van)",
                sign != null && sign.Key.StartsWith("oldalfal+") && sign.Up.X > 0.25f && sign.Up.X < 0.45f && MathF.Abs(sign.Normal.Z) > 0.25f,
                Describe(sign));
        }

        // 3b. am_winterbound (2026-12-05, a tulajdonos képe: „ez még mindig rossz helyen van, kerüljön lentebb, középre”): az
        //     oldalfalak közepén ablak (95 és 230 között, 120 széles), a felirat ezért eddig az ablak fölé, 170-re került.
        //     Most az ablak alá: középre, lentebb, az ablakba nem lóg bele.
        {
            var world = new FakeWorld().Room(0, 0, 200f, 800f, plusX: false, minusX: false);
            foreach (var sign in new[] { 1f, -1f })
            {
                var (x0, x1) = sign > 0 ? (200f, 232f) : (-232f, -200f);
                world.Add(Brush.Box(x0, -832f, 0f, x1, 832f, 95f));
                world.Add(Brush.Box(x0, -832f, 230f, x1, 832f, 320f));
                world.Add(Brush.Box(x0, -832f, 95f, x1, -60f, 230f));
                world.Add(Brush.Box(x0, 60f, 95f, x1, 832f, 230f));
            }
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var plan = planner.Plan(new[] { Arena(1, 0, 0, 800f) });
            var sign1 = plan.GetValueOrDefault(0);
            var (ok, detail) = sign1 == null ? (false, "nincs felirat") : Flush(world, sign1, 4f);
            check("felirat (ablak a fal közepén): az ablak alá kerül, középre, nem fölé (am_winterbound)",
                ok && sign1 != null && sign1.Key.Contains("közép") && !sign1.Key.Contains("170") && sign1.Center.Z + Height / 2f <= 95f
                && MathF.Abs(sign1.Center.Y) < 1f, Describe(sign1) + " " + detail + " / " + string.Join(" | ", planner.Notes));
            // A falprofil a naplóban az ablakot mutatja (100 és 220 között nincs fal), alatta és fölötte 200-ra a fal.
            var profile = planner.Profiles.FirstOrDefault() ?? "";
            check("felirat (ablak a fal közepén): a falprofil mutatja az ablakot", planner.Profiles.Count == 9
                && planner.Profiles.Contains("oldalfal+ közép 90 arénánként – lyuk: 1") && planner.Profiles.Count(p => p.Contains("arénánként – jó: 1")) >= 1
                && profile.Contains("10…90: 200") && profile.Contains("100…220: -") && profile.Contains("230…300: 200"), string.Join(" | ", planner.Profiles));
        }

        // 3c. am_winterbound, a 7–16. aréna (2026-12-05): az aréna közepén egy 120 széles, 145 magas fedezék, a falon ablak
        //     (a sugárnak sík fal), és a „−” oldalon a falnál is egy keskeny tárgy. Beállított hellyel (MapSigns: „oldalfal+ közép 80”) a felirat a fedezék mögé, a falra kerül 80-ra;
        //     beállítás nélkül a régi viselkedés marad (a fedezék mögé nem néz, a felirat nem 80-ra kerül).
        {
            var world = new FakeWorld().Room(0, 0, 300f, 800f);
            world.Add(Brush.Box(-60f, -60f, 0f, 60f, 60f, 145f));
            world.Add(Brush.Box(-300f, -60f, 0f, -240f, 60f, 145f));
            var planner = new BrandPlanner(world.Trace, Width, Height, "oldalfal+ közép 80");
            var sign1 = planner.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            var (ok, detail) = sign1 == null ? (false, "nincs felirat") : Flush(world, sign1, 4f);
            check("felirat (középső fedezék, MapSigns oldalfal+ közép 80): a fedezék mögött a falon, 80 magasan, középen (am_winterbound)",
                ok && sign1 != null && sign1.Key.EndsWith("közép 80") && MathF.Abs(sign1.Center.Z - 80f) < 1f
                && sign1.Key.Contains("+") && MathF.Abs(sign1.Center.X - 300f) < 3f && MathF.Abs(sign1.Center.Y) < 1f,
                Describe(sign1) + " " + detail + " / " + string.Join(" | ", planner.Notes));
            var plain = new BrandPlanner(world.Trace, Width, Height);
            var sign2 = plain.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("felirat (középső fedezék, beállítás nélkül): a régi viselkedés, nem a fedezék mögé 80-ra",
                sign2 != null && !sign2.Key.Contains("közép 80") && plain.Candidates[0].Key == "oldalfal+ közép 110",
                Describe(sign2) + " / " + string.Join(" | ", plain.Notes));
            // A „−” oldal beállítva: ez a jelölt kerül előre (am_winterbound: az ablakos fal a „−”).
            var minus = new BrandPlanner(world.Trace, Width, Height, "oldalfal- közép 80");
            var sign3 = minus.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("felirat (MapSigns oldalfal- közép 80): a „−” oldal 80-as jelöltje kerül előre, egyszer",
                sign3 != null && minus.Candidates[0].Key == "oldalfal- közép 80" && minus.Candidates.Count(c => c.Key == "oldalfal- közép 80") == 1,
                Describe(sign3) + " / " + string.Join(" | ", minus.Notes));
            check("felirat: a MapSigns hibás értéke nem számít", BrandPlanner.ParsePreferred("oldalfal közép 80") == null
                && BrandPlanner.ParsePreferred("végfal+ 150") == null && BrandPlanner.ParsePreferred("oldalfal- közép 5") == null
                && BrandPlanner.ParsePreferred(" oldalfal- közép 80 ") == (-1, 80f), "");
        }

        // 3f. am_banana_kat (2026-12-10, a tulajdonos képe): a tábla a kezdőhely mögötti falra kerüljön („végfal+ 170”). A „+”
        //     a CT→T irányban van: a T kezdőhely mögötti fal (itt y = −800). Beállítás nélkül az oldalfalra kerülne; ahol a
        //     végfal túl alacsony, a szokásos sorrend dönt.
        {
            var world = new FakeWorld().Room(0, 0, 300f, 800f);
            var planner = new BrandPlanner(world.Trace, Width, Height, "végfal+ 170");
            var sign1 = planner.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            var (ok, detail) = sign1 == null ? (false, "nincs felirat") : Flush(world, sign1, 4f);
            check("neon tábla (MapSigns végfal+ 170): a T kezdőhely mögötti falon, 170 magasan, középen (am_banana_kat)",
                ok && sign1 != null && sign1.Key == "végfal+ 170" && MathF.Abs(sign1.Center.Y + 800f) < 3f
                && MathF.Abs(sign1.Center.Z - 170f) < 1f && MathF.Abs(sign1.Center.X) < 1f && planner.Candidates[0].Key == "végfal+ 170"
                && planner.Candidates.Count(c => c.Key == "végfal+ 170") == 1,
                Describe(sign1) + " " + detail + " / " + string.Join(" | ", planner.Notes));
            var minus = new BrandPlanner(world.Trace, Width, Height, "végfal- 150");
            var sign2 = minus.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("neon tábla (MapSigns végfal- 150): a CT kezdőhely mögötti falon; a 150-es végfal-jelölt csak egyszer szerepel",
                sign2 != null && sign2.Key == "végfal- 150" && MathF.Abs(sign2.Center.Y - 800f) < 3f
                && minus.Candidates.Count(c => c.Key == "végfal- 150") == 1, Describe(sign2));
            var plain = new BrandPlanner(world.Trace, Width, Height);
            var sign3 = plain.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("neon tábla (beállítás nélkül): a régi viselkedés, az oldalfalra", sign3 != null && sign3.Key.StartsWith("oldalfal"), Describe(sign3));
            var low = new FakeWorld().Room(0, 0, 300f, 800f, wallHeight: 100f, sideHeight: 320f);
            var fallback = new BrandPlanner(low.Trace, Width, Height, "végfal+ 170");
            var sign4 = fallback.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("neon tábla (MapSigns végfal+ 170, alacsony végfal): a szokásos sorrend, az oldalfalra",
                sign4 != null && sign4.Key.StartsWith("oldalfal"), Describe(sign4) + " / " + string.Join(" | ", fallback.Notes));
            check("neon tábla (MapSigns, nem az lett): a napló megmondja, miért nem a beállított hely",
                fallback.Profiles.Contains("beállított hely (végfal+ 170), 1. aréna: nincs fal")
                && !planner.Profiles.Any(p => p.StartsWith("beállított hely")), string.Join(" | ", fallback.Profiles));
            check("neon tábla: a végfal-beállítás értelmezése", BrandPlanner.ParsePreferredEndWall(" végfal+ 170 ") == (1, 170f)
                && BrandPlanner.ParsePreferredEndWall("végfal- 150") == (-1, 150f) && BrandPlanner.ParsePreferredEndWall("végfal 170") == null
                && BrandPlanner.ParsePreferredEndWall("végfal+ 5") == null && BrandPlanner.ParsePreferredEndWall("oldalfal- közép 80") == null, "");
        }

        // 3g. am_banana_kat (2026-12-10): a beállított végfal elé fal áll, csak a T kezdőhelyről látszik (egy nézőpont), majd
        //     sehonnan. A beállított helyen nincs láthatósági feltétel; a többi jelöltnek továbbra is kettő kell.
        {
            var world = new FakeWorld().Room(0, 0, 300f, 800f);
            world.Add(Brush.Box(-300f, -500f, 0f, 300f, -480f, 320f));
            var planner = new BrandPlanner(world.Trace, Width, Height, "végfal+ 170");
            var sign1 = planner.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("neon tábla (MapSigns végfal+ 170, csak a T felől látszik): a beállított helynek egy nézőpont is elég",
                sign1 != null && sign1.Key == "végfal+ 170" && sign1.Views == 1 && MathF.Abs(sign1.Center.Y + 800f) < 3f,
                Describe(sign1) + " / " + string.Join(" | ", planner.Notes));
            var plain = new BrandPlanner(world.Trace, Width, Height);
            var sign2 = plain.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("neon tábla (beállítás nélkül, ugyanott): egy nézőpontú helyre nem kerül", sign2 == null || sign2.Views >= 2, Describe(sign2));
            world.Add(Brush.Box(-300f, -730f, 0f, 300f, -720f, 160f));
            var hiddenAll = new BrandPlanner(world.Trace, Width, Height, "végfal+ 170");
            var sign3 = hiddenAll.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("neon tábla (MapSigns végfal+ 170, sehonnan nem látszik): a beállított helyre így is kikerül",
                sign3 != null && sign3.Key == "végfal+ 170" && sign3.Views == 0 && MathF.Abs(sign3.Center.Y + 800f) < 3f,
                Describe(sign3) + " / " + string.Join(" | ", hiddenAll.Notes));
        }

        // 3e. am_winterbound, 14. aréna (2026-12-05): az ablakos fal előtt 50 egységgel egy 145 magas, széles fal. A beállított
        //     hely (80) erre kerül (a fal mögötte 128 egységen belül folytatódik), nem kap „alacsony fal” hibát.
        {
            var world = new FakeWorld().Room(0, 0, 300f, 800f);
            world.Add(Brush.Box(220f, -400f, 0f, 250f, 400f, 145f));
            var planner = new BrandPlanner(world.Trace, Width, Height, "oldalfal+ közép 80");
            var sign1 = planner.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            check("felirat (MapSigns, a fal előtt alacsonyabb fal): a beállított helyre, az alacsonyabb fal elejére",
                sign1 != null && sign1.Key == "oldalfal+ közép 80" && MathF.Abs(sign1.Center.X - 220f) < 3f && MathF.Abs(sign1.Center.Z - 80f) < 1f,
                Describe(sign1) + " / " + string.Join(" | ", planner.Notes));
        }

        // 3d. Pályaátnézés (2026-12-05): nyolc egyforma aréna. A 2.-ban a „+” fal közepét két oszlop takarja a kezdőhelyek
        //     felől (csak középről látszik): ott más hely kell, és a napló megmondja, melyik nézőpontból mi takarja. A 3.-ban
        //     a fal előtt egy keskeny oszlop áll: a választott hely a mögötte lévő falra kerül (mint a többi arénában).
        {
            var world = new FakeWorld();
            for (var i = 0; i < 8; i++) world.Room(i * 1000f, 0, 200f, 800f);
            world.Add(Brush.Box(1100f, 100f, 0f, 1150f, 250f, 300f));
            world.Add(Brush.Box(1100f, -250f, 0f, 1150f, -100f, 300f));
            world.Add(Brush.Box(2100f, -30f, 0f, 2130f, 30f, 300f));
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var plan = planner.Plan(Enumerable.Range(0, 8).Select(i => Arena(i + 1, i * 1000f, 0, 800f)).ToList());
            var hidden = planner.Profiles.FirstOrDefault(p => p.Contains("takarva, 2. aréna")) ?? "";
            check("felirat (pályaátnézés): a takart arénánál a napló megmondja, honnan mi takarja",
                planner.ChosenKey == "oldalfal+ közép 110" && hidden.Contains("¼ takarja") && hidden.Contains("¾ takarja") && hidden.Contains("CT ferdén")
                && plan.GetValueOrDefault(1)?.Key != "oldalfal+ közép 110", hidden + " / " + string.Join(" | ", planner.Profiles));
            var third = plan.GetValueOrDefault(2);
            check("felirat (pályaátnézés): a fal előtti keskeny oszlop mögé, a választott helyre kerül",
                third != null && third.Key == "oldalfal+ közép 110" && MathF.Abs(third.Center.X - 2200f) < 3f,
                Describe(third) + " / " + string.Join(" | ", planner.Profiles));
        }

        // 4. A 3. kép: alacsony (100 magas) oldalfalak, a középen a CT felé tolt nagy fedezék (240 × 240, 200 magas),
        //    magas végfalak; az arénák egymás mellett 600 egységenként. A felirat nem kerülhet a fedezékre és a szomszéd
        //    aréna falára sem: a kezdőhely mögötti falra kerül, és a túloldali kezdőhelyről a fedezék fölött is látszik.
        {
            var world = new FakeWorld();
            var arenas = new List<ArenaSpots>();
            for (var a = 0; a < 4; a++)
            {
                var cx = a * 600f;
                world.Room(cx, 0f, 200f, 700f, wallHeight: 420f, sideHeight: 100f);
                world.Add(Brush.Box(cx - 120f, 60f, 0f, cx + 120f, 300f, 200f));
                arenas.Add(Arena(a + 1, cx, 0f, 700f));
            }
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var plan = planner.Plan(arenas);
            var sign = plan.GetValueOrDefault(0);
            var behindSpawn = plan.Count == 4 && plan.Values.All(s => MathF.Abs(s.Center.Y) > 690f && s.Key.StartsWith("végfal"));
            check("felirat (középső fedezék, alacsony oldalfal): a kezdőhely mögötti falra kerül, nem a fedezékre",
                behindSpawn, Describe(sign) + " / " + string.Join(" | ", planner.Notes));
            var (ok, detail) = sign == null ? (false, "nincs felirat") : Flush(world, sign, 4f);
            check("felirat (középső fedezék): a végfalra simul", ok, detail);
            check("felirat (középső fedezék): az arénából legalább két pontról látszik", sign is { Views: >= 2 }, Describe(sign));
        }

        // 5. Elforgatott aréna (mint a Redline két arénája): 30°-kal elforgatott terem; a felirat a fal síkjára simul.
        {
            var world = new FakeWorld();
            const float angle = 30f * MathF.PI / 180f;
            var ex = new V3(MathF.Cos(angle), MathF.Sin(angle), 0f);
            var ey = new V3(-MathF.Sin(angle), MathF.Cos(angle), 0f);
            Brush Rotated(float x0, float y0, float x1, float y1, float z1) => new Brush()
                .Plane(ex, ex * x1).Plane(-ex, ex * x0).Plane(ey, ey * y1).Plane(-ey, ey * y0)
                .Plane(new V3(0, 0, 1), new V3(0, 0, z1)).Plane(new V3(0, 0, -1), new V3(0, 0, -32f));
            world.Add(Rotated(-300, -900, 300, 900, 0f));
            world.Add(Rotated(200, -832, 232, 832, 320f)).Add(Rotated(-232, -832, -200, 832, 320f));
            world.Add(Rotated(-232, 800, 232, 832, 320f)).Add(Rotated(-232, -832, 232, -800, 320f));
            var ct = ey * 700f;
            var tt = ey * -700f;
            var arena = new ArenaSpots(1, new[] { new SpawnSpot(0, true, ct.X, ct.Y, 8f, 0f) }, new[] { new SpawnSpot(1, false, tt.X, tt.Y, 8f, 0f) });
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var sign = planner.Plan(new[] { arena }).GetValueOrDefault(0);
            var (ok, detail) = sign == null ? (false, "nincs felirat") : Flush(world, sign, 4f);
            var aligned = sign != null && MathF.Abs(MathF.Abs(sign.Normal.Dot(ex)) - 1f) < 0.01f;
            check("felirat (elforgatott terem): a fal síkjára simul", ok && aligned, Describe(sign) + " " + detail);
        }

        // 5b. Széles aréna (am_map, 2026-12-04: a fele kapott feliratot): az oldalfal 720 egységre a kezdőhelyek tengelyétől,
        //     a kezdőhelyek 600 egységre egymástól. És egy terem, amelyben a kezdőhelyek átlósan állnak (Redline): a fal a
        //     kezdőhelyek tengelyéhez képest ferde, a felirat a fal síkjára fordul.
        {
            var world = new FakeWorld().Room(0, 0, 720f, 500f);
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var sign = planner.Plan(new[] { Arena(1, 0, 0, 400f) }).GetValueOrDefault(0);
            var (ok, detail) = sign == null ? (false, "nincs felirat") : Flush(world, sign, 4f);
            check("felirat (széles aréna, messzi oldalfal): az oldalfalra kerül", ok && sign!.Key.StartsWith("oldalfal"), Describe(sign) + " " + detail
                + " / " + string.Join(" | ", planner.Notes));

            var diagonal = new FakeWorld().Room(0, 0, 500f, 500f);
            var arena = new ArenaSpots(1, new[] { new SpawnSpot(0, true, 300f, 300f, 8f, 0f) }, new[] { new SpawnSpot(1, false, -300f, -300f, 8f, 0f) });
            var diagonalPlanner = new BrandPlanner(diagonal.Trace, Width, Height);
            var diagonalSign = diagonalPlanner.Plan(new[] { arena }).GetValueOrDefault(0);
            var (dOk, dDetail) = diagonalSign == null ? (false, "nincs felirat") : Flush(diagonal, diagonalSign, 4f);
            var wallAligned = diagonalSign != null && (MathF.Abs(MathF.Abs(diagonalSign.Normal.X) - 1f) < 0.01f || MathF.Abs(MathF.Abs(diagonalSign.Normal.Y) - 1f) < 0.01f);
            check("felirat (átlós kezdőhelyek): a fal síkjára simul", dOk && wallAligned, Describe(diagonalSign) + " " + dDetail
                + " / " + string.Join(" | ", diagonalPlanner.Notes));
        }

        // 5c. Érdes, sziklás fal (Redline, 2026-12-04): a falon 20 egységenként váltakozva 12 egységes kiugrások, sehol nincs
        //     8 egységen belül sík rész. A második körben (legfeljebb 16 egység) kap feliratot, a kiugrások elé.
        {
            var world = new FakeWorld().Room(0, 0, 220f, 800f, plusX: false, minusX: false);
            foreach (var sign in new[] { 1f, -1f })
            {
                world.Add(Brush.Box(sign > 0 ? 220f : -252f, -832f, 0f, sign > 0 ? 252f : -220f, 832f, 320f));
                for (var y = -800f; y < 800f; y += 40f)
                {
                    world.Add(Brush.Box(sign > 0 ? 208f : -220f, y, 0f, sign > 0 ? 220f : -208f, y + 20f, 320f));
                }
            }
            // A végfalak is érdesek.
            foreach (var end in new[] { 1f, -1f })
            {
                for (var x = -220f; x < 220f; x += 40f)
                {
                    world.Add(Brush.Box(x, end > 0 ? 788f : -800f, 0f, x + 20f, end > 0 ? 800f : -788f, 320f));
                }
            }
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var sign0 = planner.Plan(new[] { Arena(1, 0, 0, 800f) }).GetValueOrDefault(0);
            var (ok, detail) = sign0 == null ? (false, "nincs felirat") : Flush(world, sign0, 16f);
            check("felirat (érdes fal): a második körben kap helyet, a kiugrások elé (nem lóg bele)", ok && sign0!.Key.EndsWith("(érdes fal)"),
                Describe(sign0) + " " + detail);
        }

        // 6. Ahol nincs sík fal (nyitott tér, csak görbe sziklák), ott nincs felirat – inkább semmi, mint egy hibás.
        {
            var world = new FakeWorld().Add(Brush.Box(-2000, -2000, -32, 2000, 2000, 0));
            for (var k = 0; k < 40; k++)
            {
                var a = k * MathF.PI * 2 / 40f;
                var r = 600f + 120f * MathF.Sin(k * 1.7f);
                world.Add(Brush.Box(MathF.Cos(a) * r - 20, MathF.Sin(a) * r - 20, 0, MathF.Cos(a) * r + 20, MathF.Sin(a) * r + 20, 60f + k % 3 * 90f));
            }
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var plan = planner.Plan(new[] { Arena(1, 0, 0, 500f) });
            var ok = plan.Count == 0 || plan.Values.All(s => Flush(world, s, 8f).Ok);
            check("felirat (nincs sík fal): nincs felirat, vagy ha van, a falra simul", ok, Describe(plan.GetValueOrDefault(0)));
        }

        // 7. Redline (2026-12-04, a tulajdonos képe: „minden arénában más helyen van a felirat, pedig csak ezen a helyen kéne”):
        // 16 egyforma aréna (egy oszlop az egyik oldalfal mellett, a CT felőli végén), különböző szögekben elforgatva, néhány
        // tükrözve, néhányban a CT és a T helye felcserélve. A felirat mindegyikben ugyanott legyen az arénához képest.
        {
            var world = new FakeWorld();
            var arenas = new List<ArenaSpots>();
            var pillars = new List<V3>();
            for (var a = 0; a < 16; a++)
            {
                var angle = new[] { 0f, 90f, 180f, 270f, 18f, 107f, 200f, 333f }[a % 8] * MathF.PI / 180f;
                var mirror = a % 5 == 3;
                var swap = a % 7 == 5;
                var (ox, oy) = (a % 4 * 4000f, a / 4 * 4000f);
                V3 Dir(V3 l)
                {
                    var x = mirror ? -l.X : l.X;
                    return new V3(x * MathF.Cos(angle) - l.Y * MathF.Sin(angle), x * MathF.Sin(angle) + l.Y * MathF.Cos(angle), l.Z);
                }
                V3 Pos(V3 l) => Dir(l) + new V3(ox, oy, 0f);
                void Box(float x0, float y0, float z0, float x1, float y1, float z1) => world.Add(new Brush()
                    .Plane(Dir(new V3(1, 0, 0)), Pos(new V3(x1, 0, 0))).Plane(Dir(new V3(-1, 0, 0)), Pos(new V3(x0, 0, 0)))
                    .Plane(Dir(new V3(0, 1, 0)), Pos(new V3(0, y1, 0))).Plane(Dir(new V3(0, -1, 0)), Pos(new V3(0, y0, 0)))
                    .Plane(new V3(0, 0, 1), new V3(0, 0, z1)).Plane(new V3(0, 0, -1), new V3(0, 0, z0)));
                Box(-400, -960, -32, 400, 960, 0);
                Box(250, -832, 0, 282, 832, 320);
                Box(-282, -832, 0, -250, 832, 320);
                Box(-282, 800, 0, 282, 832, 320);
                Box(-282, -832, 0, 282, -800, 320);
                Box(110, 380, 0, 250, 520, 300);
                pillars.Add(Pos(new V3(180, 450, 0)));
                var ct = Pos(new V3(0, swap ? -700 : 700, 8));
                var t = Pos(new V3(0, swap ? 700 : -700, 8));
                arenas.Add(new ArenaSpots(a + 1, new[] { new SpawnSpot(a * 2, true, ct.X, ct.Y, ct.Z, 0) }, new[] { new SpawnSpot(a * 2 + 1, false, t.X, t.Y, t.Z, 0) }));
            }
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var plan = planner.Plan(arenas);
            // Az aréna saját (elforgatás és tükrözés előtti) helyéhez képest: a felirat távolsága az oszloptól mindenhol ugyanannyi.
            var distances = Enumerable.Range(0, 16).Select(a => plan.TryGetValue(a, out var sign)
                ? new V3(sign.Center.X - pillars[a].X, sign.Center.Y - pillars[a].Y, 0f).Length : -1f).ToList();
            var same = plan.Count == 16 && distances.All(d => MathF.Abs(d - distances[0]) < 2f);
            check("felirat (Redline: elforgatott, tükrözött, felcserélt arénák): mind a 16 arénában ugyanott az arénához képest",
                same, string.Join(" ", distances.Select(d => d.ToString("0"))) + " / " + string.Join(" | ", planner.Notes));
        }

        // 8. am_map (2026-12-04, a tulajdonos képe: „menjen balrább, ott, ahol régebben volt, pont középen”): a terem falai a
        //    világtengelyekkel párhuzamosak, a kezdőhelyek kb. 17°-ban ferdén állnak. A felirat az oldalfal közepén legyen
        //    (a ferde tengely mentén mért oldalfal kb. 150 egységgel a CT felé csúsztatta).
        {
            var world = new FakeWorld().Room(0, 0, 500f, 800f);
            var arena = new ArenaSpots(1, new[] { new SpawnSpot(0, true, 170f, 560f, 8f, 0f) }, new[] { new SpawnSpot(1, false, -170f, -560f, 8f, 0f) });
            var planner = new BrandPlanner(world.Trace, Width, Height);
            var sign = planner.Plan(new[] { arena }).GetValueOrDefault(0);
            check("felirat (am_map: ferde kezdőhelyek egyenes teremben): az oldalfal közepén, a falra simulva",
                sign != null && MathF.Abs(sign.Center.Y) < 2f && MathF.Abs(MathF.Abs(sign.Center.X) - 498.5f) < 1f && MathF.Abs(sign.Normal.Y) < 0.01f,
                Describe(sign) + " / " + string.Join(" | ", planner.Notes));
        }
    }
}
