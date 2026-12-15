// A dupla előhúzás okának elkülönítése (2026-12-15, a tulajdonos: „a fegyvert még mindig kétszer húzza elő újraéledés után …
// ne csak találomra módosíts a kódon, hanem derítsd ki mindkét hiba tényleges kiváltó okát”).
//
// Amit eddig mértünk (DrawTimeline.cs, DeployWatch.cs): a szerver minden kiosztásnál pontosan egyszer teszi a kézben lévő
// fegyvert elővételi (DEPLOY) állapotba, a kiosztás után a test modellje, testrész-maszkja és kesztyűje már nem változik, és
// kesztyű nélkül is előjön. A második előhúzást tehát a játékos gépe játssza le, a szerver nem látja. A botok nem kapnak
// skint, és a szerver a játékos képernyőjét nem látja, ezért ami maradt, azt csak a játékos szeme tudja szétválasztani.
// Három feltevés maradt, mindegyikhez egy változat, ami csak abban az egyben tér el a mostanitól:
//   A – mostani: kés, pisztoly, fegyver egy képkockában (a szerver mindegyiket sorban elő is veszi: kés, pisztoly, fegyver),
//       skinnel; ez a mérce.
//   B – egy elővétel: csak a kör fő fegyvere, kés és pisztoly nélkül (egyetlen GiveNamedItem: a szerver is csak egyszer
//       vesz elő). Ha a gép a képkockán belüli több elővételből (kés, pisztoly, fegyver) játssza le kétszer, B-nél nincs dupla.
//   C – skin nélkül: a mostani sorrend, de erre a kiosztásra a WeaponPaints nem tesz skint (és tárgy-azonosítót sem ad;
//       a kés gyári). Ha a gép a skin (festés, új tárgy) miatt építi újra a fegyvert, C-nél nincs dupla.
//   D – állandó tárgy-azonosító: a mostani sorrend, skinnel, de ugyanaz a fegyver ugyanazzal a skinnel ugyanazt a
//       tárgy-azonosítót (ItemID) kapja, mint legutóbb (a WeaponPaints minden kiosztásnál újat ad; a gép a skin festését
//       tárgyanként készíti el). Ha C-nél nincs dupla, D mutatja meg, hogy az új azonosító-e az ok (és akkor ez a javítás).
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
    private readonly record struct GiveNote(long Serial, long At, char Variant, string Weapon, bool Alive, bool Ct, int MapGive, int WeaponGive);
    private readonly Dictionary<ulong, (GiveNote Last, GiveNote? Before)> _gives = new();
    private readonly Dictionary<ulong, long> _reportedGive = new();
    private readonly Dictionary<ulong, long> _reportAt = new();
    private long _giveSerial;
    private long _reportMinute;
    private int _reportCount;
    // „D”: játékosonként és fegyver+skin szerint az első kapott tárgy-azonosító.
    private readonly Dictionary<(ulong Player, ushort Def, int Paint, int Seed, int Wear, int Quality), ulong> _stableItemIds = new();
    // Mikor jött a játékos player_connect_full-ja (pályaváltáskor is újra jön: ekkortól tölti a gépe a pályát és a skineket).
    private readonly Dictionary<ulong, long> _joinedAt = new();
    // Ezen a pályán: játékosonként a kiosztások száma, és fegyver+skin szerint (pálya elején nullázódik).
    private readonly Dictionary<ulong, int> _mapGives = new();
    private readonly Dictionary<(ulong Player, string Weapon, int Paint), int> _mapWeaponGives = new();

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
        caller.PrintToChat($" \x04[Próba]\x01 Dupla előhúzás próba: a következő {probe.Plan.Count} párbajodban 4 változat váltakozik (A, B, C, D), a kiosztáskor kiírom, melyik jön.");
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
            Logger.LogInformation("CS2HUN: dupla jelzés: {Name} ({Map}, {Team}): {Ms} ms-mal a kiosztás után, változat: {Variant}, kézbe: {Weapon}, {How}, kesztyű: {Glove}, oldalváltás: {Side}{Repeat}; fent: {Online} (a pálya {MapAge} megy), ezen a pályán a {MapGive}. kiosztása, ezzel a fegyverrel és skinnel a {WeaponGive}., ping: {Ping} ms; az előző kiosztás: {Before}.",
                caller.PlayerName, Server.MapName, caller.Team == CsTeam.CounterTerrorist ? "CT" : "T", ms, Variant(give.Variant), give.Weapon,
                give.Alive ? "élve maradt győztes" : "újraéledő", SpawnLookName(id), side, first ? "" : " (ugyanerre a kiosztásra már jelezte)",
                online, mapAge, give.MapGive, give.WeaponGive, caller.Ping, before);
        }
        var label = give.Variant == '-' ? "" : $"{give.Variant} változat, ";
        caller.PrintToChat($" \x04[Próba]\x01 Feljegyezve: dupla előhúzás ({label}{ms / 1000.0:0.0} mp-cel a kiosztás után). Köszi!");
    }

    private static string Variant(char variant) => variant == '-' ? "nincs próba" : $"{variant} ({ArenaRules.ProbeVariantName(variant)})";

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
        var note = new GiveNote(++_giveSerial, NowMs, variant, active, alive, player.Team == CsTeam.CounterTerrorist, mapGive, weaponGive);
        _gives[id] = (note, _gives.TryGetValue(id, out var previous) ? previous.Last : null);
        if (_timelines.TryGetValue(id, out var line)) line.Variant = variant;
    }

    private void FinishProbe(CCSPlayerController player, ulong id)
    {
        if (!_probes.Remove(id, out var probe)) return;
        _stableItemIds.Clear();
        var parts = ArenaRules.ProbeVariants.Select(v => $"{v}: {probe.Counts[v].Duels} párbaj, {probe.Counts[v].Reports} jelzés").ToList();
        var name = player.IsValid ? player.PlayerName : id.ToString();
        Logger.LogInformation("CS2HUN: húzás-próba vége: {Name}: {Counts} (A mostani, B egy elővétel, C skin nélkül, D állandó tárgy-azonosító; {Done}/{Total} párbaj lement).",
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
