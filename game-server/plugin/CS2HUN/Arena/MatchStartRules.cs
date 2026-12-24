// Mi a teendő a pálya első körével (MatchStart.cs). A CounterStrikeSharp-tól független (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal enum MatchStartStep
{
    // A meccs elindult: nincs teendő.
    Started,
    // Még tart a bemelegítés (a Warmup.cs lezárja, és az indítja a kört), vagy még nincs meg a játékszabály: később újra.
    Wait,
    // Nincs kör: a plugin indítja.
    Restart,
    GiveUp,
}

internal static class MatchStartRules
{
    public const int MaxAttempts = 3;

    // gameStart: a CS2 GameStartTime-ja (0: ezen a pályán még nem indult kör; null: a játékszabály még nincs meg).
    public static MatchStartStep Next(float? gameStart, bool warmup, int attempt)
    {
        if (gameStart > 0) return MatchStartStep.Started;
        if (attempt >= MaxAttempts) return MatchStartStep.GiveUp;
        return gameStart == null || warmup ? MatchStartStep.Wait : MatchStartStep.Restart;
    }

    // A „Meccs kezdetéig” visszaszámlálás letiltása (KeepMatchStarted) csak a már elindult meccsnél: a pálya első köre előtt ez
    // akadályozta meg, hogy a kör elinduljon.
    public static bool KeepStarted(float gameStart, bool warmup) => gameStart > 0 && !warmup;
}
