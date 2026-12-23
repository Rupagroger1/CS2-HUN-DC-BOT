// Ranglépés: hang és animáció a képernyő közepén (a tulajdonos kérése, 2026-12-04: „mikor valaki rangot lép, akkor arra
// hívja fel a játékos figyelmét egy hanggal meg középen egy animációval is … menőn, profin”).
//
// A bot a párbajok hírfolyamában (DuelFeed.cs) a győztes párbaj előtti és utáni rangját is küldi (winnerTierBefore,
// winnerTier; a rangvédelemmel együtt, src/services/arenaRatings.js). Ha az új nagyobb: a győztesnek
// - hang (RankUpSound; ha a CS2 nem ismeri, a különleges kör hangja),
// - a képernyő közepén 4 mp-es (2026-12-05-ig 5) animáció (Arena/RankUpBanner.cs); ha a párbaj kártyája is kint van, vagy
//   közben jön, a kettő egy panel (2026-12-20: előbb a ranglépés, utána a kártya az új ranggal; CenterShow.cs),
// - és egy sor a chatben: Gold Nova I-től mindenkinek (naponta és rangonként egyszer), alatta csak neki. Az animáció az új
//   rangot már mutatja, ezért a régi a chatben nem szerepel (2026-12-22).
// Csak root admin: !ranglepes [rang] – kipróbálja magán (pl. !ranglepes 6: Silver Elite Master → Gold Nova I).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using CS2HUN.Hud;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Ettől a rangtól mindenki látja (6: Gold Nova I).
    private const int RankUpPublicTier = 6;

    private void ShowRankUp(CCSPlayerController? player, int oldTier, int newTier, bool test = false)
    {
        if (player is not { IsValid: true } || player.IsBot || !Config.RankUpEffect) return;
        var newName = RankUpBanner.NameOf(newTier);
        if (!test && newTier >= RankUpPublicTier && _chatOnce.Try($"rankup:{player.SteamID}:{newTier}", NowMs, 86_400_000))
        {
            Server.PrintToChatAll(Msg("cs2hun.rankup_all", ChatText.Name(player.PlayerName, 16), newName));
        }
        else
        {
            player.PrintToChat(Msg("cs2hun.rankup_chat", newName));
        }
        PlayRankUpSound(player);
        // Az új panelen a ranglépésnek saját sávja van a párbaj kártyája alatt: nem kell a kettőt összevonni.
        if (HudFor(player))
        {
            ShowHud(player, HudIds.Rank, HudViews.RankUp(HudLine, newTier), RankSeconds);
            return;
        }
        var rank = new RankUpShow(oldTier, newTier, Localizer["cs2hun.rankup_header"].Value);
        var frames = RankUpBanner.Frames(oldTier, newTier, rank.Header);
        if (!ArenaOn)
        {
            player.PrintToCenterHtml(frames[^1].Html, 5);
            return;
        }
        // A párbaj kártyája kint van (a következő párbaj már elindult): egy panel, a ranglépés most indul.
        if (ActiveCenter(player) is { Duel: { } duel } && duel.Valid())
        {
            ShowRankUpWithDuel(player, rank, NowMs, duel);
            return;
        }
        ShowCenter(player, frames, priority: true, rankUp: rank);
        // Ha a ranglépés alatt jön a párbaj kártyája, vagy utána, de még RibbonMs-on belül: a kártya felső sorában az új rang.
        _rankRibbons[ArenaId(player)] = (rank, NowMs);
    }

    // Ranglépés után az első párbaj kártyáján (RibbonMs-on belül) a felső sorban az új rang (CenterShow.cs).
    private const long RibbonMs = 15_000;
    private readonly Dictionary<ulong, (RankUpShow Rank, long AtMs)> _rankRibbons = new();

    // A ranglépés, ha a kártyára még rá kell kerülnie (egyszer: a következő kártyán már nincs).
    private RankUpShow? TakeRankRibbon(ulong id)
    {
        if (!_rankRibbons.Remove(id, out var entry)) return null;
        return NowMs - entry.AtMs <= RibbonMs ? entry.Rank : null;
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
        ShowRankUp(caller, newTier - 1, newTier, test: true);
    }
}
