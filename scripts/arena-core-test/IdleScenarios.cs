// Tétlenség és szünet (game-server/plugin/CS2HUN/Arena/ArenaIdle.cs) kamu játékossal: ALT+TAB, háttérben hagyott játék,
// visszatérés, valódi tétlenség, beragadt gomb, pályaváltás (a tulajdonos, 2026-12-23).
//
// A kamu játékos gépe úgy viselkedik, mint a CS2-é: párbajban a saját nézési irányát küldi, nézőként, belső nézetben a NÉZETT
// játékosét (Source SDK, C_BasePlayer::CalcInEyeCamView). A plugin ugyanúgy mintavételez, mint a DuelWatch.cs: a párbajt
// negyedmásodpercenként, a szünetet képkockánként.
using CS2HUN.Arena;

internal static class IdleScenarios
{
    private const ulong Attack = 1UL << 0;
    private const ulong Forward = 1UL << 3;
    private const ulong Tab = IdleInput.Scoreboard;
    private const long LimitMs = 30_000;

    private sealed class Game
    {
        // Mikor (ms) mit tart lenyomva a játékos, és mennyit fordult összesen az egerével.
        public Func<long, ulong> Keys { get; init; } = _ => 0;
        public Func<long, float> Mouse { get; init; } = _ => 0;
        // Fordul-e a nézett játékos (ha nincs kit nézni, a néző iránya a sajátja).
        public bool Watching { get; init; } = true;
        // Ekkor pályaváltás, 15 mp töltéssel.
        public long? MapChangeAt { get; init; }
        // A 2026-12-23-ig élő szabály a szünetről: bármilyen gomb vagy 3° fordulás visszahozza.
        public bool OldRule { get; init; }

        public List<(long At, string What)> Log { get; } = new();
        public int Breaks => Log.Count(x => x.What == "szünet");
        public int Returns => Log.Count(x => x.What.StartsWith("vissza"));
        public int DuelsAfterBreak { get; private set; }
        public string Text => $"{Breaks} szünet, {Returns} visszatérés, {DuelsAfterBreak} párbaj szünet után: "
            + string.Join(" | ", Log.Take(8).Select(x => $"{x.At / 1000.0:0.0} {x.What}"));

        public Game Run(long untilMs)
        {
            IdleWatch? watch = null;
            IdleBreak? rest = null;
            (float Pitch, float Yaw)? old = null;
            long carried = 0, breakAt = 0, loadedAt = 0;
            var active = false;
            // Egy párbaj 3 mp, utána 1 mp szünet: 4 mp-enként új.
            for (long tick = 0; tick * 15.625 < untilMs; tick++)
            {
                var now = (long)(tick * 15.625);
                var keys = Keys(now);
                if (MapChangeAt is { } change && now >= change && loadedAt == 0)
                {
                    loadedAt = change + 15_000;
                    rest?.MapChanged(now);
                    watch = null;
                }
                if (now < loadedAt) continue;
                if (rest is { WaitingForMap: true } && !rest.Resume(now)) rest = null;
                if (rest != null)
                {
                    var yaw = Watching ? (float)(90 * Math.Sin(now / 700.0)) : Mouse(now);
                    if (OldRule)
                    {
                        if (now % 250 >= 16 || now - breakAt < IdleBreak.GraceMs) continue;
                        if (old is not { } first) { old = (0, yaw); continue; }
                        if (keys == 0 && IdleInput.AngleDiff(first.Yaw, yaw) < 3) continue;
                        Log.Add((now, "vissza"));
                    }
                    else
                    {
                        rest.Sample(now, keys, 0, yaw, pressed => $"gomb {pressed}");
                        if (now % 250 >= 16 || rest.Back == null) continue;
                        Log.Add((now, $"vissza ({rest.Back})"));
                    }
                    rest = null;
                    old = null;
                    carried = 0;
                    continue;
                }
                var phase = now % 4000;
                if (phase >= 3000)
                {
                    // A párbaj vége (CountIdle).
                    if (watch != null && !active) carried += now - watch.At;
                    watch = null;
                    active = false;
                    continue;
                }
                if (now % 250 >= 16) continue;
                if (watch == null)
                {
                    watch = new IdleWatch(now, 0, Mouse(now), keys);
                    if (Breaks > 0) DuelsAfterBreak += 1;
                    continue;
                }
                if (active) continue;
                if (watch.Moved(now, 0, Mouse(now), keys))
                {
                    active = true;
                    carried = 0;
                    continue;
                }
                if (carried + (now - watch.At) < LimitMs) continue;
                Log.Add((now, "szünet"));
                rest = new IdleBreak(now, watch.Buttons);
                breakAt = now;
                carried = 0;
                watch = null;
            }
            return this;
        }
    }

