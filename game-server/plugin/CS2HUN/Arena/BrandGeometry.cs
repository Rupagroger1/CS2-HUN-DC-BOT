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
    private const float Eye = 64f;
    private const float Probe = 48f;

    internal sealed record Candidate(string Key, bool Side, int Sign, float Along, float Height);

    private sealed record Frame(int Index, V3 Mid, float FloorZ, V3 E1, V3 E2, float HalfLength, V3 Ct, V3 T, IReadOnlyList<V3> Views);

    private readonly Func<V3, V3, RayHit> _trace;
    private readonly float _width;
    private readonly float _height;
    private readonly Dictionary<(int Arena, int Candidate, bool Rough), (SignPlacement? Placement, string Reason)> _cache = new();
    private List<Frame?> _frames = new();
    private List<(V3 A, V3 B)> _segments = new();

    public BrandPlanner(Func<V3, V3, RayHit> trace, float width, float height)
    {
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

    // A jelöltek a választás sorrendjében: az oldalfal közepe (110, 140, 90, 170 egységgel a padló fölött, előbb a
    // pozitív világtengely felőli oldalon), a kezdőhely mögötti fal (magasabban, hogy a középső fedezék fölött is
    // látsszon), végül az oldalfal a középtől a kezdőhelyek felé eltolva.
    public static readonly IReadOnlyList<Candidate> Candidates = BuildCandidates();

    private static List<Candidate> BuildCandidates()
    {
        var list = new List<Candidate>();
        foreach (var height in new[] { 110f, 140f, 90f, 170f })
        {
            foreach (var sign in new[] { 1, -1 })
            {
                list.Add(new Candidate($"oldalfal{(sign > 0 ? "+" : "-")} közép {height:0}", true, sign, 0f, height));
            }
        }
        foreach (var height in new[] { 150f, 190f, 230f, 270f })
        {
            foreach (var sign in new[] { 1, -1 })
            {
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
        Notes.Clear();
        Traces = 0;
        ChosenKey = "";
        _segments = arenas.Select(a => a.Ct.Count == 0 || a.T.Count == 0
                ? (new V3(), new V3())
                : (Flat(Avg(a.Ct)), Flat(Avg(a.T))))
            .ToList();
        _frames = arenas.Select((a, i) => BuildFrame(a, i)).ToList();
        var usable = _frames.Count(f => f != null);
        var plan = new Dictionary<int, SignPlacement>();
        if (usable == 0) return plan;
        var need = (int)MathF.Ceiling(usable * 0.75f);
        var chosen = -1;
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
            if (Notes.Count < 8 || valid >= need || !Candidates[c].Side)
            {
                Notes.Add($"{Candidates[c].Key}: {valid} jó" + (reasons.Count == 0 ? "" : " (" + string.Join(", ", reasons.Select(r => $"{r.Key} {r.Value}")) + ")"));
            }
            if (valid >= need) chosen = c;
        }
        ChosenKey = chosen >= 0 ? Candidates[chosen].Key : "";
        Missing.Clear();
        for (var a = 0; a < _frames.Count; a++)
        {
            if (_frames[a] is not { } frame) continue;
            if (chosen >= 0 && Evaluate(frame, chosen).Placement is { } best)
            {
                plan[a] = best;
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
        var dir = axis * (1f / length);
        // A világtengelyhez igazítva, ha legfeljebb kb. 12°-ra tér el tőle (a legtöbb pálya), különben a kezdőhelyek
        // tengelye (elforgatott aréna); az irány mindig a pozitív világtengely felé, hogy a tükrözött arénákban is egyezzen.
        V3 e1 = MathF.Abs(dir.Y) <= 0.2f ? new V3(1, 0, 0) : MathF.Abs(dir.X) <= 0.2f ? new V3(0, 1, 0) : dir;
        if ((MathF.Abs(e1.X) >= MathF.Abs(e1.Y) ? e1.X : e1.Y) < 0f) e1 = -e1;
        var e2 = new V3(-e1.Y, e1.X, 0f);
        if (e2.Y < -0.001f || (MathF.Abs(e2.Y) <= 0.001f && e2.X < 0f)) e2 = -e2;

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

    private (SignPlacement? Placement, string Reason) Evaluate(Frame frame, int candidate, bool rough = false)
    {
        if (_cache.TryGetValue((frame.Index, candidate, rough), out var cached)) return cached;
        var result = EvaluateInternal(frame, Candidates[candidate], rough ? RoughTolerance : FlatTolerance);
        _cache[(frame.Index, candidate, rough)] = result;
        return result;
    }

    private (SignPlacement? Placement, string Reason) EvaluateInternal(Frame frame, Candidate candidate, float tolerance)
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
        if (first.StartSolid) return (null, "falban");
        if (!first.Hit) return (null, "nincs fal");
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
        foreach (var eye in frame.Views)
        {
            var toEye = eye - center;
            var distance = toEye.Length;
            // Legfeljebb 1200 egységről (az ~18 egység magas betű messzebbről már alig olvasható).
            if (distance > 1200f || toEye.Dot(normal) < 24f || toEye.Dot(normal) / distance < 0.3f) continue;
            if (corners.All(point => Trace(eye, point) is var hit && !hit.StartSolid && (!hit.Hit || hit.Fraction >= 0.995f))) views++;
        }
        if (views < MinViews) return (null, "takarva");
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
