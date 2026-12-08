// A szerver pályalistája a botnak (a tulajdonos kérése, 2026-12-08: a weboldal pályalistájában „csomó pálya már nincs bent
// a szerveren”). A weboldal eddig az elmúlt 30 napban látott pályákat mutatta; a bot a Workshop-gyűjteményt nem ismeri
// (az azonosítója csak a panelen van). A pályaszavazás listája (RockTheVote maplist.txt, a telepítő írja a gyűjteményből,
// NoBotMaps.cs: VoteMaps) pontosan a gyűjtemény, ezt küldi el a plugin pályaváltáskor (és újratöltéskor) a botnak:
// POST /duel { type: "maps", maps: [{ name, id }] } (src/services/arenaLogReceiver.js → arenaServer.js: noteRotation).
using CounterStrikeSharp.API.Core;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private void LoadMapRotation()
    {
        if (!HasApi) return;
        // A pálya indulása után kicsit később: a pályaváltás percében ne ez foglalja a szervert.
        RegisterListener<Listeners.OnMapStart>(_ => After(20f, SendMapRotation));
        if (MapReady) After(5f, SendMapRotation);
    }

    private void SendMapRotation()
    {
        var maps = VoteMaps();
        if (maps.Count == 0) return;
        SendDuelSignal(new Dictionary<string, object?>
        {
            ["type"] = "maps",
            ["maps"] = maps.Select(map => new Dictionary<string, string> { ["name"] = map.Name, ["id"] = map.Id }).ToList(),
        });
    }
}
