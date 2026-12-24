// Mikor jöhet létre egy saját felület (középső panelek, TAB) a pályán. A CounterStrikeSharp-tól független
// (scripts/arena-core-test).
//
// 2026-12-24, a tulajdonos: „egyetlen játékos sem látja az új tartalmakat”. Addig a felületek a pálya első körére vártak, és
// azon a napon a játék 08:40-től egyik pályán sem indított kört (lásd Arena/MatchStart.cs): sem a panelek, sem a TAB nem jött
// létre, senkinél, és a naplóban sem volt nyoma. Ezért a kör már csak annyit számít, hogy utána újra létre kell hozni őket (a
// kör újraindítása törli a plugin entitásait); ha nincs kör, a pálya indulása után NoRoundWaitMs-mal akkor is létrejönnek.
// Egy hiba sem veszi el rögtön a pálya végéig: RetryMs múlva újra próbáljuk, és csak a MaxFailures-edik után marad a régi.
namespace CS2HUN.Hud;

internal sealed class HudGate
{
    public const int NoRoundWaitMs = 8000;
    public const int AfterRoundMs = 500;
    public const int RetryMs = 5000;
    public const int AgainMs = 1000;
    public const int MaxFailures = 3;

    private long _from = long.MaxValue;
    private int _failures;

    // Volt-e már kör ezen a pályán (csak a naplónak).
    public bool RoundSeen { get; private set; }

    // Ezen a pályán többször hibázott: a pálya végéig a régi felület megy.
    public bool Broken => _failures >= MaxFailures;

    public bool Ready(long now) => !Broken && now >= _from;

    public void MapStarted(long now)
    {
        RoundSeen = false;
        _failures = 0;
        _from = now + NoRoundWaitMs;
    }

    // A pálya vége: a következő indulásáig semmi nem jön létre.
    public void MapEnded()
    {
        RoundSeen = false;
        _failures = 0;
        _from = long.MaxValue;
    }

    public void RoundStarted(long now)
    {
        RoundSeen = true;
        _from = now + AfterRoundMs;
    }

    // A plugin a pálya közben töltődött be: a pálya már kész.
    public void Reloaded(long now) => _from = now;

    // Létrejött: ha valami azonnal eltüntetné, se próbáljuk minden ütemben újra.
    public void Created(long now) => _from = now + AgainMs;

    public void Failed(long now)
    {
        _failures += 1;
        _from = now + RetryMs;
    }
}
