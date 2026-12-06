// Szerverüzenet a chatbe, ékezethelyesen (2026-12-06, a tulajdonos képe: az újraindítás előtti visszaszámlálásban
// „jraindts: 8” állt „Újraindítás: 8” helyett – „a magyar helyesírásra figyelj!”). A telepítő (game-server-cybrancee.sh)
// a panel konzolján át küld parancsot, és a konzol a nem ASCII betűket (Ú, í, á …) elhagyja. Ezért a szöveg base64-ben
// (csak ASCII) jön, és a plugin írja ki: css_uzenet <base64 UTF-8 szöveg>. Csak a szerver konzolja hívhatja.
using System.Text;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Commands;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    [ConsoleCommand("css_uzenet", "Szerverüzenet a chatbe (base64 UTF-8 szöveg; a telepítő használja)")]
    [CommandHelper(minArgs: 1, usage: "<base64 UTF-8 szöveg>", whoCanExecute: CommandUsage.SERVER_ONLY)]
    public void OnServerAnnounceCommand(CCSPlayerController? caller, CommandInfo command)
    {
        var text = DecodeAnnouncement(command.GetArg(1));
        if (text == null) return;
        Server.PrintToChatAll($" {Prefix} {text}");
    }

    // A base64 szövegből a kiírandó sor (egy sor, legfeljebb 200 betű); null, ha hibás.
    internal static string? DecodeAnnouncement(string base64)
    {
        try
        {
            var text = Encoding.UTF8.GetString(Convert.FromBase64String(base64.Trim()));
            text = text.Replace('\r', ' ').Replace('\n', ' ').Trim();
            if (text.Length == 0) return null;
            return text.Length > 200 ? text[..200] : text;
        }
        catch (FormatException)
        {
            return null;
        }
    }
}
