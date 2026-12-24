// Az adminpanel a játékban: ki láthatja, mit mutat, és hogyan hajtódik végre egy művelet.
//
// A zár a szerveren van, nem a gombokban:
//   1. az adminoldalak csak annak rajzolódnak ki, akinek a CounterStrikeSharp szerint adminjoga van; a jogát minden
//      rajzoláskor (másodpercenként) újra megnézzük, így egy visszavont rangnál a panel magától bezárul;
//   2. egy kattintásnak csak akkor van jelentése, ha az a gomb épp kint van nála (HudClicked);
//   3. a végrehajtás pillanatában újra ellenőrizzük a jogot, a célpontot (SteamID szerint, most kikeresve) és az időt
//      (AdminRules.Check); ha a célpont közben kilépett, és más ült a helyére, a művelet nem őt éri;
//   4. a műveletet a SimpleAdmin parancsa végzi az admin nevében, amely a saját jog- és védettség-ellenőrzését is lefuttatja.
// Minden megerősített művelet (és minden jog nélküli kísérlet) naplóba kerül: a szerver naplójába nevek nélkül, a Discord
// adminnaplójába a boton át nevekkel (src/services/arenaAdminLog.js).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Entities;
using CS2HUN.Hud;
using CS2HUN.Menu;
using Microsoft.Extensions.Logging;
using System.Net.Http.Json;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // A művelet után ennyivel nézzük meg, tényleg megtörtént-e (a SimpleAdmin a háttérben ment, és 5 mp után rúg ki).
    private static readonly float[] DeedCheckSeconds = { 0.7f, 2f, 6f, 9f };

    // Ha a jogok valamiért nem olvashatók: nincs joga.
    private static Func<string, bool> RightsOf(CCSPlayerController player) => flag =>
    {
        try
        {
            return AdminManager.PlayerHasPermissions(player, flag);
        }
        catch (Exception)
        {
            return false;
        }
    };

    private void OnAdminCommand(CCSPlayerController? player)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        if (!AdminRules.IsAdmin(RightsOf(player))) player.PrintToChat(Msg("cs2hun.hud_admin_deny_noright"));
        else if (MenuFor(player)) OpenHudMenu(player, MenuPage.AdminPlayers);
        // Ahol az új menü nem megy: a SimpleAdmin saját menüje.
        else player.ExecuteClientCommandFromServer("css_saadmin");
    }

    // A célpont, ahogy most a szerveren van.
    private AdminTarget AdminTargetOf(CCSPlayerController admin, ulong id)
    {
        var online = HumanPlayers().FirstOrDefault(p => p.SteamID == id);
        bool may;
        try
        {
            // SteamID szerint, nem a játékos szerint: a még nem hitelesített magasabb rangú admint is védi.
            may = AdminManager.CanPlayerTarget(admin.AuthorizedSteamID, new SteamID(id));
        }
        catch (Exception)
        {
            may = false;
        }
        return new AdminTarget(id, online?.UserId, admin.SteamID == id, may);
    }

    // --- Oldalak ------------------------------------------------------------------------------------------------------
    private MenuScreen AdminScreenOf(CCSPlayerController player, MenuSession menu, Func<string, bool> has)
    {
        var place = menu.Trail.Now;
        switch (place.Page)
        {
            case MenuPage.AdminLeft:
                return AdminPages.Left(HudLine, _leavers.List(NowMs).Where(l => HumanPlayers().All(p => p.SteamID != l.Id)).ToList(), HudTierOf, has);
            case MenuPage.AdminBans:
            case MenuPage.AdminMutes:
            case MenuPage.AdminLog:
                var list = PenaltiesOf(place.Page);
                return AdminPages.Penalties(HudLine, place.Page, list.Value, list.Problem, has);
            case MenuPage.AdminMaps when AdminRules.Has(AdminDeed.Map, has):
                return AdminPages.Maps(HudLine, VoteMaps().Select(m => m.Name).ToList(), Server.MapName, has);
            case MenuPage.AdminPlayer when place.Player != 0:
                return AdminPages.Player(HudLine, SubjectOf(player, place.Player), has);
            case MenuPage.AdminPenalty when PenaltyAt(place.Item) is { } penalty:
                return AdminPages.PenaltyCard(HudLine, penalty, has);
            case MenuPage.AdminTerms when menu.Draft is { } draft:
                return AdminPages.Terms(HudLine, draft, has);
            case MenuPage.AdminConfirm when menu.Draft is { } ready:
                return AdminPages.Confirm(HudLine, ready);
            // A feloldott büntetés már nincs a listán, vagy a művelet közben elkészült: vissza oda, ahonnan nyílt.
            case MenuPage.AdminPenalty or MenuPage.AdminTerms or MenuPage.AdminConfirm when menu.Trail.HasBack:
                menu.Trail.Back();
                return AdminScreenOf(player, menu, has);
            default:
                return AdminPages.Players(HudLine, OtherPlayers(ArenaId(player)), MutedNow, has);
        }
    }

    private AdminSubject SubjectOf(CCSPlayerController admin, ulong id)
    {
        var target = AdminTargetOf(admin, id);
        var file = FileOf(id);
        _stats.TryGetValue(id, out var stats);
        if (HumanPlayers().FirstOrDefault(p => p.SteamID == id) is not { } online)
            return new AdminSubject(id, AdminNameOf(id), stats?.Elo, HudTierOf(id), false, PlayerState.Watching, PlayerRole.None, 0, 0, target.Self, target.MayTarget, file.Value, file.Problem);
        var seen = MenuPlayerOf(online, null);
        return new AdminSubject(id, online.PlayerName, seen.Elo, seen.Tier, true, seen.State, seen.Role, (int)online.Ping, MinutesHere(id), target.Self, target.MayTarget, file.Value, file.Problem);
    }

    // Aki már nincs fent: a kilépettek listájából, vagy a büntetéséből.
    private string AdminNameOf(ulong id) =>
        HumanPlayers().FirstOrDefault(p => p.SteamID == id)?.PlayerName
        ?? _leavers.List(NowMs).FirstOrDefault(l => l.Id == id)?.Name
        ?? KnownPenalties().FirstOrDefault(p => p.SteamId == id && p.Name.Length > 0)?.Name
        ?? id.ToString(System.Globalization.CultureInfo.InvariantCulture);

    private int MinutesHere(ulong id) => (int)Math.Max(0, _entry.SinceArrival(id, NowMs) / 60_000);

    // --- Kattintás ----------------------------------------------------------------------------------------------------
    private void AdminClicked(CCSPlayerController admin, MenuSession menu, MenuAction action)
    {
        var has = RightsOf(admin);
        var place = menu.Trail.Now;
        switch (action)
        {
            case MenuAction.Deed deed:
                var id = place.Page == MenuPage.AdminPenalty ? PenaltyAt(place.Item)?.SteamId ?? 0 : place.Page == MenuPage.AdminPlayer ? place.Player : 0;
                var draft = new AdminDraft(deed.Kind, id, AdminNameOf(id));
                if (Denied(admin, draft, AdminRules.Check(deed.Kind, has, AdminTargetOf(admin, id), draft: true))) return;
                menu.Draft = draft;
                menu.Trail.Go(new MenuPlace(AdminRules.NeedsReason(deed.Kind) ? MenuPage.AdminTerms : MenuPage.AdminConfirm));
                return;
            case MenuAction.DeedMap map:
                var change = new AdminDraft(AdminDeed.Map, 0, "", Map: map.Map);
                if (Denied(admin, change, AdminRules.Check(AdminDeed.Map, has, null))) return;
                menu.Draft = change;
                menu.Trail.Go(new MenuPlace(MenuPage.AdminConfirm));
                return;
            case MenuAction.DeedReason reason when menu.Draft is { } open:
                menu.Draft = open with { Reason = reason.Id };
                return;
            case MenuAction.DeedMinutes minutes when menu.Draft is { } open:
                menu.Draft = open with { Minutes = minutes.Minutes };
                return;
            case MenuAction.DeedReview when menu.Draft is { } filled:
                if (!Denied(admin, filled, CheckNow(admin, filled, has))) menu.Trail.Go(new MenuPlace(MenuPage.AdminConfirm));
                return;
            case MenuAction.DeedDo when menu.Draft is { } ready && place.Page == MenuPage.AdminConfirm:
                // Egy megerősítés egy művelet: egy második kattintás már nem talál piszkozatot.
                menu.Draft = null;
                menu.Trail.Leave(MenuPage.AdminTerms, MenuPage.AdminConfirm);
                DoDeed(admin, ready, has);
                return;
        }
    }

    private AdminVerdict CheckNow(CCSPlayerController admin, AdminDraft draft, Func<string, bool> has) =>
        AdminRules.Check(draft.Deed, has, draft.Deed == AdminDeed.Map ? null : AdminTargetOf(admin, draft.Target), draft.Reason, draft.Minutes);

    // Nem mehet: megmondja, miért. A jog nélküli kísérlet a naplóba is bekerül.
    private bool Denied(CCSPlayerController admin, AdminDraft draft, AdminVerdict verdict)
    {
        if (verdict == AdminVerdict.Ok) return false;
        Reply(admin, $"cs2hun.hud_admin_deny_{verdict.ToString().ToLowerInvariant()}");
        if (verdict is AdminVerdict.NoRight or AdminVerdict.TooLong or AdminVerdict.Protected) LogDeed(admin.SteamID, admin.PlayerName, draft, "denied");
        return true;
    }

    // --- Végrehajtás --------------------------------------------------------------------------------------------------
    private void DoDeed(CCSPlayerController admin, AdminDraft draft, Func<string, bool> has)
    {
        if (Denied(admin, draft, CheckNow(admin, draft, has))) return;
        var reason = HudLine(draft.Reason != null ? $"cs2hun.hud_admin_reason_{draft.Reason}" : "cs2hun.hud_admin_reason_lift");
        var command = draft.Deed == AdminDeed.Map ? AdminRules.MapCommand(draft.Map ?? "", VoteMaps().Select(m => (m.Name, m.Id)))
            : AdminRules.Command(draft.Deed, AdminTargetOf(admin, draft.Target), reason, draft.Minutes ?? 0);
        if (command == null)
        {
            Reply(admin, "cs2hun.hud_admin_deny_gone");
            return;
        }
        var (id, name) = (admin.SteamID, admin.PlayerName);
        admin.ExecuteClientCommandFromServer(command);
        // A pálya 3 mp múlva vált: addig nincs mit ellenőrizni.
        if (draft.Deed == AdminDeed.Map) DeedFinished(id, name, draft, done: true);
        else CheckDeed(id, name, draft, 0);
    }

    private void CheckDeed(ulong adminId, string adminName, AdminDraft draft, int attempt)
    {
        After(DeedCheckSeconds[attempt] - (attempt == 0 ? 0 : DeedCheckSeconds[attempt - 1]), () => ArenaSafely(() =>
        {
            void Conclude(AdminFile? file)
            {
                var target = HumanPlayers().FirstOrDefault(p => p.SteamID == draft.Target);
                if (AdminRules.Happened(draft.Deed, file, online: target != null, alive: target?.PawnIsAlive == true, inTeam: InTeam(target))) DeedFinished(adminId, adminName, draft, done: true);
                else if (attempt + 1 < DeedCheckSeconds.Length) CheckDeed(adminId, adminName, draft, attempt + 1);
                else DeedFinished(adminId, adminName, draft, done: false);
            }
            if (AdminRules.LeavesRecord(draft.Deed)) ReadFile(draft.Target, Conclude);
            else Conclude(null);
        }));
    }

    private void DeedFinished(ulong adminId, string adminName, AdminDraft draft, bool done)
    {
        ForgetPenalties();
        LogDeed(adminId, adminName, draft, done ? "done" : "unsure");
        if (HumanPlayers().FirstOrDefault(p => p.SteamID == adminId) is not { } admin) return;
        if (done) Reply(admin, $"cs2hun.hud_admin_done_{draft.Deed.ToString().ToLowerInvariant()}", ChatText.Name(draft.Map ?? draft.Name));
        else Reply(admin, "cs2hun.hud_admin_unsure");
    }

    // --- Napló --------------------------------------------------------------------------------------------------------
    // A szerver naplójának kivonata nyilvános munkafolyamatba is bekerülhet: abban nincs név és azonosító. A Discord
    // adminnaplójába a bot írja, nevekkel.
    private void LogDeed(ulong adminId, string adminName, AdminDraft draft, string outcome)
    {
        var reason = draft.Reason != null ? HudLine($"cs2hun.hud_admin_reason_{draft.Reason}") : "";
        Logger.LogInformation("CS2HUN: adminpanel: {Deed}{Terms}: {Outcome}.", HudLine(AdminPages.DeedKey(draft.Deed)),
            string.Concat(reason.Length > 0 ? $", „{reason}”" : "", draft.Minutes is int m ? $", {AdminPages.Length(HudLine, m)}" : ""),
            outcome switch { "done" => "végrehajtva", "denied" => "elutasítva, nincs hozzá joga", _ => "elküldve, de az eredménye nem látszik" });
        if (!HasApi) return;
        var url = $"{Config.ApiBase}/admin";
        var body = new Dictionary<string, object?>
        {
            // Az azonosítóval a bot az ismételt kérést felismeri.
            ["id"] = Guid.NewGuid().ToString("N"),
            ["admin"] = adminId.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["adminName"] = adminName,
            ["action"] = draft.Deed.ToString().ToLowerInvariant(),
            ["target"] = draft.Target == 0 ? null : draft.Target.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["targetName"] = draft.Target == 0 ? null : draft.Name,
            ["reason"] = reason.Length > 0 ? reason : null,
            ["minutes"] = draft.Minutes,
            ["newMap"] = draft.Map,
            ["map"] = Server.MapName,
            ["outcome"] = outcome,
        };
        Task.Run(async () =>
        {
            for (var attempt = 0; attempt < 4; attempt++)
            {
                if (attempt > 0) await Task.Delay(TimeSpan.FromSeconds(5 * attempt * attempt));
                try
                {
                    using var response = await Http.PostAsJsonAsync(url, body);
                    // Amit a bot nem fogad el, azt újra küldve sem fogja.
                    if (response.IsSuccessStatusCode || (int)response.StatusCode is >= 400 and < 500) return;
                }
                catch (Exception)
                {
                    // A bot épp nem elérhető: később újra.
                }
            }
            Server.NextFrame(() => Logger.LogWarning("CS2HUN: adminpanel: egy művelet nem jutott el a Discord-naplóba (a bot nem válaszol)."));
        });
    }
}
