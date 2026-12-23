// Saját aréna: ott van-e a játékos a gépnél (a tétlenség figyeléséhez, DuelWatch.cs; a tulajdonos kérése, 2026-11-10).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
//
// Az állapot csak a játékos saját bevitelére változik (2026-12-23, a tulajdonos: „ha ALT+TAB-bal kilépek … a szerver
// folyamatosan váltogatja az AFK és az aktív állapotomat”). Az ok: a szünetre tett játékos néző, és belső nézetben a gépe a
// saját nézési irányát minden képkockán a NÉZETT játékoséra írja át (Source SDK, C_BasePlayer::CalcInEyeCamView:
// engine->SetViewAngles( target->EyeAngles() )). A szerver ezt a szünetelő fordulásának látta, és visszatette a párbajba; ott
// 30 mp tétlenség után újra szünetre került, és így tovább. Ezért:
// - szüneten csak egy frissen lenyomott gomb (billentyű vagy egérgomb) számít, a nézési irány nem;
// - párbajban (ahol a nézési irány a játékosé) a fordulás és a frissen lenyomott gomb; a helyzete nem (lökhetik is);
// - ami végig lenyomva áll, az nem bevitel (ALT+TAB-kor egy gomb beragadhat), és a TAB sem (az ALT+TAB része).
namespace CS2HUN.Arena;

internal static class IdleInput
{
    // A CounterStrikeSharp PlayerButtons.Scoreboard bitje (TAB).
    public const ulong Scoreboard = 1UL << 33;

    // A két minta között lenyomott gombok, a TAB nélkül.
    public static ulong Pressed(ulong before, ulong now) => now & ~before & ~Scoreboard;

    // Két szög különbsége 0 és 180 fok között (a 359° és az 1° között 2°).
    public static float AngleDiff(float a, float b)
    {
        var diff = Math.Abs(a - b) % 360f;
        return diff > 180f ? 360f - diff : diff;
    }
}

// Egy játékos egy párbajban: a helyére tétel utáni első minta (at: mikor, ezredmásodperc) óta csinált-e bármit.
internal sealed class IdleWatch(long at, float pitch, float yaw, ulong buttons)
{
    // Ennyi fok már fordulás.
    public const float TurnDegrees = 3f;
    // A helyére tétel után a játékos gépe még a régi irányt küldheti: ennyi ideig a nézési irány csak kiindulópont.
    public const long SettleMs = 400;

    private float _pitch = pitch;
    private float _yaw = yaw;

    public long At { get; } = at;
    public ulong Buttons { get; private set; } = buttons;

    // Az új minta: igaz, ha a játékos fordult vagy gombot nyomott.
    public bool Moved(long now, float pitch, float yaw, ulong buttons)
    {
        var pressed = IdleInput.Pressed(Buttons, buttons);
        Buttons = buttons;
        if (pressed != 0) return true;
        if (now - At >= SettleMs) return IdleInput.AngleDiff(_pitch, pitch) >= TurnDegrees || IdleInput.AngleDiff(_yaw, yaw) >= TurnDegrees;
        _pitch = pitch;
        _yaw = yaw;
        return false;
    }
}

// Egy tétlenség miatti szünet, az első gombnyomásig. held: a szünet előtt lenyomva álló (beragadt) gombok; name: a naplóba, ha
// a játékos közben kilép.
internal sealed class IdleBreak(long since, ulong held, string name = "")
{
    // A nézővé tétel után a gép újra elküldi, ami eleve le volt nyomva: ennyi ideig az nem új gombnyomás.
    public const long GraceMs = 1500;
    // Pályaváltás után ennyi ideig várunk a játékos betöltésére; utána a szünete elfelejtődik.
    public const long MapWaitMs = 120_000;

    private long _since = since;
    private ulong _ignore = held;
    private ulong _buttons = held;
    private long? _waitingSince;
    private (float Pitch, float Yaw)? _view;

    public string Name { get; } = name;

    // A gomb (vagy a nézői parancs), amivel a játékos visszajött; null: még nincs itt.
    public string? Back { get; private set; }

    // A nézési irány ennyi ezredmásodperccel a szünet kezdete után változott gomb nélkül; null: nem változott. Csak a naplóba:
    // a régi szabály ekkor hozta volna vissza.
    public long? ViewTurnedAfterMs { get; private set; }

    // Új pálya: a játékos még tölt, a szünete megmarad. A csapatválasztás ekkor nem hozza vissza: a gépe a betöltéskor magától
    // is küldheti (2026-12-23: egy szünet elveszett a pályaváltáskor). Ha tényleg itt van, az első gombja visszahozza.
    public bool WaitingForMap => _waitingSince != null;
    public void MapChanged(long now) => _waitingSince = now;
    public bool Forgotten(long now) => _waitingSince is { } start && now - start > MapWaitMs;

    // Megérkezett az új pályára (néző): a szünet folytatódik. Hogy mi volt eleve lenyomva, nem tudjuk: a türelmi idő alatt semmi
    // nem számít. Hamis: a régi pályán már nyomott gombot, csak visszajönni nem volt ideje; nincs több szünet.
    public bool Resume(long now)
    {
        if (Back != null) return false;
        _since = now;
        _ignore = ulong.MaxValue;
        _buttons = 0;
        _waitingSince = null;
        _view = null;
        return true;
    }

    public void Sample(long now, ulong buttons, float pitch, float yaw, Func<ulong, string> describe)
    {
        if (WaitingForMap) return;
        var pressed = IdleInput.Pressed(_buttons, buttons);
        _buttons = buttons;
        if (now - _since < GraceMs) pressed &= ~_ignore;
        else if (_view is not { } view) _view = (pitch, yaw);
        else if (IdleInput.AngleDiff(view.Pitch, pitch) >= IdleWatch.TurnDegrees || IdleInput.AngleDiff(view.Yaw, yaw) >= IdleWatch.TurnDegrees)
        {
            ViewTurnedAfterMs ??= now - _since;
        }
        if (pressed != 0) Back ??= describe(pressed);
    }

    // A néző kattintását és ugrását a gépe elnyelheti, és helyette parancsot küld (Source SDK, HandleSpectatorKeyInput:
    // +attack → spec_next, +attack2 → spec_prev, +jump → spec_mode; csak gombnyomásra, magától nem): ez is a játékos bevitele.
    public void Command(long now, string command)
    {
        if (!WaitingForMap && now - _since >= GraceMs) Back ??= command;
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
