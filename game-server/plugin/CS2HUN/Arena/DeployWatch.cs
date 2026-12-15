// Fegyverelővételek sorrendje a kiosztás után (2026-12-10, a tulajdonos: „továbbra is előfordul a fegyver kétszeri
// elővétele … pár perccel ezelőtt nekem is többször jelentkezett egymás után”). A 0,1 mp-es kézfigyelő (WatchDraw) aznap
// 794 kiosztásból egyszer sem látott új fegyvert vagy új tárgy-azonosítót (ItemID), és kést sem a kézben: a szerveren a
// fegyver ugyanaz maradt. A játék viszont minden elővételről (deploy) item_equip eseményt küld, ezt figyeljük a kiosztás után
// DeployWatchMs-ig, mintavétel nélkül: így látszik, ha ugyanaz a fegyver kétszer kerül elő, vagy ha a kéz egy pillanatra
// másik tárgyra vált és vissza (ami a 0,1 mp-es mintavételből kimaradhatott). Ilyenkor a teljes sorrend a naplóba kerül
// (ms-mal, győztesként vagy újraéledve); pályánként minden kiosztás és az ismétlések száma az előhúzás-összesítőben. Az
// első pár kiosztás sorrendje mintaként is (ismétlés nélkül is) a naplóba kerül, hogy látsszon, milyen a rendes sorrend.
// A naplósorok „dupla előhúzás” kezdetűek: a „console” lekérdezés ezeket külön kiírja.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const long DeployWatchMs = 2500;
    // Ennyi mintát naplóz ismétlés nélkül is (a plugin indulása óta), a rendes sorrend kedvéért.
    private const int DeploySamples = 6;

    private sealed class DeploySequence
    {
        public long GiveAt;
        public bool Alive;
        public string Round = "";
        public string HeldBefore = "-";
        // A születéskori kesztyű-döntés (SpawnLook.cs), hogy egy ismétlésnél látsszon, mi történt a kesztyűvel.
        public string Glove = "-";
        public readonly List<(long Ms, string Item)> Items = new();
    }

    private readonly Dictionary<ulong, DeploySequence> _deploySeq = new();
    private int _deployRepeats;
    private int _deploySamplesLogged;

    // A GiveLoadout hívja, a tárgyak kiosztása ELŐTT (az item_equip a GiveNamedItem alatt is jöhet).
    private void StartDeployWatch(CCSPlayerController player, ArenaDuel duel, bool alive, string heldBefore)
    {
        if (player.IsBot) return;
        var id = ArenaId(player);
        var seq = new DeploySequence { GiveAt = NowMs, Alive = alive, Round = duel.Round.Name, HeldBefore = heldBefore, Glove = SpawnLookName(id) };
        _deploySeq[id] = seq;
        After(DeployWatchMs / 1000f, () => ArenaSafely(() => FinishDeployWatch(player, id, seq)));
    }

    private void OnArenaItemEquip(EventItemEquip @event)
    {
        var player = @event.Userid;
        // Az idővonalba is (botnál is): hány elővétel jön egy kiosztásból, és milyen sorrendben (2026-12-15).
        if (player is { IsValid: true }) MarkTimeline(ArenaId(player), $"item_equip {@event.Item ?? "?"}");
        if (player is not { IsValid: true, IsBot: false } || !_deploySeq.TryGetValue(ArenaId(player), out var seq)) return;
        var ms = NowMs - seq.GiveAt;
        if (ms <= DeployWatchMs) seq.Items.Add((ms, @event.Item ?? "?"));
    }

    private void FinishDeployWatch(CCSPlayerController player, ulong id, DeploySequence seq)
    {
        if (!_deploySeq.TryGetValue(id, out var current) || !ReferenceEquals(current, seq)) return;
        _deploySeq.Remove(id);
        // Hiba csak az 1 mp-en belüli ismétlés; a későbbi a játékos saját váltása (pl. kés futáshoz), az csak számolva.
        var repeated = ArenaRules.DeployRepeatsEarly(seq.Items);
        if (repeated)
        {
            _deployRepeats += 1;
            MapDraw().DeployRepeats += 1;
        }
        else if (ArenaRules.DeployRepeats(seq.Items.Select(x => x.Item).ToList()))
        {
            MapDraw().LateSwitches += 1;
            return;
        }
        var sample = !repeated && _deploySamplesLogged < DeploySamples;
        if (sample) _deploySamplesLogged += 1;
        if (!repeated && !sample) return;
        if (repeated && !DrawLogBudget()) return;
        var name = player.IsValid ? player.PlayerName : id.ToString();
        var order = seq.Items.Count == 0 ? "nem jött item_equip" : string.Join(", ", seq.Items.Select(x => $"{x.Ms} ms {x.Item}"));
        Logger.LogInformation("CS2HUN: dupla előhúzás{Kind}: {Name} ({Map}): elővételek a kiosztás után: {Order} ({How}, előtte a kézben: {Held}, kör: {Round}, kesztyű: {Glove}).",
            repeated ? " (elővételek, 1 mp-en belül)" : " – minta, ismétlés nélkül", name, Server.MapName, order,
            seq.Alive ? "élve maradt győztesként" : "újraéledve", seq.HeldBefore, seq.Round, seq.Glove);
    }
}
