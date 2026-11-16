// Téli-karácsonyi hangulat a szerveren (a tulajdonos kérése, 2026-11-13: egységes téli hangulat a december 1-jei nyitásra a
// szerveren és a weboldalon; igényes, nem zsúfolt, nem giccses; 2026-11-16: ne várjunk december 1-ig). Ugyanazokban a
// napokban, mint a weboldalon (nov. 15. – jan. 6., SeasonCalendar), ugyanazzal a jégkékkel:
// - a párbaj-kártya kis fejléce („1V1 PÁRBAJ”) jégkék (InstantArena, ShowDuelCard);
// - ritkán (Season.GreetingMinutes, alapból 15 percenként, csak ha van fent játékos) egy sor a chatben: novemberben téli
//   („Beköszöntött a tél”), december 1-től karácsonyi, dec. 27-től „Boldog új évet”. Belépéskor nem jön külön sor (a tulajdonos kérése, 2026-11-08: belépéskor csak egy sor).
// A szervernév nem változik (a tulajdonos döntése, 2026-11-13).
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Modules.Timers;

namespace CS2HUN;

public sealed class SeasonConfig
{
    // "auto": a naptár szerint (nov. 15. – jan. 6.); "xmas": mindig (kipróbáláshoz); "off": soha.
    [JsonPropertyName("Mode")] public string Mode { get; set; } = "auto";

    // Ennyi percenként egy ünnepi sor a chatben (0: nincs).
    [JsonPropertyName("GreetingMinutes")] public int GreetingMinutes { get; set; } = 15;
}

public sealed partial class CS2HUNPlugin
{
    private bool SeasonActive => SeasonCalendar.Active(Config.Season.Mode, SeasonCalendar.HungaryNow(DateTime.UtcNow));

    private void LoadSeason()
    {
        if (Config.Season.GreetingMinutes > 0)
        {
            AddTimer(Config.Season.GreetingMinutes * 60f, SeasonGreeting, TimerFlags.REPEAT);
        }
    }

    private void SeasonGreeting()
    {
        if (!SeasonActive || !HumanPlayers().Any()) return;
        var hungary = SeasonCalendar.HungaryNow(DateTime.UtcNow);
        var key = SeasonCalendar.IsNewYear(hungary) ? "cs2hun.season_newyear"
            : SeasonCalendar.IsEarlyWinter(hungary) ? "cs2hun.season_winter"
            : "cs2hun.season_xmas";
        Server.PrintToChatAll(Msg(key));
    }
}
