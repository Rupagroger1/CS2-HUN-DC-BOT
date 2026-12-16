// A dupla előhúzás okának elkülönítése (2026-12-15, a tulajdonos: „a fegyvert még mindig kétszer húzza elő újraéledés után …
// ne csak találomra módosíts a kódon, hanem derítsd ki mindkét hiba tényleges kiváltó okát”).
//
// Amit eddig mértünk (DrawTimeline.cs, DeployWatch.cs): a szerver minden kiosztásnál pontosan egyszer teszi a kézben lévő
// fegyvert elővételi (DEPLOY) állapotba, a kiosztás után a test modellje, testrész-maszkja és kesztyűje már nem változik, és
// kesztyű nélkül is előjön. A második előhúzást tehát a játékos gépe játssza le, a szerver nem látja. A botok nem kapnak
// skint, és a szerver a játékos képernyőjét nem látja, ezért ami maradt, azt csak a játékos szeme tudja szétválasztani.
// A feltevések, mindegyikhez egy változat, ami csak abban az egyben tér el a mostanitól:
//   A – mostani: kés, pisztoly, fegyver egy képkockában (a szerver mindegyiket sorban elő is veszi: kés, pisztoly, fegyver),
//       skinnel; ez a mérce.
//   B – egy elővétel: csak a kör fő fegyvere, kés és pisztoly nélkül (egyetlen GiveNamedItem: a szerver is csak egyszer
//       vesz elő). Ha a gép a képkockán belüli több elővételből (kés, pisztoly, fegyver) játssza le kétszer, B-nél nincs dupla.
//   C, D – skin nélkül, ill. állandó tárgy-azonosító: 2026-12-15 18:37–18:41 mind a négy változat 0 jelzés; azóta a
//       tulajdonos minden kozmetikát kikapcsolt, és a dupla maradt (22:44–22:47: 25 kiosztásból 14 jelzés), így kivéve.
//   2026-12-16, újra C és D: a B, E, K próbája (32 párbaj) A 4/8, B 3/8, E 2/8, K 2/8 jelzés – egyik sem szünteti meg.
//       Közös bennük, hogy a WeaponPaints minden fegyverre saját tárgy-azonosítót tesz (a 0-s, gyári festésre is: a
//       tulajdonos weboldali választása minden fegyverre kifejezett „gyári”), és ugyanez volt a kesztyűs duplánál is (új
//       azonosítójú kesztyű → a gép újraépíti a kezet). C: erre a kiosztásra a WeaponPaints nem nyúl a fegyverekhez
//       (azonosító 0, ill. a játékos saját Steam-tárgya); D: ugyanaz a fegyver ugyanazzal a skinnel ugyanazt az azonosítót kapja.
//   E – azonnali kiosztás (2026-12-15 este): a tárgyak a helyére tevés képkockájában jönnek, a 0,2 mp üres kéz nélkül.
//       Ha a gép az üres kézből érkező fegyvernél indítja kétszer az előhúzást, E-nél nincs dupla.
//   K – kártya nélkül: a párbaj-kártya (középen, minden képkockán újraküldve: CenterShow.cs) erre a párbajra nem jön. A
//       videón a második előhúzás akkor indul, amikor a kártya fehér dobozából szöveg lesz; ha a kártya az ok, K-nál nincs.
// !huzas (root admin): a hívó következő 24 párbajában (!huzas 40: 40-ben) a négy változat váltakozik, négyes blokkokban
// véletlen sorrendben; a kiosztáskor a chatben látszik, melyik jön. !dupla (bárki): „most kétszer vette elő” – a naplóba
// kerül, melyik változatnál, hány ms-mal a kiosztás után. A végén (vagy !huzas ki) változatonként: párbaj és jelzés.
// A naplósorok („húzás-próba”, „dupla jelzés”) a console „Dupla előhúzás: jelzések” részében látszanak; a próbázó
// játékos minden párbajának idővonala is (a perces korlát nélkül), a változattal.
//
// Az eredmény (2026-12-15 este): 24 párbaj, mind a négy változatnál 0 jelzés; a nap 3 jelzése mind a tulajdonostól jött,
// a szerver újraindítása és a felcsatlakozása utáni első percekben, megtartott kesztyűvel. Senki más nem jelzett. Új
// feltevés: a játékos gépe a csatlakozás (pályaváltás) után még tölti a skinek, a kesztyű és az ügynök fájljait, addig a
// régit (gyárit) mutatja, majd újraépíti a fegyvert. Ezért a !dupla sorba az is bekerül, hány mp-e van fent a pályán
// (player_connect_full óta, ami pályaváltáskor is újra jön), mióta megy a pálya, hányadik kiosztása ez a pályán, és
// hányadszor kapja ugyanezt a fegyvert ugyanezzel a skinnel; az oldalváltás (más T/CT kesztyűnél a kesztyűt újra kell
// írni) és a ping. Ha a jelzések a fent töltött első percekre, ill. a fegyver első kiosztásaira esnek, a betöltés az ok.
//
// A 2026-12-15 22:35-ös videó (minden kozmetika kikapcsolva, a tulajdonos: „egymás után kétszer is előfordul”), kockánként:
// győztesként a teleport után 0,2 mp üres kéz, aztán az M4A4 előhúzás NÉLKÜL, nyugalmi helyzetben jelenik meg, ~0,25 mp-ig
// így marad, lecsúszik a képernyő alá, és onnan lejátszódik a teljes előhúzás. Újraéledőként (Glock) ugyanott egy rendes
// előhúzás. A szerver mindkettőnél egy elővételt lát (DEPLOY, az időbélyege a kiosztás pillanata). Ez a minta azt mutatja,
// hogy a gép az elővétel kezdetét eleinte „a jövőben” látta, és csak akkor játszotta le, amikor az órája odaért. A gép a
// saját fegyvereit a játékos órája (tickbase: a feldolgozott parancsai szerint) szerint jósolja, a kiosztás viszont a
// szerver órájával (a CounterStrikeSharp időzítője, a parancsain kívül) jelöli az elővétel kezdetét. Ha a játékos órája
// a szerveré mögött van (a parancsai késve, csomókban érnek be: ingadozó kapcsolat, csomagvesztés), az elővétel kezdete a
// gépén a jövőbe esik. Ezért minden kiosztásnál feljegyezzük a késést (szerver tick − a játékos tickbase-e): a !dupla
// sorban, az idővonalban („óra-késés”), és percenként összesítve („óra-késés a kiosztáskor”). Botnál a parancsok minden
// tickben a szerveren futnak: az ő értékük a mérce.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const int ProbeDefaultDuels = 24;
    private const float ProbeReportWindowSeconds = 20f;
    private const int DoubleReportsPerMinute = 30;

    private sealed class DrawProbe
    {
        public required List<char> Plan { get; init; }
        public int Next;
        public readonly Dictionary<char, (int Duels, int Reports)> Counts = ArenaRules.ProbeVariants.ToDictionary(v => v, _ => (0, 0));
        public bool Finishing;
    }

    // Próbázók (ArenaId szerint).
    private readonly Dictionary<ulong, DrawProbe> _probes = new();
    // Minden ember legutóbbi két kiosztása a !dupla-hoz: mikor, melyik változat, mi került a kézbe, élve maradt győztes-e.
    private readonly record struct GiveNote(long Serial, long At, char Variant, string Weapon, bool Alive, bool Ct, int MapGive, int WeaponGive, int? Clock);
    private readonly Dictionary<ulong, (GiveNote Last, GiveNote? Before)> _gives = new();
    private readonly Dictionary<ulong, long> _reportedGive = new();
    private readonly Dictionary<ulong, long> _reportAt = new();
    private long _giveSerial;
    private long _reportMinute;
    private int _reportCount;
    // Mikor jött a játékos player_connect_full-ja (pályaváltáskor is újra jön: ekkortól tölti a gépe a pályát és a skineket).
    private readonly Dictionary<ulong, long> _joinedAt = new();
    // Ezen a pályán: játékosonként a kiosztások száma, és fegyver+skin szerint (pálya elején nullázódik).
    private readonly Dictionary<ulong, int> _mapGives = new();
    private readonly Dictionary<(ulong Player, string Weapon, int Paint), int> _mapWeaponGives = new();
    // „D”: játékosonként és fegyver+skin szerint az első kapott tárgy-azonosító.
    private readonly Dictionary<(ulong Player, ushort Def, int Paint, int Seed, int Wear, int Quality), ulong> _stableItemIds = new();
    // Az óra-késés a kiosztáskor, percenként (emberek és botok külön): darab, ≥4 és ≥12 tick, legnagyobb és legkisebb.
    private sealed class ClockStats
    {
        public int Gives, Behind4, Behind12;
        public int Max = int.MinValue, Min = int.MaxValue;
        public string MaxName = "", MinName = "";
    }
    private ClockStats _clockHumans = new(), _clockBots = new();
    private long _clockReportAt;

    // A játékos órájának késése a szerverétől, tickben: a szerver tickje − a játékos tickbase-e (a feldolgozott parancsai
    // szerint járó órája). Pozitív: a játékos órája a szerveré mögött van. null, ha nem olvasható.
    private static int? ClockLagOf(CCSPlayerController player)
    {
        try
        {
            return player.IsValid ? Server.TickCount - (int)player.TickBase : null;
        }
        catch (Exception)
        {
            return null;
        }
    }

    private void NoteClock(CCSPlayerController player, int? clock)
    {
        if (clock is not int lag) return;
        var stats = player.IsBot ? _clockBots : _clockHumans;
        stats.Gives += 1;
        if (lag >= 4) stats.Behind4 += 1;
        if (lag >= 12) stats.Behind12 += 1;
        if (lag > stats.Max)
        {
            stats.Max = lag;
            stats.MaxName = player.PlayerName;
        }
        if (lag < stats.Min)
        {
            stats.Min = lag;
            stats.MinName = player.PlayerName;
        }
    }

    // Percenként (az aréna-ütem hívja): ha volt kiosztás, egy sor a naplóba.
    private void ReportClock(long now)
    {
        if (now < _clockReportAt) return;
        _clockReportAt = now + 60_000;
        string Describe(ClockStats s) => s.Gives == 0
            ? "nem volt kiosztás"
            : $"{s.Gives} kiosztás, ≥4 tick ({4 * Server.TickInterval * 1000:0} ms) mögött: {s.Behind4}, ≥12 tick ({12 * Server.TickInterval * 1000:0} ms) mögött: {s.Behind12}, legnagyobb késés {s.Max} tick ({s.MaxName}), legkisebb {s.Min} tick ({s.MinName})";
        if (_clockHumans.Gives > 0 || _clockBots.Gives > 0)
        {
            Logger.LogInformation("CS2HUN: óra-késés a kiosztáskor (az utolsó percben, szerver tick − a játékos tickbase-e): emberek: {Humans}; botok: {Bots}.",
                Describe(_clockHumans), Describe(_clockBots));
        }
        _clockHumans = new ClockStats();
        _clockBots = new ClockStats();
    }

    [ConsoleCommand("css_huzas", "Próba: a dupla előhúzás okának keresése – változatok a következő párbajaidban (!huzas [szám|ki])")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnDrawProbeCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true } || caller.IsBot) return;
        var id = ArenaId(caller);
        var arg = command.ArgCount > 1 ? command.GetArg(1).Trim().ToLowerInvariant() : "";
        if (arg is "ki" or "stop" or "vege" or "vége")
        {
            if (_probes.ContainsKey(id)) FinishProbe(caller, id);
            else caller.PrintToChat(" \x04[Próba]\x01 Nincs futó próba.");
            return;
        }
        var duels = int.TryParse(arg, out var n) ? Math.Clamp(n, 4, 80) : ProbeDefaultDuels;
        var probe = new DrawProbe { Plan = ArenaRules.ProbePlan(duels, Random.Shared) };
        _probes[id] = probe;
        _stableItemIds.Clear();
        Logger.LogInformation("CS2HUN: húzás-próba indul: {Name}, {Duels} párbaj, sorrend: {Plan}.", caller.PlayerName, probe.Plan.Count, new string(probe.Plan.ToArray()));
        caller.PrintToChat($" \x04[Próba]\x01 Dupla előhúzás próba: a következő {probe.Plan.Count} párbajodban {ArenaRules.ProbeVariants.Length} változat váltakozik ({string.Join(", ", ArenaRules.ProbeVariants.ToCharArray())}), a kiosztáskor kiírom, melyik jön.");
        caller.PrintToChat(" \x04[Próba]\x01 Ha a fegyvert kétszer veszi elő, írd be: \x04!dupla\x01 (gyorsabb: a konzolba egyszer bind p \"say !dupla\", utána csak P). Leállítás: !huzas ki");
    }

    [ConsoleCommand("css_dupla", "Jelzés: most kétszer vette elő a fegyvert (a dupla előhúzás kereséséhez)")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnDoubleDrawReport(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true } || caller.IsBot) return;
        var id = ArenaId(caller);
        if (!_gives.TryGetValue(id, out var gives))
        {
            caller.PrintToChat(" \x04[Próba]\x01 Ezen a pályán még nem kaptál fegyvert.");
            return;
        }
        var now = NowMs;
        if (_reportAt.TryGetValue(id, out var lastReport) && now - lastReport < 1500) return;
        _reportAt[id] = now;
        var give = gives.Last;
        var ms = now - give.At;
        var first = !_reportedGive.TryGetValue(id, out var reported) || reported != give.Serial;
        _reportedGive[id] = give.Serial;
        if (first && give.Variant != '-' && _probes.TryGetValue(id, out var probe) && probe.Counts.TryGetValue(give.Variant, out var count))
            probe.Counts[give.Variant] = (count.Duels, count.Reports + 1);
        var minute = now / 60_000;
        if (minute != _reportMinute)
        {
            _reportMinute = minute;
            _reportCount = 0;
        }
        if (_reportCount++ < DoubleReportsPerMinute)
        {
            var before = gives.Before is { } b ? $"{Variant(b.Variant)}, {now - b.At} ms-mal ezelőtt" : "-";
            var side = gives.Before is { } p ? (p.Ct == give.Ct ? "nem" : "igen") : "-";
            var online = _joinedAt.TryGetValue(id, out var joined) ? $"{(now - joined) / 1000} mp-e" : "?";
            var mapAge = _mapStartedAt > 0 ? $"{Math.Max(0, Server.CurrentTime - _mapStartedAt):0} mp-e" : "?";
            var clockNow = ClockLagOf(caller) is int lagNow ? $"{lagNow} tick" : "?";
            var clockGive = give.Clock is int lagGive ? $"{lagGive} tick ({lagGive * Server.TickInterval * 1000:0} ms)" : "?";
            Logger.LogInformation("CS2HUN: dupla jelzés: {Name} ({Map}, {Team}): {Ms} ms-mal a kiosztás után, változat: {Variant}, kézbe: {Weapon}, {How}, kesztyű: {Glove}, oldalváltás: {Side}{Repeat}; óra-késés a kiosztáskor: {ClockGive}, most: {ClockNow}; fent: {Online} (a pálya {MapAge} megy), ezen a pályán a {MapGive}. kiosztása, ezzel a fegyverrel és skinnel a {WeaponGive}., ping: {Ping} ms; az előző kiosztás: {Before}.",
                caller.PlayerName, Server.MapName, caller.Team == CsTeam.CounterTerrorist ? "CT" : "T", ms, Variant(give.Variant), give.Weapon,
                give.Alive ? "élve maradt győztes" : "újraéledő", SpawnLookName(id), side, first ? "" : " (ugyanerre a kiosztásra már jelezte)",
                clockGive, clockNow, online, mapAge, give.MapGive, give.WeaponGive, caller.Ping, before);
        }
        var label = give.Variant == '-' ? "" : $"{give.Variant} változat, ";
        caller.PrintToChat($" \x04[Próba]\x01 Feljegyezve: dupla előhúzás ({label}{ms / 1000.0:0.0} mp-cel a kiosztás után). Köszi!");
    }

    private static string Variant(char variant) => variant == '-' ? "nincs próba" : $"{variant} ({ArenaRules.ProbeVariantName(variant)})";

    // Az Equip hívja a helyére tevéskor: melyik változat jön a következő kiosztásnál (nem lépteti; E és K már itt számít).
    private char PeekProbeVariant(CCSPlayerController player, ulong id) =>
        !player.IsBot && _probes.TryGetValue(id, out var probe) && !probe.Finishing && probe.Next < probe.Plan.Count ? probe.Plan[probe.Next] : '-';

    // A GiveLoadout hívja a kiosztás előtt: melyik változat jön ennél a játékosnál ('-': nincs próba).
    private char NextProbeVariant(CCSPlayerController player, ulong id)
    {
        if (player.IsBot || !_probes.TryGetValue(id, out var probe) || probe.Finishing || probe.Next >= probe.Plan.Count) return '-';
        var variant = probe.Plan[probe.Next];
        probe.Next += 1;
        var count = probe.Counts[variant];
        probe.Counts[variant] = (count.Duels + 1, count.Reports);
        player.PrintToChat($" \x04[Próba {probe.Next}/{probe.Plan.Count}]\x01 \x04{variant}\x01 – {ArenaRules.ProbeVariantName(variant)}");
        if (probe.Next >= probe.Plan.Count)
        {
            // Az utolsó párbaj jelzésére még vár egy kicsit.
            probe.Finishing = true;
            After(ProbeReportWindowSeconds, () => ArenaSafely(() =>
            {
                if (_probes.TryGetValue(id, out var current) && ReferenceEquals(current, probe)) FinishProbe(player, id);
            }));
        }
        return variant;
    }

    // A kiosztás után (ugyanabban a képkockában): a !dupla-hoz, és „D”-nél az állandó tárgy-azonosító.
    private void AfterProbeGive(CCSPlayerController player, ulong id, char variant, bool alive)
    {
        var clock = ClockLagOf(player);
        NoteClock(player, clock);
        if (player.IsBot) return;
        var weapons = player.PlayerPawn.Value?.WeaponServices;
        if (variant == 'D' && weapons != null)
        {
            foreach (var handle in weapons.MyWeapons)
            {
                if (handle.Value is not { IsValid: true } weapon) continue;
                var item = weapon.AttributeManager.Item;
                if (item.ItemID == 0) continue;
                var key = (id, item.ItemDefinitionIndex, weapon.FallbackPaintKit, weapon.FallbackSeed, BitConverter.SingleToInt32Bits(weapon.FallbackWear), item.EntityQuality);
                if (_stableItemIds.TryGetValue(key, out var stable))
                {
                    item.ItemID = stable;
                    item.ItemIDLow = (uint)(stable & 0xFFFFFFFF);
                    item.ItemIDHigh = (uint)(stable >> 32);
                }
                else
                {
                    _stableItemIds[key] = item.ItemID;
                }
            }
        }
        var held = weapons?.ActiveWeapon.Value is { IsValid: true } h ? h : null;
        var active = held != null ? $"{held.DesignerName.Replace("weapon_", "")}/{held.AttributeManager.Item.ItemID}" : "-";
        var mapGive = _mapGives[id] = _mapGives.GetValueOrDefault(id) + 1;
        var weaponKey = (id, held?.DesignerName ?? "-", held?.FallbackPaintKit ?? 0);
        var weaponGive = _mapWeaponGives[weaponKey] = _mapWeaponGives.GetValueOrDefault(weaponKey) + 1;
        var note = new GiveNote(++_giveSerial, NowMs, variant, active, alive, player.Team == CsTeam.CounterTerrorist, mapGive, weaponGive, clock);
        _gives[id] = (note, _gives.TryGetValue(id, out var previous) ? previous.Last : null);
        if (_timelines.TryGetValue(id, out var line)) line.Variant = variant;
    }

    private void FinishProbe(CCSPlayerController player, ulong id)
    {
        if (!_probes.Remove(id, out var probe)) return;
        _stableItemIds.Clear();
        var parts = ArenaRules.ProbeVariants.Select(v => $"{v}: {probe.Counts[v].Duels} párbaj, {probe.Counts[v].Reports} jelzés").ToList();
        var name = player.IsValid ? player.PlayerName : id.ToString();
        Logger.LogInformation("CS2HUN: húzás-próba vége: {Name}: {Counts} (A mostani, C WeaponPaints nélkül, D állandó tárgy-azonosító; {Done}/{Total} párbaj lement).",
            name, string.Join("; ", parts), probe.Next, probe.Plan.Count);
        if (!player.IsValid) return;
        player.PrintToChat($" \x04[Próba]\x01 Vége. {string.Join("; ", parts)}.");
        player.PrintToChat(" \x04[Próba]\x01 Köszi! Az eredményt a naplóból látom, nem kell külön leírnod.");
    }

    private bool InDrawProbe(ulong id) => _probes.ContainsKey(id);

    // player_connect_full (pályaváltáskor is): innen számít a „fent” a !dupla sorban.
    private void NoteJoined(ulong id) => _joinedAt[id] = NowMs;

    // Pálya elején: a pályán belüli számlálók nullázása (a játékosok gépe a pályát és a skineket újra tölti).
    private void ResetDrawNotes()
    {
        _mapGives.Clear();
        _mapWeaponGives.Clear();
        _gives.Clear();
        _reportedGive.Clear();
    }

    private void ForgetDrawProbe(ulong id)
    {
        _probes.Remove(id);
        _gives.Remove(id);
        _reportedGive.Remove(id);
        _reportAt.Remove(id);
        _joinedAt.Remove(id);
        _mapGives.Remove(id);
        foreach (var key in _mapWeaponGives.Keys.Where(k => k.Player == id).ToList()) _mapWeaponGives.Remove(key);
    }
}
