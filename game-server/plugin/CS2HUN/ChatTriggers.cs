// Előtag nélküli chat-parancsok (a tulajdonos kérése, 2026-11-01): ahogy a nagy szervereken, elég a chatbe annyit írni,
// hogy „rtv” vagy „nominate am_blackline” – a ! vagy / nélkül is működik. A plugin a chat-üzenetet figyeli, és a játékos
// nevében lefuttatja a megfelelő parancsot (a pályaszavazó saját css_rtv / css_nominate parancsát). A chat-üzenet
// ugyanúgy megjelenik, mint eddig (a többiek is látják, hogy valaki pályaváltást kért).
//
// A parancs után csak egy pályanév jöhet (betű, szám, _ - .): így a chatből nem lehet más parancsot „becsempészni”.
using System.Text.RegularExpressions;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private static readonly Regex TriggerArgument = new(@"^[\p{L}\p{N}_.\-]{1,48}$", RegexOptions.Compiled);

    public static Dictionary<string, string> DefaultChatTriggers() => new()
    {
        ["rtv"] = "css_rtv",
        ["nominate"] = "css_nominate",
        ["nom"] = "css_nominate",
        ["timeleft"] = "css_timeleft",
    };

    private void LoadChatTriggers()
    {
        if (Config.ChatTriggers.Count == 0) return;
        AddCommandListener("say", OnSayTrigger, HookMode.Pre);
        AddCommandListener("say_team", OnSayTrigger, HookMode.Pre);
    }

    private HookResult OnSayTrigger(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true, IsBot: false } || info.ArgCount < 2) return HookResult.Continue;
        var text = info.GetArg(1).Trim();
        if (text.Length == 0 || text.Length > 64) return HookResult.Continue;
        var space = text.IndexOf(' ');
        var word = (space < 0 ? text : text[..space]).ToLowerInvariant();
        if (!Config.ChatTriggers.TryGetValue(word, out var command) || !command.StartsWith("css_")) return HookResult.Continue;
        var argument = space < 0 ? "" : text[(space + 1)..].Trim();
        // Csak egy szó jöhet utána (pályanév); minden más (szóköz, pontosvessző, idézőjel) esetén paraméter nélkül fut.
        if (argument.Length > 0 && !TriggerArgument.IsMatch(argument)) argument = "";
        var slot = player.Slot;
        // A következő képkockán: a chat-üzenet előbb megjelenik, utána jön a pályaszavazó válasza.
        Server.NextFrame(() =>
        {
            var target = Utilities.GetPlayerFromSlot(slot);
            if (target is not { IsValid: true, IsBot: false }) return;
            target.ExecuteClientCommandFromServer(argument.Length > 0 ? $"{command} {argument}" : command);
        });
        return HookResult.Continue;
    }
}
