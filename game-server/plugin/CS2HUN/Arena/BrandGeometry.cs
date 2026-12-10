// A CS2HUN.HU felirat helyének keresése (ArenaBranding.cs), a CounterStrikeSharp-tól függetlenül, hogy kamu pályán
// (scripts/arena-core-test) is kipróbálható legyen: a falakat egy sugárkövető függvényen át látja.
//
// 2026-12-04, a tulajdonos képei („ezen a három pályán még mindig buggos”): a felirat (1) egy falmélyedés elé került, és
// átlógott a fal kiugrására, a kezdőhelyekről pedig a kiugrás takarta; (2) egy ferde, görbe havas falba belelógott, csak
// a betűk egy része látszott; (3) a középső nagy fedezék oldalára került (azt vette végfalnak), a teteje fölé lógott.
// Az ok mindháromnál ugyanaz: a régi mód csak a felirat közepén nézte a falat. Most:
//   - A felirat teljes területét (a szélein túl egy kis ráhagyással) 9×5 sugárral letapogatja: minden pontban fal kell
//     (nem lyuk, nem kiugró tárgy), és a pontokra illesztett sík körül legfeljebb FlatTolerance egység eltéréssel. A
//     felirat erre a síkra kerül (ha a fal dől, a felirat is vele dől), a legjobban kiugró pont elé – sosem lóg bele.
//   - A végfal a kezdőhely mögött van (a kezdőhelytől kifelé mérve), így a középső fedezék nem lehet végfal.
//   - A felirat egészének (közép és négy sarok) látszania kell az aréna legalább két pontjáról (a kezdőhelyek és a
//     köztük lévő szakasz negyedei, szemmagasságban), nem túl ferdén; és a saját arénájához kell legközelebb lennie (az
//     alacsony falú pályákon ne a szomszéd aréna falára kerüljön).
//   - Pályánként egy hely: a jelöltek közül (oldalfal közepe különböző magasságokban, aztán a kezdőhely mögötti fal,
//     aztán az oldalfal a középtől el) az első, amely az arénák legalább háromnegyedében jó. Ahol az nem jó, ott az
//     első jó jelölt; ahol egy sem, ott nincs felirat (inkább semmi, mint egy hibás).
namespace CS2HUN.Arena;

