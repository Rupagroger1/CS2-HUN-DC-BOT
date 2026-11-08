// Admin és VIP kiemelése (RoleTags.cs): a rang eldöntése, a CounterStrikeSharp-tól függetlenül.
namespace CS2HUN;

internal enum PlayerRole
{
    None,
    Vip,
    Admin,
    Owner,
}

// A rang eldöntése (CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen: scripts/arena-core-test).
internal static class PlayerRoles
{
    // grantRank: a Discord-rangból kapott admin rangja (vagy null); hasRoot / hasGeneric: a CounterStrikeSharp jogai
    // (configs/admins.json, SimpleAdmin); isVip: a bot VIP-listáján van.
    public static PlayerRole Resolve(string? grantRank, bool hasRoot, bool hasGeneric, bool isVip)
    {
        if (grantRank != null) return grantRank == "tulajdonos" ? PlayerRole.Owner : PlayerRole.Admin;
        if (hasRoot) return PlayerRole.Owner;
        if (hasGeneric) return PlayerRole.Admin;
        return isVip ? PlayerRole.Vip : PlayerRole.None;
    }
}
