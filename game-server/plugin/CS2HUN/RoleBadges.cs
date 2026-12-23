// Rangjelvény a TAB-táblán (a tulajdonos kérése, 2026-12-01: „nincs valami komolyabb, menőbb módja a tabon lévő (tulaj)
// feltüntetésének?” – a felkínált lehetőségek közül a 2.: saját jelvény a név mellett). A tábla a név előtt a játékos
// kitett érméjét mutatja (InventoryServices.Rank[5], ugyanaz a mező, mint a ScoreboardIconTest.cs-é és a WeaponPaints
// !pins kitűzőjéé). A tulaj, az adminok és a VIP-ek ide a rangjuk jelvényét kapják (Config.RoleBadges, a CS2 gyűjthető
// tárgyainak azonosítói, pl. 6133 = Brigadier General Pin), minden képkockán megtartva (a CS2 és a WeaponPaints
// visszaírná). A többi játékos érméje (vagy !pins kitűzője) érintetlen. 0 = az adott rang nem kap jelvényt.
// Próba játékban: !ikonteszt <szint> <érme> (ScoreboardIconTest.cs) – az felülírja a jelvényt, amíg be van kapcsolva.
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;

namespace CS2HUN;

public sealed class RoleBadgeConfig
{
    [JsonPropertyName("Owner")] public int Owner { get; set; } = 6133;
    [JsonPropertyName("Admin")] public int Admin { get; set; } = 6110;
    [JsonPropertyName("Vip")] public int Vip { get; set; } = 4887;
}

public sealed partial class CS2HUNPlugin
{
    // A rang ne képkockánként dőljön el (jogosultság-lekérdezés): játékosonként legfeljebb másodpercenként.
    private readonly Dictionary<ulong, (PlayerRole Role, long At)> _badgeRoles = new();

    private PlayerRole CachedRoleOf(CCSPlayerController player)
    {
        if (!Config.RoleTags || player.IsBot) return PlayerRole.None;
        var now = Environment.TickCount64;
        if (_badgeRoles.TryGetValue(player.SteamID, out var cached) && now - cached.At <= 1000) return cached.Role;
        var role = RoleOf(player);
        _badgeRoles[player.SteamID] = (role, now);
        return role;
    }

    private void ApplyRoleBadge(CCSPlayerController player)
    {
        if (!Config.RoleTags || player.IsBot || _iconTests.ContainsKey(player.SteamID)) return;
        var badge = CachedRoleOf(player) switch
        {
            PlayerRole.Owner => Config.RoleBadges.Owner,
            PlayerRole.Admin => Config.RoleBadges.Admin,
            PlayerRole.Vip => Config.RoleBadges.Vip,
            _ => 0,
        };
        if (badge <= 0 || player.InventoryServices is not { } inventory) return;
        var rank = inventory.Rank;
        if (rank.Length <= CoinSlot || (int)rank[CoinSlot] == badge) return;
        rank[CoinSlot] = (MedalRank_t)badge;
        Utilities.SetStateChanged(player, "CCSPlayerController", "m_pInventoryServices");
    }
}