    private static ulong Between(long t, long from, long to, ulong key) => t >= from && t < to ? key : 0;

    // Rendesen játszik a megadott ideig (forog és lő), utána semmi.
    private static float Playing(long t, long until) => Math.Min(t, until) / 20f;

    public static void Run(Action<string, bool, string> check)
    {
        // --- A hiba megismétlése a régi szabállyal, és ugyanaz a játék az újjal ---
        const long tenMinutes = 600_000;
        var before = new Game { OldRule = true, Mouse = t => Playing(t, 20_000), Keys = t => Between(t, 20_000, 20_100, Tab) }.Run(tenMinutes);
        check("AFK, régi szabály: háttérben hagyott játéknál váltakozott (a tulajdonos hibája megismételve)",
            before.Breaks >= 8 && before.Returns >= 8 && before.DuelsAfterBreak > 50, before.Text);
        var after = new Game { Mouse = t => Playing(t, 20_000), Keys = t => Between(t, 20_000, 20_100, Tab) }.Run(tenMinutes);
        check("AFK, háttérben hagyott játék (10 perc): egyetlen szünet, visszatérés és új ellenfél nélkül",
            after is { Breaks: 1, Returns: 0, DuelsAfterBreak: 0 }, after.Text);

        // --- ALT+TAB ---
        var quick = new Game { Mouse = t => Playing(t, 20_000) + (t > 35_000 ? Playing(t - 35_000, tenMinutes) : 0), Keys = t => Between(t, 20_000, 20_100, Tab) }.Run(120_000);
        check("AFK, rövid ALT+TAB (15 mp): nincs szünet, nincs üzenet", quick.Log.Count == 0, quick.Text);
        var peeks = new Game { Mouse = t => Playing(t, 20_000), Keys = t => t > 20_000 && t % 20_000 < 100 ? Tab : 0 }.Run(tenMinutes);
        check("AFK, ismételt ALT+TAB (20 mp-enként egy TAB-lenyomás): az sem hoz vissza", peeks is { Breaks: 1, Returns: 0 }, peeks.Text);
        var stuck = new Game { Mouse = t => Playing(t, 20_000), Keys = t => t > 20_000 ? Tab | Forward : 0 }.Run(tenMinutes);
        check("AFK, ALT+TAB-kor beragadt gomb (TAB és W): szünetre kerül, és ott is marad", stuck is { Breaks: 1, Returns: 0 }, stuck.Text);

        // --- Visszatérés ---
        var back = new Game
        {
            Mouse = t => Playing(t, 20_000) + (t > 300_300 ? Playing(t - 300_300, tenMinutes) : 0),
            Keys = t => Between(t, 20_000, 20_100, Tab) | Between(t, 300_000, 300_080, Tab) | Between(t, 300_300, 300_380, Attack),
        }.Run(tenMinutes);
        check("AFK, visszatérés 5 perc után: a TAB még nem, a kattintás (80 ms) igen, fél mp-en belül, egyszer",
            back is { Breaks: 1, Returns: 1 } && back.Log[1].At is >= 300_300 and < 300_800 && back.Log[1].What == $"vissza (gomb {Attack})", back.Text);
        var at = new Game { Mouse = t => Playing(t, 20_000) }.Run(120_000).Log[0].At;
        var instant = new Game { Mouse = t => Playing(t, 20_000), Keys = t => Between(t, at + 600, at + 5000, Forward) }.Run(at + 3000);
        check("AFK, a szünet elején (0,6 mp múlva) lenyomott és nyomva tartott gomb is rögtön visszahozza",
            instant is { Breaks: 1, Returns: 1 } && instant.Log[1].At - at < 1000, instant.Text);

        // --- Valódi tétlenség, és aki csak figyel ---
        var alone = new Game { Watching = false, Mouse = t => Playing(t, 20_000) }.Run(tenMinutes);
        check("AFK, valódi tétlenség, üres szerveren is: egy szünet, visszatérés nélkül", alone is { Breaks: 1, Returns: 0 }, alone.Text);
        check("AFK: a szünet a 30 mp párbajban töltött tétlenség után jön (a párbajok közti idő nem számít)",
            alone.Log[0].At - 20_000 is >= 38_000 and <= 48_000, alone.Text);
        var camper = new Game { Mouse = _ => 45, Keys = t => t % 12_000 is >= 1000 and < 1300 ? Attack : 0 }.Run(tenMinutes);
        check("AFK: aki egy szöget tart, és 12 mp-enként lő, nem kerül szünetre", camper.Log.Count == 0, camper.Text);

        // --- Pályaváltás ---
        var map = new Game { Mouse = t => Playing(t, 20_000), MapChangeAt = 200_000 }.Run(tenMinutes);
        check("AFK, pályaváltás: a szünet az új pályán is tart, új ellenfél és új üzenet nélkül", map is { Breaks: 1, Returns: 0, DuelsAfterBreak: 0 }, map.Text);
        var mapBack = new Game { Mouse = t => Playing(t, 20_000), MapChangeAt = 200_000, Keys = t => Between(t, 250_000, 250_100, Forward) }.Run(260_000);
        check("AFK, pályaváltás után: egy gombra visszajön", mapBack is { Breaks: 1, Returns: 1 }, mapBack.Text);
        var gone = new IdleBreak(0, 0);
        gone.MapChanged(1000);
        gone.Command(5000, "spec_next");
        check("AFK, pályaváltás közben kilépett játékos: 2 perc után elfelejtve, addig semmi nem hozza vissza",
            gone.Back == null && !gone.Forgotten(121_000) && gone.Forgotten(121_001), "");

        // 2026-12-23, a napló: egy szünet elveszett a pályaváltáskor. Töltés közben a csapatválasztás nem hozhatja vissza
        // (InstantArena.cs, OnArenaJoinTeam: WaitingForMap), a megérkezése után már igen; a név a kilépés naplósorához kell.
        var loading = new IdleBreak(0, 0, "Kamu");
        loading.MapChanged(1000);
        var whileLoading = loading.WaitingForMap;
        loading.Sample(5000, Forward, 0, 0, _ => "x");
        check("AFK, pályaváltás: töltés közben sem a csapatválasztás, sem egy gomb nem számít, a megérkezése után igen",
            whileLoading && loading.Back == null && loading.Resume(9000) && !loading.WaitingForMap && loading.Name == "Kamu", "");

        // --- A minták ---
        var watch = new IdleWatch(0, 0, 359, 0);
        check("AFK, minta: 3° alatt nem fordulás (körbefordulva sem), 3°-tól igen; frissen lenyomott gomb igen, a TAB nem",
            !watch.Moved(1000, 0, 1, 0) && watch.Moved(1250, 0, 2.5f, 0) && watch.Moved(1500, -4, 359, 0)
            && !watch.Moved(1750, 0, 359, Tab) && watch.Moved(2000, 0, 359, Tab | Attack) && !watch.Moved(2250, 0, 359, Tab | Attack), "");
        var settle = new IdleWatch(0, 0, 0, 0);
        check("AFK, minta: a helyére tétel utáni 0,4 mp-ben érkező régi nézési irány nem fordulás",
            !settle.Moved(250, 0, 170, 0) && !settle.Moved(500, 0, 170, 0) && settle.Moved(750, 0, 175, 0), "");
        var note = new IdleBreak(0, 0);
        note.Sample(1600, 0, 0, 0, _ => "x");
        note.Sample(1900, 0, 0, 50, _ => "x");
        note.Sample(2500, 0, 0, 90, _ => "x");
        check("AFK, napló: a nézési irány változása nem hoz vissza, de megmarad, mikor történt", note is { Back: null, ViewTurnedAfterMs: 1900 }, "");
        note.Command(3000, "spec_next");
        check("AFK: a nézett játékos váltása (kattintás parancsként) is visszahoz", note.Back == "spec_next", "");
        note.MapChanged(3100);
        var early = new IdleBreak(0, 0);
        early.Command(1000, "spec_next");
        check("AFK, pályaváltás előtt egy pillanattal nyomott gomb: az új pályán már nincs szünet; a türelmi idő alatti parancs nem számít",
            !note.Resume(20_000) && early.Back == null, "");
    }
}
