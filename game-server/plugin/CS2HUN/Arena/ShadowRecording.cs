// Árnyék-próba: egy párbaj felvétele és ami kiderül belőle (2026-12-22, docs/arnyek-proba.md).
//
// Az árnyék egy bot, amely egy valódi játékos felvett párbaját játssza: ugyanabban az arénában, ugyanarról a kezdőpontról,
// ugyanazzal a fegyverrel. A felvétel képkockánként a hely, a nézési irány és a gombok; mellette az ellenfél feje és hogy
// látszott-e. Ebből számoljuk, mennyi idő alatt reagált, mennyivel lőtt mellé, és hogyan mozgott lövés közben.
// Csak memóriában van, a szerver újraindításáig. A CounterStrikeSharp-tól független (scripts/arena-core-test).
using System.Numerics;

namespace CS2HUN.Arena;

[Flags]
internal enum ShadowKeys : ushort
{
    None = 0,
    Attack = 1,
    Attack2 = 2,
    Duck = 4,
    Jump = 8,
    // A mozgásgombok csak létrán kellenek: ott a játék ezekből és a nézésből számolja a mászást.
    Forward = 16,
    Back = 32,
    Left = 64,
    Right = 128,
    Move = Forward | Back | Left | Right,
    // Létrán van.
    Ladder = 256,
    // Az árnyék parancsában: engedje el a létrát (a felvétel íve szerint megy tovább).
    Detach = 512,
}

internal enum ShadowWeapon
{
    Rifle,
    Pistol,
    Sniper,
    Knife,
}

// Egy képkocka. EnemyHead: az ellenfél feje, ahogy a játékos a gépén látta (a pingjével korábbról); Sees: rálátott, és a
// látómezejében volt.
internal readonly record struct ShadowFrame(Vector3 Position, float Pitch, float Yaw, ShadowKeys Keys, bool Ground, float Duck,
    bool Scoped, Vector3 EnemyHead, bool Sees);

// Egy lövés: a felvétel melyik képkockája, a sorozat hányadik lövése (0 az első), és a fejhez képest hová ment (egységben,
// jobbra és felfelé pozitív; a visszarúgás beleszámítva).
internal sealed record ShadowShot(int Frame, int Index, float Right, float Up)
{
    public bool Hit { get; set; }
}

// Összefüggő szakasz, amelyben a játékos látta az ellenfelét.
internal readonly record struct ShadowFight(int Start, int End)
{
    public int Length => End - Start;
}

internal static class ShadowMath
{
    public const float TickRate = 64f;
    public const float StandEye = 64f;
    public const float DuckEye = 46f;

    public static float EyeHeight(float duck) => StandEye - (StandEye - DuckEye) * Math.Clamp(duck, 0f, 1f);

    public static float Normalize(float degrees)
    {
        degrees %= 360f;
        if (degrees > 180f) degrees -= 360f;
        if (degrees < -180f) degrees += 360f;
        return degrees;
    }

    // A CS2 szögei: a yaw balra nő, a pitch lefelé pozitív.
    public static (float Pitch, float Yaw) AnglesTo(Vector3 from, Vector3 to)
    {
        var d = to - from;
        var flat = MathF.Sqrt(d.X * d.X + d.Y * d.Y);
        if (flat < 0.001f && MathF.Abs(d.Z) < 0.001f) return (0f, 0f);
        return (-Degrees(MathF.Atan2(d.Z, flat)), Degrees(MathF.Atan2(d.Y, d.X)));
    }

    // A fej mellé: ennyi egységgel jobbra és feljebb. Az AimError a fordítottja.
    public static (float Pitch, float Yaw) AimAngles(Vector3 eye, Vector3 head, float right, float up)
    {
        var (pitch, yaw) = AnglesTo(eye, head);
        var distance = MathF.Max(32f, Vector3.Distance(eye, head));
        return (Math.Clamp(pitch - Degrees(MathF.Atan(up / distance)), -89f, 89f), Normalize(yaw - Degrees(MathF.Atan(right / distance))));
    }

