// Győzelmi sorozat ELO nélkül (a tulajdonos döntése, 2026-12-08: a top játékosok panaszai nyomán „élvezzék a játékot, de
// maradjunk igazságosak”; az ELO 2 sorozatbónusza hosszú távon felfújta a pontokat, ezért a sorozat nem ad ELO-t).
//
// A bot számolja (src/services/arenaRatings.js, arenaStreaks.js): csak a pontot hozó győzelem viszi tovább a sorozatot, a
// számított vereség megszakítja. A párbajok hírfolyamában (DuelFeed.cs) jön a győztes sorozata, a vesztes megszakított
// sorozata és a mérföldkőért jóváírt kredit. Itt:
// - 5, 10, 15 … győzelemnél az egész szerver látja a chatben, hanggal (StreakSound; ha a CS2 nem ismeri, a különleges kör
//   hangja);
// - ha valaki legalább 5-ös sorozatot szakít meg, azt is mindenki látja (hanggal);
// - a győztesnek a jóváírt kredit (ha a Steam-fiókja össze van kötve a Discorddal), és 3-tól a sorozata a következő
//   kihirdetésig.
// Csak root admin: !sorozatproba [hossz] – a kihirdetés szövege és hangja magadon (pl. !sorozatproba 10).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // A kihirdetés ettől a hossztól, és utána minden ennyiedik győzelemnél (a bot ugyanígy számol: arenaStreaks.js).
    private const int StreakStep = 5;
    // Ettől a hossztól látja a játékos a saját sorozatát a chatben (a kihirdetések között).
    private const int StreakProgressFrom = 3;

    internal static bool IsStreakMilestone(int streak) => streak >= StreakStep && streak % StreakStep == 0;

    internal static int NextStreakMilestone(int streak) => (Math.Max(0, streak) / StreakStep + 1) * StreakStep;

    private void ShowStreak(DuelFeedItem duel, CCSPlayerController? winner, string winnerName, string loserName)
    {
        if (!Config.StreakAnnounce) return;
        var streak = Math.Max(0, duel.Streak);
        var broken = Math.Max(0, duel.BrokenStreak);
        var everyone = HumanPlayers().ToList();
        var loud = false;

        if (IsStreakMilestone(streak))
        {
            Server.PrintToChatAll(Msg("cs2hun.streak_announce", winnerName, streak));
            loud = true;
        }
        else if (streak >= StreakProgressFrom)
        {
            winner?.PrintToChat(Msg("cs2hun.streak_progress", streak, NextStreakMilestone(streak)));
        }
        if (duel.StreakCredits > 0)
        {
            winner?.PrintToChat(Msg("cs2hun.streak_credits", duel.StreakCredits, streak));
        }
        if (broken >= StreakStep)
        {
            Server.PrintToChatAll(Msg("cs2hun.streak_broken", winnerName, loserName, broken));
            loud = true;
        }
        if (loud)
        {
            foreach (var player in everyone) PlayStreakSound(player);
        }
    }

    private void PlayStreakSound(CCSPlayerController player)
    {
        if (player is not { IsValid: true } || player.IsBot) return;
        foreach (var sound in new[] { Config.StreakSound, Config.Arena.SpecialSound })
        {
            if (string.IsNullOrWhiteSpace(sound)) continue;
            try
            {
                // A CS2 az ismeretlen hangeseményre 0-t ad: akkor a tartalék hang.
                if (player.EmitSound(sound, new RecipientFilter(player)) != 0) return;
            }
            catch (Exception)
            {
                // Csak hang: ha nem megy, a következővel próbálja.
            }
        }
    }

    [ConsoleCommand("css_sorozatproba", "Próba: a győzelmi sorozat kihirdetése és hangja magadon")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnStreakTestCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true }) return;
        var streak = command.ArgCount >= 2 && int.TryParse(command.GetArg(1), out var n) ? Math.Clamp(n, 1, 999) : StreakStep;
        caller.PrintToChat(IsStreakMilestone(streak)
            ? Msg("cs2hun.streak_announce", caller.PlayerName, streak)
            : Msg("cs2hun.streak_progress", streak, NextStreakMilestone(streak)));
        caller.PrintToChat(Msg("cs2hun.streak_broken", caller.PlayerName, "Próba", Math.Max(StreakStep, streak)));
        PlayStreakSound(caller);
    }
}