internal readonly record struct V3(float X, float Y, float Z)
{
    public static V3 operator +(V3 a, V3 b) => new(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
    public static V3 operator -(V3 a, V3 b) => new(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
    public static V3 operator -(V3 a) => new(-a.X, -a.Y, -a.Z);
    public static V3 operator *(V3 a, float k) => new(a.X * k, a.Y * k, a.Z * k);
    public float Dot(V3 b) => X * b.X + Y * b.Y + Z * b.Z;
    public V3 Cross(V3 b) => new(Y * b.Z - Z * b.Y, Z * b.X - X * b.Z, X * b.Y - Y * b.X);
    public float Length => MathF.Sqrt(Dot(this));
    public V3 Normalized()
    {
        var length = Length;
        return length < 1e-6f ? this : this * (1f / length);
    }
    public override string ToString() => $"({X:0},{Y:0},{Z:0})";
}

// Egy sugár eredménye: a kezdőpont a falban van-e, és a sugár hányad részénél ért falat (1 = nem ért).
internal readonly record struct RayHit(bool StartSolid, float Fraction, V3 Normal)
{
    public bool Hit => !StartSolid && Fraction < 1f;
}

// Egy felirat helye: a közepe, a síkja (Right: a betűk iránya balról jobbra, Up: a betűk teteje felé, Normal: a néző
// felé), hány nézőpontból látszik, és a falhoz mért legnagyobb hézag.
internal sealed record SignPlacement(int Arena, string Key, V3 Center, V3 Right, V3 Up, V3 Normal, int Views, float Gap)
{
    public V3 At(float right, float up, float forward = 0f) => Center + Right * right + Up * up + Normal * forward;

    // A point_worldtext szöge (pitch, yaw, roll): a helyi X a betűk iránya, Y a betűk teteje, Z a néző felé.
    public (float Pitch, float Yaw, float Roll) Angles => BrandGeometry.AnglesFor(Right, Up, Normal);

    // A neon tábla modelljének szöge: a modell lapja a helyi Y–Z síkban van és +X felé néz (a néző felé), a betűk +Y
    // irányban futnak (scripts/render-neon-sign.js). Így helyi X = Normal, Y = Right, Z = Up. Az offset (pitch, yaw, roll)
    // ezen felül a modell saját tengelyei körül forgat (ha a ModelDoc másképp fordítja be).
    public (float Pitch, float Yaw, float Roll) ModelAngles(float pitch = 0f, float yaw = 0f, float roll = 0f)
    {
        var (f, l, u) = BrandGeometry.VectorsFor(pitch, yaw, roll);
        V3 ToWorld(V3 local) => Normal * local.X + Right * local.Y + Up * local.Z;
        return BrandGeometry.AnglesFor(ToWorld(f), ToWorld(l), ToWorld(u));
    }
}

internal static class BrandGeometry
{
    // A Source AngleVectors fordítottja: forward = helyi X, left = helyi Y, up = helyi Z.
    public static (float Pitch, float Yaw, float Roll) AnglesFor(V3 forward, V3 left, V3 up)
    {
        const float deg = 180f / MathF.PI;
        var pitch = -MathF.Asin(Math.Clamp(forward.Z, -1f, 1f)) * deg;
        var yaw = MathF.Atan2(forward.Y, forward.X) * deg;
        var roll = MathF.Atan2(left.Z, up.Z) * deg;
        return (pitch, yaw, roll);
    }

    // A Source AngleVectors: (forward, left, up) a szögekből – a próbához (a fenti fordítottja-e).
    public static (V3 Forward, V3 Left, V3 Up) VectorsFor(float pitch, float yaw, float roll)
    {
        const float rad = MathF.PI / 180f;
        float sp = MathF.Sin(pitch * rad), cp = MathF.Cos(pitch * rad);
        float sy = MathF.Sin(yaw * rad), cy = MathF.Cos(yaw * rad);
        float sr = MathF.Sin(roll * rad), cr = MathF.Cos(roll * rad);
        var forward = new V3(cp * cy, cp * sy, -sp);
        var right = new V3(-sr * sp * cy + cr * sy, -sr * sp * sy - cr * cy, -sr * cp);
        var up = new V3(cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp);
        return (forward, -right, up);
    }

    // A felirat egy sorának becsült szélessége betűméretben (em): nagybetű, szám kb. 0,8, pont 0,35, sáv (▬) 1.
    public static float EstimateWidthEm(string text) => text.Sum(c => c switch
    {
        '▬' or '▮' or '█' => 1f,
        '.' or ',' or ':' or '\'' or '|' or 'I' or 'i' or 'l' => 0.35f,
        _ when char.IsUpper(c) || char.IsDigit(c) => 0.8f,
        ' ' => 0.3f,
        _ => 0.65f,
    });
}

internal sealed class BrandPlanner
{
    // A fal a felirat területén legfeljebb ennyit térhet el egy síktól (egység).
    public const float FlatTolerance = 8f;
    // Második kör (2026-12-04, Redline: három aréna sziklás, érdes falán sehol nem volt 8 egységen belül sík rész): ahol
    // szigorúan nincs hely, ott legfeljebb ennyi egyenetlenség is jó – a felirat így is a legjobban kiugró pont elé kerül,
    // tehát nem lóg bele, csak helyenként kicsit távolabb van a faltól.
    public const float RoughTolerance = 16f;
    // A felirat körüli ráhagyás, amelyen belül szintén fal kell (egység).
    public const float MarginRight = 10f;
    public const float MarginUp = 8f;
    // Ennyi nézőpontból kell látszania (a kezdőhelyek és a köztük lévő szakasz negyedei).
    public const int MinViews = 2;
    // A nézőpontok nevei a naplóhoz (a BuildFrame sorrendjében: a két kezdőhely, majd a köztük lévő szakasz negyedei a T felől).
    private static readonly string[] ViewLabels = { "CT", "T", "¼", "½", "¾" };
    private const float Eye = 64f;
    private const float Probe = 48f;

    internal sealed record Candidate(string Key, bool Side, int Sign, float Along, float Height);

    private sealed record Frame(int Index, V3 Mid, float FloorZ, V3 E1, V3 E2, float HalfLength, V3 Ct, V3 T, IReadOnlyList<V3> Views);

    private readonly Func<V3, V3, RayHit> _trace;
    // Csak a külön beállított pályákon (MapSigns): a többi pálya bevált helye ne változzon.
    private readonly bool _skipObstacles;
    // A MapSigns-ben beállított jelölt neve (vagy null): ha nem az lett, a napló megmondja, miért.
    private readonly string? _preferredKey;
    private readonly float _width;
    private readonly float _height;
    private readonly Dictionary<(int Arena, int Candidate, bool Rough, bool Skip), (SignPlacement? Placement, string Reason)> _cache = new();
    // A „takarva” jelöltek részletei (aréna, jelölt) szerint: melyik nézőpontból miért nem látszik (a naplóba).
    private readonly Dictionary<(int Arena, string Key), string> _hidden = new();
    private List<Frame?> _frames = new();
    private List<(V3 A, V3 B)> _segments = new();

    public BrandPlanner(Func<V3, V3, RayHit> trace, float width, float height, string? preferred = null)
    {
        var parsed = ParsePreferred(preferred);
        Candidates = BuildCandidates(parsed, ParsePreferredEndWall(preferred));
        _preferredKey = parsed != null || ParsePreferredEndWall(preferred) != null ? Candidates[0].Key : null;
        _skipObstacles = parsed != null;
        _trace = trace;
        _width = width;
        _height = height;
    }

    // A naplóba: melyik jelölt hány arénában jó, és miért nem a többiben.
    public List<string> Notes { get; } = new();
    public int Traces { get; private set; }
    public string ChosenKey { get; private set; } = "";
    // A felirat nélküli arénák, okokkal (a naplóba).
    public List<string> Missing { get; } = new();
    // A naplóba: az oldalfal függőleges profilja a közép vonalában (2026-12-05, am_winterbound: így
    // látszik, milyen magasan van az ablak, a párkány vagy a fal alja). „magasság a padló fölött: a fal távolsága”, a
    // szomszédos egyforma értékek összevonva („-” = nincs fal 1200 egységen belül, „x” = a sugár falban indul).
    public List<string> Profiles { get; } = new();

    // A jelöltek a választás sorrendjében: az oldalfal közepe (110, 140, 90, 75, 60, 50, 40, 170 egységgel a padló fölött, előbb a
    // pozitív világtengely felőli oldalon; a 75 és a 60 2026-12-05 óta: am_winterbound, a tulajdonos képe: „ez még mindig
    // rossz helyen van, kerüljön lentebb, középre” – a fal közepén ablak van, és a felirat az ablak fölé, 170-re került; az 50 és a
    // 40 2026-12-05 óta, mert a 75 és a 60 sem lett jó), a kezdőhely mögötti fal (magasabban, hogy a középső fedezék fölött is
    // látsszon), végül az oldalfal a középtől a kezdőhelyek felé eltolva.
    // Pályánként előre vehető egy hely az oldalfal közepén (ArenaBranding.MapSigns; 2026-12-05, am_winterbound:
    // „oldalfal- közép 80”, az ablak alá).
    public IReadOnlyList<Candidate> Candidates { get; }

    // A beállított hely („oldalfal- közép 80”): oldal (+1 / −1) és magasság, vagy null, ha nem ilyen alakú.
    public static (int Sign, float Height)? ParsePreferred(string? key)
    {
        var match = System.Text.RegularExpressions.Regex.Match((key ?? "").Trim(), @"^oldalfal([+-]) közép (\d{2,3})$");
        if (!match.Success) return null;
        var height = float.Parse(match.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
        return height is >= 20f and <= 300f ? (match.Groups[1].Value == "+" ? 1 : -1, height) : null;
    }

    // A beállított hely a kezdőhely mögötti falon („végfal+ 170” vagy „végfal- 170”): oldal és magasság, vagy null.
    // 2026-12-10, am_banana_kat (a tulajdonos képe: a neon tábla a hosszú alacsony fal fölött, a messzi házon volt, „át kéne
    // rakd ide”: a kezdőhely mögötti fehér falra). A „+” a CT→T irányban, a T kezdőhely mögött; a „−” a CT mögött. Ha egy
    // arénában ott nincs jó hely, a szokásos sorrend dönt (a tárgyak mögé nézés nélkül, mint a beállítatlan pályákon).
    public static (int Sign, float Height)? ParsePreferredEndWall(string? key)
    {
        var match = System.Text.RegularExpressions.Regex.Match((key ?? "").Trim(), @"^végfal([+-]) (\d{2,3})$");
        if (!match.Success) return null;
        var height = float.Parse(match.Groups[2].Value, System.Globalization.CultureInfo.InvariantCulture);
        return height is >= 20f and <= 300f ? (match.Groups[1].Value == "+" ? 1 : -1, height) : null;
    }

    private static List<Candidate> BuildCandidates((int Sign, float Height)? preferred, (int Sign, float Height)? preferredEnd = null)
    {
        var list = new List<Candidate>();
        if (preferred is { } p) list.Add(new Candidate($"oldalfal{(p.Sign > 0 ? "+" : "-")} közép {p.Height:0}", true, p.Sign, 0f, p.Height));
        if (preferredEnd is { } e) list.Add(new Candidate($"végfal{(e.Sign > 0 ? "+" : "-")} {e.Height:0}", false, e.Sign, 0f, e.Height));
        foreach (var height in new[] { 110f, 140f, 90f, 75f, 60f, 50f, 40f, 170f })
        {
            foreach (var sign in new[] { 1, -1 })
            {
                if (preferred is { } q && q.Sign == sign && q.Height == height) continue;
                list.Add(new Candidate($"oldalfal{(sign > 0 ? "+" : "-")} közép {height:0}", true, sign, 0f, height));
            }
        }
        foreach (var height in new[] { 150f, 190f, 230f, 270f })
        {
            foreach (var sign in new[] { 1, -1 })
            {
                if (preferredEnd is { } q && q.Sign == sign && q.Height == height) continue;
                list.Add(new Candidate($"végfal{(sign > 0 ? "+" : "-")} {height:0}", false, sign, 0f, height));
            }
        }
        foreach (var along in new[] { 0.3f, -0.3f, 0.55f, -0.55f })
        {
            foreach (var height in new[] { 110f, 140f, 170f })
            {
                foreach (var sign in new[] { 1, -1 })
                {
                    list.Add(new Candidate($"oldalfal{(sign > 0 ? "+" : "-")} {along:+0.00;-0.00} {height:0}", true, sign, along, height));
                }
            }
        }
        return list;
    }

    public Dictionary<int, SignPlacement> Plan(IReadOnlyList<ArenaSpots> arenas)
    {
        _cache.Clear();
        _hidden.Clear();
        Notes.Clear();
        Traces = 0;
        ChosenKey = "";
        _segments = arenas.Select(a => a.Ct.Count == 0 || a.T.Count == 0
                ? (new V3(), new V3())
                : (Flat(Avg(a.Ct)), Flat(Avg(a.T))))
            .ToList();
        _frames = arenas.Select((a, i) => BuildFrame(a, i)).ToList();
        AlignFrames();
        var usable = _frames.Count(f => f != null);
        var plan = new Dictionary<int, SignPlacement>();
        if (usable == 0) return plan;
        var need = (int)MathF.Ceiling(usable * 0.75f);
        var chosen = -1;
        // Ha egy hely sem jó az arénák háromnegyedében: az, amelyik a legtöbben jó (érdes fallal együtt), hogy a felirat
        // minél több arénában ugyanott legyen (2026-12-04, Redline: „minden arénában más helyen”).
        var bestCount = 0;
        var best = -1;
        for (var c = 0; c < Candidates.Count && chosen < 0; c++)
        {
            int valid = 0, failed = 0;
            var reasons = new Dictionary<string, int>();
            foreach (var frame in _frames)
            {
                if (frame == null) continue;
                var (placement, reason) = Evaluate(frame, c);
                if (placement != null) valid++;
                else
                {
                    failed++;
                    reasons[reason] = reasons.GetValueOrDefault(reason) + 1;
                }
                if (failed > usable - need) break;
            }
            // Az oldalfal közepének jelöltjei mindig a naplóba (2026-12-05: am_winterbound, a 75 és a 60 nem látszott, miért nem jó).
            if (Notes.Count < 8 || valid >= need || !Candidates[c].Side || Candidates[c].Along == 0f)
            {
                Notes.Add($"{Candidates[c].Key}: {valid} jó" + (reasons.Count == 0 ? "" : " (" + string.Join(", ", reasons.Select(r => $"{r.Key} {r.Value}")) + ")"));
            }
            if (valid >= need) chosen = c;
        }
        if (chosen < 0)
        {
            for (var c = 0; c < Candidates.Count; c++)
            {
                var count = _frames.Count(f => f != null && (Evaluate(f, c).Placement ?? Evaluate(f, c, rough: true).Placement) != null);
                if (count > bestCount) (bestCount, best) = (count, c);
            }
            if (bestCount >= 2)
            {
                chosen = best;
                Notes.Add($"legtöbb arénában jó: {Candidates[best].Key} ({bestCount}/{usable})");
            }
        }
        ChosenKey = chosen >= 0 ? Candidates[chosen].Key : "";
        Profiles.Clear();
        // A beállított hely (MapSigns), ha nem az lett: az első három arénában miért nem, és hol találta a falat (2026-12-10,
        // am_banana_kat: a „végfal+ 170” mind az öt mért arénában „takarva” volt, és nem látszott, honnan mi takarja).
        if (_preferredKey != null && ChosenKey != _preferredKey)
        {
            var index = Candidates.ToList().FindIndex(c => c.Key == _preferredKey);
            foreach (var frame in _frames.Where(f => f != null).Take(3))
            {
                var result = Evaluate(frame!, index);
                Profiles.Add($"beállított hely ({_preferredKey}), {frame!.Index + 1}. aréna: {(result.Placement != null ? "jó" : result.Reason)}"
                    + (_hidden.TryGetValue((frame.Index, _preferredKey), out var detail) ? " – " + detail : ""));
            }
        }
        // A választott oldalfalon minden aréna profilja és a közép jelöltjeinek arénánkénti eredménye (2026-12-05,
        // am_winterbound: öt arénában minden 140 alatti hely „lyuk”, és nem látszott, miért); más helynél az első két aréna
        // mindkét oldala.
        var chosenSide = chosen >= 0 && Candidates[chosen].Side ? Candidates[chosen].Sign : 0;
        if (chosenSide != 0)
        {
            foreach (var frame in _frames.Where(f => f != null)) Profiles.Add(WallProfile(frame!, chosenSide));
            for (var c = 0; c < Candidates.Count; c++)
            {
                if (!Candidates[c].Side || Candidates[c].Along != 0f || Candidates[c].Sign != chosenSide) continue;
                var groups = Enumerable.Range(0, _frames.Count).Where(a => _frames[a] != null)
                    .GroupBy(a => Evaluate(_frames[a]!, c) is { Placement: not null } ? "jó" : Evaluate(_frames[a]!, c).Reason)
                    .Select(g => $"{g.Key}: {string.Join(",", g.Select(a => a + 1))}");
                Profiles.Add($"{Candidates[c].Key} arénánként – {string.Join("; ", groups)}");
            }
            // A választott hely „takarva” arénáinak részletei (legfeljebb 4).
            foreach (var a in Enumerable.Range(0, _frames.Count).Where(a => _hidden.ContainsKey((a, Candidates[chosen].Key))).Take(4))
            {
                Profiles.Add($"{Candidates[chosen].Key} takarva, {a + 1}. aréna: {_hidden[(a, Candidates[chosen].Key)]}");
            }
        }
        else
        {
            foreach (var frame in _frames.Where(f => f != null).Take(2))
            {
                foreach (var sign in new[] { 1, -1 }) Profiles.Add(WallProfile(frame!, sign));
            }
        }
        Missing.Clear();
        for (var a = 0; a < _frames.Count; a++)
        {
            if (_frames[a] is not { } frame) continue;
            // A választott hely, ha kell, érdes fallal, végül (2026-12-05: a pálya összes arénájának átnézése, a felirat minél
            // több arénában ugyanott legyen) az oldalfal előtt álló tárgy mögött.
            if (chosen >= 0 && (Evaluate(frame, chosen).Placement ?? Evaluate(frame, chosen, rough: true).Placement
                    ?? Evaluate(frame, chosen, skip: true).Placement ?? Evaluate(frame, chosen, rough: true, skip: true).Placement) is { } same)
            {
                plan[a] = same;
                continue;
            }
            for (var c = 0; c < Candidates.Count; c++)
            {
                if (Evaluate(frame, c).Placement is not { } other) continue;
                plan[a] = other;
                break;
            }
            for (var c = 0; c < Candidates.Count && !plan.ContainsKey(a); c++)
            {
                if (Evaluate(frame, c, rough: true).Placement is { } rough) plan[a] = rough;
            }
            // A naplóba: a felirat nélküli aréna jelöltjei miért nem jók (okonként).
            if (!plan.ContainsKey(a))
            {
                var why = Enumerable.Range(0, Candidates.Count).Select(c => Evaluate(frame, c).Reason)
                    .GroupBy(r => r).OrderByDescending(g => g.Count()).Select(g => $"{g.Key} {g.Count()}");
                Missing.Add($"{a + 1}. aréna (CT {frame.Ct}, T {frame.T}): {string.Join(", ", why)}");
            }
        }
        return plan;
    }

    private string WallProfile(Frame frame, int sign)
    {
        var dir = frame.E2 * sign;
        var runs = new List<(int From, int To, string Value)>();
        for (var h = -40; h <= 300; h += 10)
        {
            var origin = new V3(frame.Mid.X, frame.Mid.Y, frame.FloorZ + h);
            var hit = Trace(origin, origin + dir * 1200f);
            var value = hit.StartSolid ? "x" : !hit.Hit ? "-" : (hit.Fraction * 1200f).ToString("0", System.Globalization.CultureInfo.InvariantCulture);
            if (runs.Count > 0 && Same(runs[^1].Value, value)) runs[^1] = (runs[^1].From, h, runs[^1].Value);
            else runs.Add((h, h, value));
        }
        static bool Same(string a, string b) => a == b
            || (float.TryParse(a, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var x)
                && float.TryParse(b, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var y)
                && MathF.Abs(x - y) <= 2f);
        return $"{frame.Index + 1}. aréna oldalfal{(sign > 0 ? "+" : "-")} (padló {frame.FloorZ:0}): "
            + string.Join(", ", runs.Select(r => (r.From == r.To ? $"{r.From}" : $"{r.From}…{r.To}") + ": " + r.Value));
    }

    // Az arénák irányának egyeztetése (2026-12-04): ha egy aréna a többi tükörképe (vagy a CT és a T helye fordított), az
    // oldalfal „+” és „−” oldala, illetve a „közép előtt/mögött” felcserélődne, és a felirat ott máshová kerülne. Az oldalfalak
    // távolsága öt ponton (a terem „ujjlenyomata”) mutatja meg: ha a tükrözött vagy fordított változat sokkal jobban hasonlít
    // a minta-arénára (az első), az aréna iránya megfordul.
    private void AlignFrames()
    {
        var reference = _frames.FirstOrDefault(f => f != null);
        if (reference == null) return;
        var refProfile = Profile(reference);
        for (var i = 0; i < _frames.Count; i++)
        {
            if (_frames[i] is not { } frame || frame == reference) continue;
            var profile = Profile(frame);
            var bestCost = Cost(refProfile, profile, false, false);
            var identity = bestCost;
            (bool Along, bool Side) flip = (false, false);
            foreach (var option in new[] { (false, true), (true, false), (true, true) })
            {
                var cost = Cost(refProfile, profile, option.Item1, option.Item2);
                if (cost < bestCost) (bestCost, flip) = (cost, option);
            }
            // Csak ha egyértelműen jobb (egy szimmetrikus teremben nem fordít).
            if (flip == (false, false) || bestCost > identity * 0.6f - 40f) continue;
            _frames[i] = frame with { E1 = flip.Along ? -frame.E1 : frame.E1, E2 = flip.Side ? -frame.E2 : frame.E2 };
            Notes.Add($"{i + 1}. aréna {(flip.Along ? (flip.Side ? "fordított" : "fordított, tükrözött") : "tükrözött")}");
        }
    }

    // Az oldalfalak távolsága szemmagasságban, a középtől a tengely mentén -0,6 … +0,6 fél-hossznyira (+ és − oldal).
    private float[,] Profile(Frame frame)
    {
        var steps = new[] { -0.6f, -0.3f, 0f, 0.3f, 0.6f };
        var result = new float[steps.Length, 2];
        for (var k = 0; k < steps.Length; k++)
        {
            var at = frame.Mid + frame.E1 * (steps[k] * frame.HalfLength);
            var origin = new V3(at.X, at.Y, frame.FloorZ + Eye);
            for (var side = 0; side < 2; side++)
            {
                var hit = Trace(origin, origin + frame.E2 * ((side == 0 ? 1f : -1f) * 1200f));
                result[k, side] = hit.StartSolid ? 0f : hit.Fraction * 1200f;
            }
        }
        return result;
    }

    private static float Cost(float[,] a, float[,] b, bool flipAlong, bool flipSide)
    {
        var n = a.GetLength(0);
        var cost = 0f;
        for (var k = 0; k < n; k++)
        {
            for (var side = 0; side < 2; side++)
            {
                cost += MathF.Abs(a[k, side] - b[flipAlong ? n - 1 - k : k, flipSide ? 1 - side : side]);
            }
        }
        return cost;
    }

    private RayHit Trace(V3 from, V3 to)
    {
        Traces++;
        return _trace(from, to);
    }

    private static V3 Avg(IReadOnlyList<SpawnSpot> spots) =>
        new(spots.Average(s => s.X), spots.Average(s => s.Y), spots.Average(s => s.Z));

    private static V3 Flat(V3 v) => new(v.X, v.Y, 0f);

    private Frame? BuildFrame(ArenaSpots arena, int index)
    {
        if (arena.Ct.Count == 0 || arena.T.Count == 0) return null;
        var ct = Avg(arena.Ct);
        var t = Avg(arena.T);
        var axis = Flat(ct - t);
        var length = axis.Length;
        if (length < 64f) return null;
        // Az irány a CT kezdőhelytől a T felé (2026-12-04, Redline: az arénák különböző szögekben állnak; a korábbi „mindig a
        // pozitív világtengely felé” irány az elforgatott arénákban a másik oldalfalat jelentette, így minden arénában máshová
        // került a felirat). A világtengelyhez igazítva, ha legfeljebb kb. 12°-ra tér el tőle; e2 a CT→T iránytól balra.
        // A tükrözött vagy fordított arénákat a Plan igazítja a többihez (AlignFrames).
        var dir = axis * (-1f / length);
        V3 e1 = MathF.Abs(dir.Y) <= 0.2f ? new V3(MathF.Sign(dir.X), 0, 0) : MathF.Abs(dir.X) <= 0.2f ? new V3(0, MathF.Sign(dir.Y), 0) : dir;
        var e2 = new V3(-e1.Y, e1.X, 0f);

        // A padló a kezdőhelyek alatt (a kezdőpont lehet kicsit a padló fölött).
        float FloorAt(SpawnSpot spot)
        {
            var from = new V3(spot.X, spot.Y, spot.Z + 16f);
            var hit = Trace(from, new V3(spot.X, spot.Y, spot.Z - 300f));
            return hit.Hit ? from.Z - hit.Fraction * 316f : spot.Z;
        }
        var floorZ = MathF.Max(FloorAt(arena.Ct[0]), FloorAt(arena.T[0]));
        var ctEye = new V3(ct.X, ct.Y, floorZ + Eye);
        var tEye = new V3(t.X, t.Y, floorZ + Eye);

        // A terem iránya az oldalfalakból (2026-12-04, am_map: a terem falai a világtengelyekkel párhuzamosak, a kezdőhelyek
        // kb. 17°-ban ferdén állnak; a kezdőhelyek ferde tengelye mentén számolt „közép” a CT felé csúszott, a tulajdonos:
        // „menjen balrább, ott, ahol régebben volt, pont középen”). Ha az oldalfal (vagy a két oldalfal egybehangzóan)
        // legfeljebb kb. 35°-ra tér el a kezdőhelyek tengelyétől, a keret a falhoz igazodik.
        var wall = SideWallDirection((ctEye + tEye) * 0.5f, e2);
        if (wall is { } w2)
        {
            e2 = w2;
            e1 = new V3(e2.Y, -e2.X, 0f);
        }

        // A terem közepe a tengely mentén: a két kezdőhely mögötti fal között (a kezdőhelyektől kifelé mérve, így a középső
        // fedezék nem számít); ha valamelyik nincs meg, a két kezdőhely között.
        var center = (ct + t) * 0.5f;
        var plusSpawn = ct.Dot(e1) >= t.Dot(e1) ? ctEye : tEye;
        var minusSpawn = ct.Dot(e1) >= t.Dot(e1) ? tEye : ctEye;
        var plus = EndDistance(plusSpawn, e1, e2);
        var minus = EndDistance(minusSpawn, -e1, e2);
        var midProj = plus is { } p && minus is { } m
            ? ((plusSpawn.Dot(e1) + p) + (minusSpawn.Dot(e1) - m)) / 2f
            : center.Dot(e1);
        var mid = Flat(center) + e1 * (midProj - Flat(center).Dot(e1));

        var views = new List<V3> { ctEye, tEye };
        foreach (var f in new[] { 0.25f, 0.5f, 0.75f })
        {
            var at = t + (ct - t) * f;
            views.Add(new V3(at.X, at.Y, floorZ + Eye));
        }
        return new Frame(index, mid, floorZ, e1, e2, length / 2f, ctEye, tEye, views);
    }

    // Az oldalfal iránya (a középből a „+” oldalfal felé, vízszintes egységvektor), ha a fal elég egyenes és közel
    // párhuzamos a kezdőhelyek tengelyével; két oldalfalnál csak akkor, ha egymással is párhuzamosak.
    private V3? SideWallDirection(V3 center, V3 e2)
    {
        V3? Measure(float sign)
        {
            var dir = e2 * sign;
            var normals = new List<V3>();
            foreach (var offset in new[] { -48f, 0f, 48f })
            {
                var start = center + new V3(-e2.Y, e2.X, 0f) * offset;
                var hit = Trace(start, start + dir * 1200f);
                if (hit.Hit && Facing(hit.Normal, dir) >= 0.82f) normals.Add(Flat(hit.Normal).Normalized());
            }
            if (normals.Count < 2 || normals.Any(n => n.Dot(normals[0]) < 0.995f)) return null;
            // A fal felé mutató irány: a normál ellentettje (a „−” oldalon a normál maga mutat a „+” oldal felé).
            var avg = normals.Aggregate(new V3(), (x, y) => x + y).Normalized();
            return sign > 0 ? -avg : avg;
        }
        var plus = Measure(1f);
        var minus = Measure(-1f);
        if (plus is { } p && minus is { } m && p.Dot(m) < 0.99f) return null;
        var d = plus ?? minus;
        if (d is not { } found) return null;
        // A világtengelyre, ha szinte azon van (a mérési zaj ne fordítsa el).
        if (MathF.Abs(found.X) >= 0.9995f) return new V3(MathF.Sign(found.X), 0, 0);
        if (MathF.Abs(found.Y) >= 0.9995f) return new V3(0, MathF.Sign(found.Y), 0);
        return found;
    }

    // A kezdőhelytől kifelé a fal távolsága (három párhuzamos sugár mediánja), vagy null.
    private float? EndDistance(V3 from, V3 dir, V3 side)
    {
        var distances = new List<float>();
        foreach (var offset in new[] { -32f, 0f, 32f })
        {
            var start = from + side * offset;
            var hit = Trace(start, start + dir * 1200f);
            if (hit.Hit && Facing(hit.Normal, dir) >= 0.8f) distances.Add(hit.Fraction * 1200f);
        }
        if (distances.Count < 2) return null;
        distances.Sort();
        return distances[distances.Count / 2];
    }

    // A fal normálja mennyire néz szembe a sugárral (1 = pontosan szemben), a függőlegeshez közeli falaknál.
    private static float Facing(V3 normal, V3 dir)
    {
        var horizontal = Flat(normal);
        if (MathF.Abs(normal.Z) > 0.6f || horizontal.Length < 0.5f) return -1f;
        return horizontal.Normalized().Dot(-dir);
    }

    // skip: az oldalfal előtt álló tárgy mögé is néz (a MapSigns pályáin mindig, máshol csak a választott helynél, ha az
    // arénában különben máshová kerülne).
    private (SignPlacement? Placement, string Reason) Evaluate(Frame frame, int candidate, bool rough = false, bool skip = false)
    {
        skip |= _skipObstacles;
        if (_cache.TryGetValue((frame.Index, candidate, rough, skip), out var cached)) return cached;
        var result = EvaluateInternal(frame, Candidates[candidate], rough ? RoughTolerance : FlatTolerance, skip);
        _cache[(frame.Index, candidate, rough, skip)] = result;
        return result;
    }

    private (SignPlacement? Placement, string Reason) EvaluateInternal(Frame frame, Candidate candidate, float tolerance, bool skipObstacles)
    {
        V3 origin, dir;
        float maxDistance;
        var z = frame.FloorZ + candidate.Height;
        if (candidate.Side)
        {
            var at = frame.Mid + frame.E1 * (candidate.Along * frame.HalfLength);
            origin = new V3(at.X, at.Y, z);
            dir = frame.E2 * candidate.Sign;
            // 2026-12-04 (am_map, Redline: a széles arénák fele nem kapott feliratot): az oldalfal messze is lehet; a szomszéd
            // aréna falát a „saját aréna” feltétel, a túl messzit (olvashatatlan) a látszás-feltétel szűri ki.
            maxDistance = 1200f;
        }
        else
        {
            // A kezdőhely mögötti fal: a fal felőli kezdőhelytől kifelé.
            dir = frame.E1 * candidate.Sign;
            var spawn = frame.Ct.Dot(dir) >= frame.T.Dot(dir) ? frame.Ct : frame.T;
            origin = new V3(spawn.X, spawn.Y, z);
            maxDistance = 700f;
        }
        var first = Trace(origin, origin + dir * maxDistance);
        var skip = skipObstacles && candidate.Side;
        if (first.StartSolid && !skip) return (null, "falban");
        if (!first.StartSolid && !first.Hit) return (null, "nincs fal");
        var result = first.StartSolid ? (null, "falban") : EvaluateSurface(frame, candidate, tolerance, origin, dir, maxDistance, first, z);
        // Az oldalfal előtt álló keskeny tárgy (pl. az aréna közepén a fedezék) mögé is nézünk (2026-12-05, am_winterbound:
        // a 7–16. arénában a középső, kb. 145 magas fedezékbe ütközött minden alacsony mérés, a felirat ezért az ablak
        // magasságába került). A tárgyon átlépve a következő felületen próbál; hogy onnan látszik-e, a látszás dönti el.
        // Csak a MapSigns-ben szereplő pályákon.
        // (Ha a mérés kezdőpontja maga is a tárgyban van, onnan lép ki.)
        var hitDistance = first.StartSolid ? 0f : first.Fraction * maxDistance;
        for (var hop = 0; hop < 2 && skip && result.Placement == null; hop++)
        {
            RayHit? next = null;
            var nextStart = 0f;
            for (var step = 8f; step <= 400f && hitDistance + step < maxDistance; step += 8f)
            {
                var probe = Trace(origin + dir * (hitDistance + step), origin + dir * maxDistance);
                if (probe.StartSolid) continue;
                if (probe.Hit) (next, nextStart) = (probe, hitDistance + step);
                break;
            }
            if (next is not { } behind) break;
            var remaining = maxDistance - nextStart;
            var other = EvaluateSurface(frame, candidate, tolerance, origin + dir * nextStart, dir, remaining, behind, z);
            if (other.Placement != null) return other;
            hitDistance = nextStart + behind.Fraction * remaining;
        }
        return result;
    }

    private (SignPlacement? Placement, string Reason) EvaluateSurface(Frame frame, Candidate candidate, float tolerance, V3 origin, V3 dir,
        float maxDistance, RayHit first, float z)
    {
        // A fal legfeljebb kb. 53°-ban állhat a sugárhoz (Redline: az arénák a terem falához képest elforgatva); a felirat a
        // fal saját síkjára fordul, és a látszás-feltétel szűri ki, ha a nézőpontokból túl ferdén látszana.
        if (Facing(first.Normal, dir) < 0.6f) return (null, "ferde fal");
        var hitPoint = origin + dir * (first.Fraction * maxDistance);
        var measured = Flat(first.Normal).Normalized();
        // A világtengelyhez igazított falon pontosan a tengelyre (a mérési zaj ne fordítsa el a feliratot).
        var n0 = measured.Dot(-dir) >= 0.995f ? -dir : measured;
        var right = new V3(-n0.Y, n0.X, 0f);
        var up = new V3(0f, 0f, 1f);

        // A felirat területének letapogatása: 9×5 pont, mindegyiknél a fal távolsága a kezdeti síktól (+ a néző felé).
        var width = _width + 2f * MarginRight;
        var height = _height + 2f * MarginUp;
        var samples = new List<(float U, float V, float D)>();
        for (var i = 0; i <= 8; i++)
        {
            var u = -width / 2f + width * i / 8f;
            for (var j = 0; j <= 4; j++)
            {
                var v = -height / 2f + height * j / 4f;
                var point = hitPoint + right * u + up * v;
                var hit = Trace(point + n0 * Probe, point - n0 * Probe);
                if (hit.StartSolid) return (null, "kiugrás");
                if (!hit.Hit) return (null, "lyuk");
                if (hit.Normal.Dot(n0) < 0.3f) return (null, "él");
                samples.Add((u, v, Probe - hit.Fraction * 2f * Probe));
            }
        }
        var a = samples.Average(s => s.D);
        var b = samples.Sum(s => s.U * s.D) / samples.Sum(s => s.U * s.U);
        var c = samples.Sum(s => s.V * s.D) / samples.Sum(s => s.V * s.V);
        var residuals = samples.Select(s => s.D - (a + b * s.U + c * s.V)).ToList();
        var maxResidual = residuals.Max();
        var spread = maxResidual - residuals.Min();
        if (spread > tolerance) return (null, "egyenetlen");
        if (MathF.Abs(b) > 0.36f || MathF.Abs(c) > 0.7f) return (null, "dőlés");

        // Az alacsony jelöltek (75, 60) csak igazi falra mehetnek, nem egy alacsony válaszfalra vagy korlátra: a fal a felirat
        // fölött is folytatódik (150, 200 vagy 250 egységgel a padló fölött legalább egy helyen fal van; az ablak fölötti
        // falrész is számít). Különben a két arénát elválasztó alacsony falra kerülhetne (2026-12-05).
        if (candidate.Side && candidate.Height < 90f)
        {
            var tall = false;
            // A beállított helynél (MapSigns) a fal a tárgy mögött 128 egységen belül is lehet (2026-12-05, am_winterbound,
            // 14. aréna: az ablakos ház előtt 73 egységgel egy 145 magas fal áll, a felirat arra kerül, mint a 90-es jelölt).
            var depth = _skipObstacles && candidate == Candidates[0] ? Probe + 128f : Probe;
            foreach (var above in new[] { 150f, 200f, 250f })
            {
                var point = hitPoint + up * (frame.FloorZ + above - z);
                var hit = Trace(point + n0 * Probe, point - n0 * depth);
                if (hit.Hit && hit.Normal.Dot(n0) >= 0.3f) { tall = true; break; }
            }
            if (!tall) return (null, "alacsony fal");
        }

        // A sík a fal dőlésével; a felirat a legjobban kiugró pont elé kerül, 1,5 egységgel.
        var axisRight = (right + n0 * b).Normalized();
        var tiltedUp = up + n0 * c;
        var axisUp = (tiltedUp - axisRight * tiltedUp.Dot(axisRight)).Normalized();
        var normal = axisRight.Cross(axisUp).Normalized();
        var center = hitPoint + n0 * (a + maxResidual + 1.5f);

        // A saját arénájához legyen a legközelebb (alacsony falú pályán ne a szomszéd aréna falára kerüljön).
        var own = SegmentDistance(Flat(center), _segments[frame.Index]);
        for (var other = 0; other < _segments.Count; other++)
        {
            if (other == frame.Index || _frames.ElementAtOrDefault(other) == null) continue;
            if (SegmentDistance(Flat(center), _segments[other]) < own) return (null, "szomszéd aréna");
        }

        // Látszik-e: a felirat közepe és négy sarka egy nézőpontból, nem túl ferdén (legfeljebb kb. 72°-ban).
        var corners = new List<V3> { center + normal * 2f };
        foreach (var (su, sv) in new[] { (-1f, -1f), (1f, -1f), (-1f, 1f), (1f, 1f) })
        {
            corners.Add(center + axisRight * (su * _width / 2f) + axisUp * (sv * _height / 2f) + normal * 2f);
        }
        var views = 0;
        var why = new List<string>();
        for (var v = 0; v < frame.Views.Count; v++)
        {
            var eye = frame.Views[v];
            var label = ViewLabels.ElementAtOrDefault(v) ?? $"{v + 1}.";
            var toEye = eye - center;
            var distance = toEye.Length;
            // Legfeljebb 1200 egységről (az ~18 egység magas betű messzebbről már alig olvasható).
            if (distance > 1200f) { why.Add($"{label} messze {distance:0}"); continue; }
            if (toEye.Dot(normal) < 24f || toEye.Dot(normal) / distance < 0.3f) { why.Add($"{label} ferdén ({toEye.Dot(normal) / distance:0.00})"); continue; }
            string? blocked = null;
            foreach (var point in corners)
            {
                var hit = Trace(eye, point);
                if (!hit.StartSolid && (!hit.Hit || hit.Fraction >= 0.995f)) continue;
                var at = eye + (point - eye) * hit.Fraction;
                blocked = hit.StartSolid ? $"{label} falban" : $"{label} takarja {(point - at).Length:0} egységgel előtte, {at.Z - frame.FloorZ:0} magasan";
                break;
            }
            if (blocked == null) views++;
            else why.Add(blocked);
        }
        // A beállított helyen (MapSigns) nincs láthatósági feltétel: azt a tulajdonos a játékban választotta (2026-12-10,
        // am_banana_kat: a kért fehér fal elé minden nézőpontból takar valami – a T kezdőhely melletti láda, a ¼-nél egy tárgy,
        // középen a fedezék –, és a CT messze van; a táblát a fal felé fordulva, közelről látni). A takarás a naplóban marad.
        if (views < (candidate.Key == _preferredKey ? 0 : MinViews))
        {
            _hidden[(frame.Index, candidate.Key)] = string.Join(", ", why) + $" (a fal pontja: {center.X:0},{center.Y:0},{center.Z:0})";
            return (null, "takarva");
        }
        var key = tolerance > FlatTolerance ? candidate.Key + " (érdes fal)" : candidate.Key;
        return (new SignPlacement(frame.Index, key, center, axisRight, axisUp, normal, views, spread + 1.5f), "");
    }

    private static float SegmentDistance(V3 p, (V3 A, V3 B) segment)
    {
        var ab = segment.B - segment.A;
        var lengthSq = ab.Dot(ab);
        var t = lengthSq < 1e-3f ? 0f : Math.Clamp((p - segment.A).Dot(ab) / lengthSq, 0f, 1f);
        return (p - (segment.A + ab * t)).Length;
    }
}