    public static (float Right, float Up) AimError(Vector3 eye, float pitch, float yaw, Vector3 head)
    {
        var (headPitch, headYaw) = AnglesTo(eye, head);
        var distance = MathF.Max(32f, Vector3.Distance(eye, head));
        var yawOff = Math.Clamp(Normalize(yaw - headYaw), -80f, 80f);
        var pitchOff = Math.Clamp(pitch - headPitch, -80f, 80f);
        return (-MathF.Tan(Radians(yawOff)) * distance, -MathF.Tan(Radians(pitchOff)) * distance);
    }

    // Két nézési irány közti szög.
    public static float AngleBetween(float pitchA, float yawA, float pitchB, float yawB)
    {
        var dot = Vector3.Dot(Forward(pitchA, yawA), Forward(pitchB, yawB));
        return Degrees(MathF.Acos(Math.Clamp(dot, -1f, 1f)));
    }

    public static Vector3 Forward(float pitch, float yaw)
    {
        var p = Radians(pitch);
        var y = Radians(yaw);
        return new Vector3(MathF.Cos(p) * MathF.Cos(y), MathF.Cos(p) * MathF.Sin(y), -MathF.Sin(p));
    }

    // Az emberi látómező (16:9-nél vízszintesen kb. 106 fok, függőlegesen 74).
    public static bool InView(float pitch, float yaw, Vector3 eye, Vector3 target)
    {
        var (toPitch, toYaw) = AnglesTo(eye, target);
        return MathF.Abs(Normalize(toYaw - yaw)) <= 50f && MathF.Abs(toPitch - pitch) <= 35f;
    }

    public static float Flat(Vector3 v) => MathF.Sqrt(v.X * v.X + v.Y * v.Y);
    public static bool Finite(Vector3 v) => float.IsFinite(v.X) && float.IsFinite(v.Y) && float.IsFinite(v.Z);
    public static float Degrees(float radians) => radians * 180f / MathF.PI;
    public static float Radians(float degrees) => degrees * MathF.PI / 180f;
}

internal sealed class ShadowRecording
{
    public required int Arena { get; init; }
    public required bool Ct { get; init; }
    // A kezdőpont sorszáma az oldalon belül (ArenaSpots.T / Ct).
    public required int Spot { get; init; }
    public required ArenaRoundConfig Round { get; init; }
    public required ArenaLoadout Loadout { get; init; }
    public required IReadOnlyList<ShadowFrame> Frames { get; init; }
    public required IReadOnlyList<ShadowShot> Shots { get; init; }
    public required IReadOnlyList<ShadowFight> Fights { get; init; }
    // Az ellenfél feltűnésétől az első lövésig (képkocka); null, ha ebből a párbajból nem derült ki.
    public int? Reaction { get; init; }
    public int Number { get; set; }
    public long LastUsed { get; set; }

    public ShadowWeapon Weapon => WeaponOf(Loadout);
    public float Seconds => Frames.Count / ShadowMath.TickRate;

    public static ShadowWeapon WeaponOf(ArenaLoadout loadout)
    {
        if (ArenaLoadouts.IsSniper(loadout.Primary)) return ShadowWeapon.Sniper;
        if (ArenaLoadouts.IsFirearm(loadout.Primary)) return ShadowWeapon.Rifle;
        return ArenaLoadouts.IsFirearm(loadout.Secondary) ? ShadowWeapon.Pistol : ShadowWeapon.Knife;
    }
}

// A felvevő: képkockánként egy Add, a végén Finish.
internal sealed class ShadowRecorder
{
    public const int MaxFrames = 64 * 60;
    public const int MinFrames = 64 * 3 / 2;
    // Ennyit legalább mozdult, különben nincs mit visszajátszani (álló, tétlen játékos).
    public const float MinTravel = 120f;
    // Ennyi képkocka szünet után az új lövés új sorozat.
    public const int BurstGap = 20;
    // Ennél messzebb ment lövés nem az ellenfélnek szólt.
    private const float MaxError = 130f;
    // Ekkora egy képkocka alatti ugrás már áthelyezés, nem mozgás.
    private const float MaxStep = 60f;

