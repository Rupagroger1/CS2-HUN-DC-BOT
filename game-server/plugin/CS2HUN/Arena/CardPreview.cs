// Próba: az összes középső kártya egymás után, magadon (2026-12-05, a tulajdonos: „tökéletes középső kártyáink legyenek”).
// Csak root admin: !kartyak. Sorban: sima párbaj (ARÉNA 2 · AK-47, ember ellen), sima párbaj bot ellen (Desert Eagle), a
// különleges körök (noscope, csak fejlövés, kés, Zeus, R8 Revolver), az ellenfélkeresés, a tétlenség és a ranglépés;
// mindegyik a valódi idejéig (összesen kb. 30 mp). Elsőbbséggel megy: közben a saját párbajod kártyája megvárja.
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    [ConsoleCommand("css_kartyak", "Próba: az összes középső kártya egymás után magadon")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnCardPreviewCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true } || caller.IsBot) return;
        var seconds = Config.Arena.InfoSeconds;
        var human = new DuelCard(Localizer["cs2hun.duel_card_arena", 2].Value, "AK-47", Localizer["cs2hun.duel_card_opponent"].Value,
            "Kovács Bence", Localizer["cs2hun.duel_card_elo", 1042].Value);
        var bot = human with { Weapon = "Desert Eagle", Opponent = "Akani", Detail = Localizer["cs2hun.duel_card_bot"].Value };
        var parts = new List<IReadOnlyList<BannerFrame>>
        {
            ArenaBanner.Frames(human, DuelKind.Normal, null, seconds),
            ArenaBanner.Frames(bot, DuelKind.Normal, null, seconds),
            ArenaBanner.Frames(human, DuelKind.NoScope, Special("noscope"), seconds),
            ArenaBanner.Frames(bot, DuelKind.HeadshotOnly, Special("headshot"), seconds),
            ArenaBanner.Frames(human, DuelKind.Knife, Special("knife"), seconds),
            ArenaBanner.Frames(bot, DuelKind.Zeus, Special("zeus"), seconds),
            ArenaBanner.Frames(human, DuelKind.Revolver, Special("revolver"), seconds),
            ArenaBanner.Waiting(Localizer["cs2hun.arena_waiting"].Value, 3),
            new[] { new BannerFrame(0, Localizer["cs2hun.arena_idle_center"].Value, 3) },
            RankUpBanner.Frames(9, 10, Localizer["cs2hun.rankup_header"].Value),
        };
        ShowCenter(caller, ArenaBanner.Sequence(parts), priority: true);
    }
}
