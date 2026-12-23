// Próba: az összes középső panel egymás után, magadon (2026-12-05, a tulajdonos: „tökéletes középső kártyáink legyenek”).
// Csak root admin: !kartyak. Sorban: párbaj ember ellen (ARÉNA 2 · AK-47, mérleg 3–1), bot ellen (Desert Eagle), a
// különleges körök (noscope első találkozással, csak fejlövés, kés, R8 Revolver), az ellenfélkeresés, a szünet, a
// ranglépés egyedül, és a ranglépés a párbaj kártyájával egy panelben (2026-12-20); mindegyik a valódi idejéig (összesen
// kb. 35 mp). Elsőbbséggel megy: közben a saját párbajod kártyája megvárja. Akinél az új panelek mennek (!panelek,
// Hud/HudPanels.cs), annak azokat mutatja végig.
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    [ConsoleCommand("css_kartyak", "Próba: az összes középső panel egymás után magadon")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnCardPreviewCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true } || caller.IsBot) return;
        if (HudFor(caller))
        {
            ShowHudPreview(caller);
            return;
        }
        var seconds = Config.Arena.InfoSeconds;
        var human = new DuelCard("AK-47", "Kovács Bence", 1042, false, (3, 1), CardLabels());
        var bot = human with { Weapon = "Desert Eagle", Opponent = "Akani", Elo = null, Bot = true, Record = null };
        var rank = new RankUpShow(9, 10, Localizer["cs2hun.rankup_header"].Value);
        var merged = human with { Weapon = "AWP", Ribbon = RankUpBanner.Ribbon(rank.NewTier) };
        var parts = new List<IReadOnlyList<BannerFrame>>
        {
            ArenaBanner.Frames(human, DuelKind.Normal, null, seconds),
            ArenaBanner.Frames(bot, DuelKind.Normal, null, seconds),
            ArenaBanner.Frames(human with { Weapon = "SSG 08", Record = (0, 0) }, DuelKind.NoScope, Special("noscope"), seconds),
            ArenaBanner.Frames(human with { Opponent = "Matyi", Elo = 1187, Record = (0, 2) }, DuelKind.HeadshotOnly, Special("headshot"), seconds),
            ArenaBanner.Frames(human, DuelKind.Knife, Special("knife"), seconds),
            ArenaBanner.Frames(human, DuelKind.Revolver, Special("revolver"), seconds),
            ArenaBanner.Waiting(Localizer["cs2hun.arena_waiting_eyebrow"].Value, Localizer["cs2hun.arena_waiting"].Value, 3),
            new[] { new BannerFrame(0, IdleCenter(), 3) },
            RankUpBanner.Frames(rank.OldTier, rank.NewTier, rank.Header),
            ArenaBanner.Merge(RankUpBanner.Frames(rank.OldTier, rank.NewTier, rank.Header, ArenaBanner.TitleSize("AWP"),
                ArenaBanner.MetaSize(ArenaBanner.MetaParts(merged))), RankUpBanner.MergedMs, ArenaBanner.Frames(merged, DuelKind.Normal, null, seconds)),
        };
        ShowCenter(caller, ArenaBanner.Sequence(parts), priority: true);
    }
}
