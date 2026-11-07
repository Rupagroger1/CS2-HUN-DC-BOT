// Kísérlet a tábla jelvény-oszlopához (2026-11-07). A pingtől jobbra lévő kis kép helyén alapból a játékos kitett érméje
// látszik; más szervereken (pl. AlphaCS) ugyanott a játékos országának zászlaja. Hogy ezt a CS2-ben melyik mező
// irányítja – a profilszint (PersonaDataPublicLevel; a CS:GO-ban ez volt, a képe icons/xp/level<N>.png) vagy a kitett
// érme (InventoryServices.Rank[5]) –, csak játékban derül ki, ezért ez a parancs:
//
//   !ikonteszt <szint> [érme]   a saját soromon beállítja (és körönként megtartja) a profilszintet és az érmét
//   !ikonteszt ki               vissza az eredeti értékekre
//
// Csak root admin (a tulajdonos). A zászlós Workshop-csomag előtt ezzel ellenőrizzük, hogy a módszer működik-e.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const int CoinSlot = 5;

    private sealed record IconTest(int Level, int Coin, int OriginalLevel, int OriginalCoin);

    private readonly Dictionary<ulong, IconTest> _iconTests = new();

    [ConsoleCommand("css_ikonteszt", "Kísérlet: a tábla jelvény-oszlopa (profilszint, érme)")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnIconTestCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true } || caller.InventoryServices is not { } inventory) return;
        var steamId = caller.SteamID;
        var argument = command.ArgCount >= 2 ? command.GetArg(1).Trim().ToLowerInvariant() : "";
        if (argument is "" or "ki" or "off")
        {
            if (_iconTests.Remove(steamId, out var old))
            {
                SetScoreboardIcon(caller, old.OriginalLevel, old.OriginalCoin);
                caller.PrintToChat($" {Prefix} Ikonteszt kikapcsolva (vissza: szint {old.OriginalLevel}, érme {old.OriginalCoin}).");
            }
            else
            {
                caller.PrintToChat($" {Prefix} Most: szint {inventory.PersonaDataPublicLevel}, érme {CurrentCoin(inventory)}. Próba: !ikonteszt <szint> [érme]");
            }
            return;
        }
        if (!int.TryParse(argument, out var level) || level < 0)
        {
            caller.PrintToChat($" {Prefix} Használat: !ikonteszt <szint> [érme] · kikapcsolás: !ikonteszt ki");
            return;
        }
        var currentCoin = CurrentCoin(inventory);
        var coin = command.ArgCount >= 3 && int.TryParse(command.GetArg(2), out var parsed) && parsed >= 0 ? parsed : currentCoin;
        var original = _iconTests.TryGetValue(steamId, out var previous)
            ? (previous.OriginalLevel, previous.OriginalCoin)
            : (inventory.PersonaDataPublicLevel, currentCoin);
        _iconTests[steamId] = new IconTest(level, coin, original.Item1, original.Item2);
        SetScoreboardIcon(caller, level, coin);
        caller.PrintToChat($" {Prefix} Ikonteszt: szint {level}, érme {coin} (eredetileg: szint {original.Item1}, érme {original.Item2}). Nézd meg a TAB-ot. Vissza: !ikonteszt ki");
    }

    // A képkocka-figyelőből (ScoreboardTick): a beállított próbaértékeket megtartja, ha a CS2 visszaírná őket.
    private void ApplyIconTest(CCSPlayerController player)
    {
        if (_iconTests.Count == 0 || !_iconTests.TryGetValue(player.SteamID, out var test)) return;
        SetScoreboardIcon(player, test.Level, test.Coin);
    }

    private static int CurrentCoin(CCSPlayerController_InventoryServices inventory)
    {
        var rank = inventory.Rank;
        return rank.Length > CoinSlot ? (int)rank[CoinSlot] : 0;
    }

    private static void SetScoreboardIcon(CCSPlayerController player, int level, int coin)
    {
        if (player.InventoryServices is not { } inventory) return;
        var changed = false;
        if (inventory.PersonaDataPublicLevel != level)
        {
            inventory.PersonaDataPublicLevel = level;
            changed = true;
        }
        var rank = inventory.Rank;
        if (rank.Length > CoinSlot && (int)rank[CoinSlot] != coin)
        {
            rank[CoinSlot] = (MedalRank_t)coin;
            changed = true;
        }
        if (changed) Utilities.SetStateChanged(player, "CCSPlayerController", "m_pInventoryServices");
    }
}
