// Téli-karácsonyi hangulat a szerveren (a tulajdonos kérése, 2026-11-13: egységes téli hangulat a december 1-jei nyitásra a
// szerveren és a weboldalon; igényes, nem zsúfolt, nem giccses; 2026-11-16: ne várjunk december 1-ig). Ugyanazokban a
// napokban, mint a weboldalon (nov. 15. – jan. 6., SeasonCalendar), ugyanazzal a jégkékkel:
// - a párbaj-kártya kis fejléce („1V1 PÁRBAJ”) jégkék (InstantArena, ShowDuelCard);
// - egy sor a chatben: novemberben téli („Beköszöntött a tél”), december 1-től karácsonyi, dec. 27-től „Boldog új évet”.
//   2026-12-22-ig 15 percenként mindenkinek ment; azóta játékosonként egyszer, a tippek között (Chat.cs). Belépéskor nem
//   jön külön sor (a tulajdonos kérése, 2026-11-08: belépéskor csak egy sor).
// A szervernév nem változik (a tulajdonos döntése, 2026-11-13).
using System.Text.Json.Serialization;

namespace CS2HUN;

public sealed class SeasonConfig
{
    // "auto": a naptár szerint (nov. 15. – jan. 6.); "xmas": mindig (kipróbáláshoz); "off": soha.
    [JsonPropertyName("Mode")] public string Mode { get; set; } = "auto";
}

public sealed partial class CS2HUNPlugin
{
    private bool SeasonActive => SeasonCalendar.Active(Config.Season.Mode, SeasonCalendar.HungaryNow(DateTime.UtcNow));

    // A chatbeli köszöntés (Chat.cs, OfferTip): játékosonként egyszer, a tippek első helyén.
    private static string SeasonKey()
    {
        var hungary = SeasonCalendar.HungaryNow(DateTime.UtcNow);
        return SeasonCalendar.IsNewYear(hungary) ? "season_newyear"
            : SeasonCalendar.IsEarlyWinter(hungary) ? "season_winter"
            : "season_xmas";
    }
}
