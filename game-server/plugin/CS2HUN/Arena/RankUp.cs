// Ranglépés: hang és animáció a képernyő közepén (a tulajdonos kérése, 2026-12-04: „mikor valaki rangot lép, akkor arra
// hívja fel a játékos figyelmét egy hanggal meg középen egy animációval is … menőn, profin”).
//
// A bot a párbajok hírfolyamában (DuelFeed.cs) a győztes párbaj előtti és utáni rangját is küldi (winnerTierBefore,
// winnerTier; a rangvédelemmel együtt, src/services/arenaRatings.js). Ha az új nagyobb: a győztesnek
// - hang (RankUpSound; ha a CS2 nem ismeri, a különleges kör hangja),
// - a képernyő közepén 5 mp-es animáció (Arena/RankUpBanner.cs; elsőbbséggel: a párbaj kártyája megvárja, CenterShow.cs),
// - és egy sor a chatben.
// Csak root admin: !ranglepes [rang] – kipróbálja magán (pl. !ranglepes 6: Silver Elite Master → Gold Nova I).
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private void ShowRankUp(CCSPlayerController? player, int oldTier, int newTier)
    {
        if (player is not { IsValid: true } || player.IsBot || !Config.RankUpEffect) return;
        var newName = RankUpBanner.NameOf(newTier);
        player.PrintToChat(Msg("cs2hun.rankup_chat", newName, RankUpBanner.NameOf(oldTier)));
        PlayRankUpSound(player);
        var frames = RankUpBanner.Frames(oldTier, newTier, new RankUpText(
            Localizer["cs2hun.rankup_header"].Value, Localizer["cs2hun.rankup_group_header"].Value));
        if (ArenaOn) ShowCenter(player, frames, priority: true);
        else player.PrintToCenterHtml(frames[^1].Html, 5);
    }

    private void PlayRankUpSound(CCSPlayerController player)
    {
        foreach (var sound in new[] { Config.RankUpSound, Config.Arena.SpecialSound })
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

    [ConsoleCommand("css_ranglepes", "Próba: a ranglépés hangja és animációja magadon")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnRankUpTestCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true }) return;
        var newTier = command.ArgCount >= 2 && int.TryParse(command.GetArg(1), out var t) ? Math.Clamp(t, 1, RankUpBanner.Names.Length - 1) : 5;
        ShowRankUp(caller, newTier - 1, newTier);
    }
}
