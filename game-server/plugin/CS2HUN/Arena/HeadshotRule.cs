// Pisztolykörben az első fejlövés nem öl (2026-12-05, a tulajdonos: „A pisztoly körökben ne legyen, hogy egy fejlövésben
// meghaljanak az emberek”). A Pistol körökben (ArenaRoundConfig.HeadshotOneShot = false) az ellenfél első találata, ha
// fejlövés, legfeljebb 1 HP-ig sebez; a második találat (fej vagy test) már a szokásos. A külön Desert Eagle- és R8-kör
// marad, ahogy volt.
//
// Hogyan (PistolHeadshot.cs): a találat előtt az áldozat életereje Buffer-rel nő, így a játék a teljes sebzést levonja (a
// fejlövés-szorzóval és a sisakkal együtt, ahogy a játék számolja), de nem öl; utána az életerő a valódi érték lesz,
// legalább 1 (After). Így nem kell tudni, a játék mikor számolja a sisakot: a pisztolyok sebzése nem változik, csak a
// halálos első fejlövés marad 1 HP-n.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal static class HeadshotRule
{
    // Ennyivel több életerő a találat idejére: egy pisztolylövés ennél jóval kevesebbet sebez (R8 fejlövés sisak nélkül kb. 344).
    public const int Buffer = 1000;

    // Védi-e ez a találat az áldozatot: a kör ilyen, fejlövés, és az ellenfele ebben a párbajban még nem találta el.
    public static bool Protects(bool headshotOneShot, bool headshot, bool alreadyHurt, int health) =>
        !headshotOneShot && headshot && !alreadyHurt && health > 0;

    // A valódi sebzés a megemelt életerőből: amennyivel a találat után kevesebb lett.
    public static int Damage(int before, int healthAfterHit) => Math.Max(0, before + Buffer - healthAfterHit);

    // A találat utáni életerő: a valódi sebzés levonva, de legalább 1.
    public static int After(int before, int damage) => Math.Max(1, before - Math.Max(0, damage));

    // Enélkül meghalt volna-e (ilyenkor szól a chat a két játékosnak).
    public static bool Saved(int before, int damage) => damage >= before;
}
