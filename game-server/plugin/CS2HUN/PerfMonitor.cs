// Ütemező és állandó teljesítménynapló (2026-12-07, a tulajdonos: „stabil, alacsony ping … ne legyen lag, akadás …
// memóriaszivárgás vagy indokolatlan CPU-terhelés … ne csak tüneti kezelés”).
//
// 1. Az egyszeri, késleltetett feladatok (After, AfterThisMap) a saját ütemezőbe kerülnek (Scheduler.cs), nem a
//    CounterStrikeSharp AddTimer-ébe, mert az az egyszeri időzítőt sem engedi el soha (szivárgás; lásd Scheduler.cs).
//    Az ismétlődő (REPEAT) időzítők maradnak AddTimer-rel: azokból csak néhány van, egyszer bejegyezve.
//    Az ütemező órája a játék ideje, mint az AddTimer-é (a CounterStrikeSharp képkockánként a játék idejének változásával
//    lépteti, ha épp nem szimulál, egy tickkel): a pálya betöltése alatt áll, így pl. a „pálya indulása után 1 mp-cel
//    felépülő arénák” a pálya első másodperce után épülnek fel, nem a betöltés után rögtön.
// 2. Állandó teljesítménynapló: 5 percenként egy sor (ha közben volt játékos a szerveren):
//    „CS2HUN: teljesítmény az utolsó 5 percben: … | tick X/s (cél 64), leghosszabb képkocka-köz Y ms, akadás (>2 tick) A db,
//    ebből 100 ms fölött B db | plugin: átlag C ms/képkocka (D%), leghosszabb E ms; a legtöbbet futók … | .NET: GC …, szünet
//    … ms, foglalás … MB/perc, halom … MB | memória … MB | időzítők: CSS N, saját M várakozik (K lefutott) | ping: …”.
//    A ping (2026-12-17, a tulajdonos: „Hogy lehetne gyorsabb a szerver”): másodpercenként minden ember pingje (a
//    tabellán látható érték, ms), az 5 perc átlaga, mediánja, 90%-a és legnagyobbja, és ugyanez a magyar IP-ről
//    játszókra külön (az országadatbázisból): ebből látszik, mennyit hozna egy közelebbi (budapesti) szerver.
//    A plugin ideje: a képkockánként (OnTick, OnServerPostEntityThink) és a sűrűn ismétlődve futó részei (Measure), meg az
//    ütemező feladatai együtt. Ha a képkockák között 250 ms-nál több telik el (játékos van fent, és nem a pályaváltás körül),
//    rögtön egy figyelmeztetés is megy (percenként legfeljebb egy), benne az előző képkockában a plugin ideje és a .NET
//    szemétgyűjtésének szünete: így látszik, hogy az akadás tőlünk jött-e.
// A pályaváltás és az üres szerver (hibernálás) körüli szünetek nem számítanak bele: a pálya indulása és vége után 10 mp-ig
// nem mér, és az 5 mp-nél hosszabb szünetet sem veszi képkocka-köznek.
using System.Diagnostics;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const long PerfReportMs = 5 * 60_000;
    private const double PerfStallMs = 250;
    private const double PerfPauseMs = 5_000;
    private const long PerfQuietMs = 10_000;

    private readonly Scheduler _later = new();
    // A játék ideje ms-ban (a pályaváltáson át folytonos), és a játék órája (curtime) az előző képkockában.
    private double _laterClockMs;
    private float _laterLastCurtime;
    // Pályánként nő: az AfterThisMap feladata a pályaváltás után már nem fut le (mint az AddTimer STOP_ON_MAPCHANGE-e).
    private int _mapGeneration;
    private long _laterErrorAt;

    private sealed class PerfSlot
    {
        public PerfSlot(string name) => Name = name;
        public string Name { get; }
        public long Ticks;
        public long Max;
    }

    private readonly List<PerfSlot> _monSlots = new();
    private readonly PerfSlot _monLaterSlot = new("ütemező");
    private long _monFrameTicks;
    private long _monLastFrame;
    private long _monWindowAt;
    private long _monQuietUntil;
    private int _monFrames;
    private double _monCountedMs;
    private double _monMaxGapMs;
    private int _monHitches;
    private int _monBigHitches;
    private long _monPluginTicks;
    private long _monPluginMax;
    private long _monStallLoggedAt;
    private long _monHumansAt;
    private int _monHumans;
    private int _monMaxHumans;
    // A ping-minták az 5 perces ablakban (ms; minden ember másodpercenként egyszer), és a magyar IP-ről játszóké külön.
    private readonly List<int> _monPings = new();
    private readonly List<int> _monPingsHu = new();
    private readonly HashSet<ulong> _monPingPlayers = new();
    private readonly HashSet<ulong> _monPingPlayersHu = new();
    // Játékosonként egyszer nézzük meg, magyar IP-ről játszik-e (SteamID → igen/nem).
    private readonly Dictionary<ulong, bool> _pingHungarian = new();
    private long _monLastPause;
    private int _monGc0, _monGc1, _monGc2;
    private long _monAllocated;
    private TimeSpan _monPause;

    // Egyszeri feladat ennyi másodperc múlva (az AddTimer helyett). A pontossága egy képkocka (64 tickes szerveren 15,6 ms).
    private void After(float seconds, Action action) =>
        _later.At((long)_laterClockMs + (long)(Math.Max(0f, seconds) * 1000f), action);

    // Mint az After, de pályaváltás után már nem fut le.
    private void AfterThisMap(float seconds, Action action)
    {
        var generation = _mapGeneration;
        After(seconds, () =>
        {
            if (generation == _mapGeneration) action();
        });
    }

    // Az időmérés egy sűrűn futó részhez: a visszaadott függvény ugyanazt csinálja, közben méri az idejét (egyszer kell
    // létrehozni, a bejegyzéskor; így képkockánként semmit nem foglal).
    private Action Measure(string name, Action action)
    {
        var slot = new PerfSlot(name);
        _monSlots.Add(slot);
        return () =>
        {
            var start = Stopwatch.GetTimestamp();
            try
            {
                action();
            }
            finally
            {
                AddPerf(slot, Stopwatch.GetTimestamp() - start);
            }
        };
    }

    private void AddPerf(PerfSlot slot, long spent)
    {
        slot.Ticks += spent;
        if (spent > slot.Max) slot.Max = spent;
        _monFrameTicks += spent;
    }

    // A Load legelején: az ütemező és a mérés minden képkockán, a plugin többi figyelője előtt.
    private void LoadScheduler()
    {
        _monSlots.Add(_monLaterSlot);
        RegisterListener<Listeners.OnTick>(SchedulerTick);
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            _mapGeneration += 1;
            _monQuietUntil = Environment.TickCount64 + PerfQuietMs;
        });
        RegisterListener<Listeners.OnMapEnd>(() =>
        {
            _mapGeneration += 1;
            _monQuietUntil = Environment.TickCount64 + PerfQuietMs;
        });
    }

    private void SchedulerTick()
    {
        try
        {
            PerfFrame();
        }
        catch (Exception)
        {
            // A mérés hibája a játékot nem zavarhatja (és az ütemezőt sem állíthatja meg).
        }
        var start = Stopwatch.GetTimestamp();
        // A játék órája képkockánként a curtime változásával lép (pályaváltáskor a curtime újraindul: akkor egy tickkel).
        var curtime = Server.CurrentTime;
        var delta = curtime - _laterLastCurtime;
        _laterLastCurtime = curtime;
        _laterClockMs += (delta > 0f && delta < 1f ? delta : (Server.TickInterval > 0 ? Server.TickInterval : 1f / 64f)) * 1000.0;
        _later.RunDue((long)_laterClockMs, LaterError);
        AddPerf(_monLaterSlot, Stopwatch.GetTimestamp() - start);
    }

    private void LaterError(Exception error)
    {
        // A feladatok nagy része maga is elkapja a hibáját (ArenaSafely); ami mégis kijut, percenként legfeljebb egyszer a naplóba.
        var now = Environment.TickCount64;
        if (now - _laterErrorAt < 60_000) return;
        _laterErrorAt = now;
        Logger.LogWarning("CS2HUN: késleltetett feladat hibája ({Where}, {Kind}: {Text}); a játék megy tovább.",
            error.TargetSite?.Name ?? "?", LogSafe(error.GetType().Name), LogSafe(error.Message));
    }

    // Képkockánként: az előző képkocka óta eltelt idő és a plugin ideje az előző képkockában.
    private void PerfFrame()
    {
        var now = Stopwatch.GetTimestamp();
        var nowMs = Environment.TickCount64;
        var pluginLastFrame = _monFrameTicks;
        _monFrameTicks = 0;
        var pause = GC.GetTotalPauseDuration().Ticks;
        var pauseLastFrame = pause - _monLastPause;
        _monLastPause = pause;
        if (_monWindowAt == 0) StartPerfWindow(nowMs);
        if (nowMs >= _monHumansAt)
        {
            _monHumansAt = nowMs + 1000;
            _monHumans = SamplePings();
            if (_monHumans > _monMaxHumans) _monMaxHumans = _monHumans;
        }
        var last = _monLastFrame;
        _monLastFrame = now;
        if (last != 0 && nowMs >= _monQuietUntil)
        {
            var gapMs = (now - last) * 1000.0 / Stopwatch.Frequency;
            if (gapMs < PerfPauseMs)
            {
                var tickMs = Server.TickInterval > 0 ? Server.TickInterval * 1000.0 : 15.625;
                _monFrames += 1;
                _monCountedMs += gapMs;
                _monPluginTicks += pluginLastFrame;
                if (pluginLastFrame > _monPluginMax) _monPluginMax = pluginLastFrame;
                if (gapMs > _monMaxGapMs) _monMaxGapMs = gapMs;
                if (gapMs > tickMs * 2) _monHitches += 1;
                if (gapMs > 100) _monBigHitches += 1;
                if (gapMs > PerfStallMs && _monHumans > 0 && nowMs - _monStallLoggedAt >= 60_000)
                {
                    _monStallLoggedAt = nowMs;
                    Logger.LogWarning("CS2HUN: akadás: {Gap:0} ms-ig nem jött képkocka ({Players} játékos); az előző képkockában a plugin {Plugin:0.0} ms-ot futott, a .NET szemétgyűjtése {Gc:0.0} ms szünetet tartott.",
                        gapMs, _monHumans, pluginLastFrame * 1000.0 / Stopwatch.Frequency, pauseLastFrame / (double)TimeSpan.TicksPerMillisecond);
                }
            }
        }
        if (nowMs - _monWindowAt < PerfReportMs) return;
        if (_monMaxHumans > 0 && _monFrames > 0) ReportPerf(nowMs);
        StartPerfWindow(nowMs);
    }

    private void StartPerfWindow(long nowMs)
    {
        _monWindowAt = nowMs;
        _monFrames = 0;
        _monCountedMs = 0;
        _monMaxGapMs = 0;
        _monHitches = 0;
        _monBigHitches = 0;
        _monPluginTicks = 0;
        _monPluginMax = 0;
        _monMaxHumans = _monHumans;
        _monPings.Clear();
        _monPingsHu.Clear();
        _monPingPlayers.Clear();
        _monPingPlayersHu.Clear();
        if (_pingHungarian.Count > 500) _pingHungarian.Clear();
        foreach (var slot in _monSlots)
        {
            slot.Ticks = 0;
            slot.Max = 0;
        }
        _monGc0 = GC.CollectionCount(0);
        _monGc1 = GC.CollectionCount(1);
        _monGc2 = GC.CollectionCount(2);
        _monAllocated = GC.GetTotalAllocatedBytes(false);
        _monPause = GC.GetTotalPauseDuration();
    }

    // Másodpercenként: az emberek száma, és mindegyikük pingje (a még csatlakozó, 0 pingű játékos kimarad).
    private int SamplePings()
    {
        var humans = 0;
        foreach (var player in HumanPlayers())
        {
            humans += 1;
            var ping = (int)Math.Min(player.Ping, 999u);
            if (ping <= 0) continue;
            _monPings.Add(ping);
            _monPingPlayers.Add(player.SteamID);
            if (!_pingHungarian.TryGetValue(player.SteamID, out var hungarian))
            {
                hungarian = Config.ShowCountry && CountryOf(player.IpAddress) == "Magyarország";
                _pingHungarian[player.SteamID] = hungarian;
            }
            if (!hungarian) continue;
            _monPingsHu.Add(ping);
            _monPingPlayersHu.Add(player.SteamID);
        }
        return humans;
    }

    // „átlag A ms, medián M ms, 90% alatt P ms, legnagyobb X ms (N játékos)”, vagy „-”, ha nincs minta.
    private static string PingSummary(List<int> samples, int players)
    {
        if (samples.Count == 0) return "-";
        var sorted = samples.OrderBy(v => v).ToArray();
        int At(double q) => sorted[Math.Min(sorted.Length - 1, (int)Math.Floor(q * (sorted.Length - 1)))];
        return $"átlag {sorted.Average():0} ms, medián {At(0.5)} ms, 90% alatt {At(0.9)} ms, legnagyobb {sorted[^1]} ms ({players} játékos)";
    }

    private void ReportPerf(long nowMs)
    {
        double Ms(long ticks) => ticks * 1000.0 / Stopwatch.Frequency;
        var minutes = Math.Max(1.0, nowMs - _monWindowAt) / 60_000.0;
        var tickMs = Server.TickInterval > 0 ? Server.TickInterval * 1000.0 : 15.625;
        var pluginAvg = Ms(_monPluginTicks) / _monFrames;
        var top = string.Join(", ", _monSlots.Where(s => s.Ticks > 0).OrderByDescending(s => s.Ticks).Take(4)
            .Select(s => $"{s.Name} {Ms(s.Ticks) / _monFrames:0.000} (max {Ms(s.Max):0.0})"));
        Logger.LogInformation(
            "CS2HUN: teljesítmény az utolsó {Minutes:0} percben: legfeljebb {Players} játékos | tick {Rate:0.0}/s (cél {Target:0}), leghosszabb képkocka-köz {MaxGap:0} ms, akadás (>2 tick) {Hitches} db, ebből 100 ms fölött {Big} db | plugin: átlag {PluginAvg:0.000} ms/képkocka ({PluginPct:0.0}%), leghosszabb {PluginMax:0.0} ms; {Top} | .NET: GC {G0}/{G1}/{G2}, szünet {Pause:0} ms, foglalás {Alloc:0.0} MB/perc, halom {Heap:0} MB | memória {Memory:0} MB | időzítők: CSS {CssTimers}, saját {Pending} várakozik ({Ran} lefutott) | ping: {Ping}; magyar IP: {PingHu}",
            minutes, _monMaxHumans, _monFrames / Math.Max(0.001, _monCountedMs / 1000.0), 1000.0 / tickMs, _monMaxGapMs,
            _monHitches, _monBigHitches, pluginAvg, pluginAvg / tickMs * 100.0, Ms(_monPluginMax), top.Length > 0 ? top : "-",
            GC.CollectionCount(0) - _monGc0, GC.CollectionCount(1) - _monGc1, GC.CollectionCount(2) - _monGc2,
            (GC.GetTotalPauseDuration() - _monPause).TotalMilliseconds,
            (GC.GetTotalAllocatedBytes(false) - _monAllocated) / 1048576.0 / minutes,
            GC.GetTotalMemory(false) / 1048576.0, Environment.WorkingSet / 1048576.0,
            Timers.Count, _later.Count, _later.Ran, PingSummary(_monPings, _monPingPlayers.Count),
            PingSummary(_monPingsHu, _monPingPlayersHu.Count));
    }
}
