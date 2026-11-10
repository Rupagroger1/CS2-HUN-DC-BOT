// Saját aréna: a bot páratlan létszámnál (a tulajdonos, 2026-11-10, képpel: „felléptem a szerverre, de nem akar bedobni
// egyik csapatba sem” – egyedül volt fent, és nem jött bot, így nem kapott ellenfelet).
//
// Ok (a napló szerint 18:06-kor és 18:58-kor is): a bot a szerver indulása után belépett, de egy pályaváltás után, ha az
// ember közben fent maradt, nem jött vissza. A pályaváltáskor a CS2 kiteszi a botot. A plugin megjegyezte, hogy a
// bot_quota már 1, ezért nem állította be újra, és a játék magától nem hozta vissza.
//
// Most:
// - a bot_quota valódi értékét nézzük (nem a megjegyzettet), és ha más, mint kell, beállítjuk;
// - pályaváltáskor nulláról indul (bot_quota 0, utána 1, ha kell);
// - ha bot kellene, de 10 mp alatt sem lép be, újrapróbáljuk: előbb a bot_quota 0 → 1 váltással (kétszer), utána
//   bot_add_t-vel; minden próba a naplóba kerül.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
namespace CS2HUN.Arena;

internal enum BotAction
{
    None,
    SetQuota,
    Toggle,
    AddBot,
}

internal sealed class BotFiller
{
    public const long RetryMs = 10_000;

    private long _missingSince = -1;
    private long _nextTry;

    public int Attempts { get; private set; }

    public static int Wanted(int humans) => humans % 2 == 1 ? 1 : 0;

    public void Reset()
    {
        _missingSince = -1;
        _nextTry = 0;
        Attempts = 0;
    }

    // humans: a csapatokban lévő emberek; quota: a bot_quota most; bots: a szerveren lévő botok (bármelyik csapatban).
    public (BotAction Action, int Quota) Decide(int humans, int quota, int bots, long now)
    {
        var wanted = Wanted(humans);
        if (quota != wanted) return (BotAction.SetQuota, wanted);
        if (wanted == 0 || bots > 0)
        {
            Reset();
            return (BotAction.None, wanted);
        }
        if (_missingSince < 0)
        {
            _missingSince = now;
            _nextTry = now + RetryMs;
            return (BotAction.None, wanted);
        }
        if (now < _nextTry) return (BotAction.None, wanted);
        Attempts += 1;
        _nextTry = now + RetryMs * 2;
        return (Attempts <= 2 ? BotAction.Toggle : BotAction.AddBot, wanted);
    }
}
