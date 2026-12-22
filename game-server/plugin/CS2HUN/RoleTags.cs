// Admin és VIP kiemelése (a tulajdonos döntése, 2026-11-08: „az adminok meg a VIP legyenek külön kiemelve a TAB-on meg
// mindenhol, ahol lehet”; VIP = a Discord VIP-rangja, /párosítás Steam-összekötéssel, a bot adminlistájával együtt jön).
// 2026-11-09, a tulajdonos: „külön legyen kiemelve, ne az arénával összekötve, és legyen más színe az emberek nevének:
// adminnak piros, VIP kék és tulajnak sárga”.
//
// - TAB és kill-feed: mindenkinél az aréna, „[ARÉNA 3] Rupa” (2026-12-03, a tulajdonos: „a tulajt ne írja, helyette írja
//   az arénát, az fontosabb”); a rangot a név előtti jelvény mutatja (RoleBadges.cs). A CS2 itt a nevet nem tudja színezni.
// - Chat (2026-12-03: „elég … chatben kiemelni a nevét”): csak a név színe, előtag nélkül – tulaj arany-sárga, admin
//   piros, VIP kék.
//   A játék chat-üzenetét (SayText2) a kiküldés előtt írjuk át, csak a nevet: a parancsok (!elo …) és a SimpleAdmin
//   némítása (gag) érintetlen (a némított játékos üzenete el sem készül), ahogy a CS2-Tags plugin.
// - Belépési üzenet: „[ADMIN] Rupa csatlakozott · …”, ugyanígy színezve (CS2HUN.cs, AnnounceConnect).
// Rang: a Discord-rangból kapott admin (AdminSync.cs; a tulajdonos „TULAJ”), a configs/admins.json és a SimpleAdmin
// adminjai (@css/root: TULAJ, @css/generic: ADMIN), végül a VIP-lista. RoleTags: false kikapcsolja.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.UserMessages;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{

    private HashSet<ulong> _vipIds = new();
    private bool _chatTagsOn;

    private void LoadRoleTags()
    {
        if (!Config.RoleTags) return;
        RegisterListener<Listeners.OnMapStart>(_ => Server.NextFrame(StartChatTags));
        if (MapReady) Server.NextFrame(StartChatTags);
    }

    // A chat-üzenet (SayText2) figyelése a pálya betöltése után (az üzenettípus azonosítója csak akkor kérdezhető le).
    private void StartChatTags()
    {
        if (_chatTagsOn) return;
        try
        {
            var id = UserMessage.FindIdByName("CUserMessageSayText2");
            if (id <= 0)
            {
                Logger.LogWarning("CS2HUN: a chat-előtag (admin, VIP) nem indult el (ismeretlen üzenettípus).");
                return;
            }
            HookUserMessage(id, OnSayText2, HookMode.Pre);
            _chatTagsOn = true;
            Logger.LogInformation("CS2HUN: admin- és VIP-előtag a chatben bekapcsolva (SayText2, azonosító: {Id}).", id);
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: a chat-előtag (admin, VIP) nem indult el (a következő pályán újra próbálja).");
        }
    }

    private HookResult OnSayText2(UserMessage message)
    {
        try
        {
            int index;
            try
            {
                index = message.ReadInt("entityindex");
            }
            catch (Exception)
            {
                index = (int)message.ReadUInt("entityindex");
            }
            if (index <= 0) return HookResult.Continue;
            var player = Utilities.GetPlayerFromIndex(index);
            if (player is not { IsValid: true, IsBot: false }) return HookResult.Continue;
            var role = RoleOf(player);
            if (role == PlayerRole.None) return HookResult.Continue;
            var name = message.ReadString("param1");
            // Csak a név színe jelzi a rangot (2026-12-03, a tulajdonos: „elég … chatben kiemelni a nevét”), előtag nélkül.
            if (string.IsNullOrEmpty(name) || name.TrimStart().StartsWith(RoleColor(role))) return HookResult.Continue;
            message.SetString("param1", $" {RoleColor(role)}{name}");
        }
        catch (Exception)
        {
            // Ha nem olvasható, változatlanul megy ki (inkább előtag nélkül, mint elveszett üzenet).
        }
        return HookResult.Continue;
    }

    internal PlayerRole RoleOf(CCSPlayerController player)
    {
        if (!Config.RoleTags) return PlayerRole.None;
        return ResolveRole(player);
    }

    // A rang a kiemeléstől függetlenül (a foglalt helyhez is: ReservedSlots.cs).
    internal PlayerRole ResolveRole(CCSPlayerController player)
    {
        if (player.IsBot) return PlayerRole.None;
        var id = player.SteamID;
        string? grantRank = _adminGrants.TryGetValue(id, out var grant) ? grant.Rank : null;
        bool hasRoot = false, hasGeneric = false;
        if (grantRank == null)
        {
            try
            {
                hasRoot = AdminManager.PlayerHasPermissions(player, "@css/root");
                hasGeneric = !hasRoot && AdminManager.PlayerHasPermissions(player, "@css/generic");
            }
            catch (Exception)
            {
                // Az AdminManager hibája ne akassza meg a chatet: VIP-ként vagy rang nélkül folytatjuk.
            }
        }
        return PlayerRoles.Resolve(grantRank, hasRoot, hasGeneric, _vipIds.Contains(id));
    }

    internal string RoleTag(PlayerRole role) => role switch
    {
        PlayerRole.Owner => Localizer["cs2hun.role_owner"],
        PlayerRole.Admin => Localizer["cs2hun.role_admin"],
        PlayerRole.Vip => Localizer["cs2hun.role_vip"],
        _ => "",
    };

    // Tulaj: arany-sárga (a T csapat sárgájától elüt), admin: piros, VIP: kék (a CT világoskékjétől elüt).
    private static char RoleColor(PlayerRole role) => role switch
    {
        PlayerRole.Owner => ChatColors.Gold,
        PlayerRole.Admin => ChatColors.Red,
        _ => ChatColors.DarkBlue,
    };

    // A belépési üzenethez: a név a rang színével (előtag nélkül).
    private string NameWithRole(CCSPlayerController player)
    {
        var role = RoleOf(player);
        var name = NameOf(player);
        return role == PlayerRole.None ? name : $"{RoleColor(role)}{name}";
    }

    // A TAB és a kill-feed klán-tagje: az aréna („ARÉNA 3”), rangtól függetlenül.
    private string ClanTagFor(CCSPlayerController player, int arenaNumber)
    {
        // 2026-12-03, a tulajdonos: „a tulajt ne írja, helyette írja az arénát, az fontosabb” – mindenkinél az aréna.
        return Localizer["cs2hun.arena_tag", arenaNumber];
    }

    // A bot VIP-listája (az adminlistával együtt jön).
    private void ApplyVips(IEnumerable<string>? vips)
    {
        if (vips == null) return;
        var next = new HashSet<ulong>();
        foreach (var text in vips)
        {
            if (ulong.TryParse(text, out var id) && id > 76561197960265728UL) next.Add(id);
        }
        if (next.SetEquals(_vipIds)) return;
        _vipIds = next;
        Logger.LogInformation("CS2HUN: VIP-ek a Discord-rangból: {Count}.", _vipIds.Count);
    }
}
