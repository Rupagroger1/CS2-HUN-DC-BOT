// Az évszakos (téli-karácsonyi) díszítés naptára (a tulajdonos kérése, 2026-11-13: egységes téli
// hangulat a szerveren és a weboldalon; 2026-11-16: ne várjunk december 1-ig). Ugyanazok a napok, mint a weboldalon
// (website/public/boot.js): november 15. és január 6. között, magyar idő szerint. A köszöntés három szakaszban: novemberben
// téli, december 1-től karácsonyi, dec. 27-től újévi. A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen
// (scripts/arena-core-test).
namespace CS2HUN;

internal static class SeasonCalendar
{
    // A párbaj-kártya fejlécének téli színe: a weboldal jégkékje (website/public/season.css, --frost-2).
    public const string Frost = "#A9D3FF";

    public static bool IsXmas(DateTime hungary) =>
        (hungary.Month == 11 && hungary.Day >= 15) || hungary.Month == 12 || (hungary.Month == 1 && hungary.Day <= 6);

    // Advent előtt (novemberben) még csak a tél köszönt be, karácsonyi jókívánság december 1-től.
    public static bool IsEarlyWinter(DateTime hungary) => hungary.Month == 11;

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
    // időszámítás október végén ér véget, a november 15. – január 6. közötti napokat nem érinti).
    public static DateTime HungaryNow(DateTime utcNow) => utcNow.AddHours(1);
}
