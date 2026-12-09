// Számos szavazás (a tulajdonos kérése, 2026-12-09: sokan ahhoz szoktak, hogy a pályát számmal választják, nem W/S-sel).
//
// A CS2 a szám-gombokat (1–9) nem küldi el a szervernek, azokkal a kliens fegyvert vált; a nagy szervereken ezért kétféle
// számos választás van, és mindkettő itt is működik:
//  - chatbe írva: „!3” vagy csak „3” (a sor nem jelenik meg a chatben, a többiek nem látják);
//  - gombra kötve: bind 3 "slot3;css_3" – a 3-as gomb így fegyvert is vált, és szavazás közben a 3. pályára szavaz.
// A W/S + E ugyanúgy megy, mint eddig.
//
// A menüőr (MenuGuard.cs) a pályamenü minden sorát a pályalista sorrendje szerint sorszámmal látja el (1. Redline,
// 2. Aim Map …): a szám az egész listában egyedi, nem lapfüggő, így a 7-es a 2. lapon is a 7. sor. A szám a sor
// szövegébe kerül (ItemOption.Text); a szavazó a sor választásához a pálya nevét a saját lambdájában tartja, így a
// felirat változása a szavazatot nem érinti. A választás a menü saját útján megy (Choose: letiltott sor, hang, bezárás).
// A kattintható szavazásban (PanoramaVote.cs) ugyanez a szám a panel sorára szavaz.
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const int VoteNumberCommands = 9;
    // A számozott menüpéldányok (csak ezekben választ számmal).
    private readonly System.Runtime.CompilerServices.ConditionalWeakTable<object, object> _voteMenuNumbered = new();
    // Akinek ezen a pályán már kiírta a súgót.
    private readonly HashSet<ulong> _voteNumberHintShown = new();
    // A legutóbbi számos szavazás ideje játékosonként (a chat-sor elrejtéséhez, ha a parancs előbb futott le).
    private readonly Dictionary<int, DateTime> _voteNumberAt = new();

    private void LoadVoteNumbers()
    {
        for (var number = 1; number <= VoteNumberCommands; number++)
        {
            var key = number;
            AddCommand($"css_{key}", $"Pályaszavazás: a(z) {key}. pálya (bind {key} \"slot{key};css_{key}\")", (player, _) =>
            {
                if (player is not { IsValid: true, IsBot: false }) return;
                VoteByNumber(player, key);
            });
        }
        AddCommandListener("say", OnSayVoteNumber, HookMode.Pre);
        AddCommandListener("say_team", OnSayVoteNumber, HookMode.Pre);
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            _voteNumberHintShown.Clear();
            _voteNumberAt.Clear();
            ResetPanoramaVote();
        });
    }

    private HookResult OnSayVoteNumber(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true, IsBot: false } || info.ArgCount < 2) return HookResult.Continue;
        if (VoteMenuRows.ParseChat(info.GetArg(1)) is not { } number) return HookResult.Continue;
        // A „!3” parancsként (css_3) már leadhatta a szavazatot: akkor a chat-sor se látszódjon.
        if (VoteByNumber(player, number)) return HookResult.Handled;
        return _voteNumberAt.TryGetValue(player.Slot, out var at) && DateTime.UtcNow - at < TimeSpan.FromSeconds(1)
            ? HookResult.Handled
            : HookResult.Continue;
    }

    // A játékos nyitott, számozott pályamenüjében a number. sor kiválasztása. Igaz, ha volt ilyen menü és sor.
    private bool VoteByNumber(CCSPlayerController player, int number)
    {
        try
        {
            // A kattintható (panorámás) szavazásban a RockTheVote panelje a menü (PanoramaVote.cs).
            if (PanoramaVoteByNumber(player, number) is { } panorama) return panorama;
            var methods = VoteMenuMethods();
            if (methods.Count == 0) return false;
            var instance = ActiveVoteMenu(methods, player);
            if (instance == null || !_voteMenuNumbered.TryGetValue(instance, out _)) return false;
            var items = VoteMenuRows.Items(instance);
            if (items == null || number < 1 || number > items.Count) return false;
            _voteNumberAt[player.Slot] = DateTime.UtcNow;
            return VoteMenuRows.Select(instance, number);
        }
        catch (Exception)
        {
            // A szavazás hibája a játékot nem zavarhatja (a W/S + E továbbra is megy).
            return false;
        }
    }

    // A (már rendezett) sorok elé sorszám; csak a WASD-menüben (a többi menütípus maga számoz, és ott a HTML nem menne).
    private bool NumberVoteRows(object instance, List<object> rows)
    {
        if (!VoteMenuRows.Supports(instance) || !VoteMenuRows.NumberRows(rows)) return false;
        _voteMenuNumbered.AddOrUpdate(instance, instance);
        return true;
    }

    // Pályánként egyszer: hogyan lehet számmal szavazni (a chatben röviden, a konzolba a teljes bind-sor).
    private void ShowVoteNumberHint(CCSPlayerController player)
    {
        if (!_voteNumberHintShown.Add(player.SteamID)) return;
        player.PrintToChat(Msg("cs2hun.vote_numbers_hint"));
        player.PrintToConsole(Localizer["cs2hun.vote_numbers_console"]);
        player.PrintToConsole(string.Join("; ",
            Enumerable.Range(1, VoteNumberCommands).Select(n => $"bind {n} \"slot{n};css_{n}\"")));
    }
}
