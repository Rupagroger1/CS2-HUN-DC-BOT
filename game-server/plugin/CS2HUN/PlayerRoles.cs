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

// Foglalt hely a VIP-eknek és az adminoknak (ReservedSlots.cs; a tulajdonos döntése, 2026-11-15: 2 foglalt hely). A szerver
// MAX_PLAYERS-e a nyilvános helyek + a foglaltak (22), a szerverlistában az sv_visiblemaxplayers (20) látszik. Ha a nyilvános
// helyek betelnek, csak VIP vagy admin maradhat; aki más, azt a plugin kilépteti. Kamu adatokkal: scripts/arena-core-test.
internal static class ReservedSlotRules
{
    // otherHumans: a többi fent lévő ember (botok és a már kiléptetésre váró játékosok nélkül); publicSlots: az
    // sv_visiblemaxplayers; maxPlayers: a szerver valódi helyszáma; holder: VIP vagy admin (foglalt helyre jogosult).
    public static bool ShouldKick(int otherHumans, int publicSlots, int maxPlayers, bool holder)
    {
        // Nincs beállítva (sv_visiblemaxplayers -1/0), vagy nincs foglalt hely (a látható létszám nem kisebb a valódinál).
        if (publicSlots <= 0 || publicSlots >= maxPlayers) return false;
        if (holder) return false;
        return otherHumans >= publicSlots;
    }
}
