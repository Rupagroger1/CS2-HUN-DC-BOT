// Saját aréna: mozdult-e a játékos (a tétlenség figyeléséhez, DuelWatch.cs; a tulajdonos kérése, 2026-11-10).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

// Egy minta: mikor (ezredmásodperc), hol állt, merre nézett (fel–le és jobbra–balra, fokban).
internal sealed record IdlePose(long At, float X, float Y, float Z, float Pitch, float Yaw)
{
    // Elmozdult (legalább units egységet) vagy elfordult (legalább degrees fokot) ehhez a mintához képest.
    public bool Moved(IdlePose now, float units, float degrees)
    {
        var dx = now.X - X;
        var dy = now.Y - Y;
        var dz = now.Z - Z;
        if (dx * dx + dy * dy + dz * dz >= units * units) return true;
        return AngleDiff(Pitch, now.Pitch) >= degrees || AngleDiff(Yaw, now.Yaw) >= degrees;
    }

    // Két szög különbsége 0 és 180 fok között (a 359° és az 1° között 2°).
    public static float AngleDiff(float a, float b)
    {
        var diff = Math.Abs(a - b) % 360f;
        return diff > 180f ? 360f - diff : diff;
    }
}

// AFK-vereség (ELO 2, 2026-12-07; DuelWatch.cs): ha a vesztes ilyen, a párbaj nem számít az ELO-ba.
internal static class IdleRules
{
    // Ennyi tétlenség után a párbajban (ha az előzőben is végig tétlen volt).
    public const long UnratedAfterMs = 1000;

    // carriedMs: az előző párbaj(ok)ból hozott tétlen idő (csak az kerül ide, aki egy párbajban végig nem mozdult; bármilyen
    // mozdulat nullázza), idleInDuelMs: ebben a párbajban mióta áll. Az első tétlen párbaj még számít: akkor még nem
    // tudható, hogy a játékos nincs ott, vagy csak vár (pl. egy szöget tart).
    public static bool IsAfk(long carriedMs, long idleInDuelMs) => carriedMs > 0 && idleInDuelMs >= UnratedAfterMs;
}
