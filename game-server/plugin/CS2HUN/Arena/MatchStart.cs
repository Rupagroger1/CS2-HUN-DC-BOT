// A pálya első köre (2026-12-24, a tulajdonos: „egyetlen játékos sem látja az új tartalmakat”; a panelek és a TAB a körre vártak).
//
// Az ok (a naplóból és a szerver kódjából): ha nincs bemelegítés, a CS2 az első kört akkor indítja, amikor az első játékos
// csapatba kerül, és a m_bFirstConnected még hamis („Game Commencing”). A KeepMatchStarted (InstantArena.cs) ezt a jelzőt minden
// képkockán igazra állította, a pálya elejétől: a kör el sem indult, a GameStartTime 0 maradt, és nem jött round_start. Ha a
// pálya bemelegítéssel indult, a Warmup.cs mp_warmup_end-je indította a kört, ezért ment egyik nap, és a másikon nem. Ugyanez
// volt a 2026-12-14-i „a RockTheVote nem indít szavazást” oka is (a játszott időt a GameStartTime-ból számolja).
//
// A megoldás: a kört a plugin indítja a pálya elején, mielőtt a játékosok betöltenek (nincs visszaszámlálás és áthelyezés a
// játékosok szeme előtt). A KeepMatchStarted pedig csak a már elindult meccset védi, így ha ez elmaradna, a CS2 maga is
// elindítja az első belépőnél.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const float FirstRoundAfterSeconds = 2f;
    private const float FirstRoundRetrySeconds = 4f;

    // A pálya indulása után: elindult-e a meccs, és ha nem, elindítjuk.
    private void StartFirstRound(int attempt)
    {
        if (!MapReady) return;
        var rules = Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules;
        switch (MatchStartRules.Next(rules?.GameStartTime, rules?.WarmupPeriod == true, attempt))
        {
            case MatchStartStep.Started:
                Logger.LogInformation("CS2HUN: a pálya első köre elindult ({Map}, {Attempt} indítás után, GameStartTime {Start:0.0}).",
                    Server.MapName, attempt, rules!.GameStartTime);
                return;
            case MatchStartStep.GiveUp:
                Logger.LogWarning("CS2HUN: a pálya első köre {Attempt} próbára sem indult el ({Map}); a CS2 az első belépőnél indítja, a felületek addig is létrejönnek.",
                    attempt, Server.MapName);
                return;
            case MatchStartStep.Restart:
                Server.ExecuteCommand("mp_restartgame 1");
                break;
        }
        AfterThisMap(FirstRoundRetrySeconds, () => ArenaSafely(() => StartFirstRound(attempt + 1)));
    }
}