    private readonly List<ShadowFrame> _frames = new(1024);
    private readonly List<ShadowShot> _shots = new();
    private int _lastShot = -1000;
    private int _shotIndex;
    private float _travel;
    private bool _broken;
    private bool _hit;
    private (float Pitch, float Yaw) _punch;

    public int Count => _frames.Count;

    // shot: az előző képkocka óta ment el egy lövés; punchPitch, punchYaw: a mostani visszarúgás. A lövés még az előző képkocka
    // visszarúgásával ment, ennyivel máshová, mint ahová nézett.
    public void Add(ShadowFrame frame, bool shot, float punchPitch, float punchYaw)
    {
        if (_broken || _frames.Count >= MaxFrames) return;
        if (!ShadowMath.Finite(frame.Position) || !float.IsFinite(frame.Pitch) || !float.IsFinite(frame.Yaw))
        {
            _broken = true;
            return;
        }
        if (_frames.Count > 0)
        {
            var step = Vector3.Distance(_frames[^1].Position, frame.Position);
            if (step > MaxStep) _broken = true;
            _travel += step;
        }
        _frames.Add(frame);
        if (shot) AddShot(frame);
        _punch = (punchPitch, punchYaw);
        _hit = false;
    }

    private void AddShot(in ShadowFrame frame)
    {
        var at = _frames.Count - 1;
        _shotIndex = at - _lastShot > BurstGap ? 0 : _shotIndex + 1;
        _lastShot = at;
        if (!frame.Sees) return;
        var eye = frame.Position + new Vector3(0, 0, ShadowMath.EyeHeight(frame.Duck));
        var (right, up) = ShadowMath.AimError(eye, frame.Pitch + _punch.Pitch, frame.Yaw + _punch.Yaw, frame.EnemyHead);
        if (MathF.Abs(right) > MaxError || MathF.Abs(up) > MaxError) return;
        _shots.Add(new ShadowShot(at, _shotIndex, right, up) { Hit = _hit });
    }

    // Az ellenfél megsérült. A játék ezt a lövéssel együtt jelzi, a lövést viszont csak a következő képkocka elején látjuk (a
    // fogyó lőszerből): a találat a következő Add lövéséé.
    public void Hit() => _hit = true;

    public ShadowRecording? Finish(int arena, bool ct, int spot, ArenaRoundConfig round, ArenaLoadout loadout)
    {
        if (_broken || _frames.Count < MinFrames || _travel < MinTravel) return null;
        // A párbajt eldöntő lövés után már nincs képkocka.
        if (_hit) AddShot(_frames[^1]);
        var fights = FindFights(_frames);
        return new ShadowRecording
        {
            Arena = arena, Ct = ct, Spot = spot, Round = round, Loadout = loadout, Frames = _frames.ToArray(), Shots = _shots.ToArray(),
            Fights = fights, Reaction = FindReaction(_frames, fights),
        };
    }

    // Szakaszok, amelyekben látta az ellenfelet; egy negyed másodpercnél rövidebb takarás nem szakítja meg.
    internal static List<ShadowFight> FindFights(IReadOnlyList<ShadowFrame> frames)
    {
        var fights = new List<ShadowFight>();
        int start = -1, last = -1;
        for (var i = 0; i < frames.Count; i++)
        {
            if (!frames[i].Sees) continue;
            if (start >= 0 && i - last > 16)
            {
                fights.Add(new ShadowFight(start, last + 1));
                start = -1;
            }
            if (start < 0) start = i;
            last = i;
        }
        if (start >= 0) fights.Add(new ShadowFight(start, last + 1));
        return fights;
    }

    // Az első olyan feltűnés, amelynél még nem lőtt, és utána 80 ms – 1 mp múlva lőni kezdett.
    internal static int? FindReaction(IReadOnlyList<ShadowFrame> frames, IReadOnlyList<ShadowFight> fights)
    {
        foreach (var fight in fights)
        {
            if ((frames[fight.Start].Keys & ShadowKeys.Attack) != 0) continue;
            for (var i = fight.Start + 1; i < Math.Min(frames.Count, fight.Start + 65); i++)
            {
                if ((frames[i].Keys & ShadowKeys.Attack) == 0) continue;
                if (i - fight.Start >= 5) return i - fight.Start;
                break;
            }
        }
        return null;
    }
}

