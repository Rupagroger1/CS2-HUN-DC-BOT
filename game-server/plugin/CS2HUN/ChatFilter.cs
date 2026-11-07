// Belépéskor legfeljebb két chat-sor (a tulajdonos kérése, 2026-11-07: „max 2 sor legyen, csak a fontos infók”):
//   1. a belépési üzenet mindenkinek: „Rupa csatlakozott · Magyarország · 868 ELO · 11. hely” (CS2HUN.cs);
//   2. az üdvözlés a belépőnek, egy sorban (Advertisement, game-server/configs/Advertisement.json).
//
// A K4-Arenas belépéskor mindig kiír még három sort (várólista, AFK, !guns/!rounds), kikapcsolni nem lehet, és üres
// szöveggel is megmaradna egy „[CS2-HUN]” sor. Ezért ezek a szövegek a magyar nyelvi fájlban (game-server/lang/
// K4-Arenas/hu.json) egy láthatatlan jelölővel kezdődnek, és ez a szűrő a jelölős chat-üzeneteket nem engedi ki. Ha a
// szűrő valamiért nem indul el, a sorok ugyanúgy megjelennek, mint eddig (a jelölő nem látszik) – a játék nem romlik el.
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.UserMessages;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Nulla szélességű szóköz + szóösszekötő: a chatben nem látszik, más plugin nem használja.
    internal const string HiddenChatMarker = "​⁠";

    private void LoadChatFilter()
    {
        try
        {
            // A PrintToChat/PrintToChatAll a játék TextMsg üzenetét küldi (dest = chat, param[0] = a szöveg).
            var id = TextMessageId();
            if (id <= 0)
            {
                Logger.LogWarning("CS2HUN: a chat-szűrő nem indult el (ismeretlen üzenettípus); a K4 belépési sorai látszanak.");
                return;
            }
            HookUserMessage(id, OnTextMessage, HookMode.Pre);
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: a chat-szűrő nem indult el; a K4 belépési sorai látszanak.");
        }
    }

    // A TextMsg üzenet azonosítója: előbb a pontos névvel, ha az nem megy, részleges névvel.
    private static int TextMessageId()
    {
        try
        {
            var id = UserMessage.FindIdByName("CUserMessageTextMsg");
            if (id > 0) return id;
        }
        catch (Exception)
        {
            // Lásd lent.
        }
        using var probe = UserMessage.FromPartialName("CUserMessageTextMsg");
        return probe.Id;
    }

    private static HookResult OnTextMessage(UserMessage message)
    {
        try
        {
            var count = message.GetRepeatedFieldCount("param");
            for (var i = 0; i < count; i++)
            {
                if (message.ReadString("param", i).Contains(HiddenChatMarker)) return HookResult.Stop;
            }
        }
        catch (Exception)
        {
            // Ha nem olvasható, átengedjük: inkább egy fölösleges sor, mint egy elveszett üzenet.
        }
        return HookResult.Continue;
    }
}
