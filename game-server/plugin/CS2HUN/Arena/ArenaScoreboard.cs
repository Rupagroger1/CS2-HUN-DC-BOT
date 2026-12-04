// A TAB aréna szerint rendezve (a tulajdonos, 2026-12-04: „mindig a legkevesebb aréna legyen legfelül, vagyis aréna 1 és úgy
// visszafelé … mikor majd sokan leszünk a szerveren, ez hogy fog akkor kinézni?”).
//
// A CS2 a TAB-ot csapatonként a pontszám (m_iScore, a „Pont” oszlop) szerint rendezi, ezt a szerver másként nem tudja
// befolyásolni. Ezért a párbajozó pontszáma az arénájából jön: 1000 − aréna (aréna 1: 999, aréna 2: 998 …), így felül az
// 1-es aréna két játékosa (az egyik a T, a másik a CT részen), alatta a 2-esé, és így tovább; a várakozók (0) alul. Az
// ölések és halálok oszlopa változatlan. A CS2 minden ölésnél hozzáad a pontszámhoz: a halál után a következő képkockán
// visszaáll. A Discord-kártya (src/services/arenaServer.js) a 900–999 közötti pontszámot „Aréna N”-ként írja ki.
// Kikapcsolható: Arena.ScoreboardByArena (false: a CS2 saját pontszáma marad).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // SteamID (bot: a slot szerinti azonosító, ArenaId) → az aréna, amelynek a pontszámát mutatja.
    private readonly Dictionary<ulong, int> _scoreArena = new();

    private void SetArenaScore(CCSPlayerController player, int arenaNumber)
    {
        if (!Config.Arena.ScoreboardByArena) return;
        _scoreArena[ArenaId(player)] = arenaNumber;
        ApplyScore(player, ArenaRules.ScoreboardScore(arenaNumber));
    }

    // Nézőnek váltva vagy kilépéskor: kikerül, a pontszáma 0 (a nézők külön részen vannak, de visszalépve alulra kerül).
    private void ClearArenaScore(CCSPlayerController player)
    {
        if (!Config.Arena.ScoreboardByArena) return;
        _scoreArena.Remove(ArenaId(player));
        if (player.IsValid) ApplyScore(player, 0);
    }

    // Halál után (a CS2 az ölésért pontot ad) és kör elején: mindenki pontszáma újra az arénájából.
    private void ReapplyArenaScores()
    {
        if (!Config.Arena.ScoreboardByArena || _scoreArena.Count == 0) return;
        foreach (var player in Utilities.GetPlayers())
        {
            if (!player.IsValid || player.IsHLTV) continue;
            var score = _scoreArena.TryGetValue(ArenaId(player), out var arena) && player.Team is CsTeam.Terrorist or CsTeam.CounterTerrorist
                ? ArenaRules.ScoreboardScore(arena)
                : 0;
            ApplyScore(player, score);
        }
    }

    private static void ApplyScore(CCSPlayerController player, int score)
    {
        if (player.Score == score) return;
        player.Score = score;
        Utilities.SetStateChanged(player, "CCSPlayerController", "m_iScore");
    }
}
