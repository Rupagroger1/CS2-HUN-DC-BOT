// Foglalt hely a VIP-eknek és az adminoknak (a tulajdonos döntése, 2026-11-15: a fizetős, támogatói VIP köszönete; 2 hely).
//
// A szerver valódi helyszáma (a panel MAX_PLAYERS-e) a nyilvános helyek + a foglaltak: 22; a szerverlistában és a weboldalon
// az sv_visiblemaxplayers (20) látszik. Mindkettőt az install-addons állítja be a game-server/configs/slots.json szerint.
// Ha a nyilvános helyek betelnek (20 ember), csak VIP vagy admin maradhat (RoleTags.cs ResolveRole: a Discord-rangból jövő
// admin, a configs/admins.json és a SimpleAdmin adminjai, és a bot VIP-listája); aki más, azt a plugin a belépése után
// kilépteti, a magyar üzenettel. A botok (páratlan létszámnál egy) nem számítanak.
//
// A döntés a belépés után 1,5 mp-cel születik (a SimpleAdmin addigra betölti a jogokat). Ha egyszerre többen lépnek be, a
// már kiléptetésre várók nem számítanak a létszámba, így közülük az első marad, ha van még hely.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Cvars;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const float ReservedSlotCheckDelay = 1.5f;
    private readonly HashSet<ulong> _reservedSlotKicks = new();

    private void LoadReservedSlots()
    {
        if (!Config.ReservedSlots) return;
        RegisterEventHandler<EventPlayerConnectFull>((@event, _) =>
        {
            var player = @event.Userid;
            if (player is not { IsValid: true, IsBot: false, IsHLTV: false }) return HookResult.Continue;
            var steamId = player.SteamID;
            AddTimer(ReservedSlotCheckDelay, () => CheckReservedSlot(steamId));
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerDisconnect>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true } player) _reservedSlotKicks.Remove(player.SteamID);
            return HookResult.Continue;
        });
    }

    private static int PublicSlots()
    {
        try
        {
            return ConVar.Find("sv_visiblemaxplayers")?.GetPrimitiveValue<int>() ?? -1;
        }
        catch (Exception)
        {
            return -1;
        }
    }

    private void CheckReservedSlot(ulong steamId)
    {
        try
        {
            var humans = Utilities.GetPlayers()
                .Where(p => p is { IsValid: true, IsBot: false, IsHLTV: false } && p.Connected == PlayerConnectedState.Connected)
                .ToList();
            var player = humans.FirstOrDefault(p => p.SteamID == steamId);
            if (player == null) return;
            var publicSlots = PublicSlots();
            var others = humans.Count(p => p.SteamID != steamId && !_reservedSlotKicks.Contains(p.SteamID));
            var role = ResolveRole(player);
            if (!ReservedSlotRules.ShouldKick(others, publicSlots, Server.MaxPlayers, role != PlayerRole.None))
            {
                if (others >= publicSlots && publicSlots > 0 && publicSlots < Server.MaxPlayers)
                {
                    Logger.LogInformation("CS2HUN: foglalt hely: {Role} belépett, most {Count} ember ({Public} nyilvános hely).",
                        role, others + 1, publicSlots);
                }
                return;
            }
            _reservedSlotKicks.Add(steamId);
            var reason = Localizer["cs2hun.reserved_full", publicSlots].Value.Replace("\"", "'");
            Logger.LogInformation("CS2HUN: foglalt hely: tele ({Count}/{Public}), a belépő játékos kiléptetve.", others, publicSlots);
            Server.ExecuteCommand($"kickid {player.UserId} \"{reason}\"");
        }
        catch (Exception error)
        {
            // Hiba esetén senkit nem léptetünk ki (inkább egy fővel több, mint egy jogtalan kiléptetés).
            Logger.LogWarning("CS2HUN: foglalt hely: az ellenőrzés nem sikerült ({Error}).", error.Message);
        }
    }
}