// Amit a játékos felvételeiből tudunk róla; amiből kevés van, ott egy közepes játékos értékei.
internal sealed class ShadowSkill
{
    private const int EnoughReactions = 3;
    private const int EnoughShots = 6;
    private const int EnoughFightFrames = 24;

    private readonly List<int> _reactions;
    private readonly List<ShadowShot>[] _errors = { new(), new(), new() };
    private readonly List<(ShadowRecording Recording, ShadowFight Fight)> _fights = new();
    private readonly List<int> _bursts = new();

    public ShadowWeapon Weapon { get; }
    public int Shots { get; }
    public int Hits { get; }
    public int Reactions => _reactions.Count;
    public int Fights => _fights.Count;

    public ShadowSkill(IEnumerable<ShadowRecording> recordings, ShadowWeapon weapon)
    {
        Weapon = weapon;
        var all = recordings.ToList();
        _reactions = all.Where(r => r.Reaction != null).Select(r => r.Reaction!.Value).OrderBy(r => r).ToList();
        foreach (var recording in all.Where(r => r.Weapon == weapon))
        {
            foreach (var shot in recording.Shots)
            {
                _errors[Bucket(shot.Index)].Add(shot);
                Shots += 1;
                if (shot.Hit) Hits += 1;
            }
            for (var i = 0; i < recording.Shots.Count; i++)
            {
                if (i == recording.Shots.Count - 1 || recording.Shots[i + 1].Index == 0) _bursts.Add(recording.Shots[i].Index + 1);
            }
            foreach (var fight in recording.Fights)
            {
                if (fight.Length >= EnoughFightFrames) _fights.Add((recording, fight));
            }
        }
    }

    // Első lövés, a sorozat eleje, a sorozat vége: a visszarúgás miatt mindháromnál másképp céloz az ember.
    internal static int Bucket(int index) => index == 0 ? 0 : index <= 3 ? 1 : 2;

    // Képkocka. Elég adatnál a saját reakcióiból egy, ±15% szórással; különben 260–420 ms.
    public int SampleReaction(Random rng)
    {
        if (_reactions.Count >= EnoughReactions)
        {
            var own = _reactions[rng.Next(_reactions.Count)];
            return Math.Clamp((int)MathF.Round(own * (0.85f + 0.3f * rng.NextSingle())), 8, 48);
        }
        return 17 + rng.Next(11);
    }

    // Hová menjen a sorozat index. lövése a fejhez képest: a saját korábbi lövései közül egy, különben szórt mellkas–fej.
    public (float Right, float Up) SampleError(int index, Random rng)
    {
        var own = _errors[Bucket(index)];
        if (own.Count >= EnoughShots)
        {
            var shot = own[rng.Next(own.Count)];
            return (shot.Right, shot.Up);
        }
        var spread = Bucket(index) switch { 0 => 9f, 1 => 12f, _ => 16f };
        return (Gauss(rng) * spread, -9f + Gauss(rng) * spread);
    }

    public int SampleBurst(float distance, Random rng)
    {
        if (Weapon == ShadowWeapon.Sniper) return 1;
        if (_bursts.Count >= EnoughShots) return Math.Clamp(_bursts[rng.Next(_bursts.Count)], 1, 25);
        if (Weapon == ShadowWeapon.Pistol) return 1 + rng.Next(3);
        return distance > 1200f ? 2 + rng.Next(3) : distance > 600f ? 4 + rng.Next(6) : 10 + rng.Next(10);
    }

    public (ShadowRecording Recording, ShadowFight Fight)? PickFight(Random rng) =>
        _fights.Count == 0 ? null : _fights[rng.Next(_fights.Count)];

    private static float Gauss(Random rng) =>
        MathF.Sqrt(-2f * MathF.Log(1f - rng.NextSingle())) * MathF.Cos(2f * MathF.PI * rng.NextSingle());
}

