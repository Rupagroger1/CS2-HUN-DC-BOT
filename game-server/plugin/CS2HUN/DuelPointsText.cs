// ELO 4 (2026-12-15): a párbaj pontjai tizedesre pontosak (a bot hírfolyamának points / lossPoints mezője), a chat magyar
// tizedesvesszővel írja ki őket (7,6; 8; 0,4), mellé a játékos saját esélyét a párbaj előtt (a bot a győztesét küldi:
// chance, 0–1), és ha az ellenfél még kalibrálódik (új játékos: ilyenkor főleg az ő értéke mozdul, a tiéd alig).
// CounterStrikeSharp nélküli, tiszta függvények: a scripts/arena-core-test is lefuttatja (DuelPointsTextScenarios.cs).
using System.Globalization;

namespace CS2HUN;

public static class DuelPointsText
{
    // A pont tizedre kerekítve, tizedesvesszővel, a felesleges ,0 nélkül.
    public static string Format(double value)
    {
        if (double.IsNaN(value) || double.IsInfinity(value)) return "0";
        var tenths = (long)Math.Round(value * 10, MidpointRounding.AwayFromZero);
        if (tenths % 10 == 0) return (tenths / 10).ToString(CultureInfo.InvariantCulture);
        return (tenths / 10.0).ToString("0.0", CultureInfo.InvariantCulture).Replace('.', ',');
    }

    // A játékos saját esélye a párbaj előtt, egész százalékban, 1 és 99 között (a 0% és a 100% félrevezető lenne);
    // null, ha a bot nem küldte (régebbi bot).
    public static int? OwnChancePercent(double? winnerChance, bool won)
    {
        if (winnerChance is not double chance || double.IsNaN(chance) || chance < 0 || chance > 1) return null;
        var own = won ? chance : 1 - chance;
        return Math.Clamp((int)Math.Round(own * 100, MidpointRounding.AwayFromZero), 1, 99);
    }

    // A sor végi megjegyzés a már lefordított darabokból („ · esély 93% · ellenfeled még kalibrálódik”); üres, ha nincs.
    public static string Note(params string?[] parts) =>
        string.Concat(parts.Where(part => !string.IsNullOrWhiteSpace(part)).Select(part => " · " + part!.Trim()));
}
