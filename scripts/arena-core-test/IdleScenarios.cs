// Tétlenség és szünet (game-server/plugin/CS2HUN/Arena/ArenaIdle.cs) kamu játékossal: ALT+TAB, háttérben hagyott játék,
// visszatérés, valódi tétlenség, beragadt gomb, pályaváltás; és aktív játékosok, akik nem kerülhetnek szünetre: rövid lenyomások,
// szögtartás, gyors párbajok (a tulajdonos, 2026-12-23).
//
// A kamu játékos gépe úgy viselkedik, mint a CS2-é: párbajban a saját nézési irányát küldi, nézőként, belső nézetben a NÉZETT
// játékosét (Source SDK, C_BasePlayer::CalcInEyeCamView). A plugin ugyanúgy mintavételez, mint a DuelWatch.cs: a párbajt
// és a szünetet is képkockánként, és negyedmásodpercenként dönt.
using CS2HUN.Arena;

internal static class IdleScenarios
{
    private const ulong Attack = 1UL << 0;
    private const ulong Forward = 1UL << 3;
    private const ulong Tab = IdleInput.Scoreboard;
    private const ulong Zoom = 1UL << 11;
    private const ulong Left = 1UL << 9;
    private const long LimitMs = 30_000;

    // A 2026-12-23 előtti érzékelés: negyedmásodpercenként nézve egy új gomb, vagy a kezdőiránytól 3°.
    private sealed class OldWatch(long at, float yaw, ulong buttons)
    {
        private float _yaw = yaw;
        private ulong _buttons = buttons;
        public bool Moved(long now, float yaw, ulong buttons)
        {
            var pressed = IdleInput.Pressed(_buttons, buttons);
            _buttons = buttons;
            if (pressed != 0) return true;
            if (now - at >= IdleWatch.SettleMs) return IdleInput.AngleDiff(_yaw, yaw) >= IdleWatch.TurnDegrees;
            _yaw = yaw;
            return false;
        }
    }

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
        // A 2026-12-23-ig élő érzékelés a párbajban (OldWatch).
        public bool OldWatching { get; init; }
        // Egy párbaj hossza (utána 1 mp szünet).
        public long DuelMs { get; init; } = 3000;

        public List<(long At, string What)> Log { get; } = new();
        public int Breaks => Log.Count(x => x.What == "szünet");
        public int Returns => Log.Count(x => x.What.StartsWith("vissza"));
        public int DuelsAfterBreak { get; private set; }
        // Hány párbajban kapott „Itt vagy?” figyelmeztetést, és hányban AFK-jelzést (IdleRules.IsAfk).
        public int Warnings { get; private set; }
        public int AfkSignals { get; private set; }
        public string Text => $"{Breaks} szünet, {Returns} visszatérés, {DuelsAfterBreak} párbaj szünet után, {Warnings} figyelmeztetés, {AfkSignals} AFK-jelzés: "
            + string.Join(" | ", Log.Take(8).Select(x => $"{x.At / 1000.0:0.0} {x.What}"));

        public Game Run(long untilMs)
        {
            IdleWatch? watch = null;
            OldWatch? before = null;
            IdleBreak? rest = null;
            (float Pitch, float Yaw)? old = null;
            long breakAt = 0, loadedAt = 0;
            var tally = default(IdleTally);
            bool active = false, warned = false, signaled = false;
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
                    tally = default;
                    continue;
                }
                if (now % (DuelMs + 1000) >= DuelMs)
                {
                    // A párbaj vége (CountIdle).
                    if (watch != null && !active) tally = tally.Add(watch.IdleMs);
                    watch = null;
                    active = warned = signaled = false;
                    continue;
                }
                var slow = tick % 16 == 0;
                if (OldWatching && !slow) continue;
                if (watch == null)
                {
                    watch = new IdleWatch(now, 0, Mouse(now), keys);
                    before = new OldWatch(now, Mouse(now), keys);
                    if (Breaks > 0) DuelsAfterBreak += 1;
                    continue;
                }
                if (active) continue;
                var moved = watch.Moved(now, 0, Mouse(now), keys);
                if (OldWatching ? before!.Moved(now, Mouse(now), keys) : moved)
                {
                    active = true;
                    tally = default;
                    continue;
                }
                if (!slow) continue;
                // Negyedmásodpercenként (WatchIdle). A régi érzékelésnél minden eltelt idő számított.
                var idle = OldWatching ? now - watch.At : watch.IdleMs;
                if (!signaled && (OldWatching ? tally.Duels > 0 && idle >= IdleRules.UnratedAfterMs : IdleRules.IsAfk(tally.Ms, idle)))
                {
                    signaled = true;
                    AfkSignals += 1;
                }
                if (!OldWatching && !warned && IdleRules.Warns(tally.Ms + idle, LimitMs))
                {
                    warned = true;
                    Warnings += 1;
                }
                if (!IdleRules.Pauses(tally.Ms + idle, LimitMs)) continue;
                Log.Add((now, "szünet"));
                rest = new IdleBreak(now, watch.Buttons);
                breakAt = now;
                tally = default;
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