// Árnyék mindenkinek (2026-12-22, a tulajdonos: „Árnyék mindenkinek”): mikortól, és kinek a párbaját vesszük fel.
internal static class ShadowRules
{
    // Ennyi párbajt veszünk fel egyszerre (képkockánként 64-szer olvassuk a játékosokat); akinek még alig van felvétele, az
    // e fölött is belefér.
    public const int MaxTakes = 8;
    public const int MaxTakesNew = 12;

    // ArenaConfig.ShadowsFrom: ettől az időponttól mindenkinek; üres vagy hibás érték: senkinek.
    public static bool Started(string from, DateTimeOffset now) =>
        DateTimeOffset.TryParse(from, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeUniversal, out var at) && now >= at;

    public static bool Record(ShadowStore store, int activeTakes, Random rng) =>
        activeTakes < (store.All.Count < 3 ? MaxTakesNew : MaxTakes) && store.WantsRecording(rng);
}

// Egy játékos felvételei egy pályán.
internal sealed class ShadowStore
{
    public const int PerSide = 3;
    public const int Max = 48;
    // Összesen 5 percnyi (kb. 1 MB): a hosszú párbajok sem foglalnak többet.
    public const int MaxFrames = 64 * 60 * 5;
    // Ennyi felvétel (és EnoughArenas aréna) fölött már csak minden negyedik párbajt vesszük fel, frissítésnek.
    public const int EnoughRecordings = 12;
    // Amíg ennél kevesebb arénából van felvétel, két árnyék-párbaj között egy sima jön: onnan lesz új felvétel, különben mindig
    // ugyanaz az aréna és fegyver ismétlődne (az első önellenőrzés, 2026-12-22).
    public const int EnoughArenas = 4;

    private readonly List<ShadowRecording> _all = new();
    private long _uses;
    private int _numbers;
    private int _lastArena = -1;

    public IReadOnlyList<ShadowRecording> All => _all;

    // Árnyék jöjjön-e, vagy egy sima párbaj, új felvételért (később is minden ötödik).
    public bool Wants(bool lastWasShadow, Random rng) => !lastWasShadow || (Arenas >= EnoughArenas && rng.Next(5) > 0);

    // Kell-e még felvétel ettől a játékostól (ha mindenkit felveszünk, ez és a ShadowRules.MaxTakes kíméli a szervert).
    public bool WantsRecording(Random rng) => _all.Count < EnoughRecordings || Arenas < EnoughArenas || rng.Next(4) == 0;

    private int Arenas => _all.Select(r => r.Arena).Distinct().Count();

    public void Add(ShadowRecording recording)
    {
        recording.Number = ++_numbers;
        _all.Add(recording);
        // Arénánként és oldalanként a legutóbbi néhány marad.
        var same = _all.Where(r => r.Arena == recording.Arena && r.Ct == recording.Ct).ToList();
        if (same.Count > PerSide) _all.Remove(same[0]);
        while (_all.Count > Max || (_all.Count > 1 && _all.Sum(r => r.Frames.Count) > MaxFrames)) _all.RemoveAt(0);
    }

    // Az árnyék felvétele: szabad arénában, engedélyezett körrel; lehetőleg olyan oldalról, hogy az élve maradt próbálónak ne
    // kelljen oldalt váltania (keepCt: az ő mostani oldala, null: mindegy), és a legrégebben használt.
    public ShadowRecording? Pick(Func<int, bool> arenaFree, Func<ArenaRoundConfig, bool> allows, bool? keepCt, Random rng)
    {
        var usable = _all.Where(r => arenaFree(r.Arena) && allows(r.Round)).ToList();
        if (usable.Count == 0) return null;
        // Ne kétszer egymás után ugyanott.
        if (usable.Any(r => r.Arena != _lastArena)) usable.RemoveAll(r => r.Arena == _lastArena);
        if (keepCt is { } ct && usable.Any(r => r.Ct != ct)) usable.RemoveAll(r => r.Ct == ct);
        var oldest = usable.Min(r => r.LastUsed);
        var best = usable.Where(r => r.LastUsed == oldest).ToList();
        var pick = best[rng.Next(best.Count)];
        pick.LastUsed = ++_uses;
        _lastArena = pick.Arena;
        return pick;
    }
}
