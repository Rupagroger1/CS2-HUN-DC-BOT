// Az évszakos (téli-karácsonyi) díszítés naptára (a tulajdonos kérése, 2026-11-13: egységes téli
// hangulat a szerveren és a weboldalon). Ugyanazok a napok, mint a weboldalon (website/public/boot.js): december 1. és
// január 6. között, magyar idő szerint. A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen
// (scripts/arena-core-test).
namespace CS2HUN;

internal static class SeasonCalendar
{
    // A párbaj-kártya fejlécének téli színe: a weboldal jégkékje (website/public/season.css, --frost-2).
    public const string Frost = "#A9D3FF";

    public static bool IsXmas(DateTime hungary) => hungary.Month == 12 || (hungary.Month == 1 && hungary.Day <= 6);

    // Karácsony után (dec. 27-től) már az új évet köszönti, mint a weboldal lábléce.
    public static bool IsNewYear(DateTime hungary) => (hungary.Month == 12 && hungary.Day >= 27) || hungary.Month == 1;

    // Mode: "auto" (a naptár szerint; ez az alap), "xmas" (mindig, kipróbáláshoz), "off" (soha).
    public static bool Active(string? mode, DateTime hungary) => (mode ?? "").Trim().ToLowerInvariant() switch
    {
        "xmas" or "on" => true,
        "off" => false,
        _ => IsXmas(hungary),
    };

    // Magyar idő. A szerver UTC-ben fut, és a konténerben nem biztos, hogy van időzóna-adatbázis: télen UTC+1 (a nyári
    // időszámítás a december–januári napokat nem érinti).
    public static DateTime HungaryNow(DateTime utcNow) => utcNow.AddHours(1);
}