        // --- Aki játszik, nem kerülhet szünetre (a tulajdonos: „AFK-ba helyezte őket, annak ellenére, hogy aktívan játszottak”) ---
        // Szögtartó mesterlövész: 12 mp-es párbajok, az elején egy 90 ms-os távcső, a végén egy 90 ms-os lövés, közben alig mozdul.
        static ulong Sniper(long t) => t % 13_000 is >= 640 and < 730 ? Zoom : t % 13_000 is >= 11_760 and < 11_850 ? Attack : 0;
        static float Hold(long t) => 0.8f * MathF.Sin(t / 900f);
        var sniperOld = new Game { OldWatching = true, DuelMs = 12_000, Mouse = Hold, Keys = Sniper }.Run(tenMinutes);
        check("AFK, régi érzékelés: a szögtartó mesterlövész szünetre került, pedig távcsövezett és lőtt (a játékosok hibája megismételve)",
            sniperOld is { Breaks: >= 5, AfkSignals: >= 5 }, sniperOld.Text);
        var sniper = new Game { DuelMs = 12_000, Mouse = Hold, Keys = Sniper }.Run(tenMinutes);
        check("AFK: ugyanaz a mesterlövész most: nincs szünet, figyelmeztetés, AFK-jelzés", sniper is { Breaks: 0, Warnings: 0, AfkSignals: 0 }, sniper.Text);
        var tapOnly = new Game { DuelMs = 12_000, Keys = Sniper }.Run(tenMinutes);
        check("AFK: akkor sem, ha az egere közben egyáltalán nem mozdul", tapOnly is { Breaks: 0, Warnings: 0, AfkSignals: 0 }, tapOnly.Text);
        var handOnly = new Game { DuelMs = 40_000, Mouse = Hold }.Run(tenMinutes);
        check("AFK: akkor sem, ha 40 mp-ig csak a keze remeg az egéren (0,8°)", handOnly is { Breaks: 0, Warnings: 0, AfkSignals: 0 }, handOnly.Text);
        // Gyors párbajok: 1,4 mp, futás közben kezd (a mozgásgomb a kezdés előtt is nyomva), és két rövid lövéssel végez.
        static ulong Quick(long t) => Left | (t % 2400 is >= 520 and < 590 or >= 1010 and < 1080 ? Attack : 0);
        var quickOld = new Game { OldWatching = true, DuelMs = 1400, Keys = Quick }.Run(tenMinutes);
        check("AFK, régi érzékelés: gyors párbajokban téves AFK-jelzés (a győztes nem kapott érte pontot)", quickOld.AfkSignals >= 50, quickOld.Text);
        var quickDuels = new Game { DuelMs = 1400, Keys = Quick }.Run(tenMinutes);
        check("AFK: ugyanezek a gyors párbajok most: nincs szünet és AFK-jelzés", quickDuels is { Breaks: 0, Warnings: 0, AfkSignals: 0 }, quickDuels.Text);
        var instantDuels = new Game { DuelMs = 600 }.Run(20_000);
        check("AFK: néhány fél másodperces párbaj, amelyikben semmit nem lehetett csinálni, még nem AFK-jelzés", instantDuels is { AfkSignals: 0, Breaks: 0 }, instantDuels.Text);

        // --- A figyelmeztetés, és hogy a valódi tétlenséget továbbra is megtalálja ---
        check("AFK, valódi tétlenség: a szünet előtti 10 mp-ben párbajonként egy figyelmeztetés, és a második párbajától AFK-jelzés",
            alone is { Warnings: >= 1 and <= 5 } && alone.AfkSignals >= 5, alone.Text);
        var warnedBack = new Game { Mouse = t => Playing(t, 20_000), Keys = t => Between(t % 32_000, 1000, 1080, Attack) }.Run(tenMinutes);
        check("AFK: aki a figyelmeztetésre egyetlen rövid gombnyomással felel, nem kerül szünetre", warnedBack is { Breaks: 0, Warnings: >= 5 }, warnedBack.Text);
        check("AFK, határok: figyelmeztetés 20 mp-nél, szünet 30-nál; rövid határnál a felénél",
            !IdleRules.Warns(19_999, LimitMs) && IdleRules.Warns(20_000, LimitMs) && !IdleRules.Pauses(29_999, LimitMs) && IdleRules.Pauses(LimitMs, LimitMs)
            && !IdleRules.Warns(5999, 12_000) && IdleRules.Warns(6000, 12_000), "");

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
        check("AFK, minta: az egér összes mozgása számít, 1°-tól (körbefordulva is): 0,6° oda és 0,6° vissza már bevitel, 0,6° még nem",
            !watch.Moved(1000, 0, 359, 0) && !watch.Moved(1016, 0, 359.6f, 0) && watch.Moved(1032, 0, 359, 0)
            && !new IdleWatch(0, 0, 359.8f, 0).Moved(1000, 0, 0.2f, 0), "");
        var press = new IdleWatch(0, 0, 0, Forward);
        check("AFK, minta: a végig nyomva tartott gomb és a TAB nem bevitel; a lenyomás és az elengedés is az",
            !press.Moved(1000, 0, 0, Forward) && !press.Moved(1016, 0, 0, Forward | Tab) && !press.Moved(1032, 0, 0, Forward)
            && press.Moved(1048, 0, 0, Forward | Attack) && press.Moved(1064, 0, 0, Forward) && press.Moved(1080, 0, 0, 0), "");
        var settle = new IdleWatch(0, 0, 0, 0);
        check("AFK, minta: a helyére tétel utáni 0,4 mp-ben érkező régi nézési irány és az újra elküldött gomb nem bevitel",
            !settle.Moved(16, 0, 0, Forward) && !settle.Moved(250, 0, 170, Forward) && !settle.Moved(500, 0, 170, Forward) && settle.Moved(516, 0, 172, Forward), "");
        var unseen = new IdleWatch(0, 0, 0, 0);
        unseen.Moved(16, 0, 0, 0);
        unseen.Moved(40_016, 0, 0, 0);
        check("AFK, minta: amíg a játékos nem látszik (vagy a szerver megakad), nem telik a tétlen ideje", unseen.IdleMs == 16 + IdleWatch.MaxStepMs, $"{unseen.IdleMs} ms");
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
