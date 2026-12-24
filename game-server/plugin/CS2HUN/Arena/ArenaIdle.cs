// Saját aréna: ott van-e a játékos a gépnél (a tétlenség figyeléséhez, DuelWatch.cs; a tulajdonos kérése, 2026-11-10).
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
//
// Az állapot csak a játékos saját bevitelére változik (2026-12-23, a tulajdonos: „ha ALT+TAB-bal kilépek … a szerver
// folyamatosan váltogatja az AFK és az aktív állapotomat”). Az ok: a szünetre tett játékos néző, és belső nézetben a gépe a
// saját nézési irányát minden képkockán a NÉZETT játékoséra írja át (Source SDK, C_BasePlayer::CalcInEyeCamView:
// engine->SetViewAngles( target->EyeAngles() )). A szerver ezt a szünetelő fordulásának látta, és visszatette a párbajba; ott
// 30 mp tétlenség után újra szünetre került, és így tovább. Ezért:
// - szüneten csak egy frissen lenyomott gomb (billentyű vagy egérgomb) számít, a nézési irány nem;
// - párbajban (ahol a nézési irány a játékosé) az egér mozgása és bármelyik gomb változása; a helyzete nem (lökhetik is);
// - ami végig lenyomva áll, az nem bevitel (ALT+TAB-kor egy gomb beragadhat), és a TAB sem (az ALT+TAB része).
//
// Aki játszik, nem kerülhet szünetre (2026-12-23, a tulajdonos: „véletlenszerűen AFK-ba helyezte őket, annak ellenére, hogy
// aktívan játszottak”). Az ok: a párbajt csak negyedmásodpercenként néztük, így egy rövid lenyomás (egy lövés, egy távcső:
// 60–130 ms) legtöbbször két minta közé esett, az egér pedig csak a kezdőiránytól 3°-ra számított. Aki egy szöget tartott, vagy
// 1–2 mp alatt nyert, annál semmi nem látszott, és ez a párbajokon át összeadódott. Ezért képkockánként nézzük, a gomb
// elengedése is bevitel, az egérnek az összes mozgása számít, és a szünet előtt a játékos figyelmeztetést kap.
namespace CS2HUN.Arena;

internal static class IdleInput
{
    // A CounterStrikeSharp PlayerButtons.Scoreboard bitje (TAB).
    public const ulong Scoreboard = 1UL << 33;

    // A két minta között lenyomott gombok, a TAB nélkül.
    public static ulong Pressed(ulong before, ulong now) => now & ~before & ~Scoreboard;

    // A két minta között lenyomott vagy elengedett gombok, a TAB nélkül.
    public static ulong Changed(ulong before, ulong now) => (before ^ now) & ~Scoreboard;

    // Két szög különbsége 0 és 180 fok között (a 359° és az 1° között 2°).
    public static float AngleDiff(float a, float b)
    {
        var diff = Math.Abs(a - b) % 360f;
        return diff > 180f ? 360f - diff : diff;
    }
}

// Egy játékos egy párbajban: a helyére tétel utáni első minta (at: mikor, ezredmásodperc) óta csinált-e bármit. Képkockánként
// kap mintát (DuelWatch.cs, SampleDuelInput).
internal sealed class IdleWatch(long at, float pitch, float yaw, ulong buttons)
{
    // Az egér ennyi fokot mozdult összesen (oda-vissza is): itt van. Akinek a keze nincs az egéren, annál ez pontosan 0.
    public const float MouseDegrees = 1f;
    // A 2026-12-23 előtti határ: a szünet naplójához (IdleBreak.ViewTurnedAfterMs).
    public const float TurnDegrees = 3f;
    // A helyére tétel után a játékos gépe még a régi irányt küldheti, és az újraéledéskor eleve lenyomva tartott gomb is ekkor
    // jelenik meg újra: ennyi ideig minden csak kiindulópont.
    public const long SettleMs = 400;
    // Két minta között legfeljebb ennyi számít tétlen időnek: amíg a játékost nem látjuk (vagy a szerver megakad), nem telik.
    public const long MaxStepMs = 100;

    private long _last = at;
    private float _pitch = pitch;
    private float _yaw = yaw;

    public long At { get; } = at;
    public ulong Buttons { get; private set; } = buttons;
    // Az egér összes mozgása (fok) és a látottan tétlen idő (ms), ebben a párbajban.
    public float Turned { get; private set; }
    public long IdleMs { get; private set; }

    // Az új minta: igaz, ha a játékos mozdította az egerét, vagy lenyomott vagy elengedett egy gombot.
    public bool Moved(long now, float pitch, float yaw, ulong buttons)
    {
        var changed = IdleInput.Changed(Buttons, buttons);
        var turned = MathF.Max(IdleInput.AngleDiff(_pitch, pitch), IdleInput.AngleDiff(_yaw, yaw));
        IdleMs += Math.Clamp(now - _last, 0, MaxStepMs);
        (_last, _pitch, _yaw, Buttons) = (now, pitch, yaw, buttons);
        if (now - At < SettleMs) return false;
        Turned += turned;
        return changed != 0 || Turned >= MouseDegrees;
    }
}

// Egy játékos tétlen ideje az utolsó bevitele óta, a már véget ért párbajaiból (ahol végig nem csinált semmit).
internal readonly record struct IdleTally(long Ms, int Duels)
{
    public IdleTally Add(long idleMs) => new(Ms + Math.Max(0, idleMs), Duels + 1);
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

// Mi következik a tétlenségből (DuelWatch.cs). AFK-vereség (ELO 2, 2026-12-07): ha a vesztes ilyen, a párbaj nem számít az ELO-ba.
internal static class IdleRules
{
    // Ennyivel a szünet előtt a játékos figyelmeztetést kap („Itt vagy?”): egyetlen mozdulat elég, hogy ne kerüljön szünetre.
    public const long WarnMs = 10_000;

    // idleMs: az összes tétlen idő (a korábbi párbajokból hozott és a mostani).
    public static bool Pauses(long idleMs, long limitMs) => idleMs >= limitMs;
    public static bool Warns(long idleMs, long limitMs) => idleMs >= Math.Max(limitMs / 2, limitMs - WarnMs);

    // Ennyi tétlenség után a párbajban (ha az előzőben is végig tétlen volt).
    public const long UnratedAfterMs = 1000;

    // carriedMs: az előző párbaj(ok)ból hozott tétlen idő (csak az kerül ide, aki egy párbajban végig nem mozdult; bármilyen
    // mozdulat nullázza), idleInDuelMs: ebben a párbajban mióta áll. Az első tétlen párbaj még számít: akkor még nem
    // tudható, hogy a játékos nincs ott, vagy csak vár (pl. egy szöget tart). Az előzőben is legalább ennyit kellett állnia: egy fél
    // másodperces párbajban, amelyikben semmit nem tudott csinálni, még nem volt AFK (2026-12-23).
    public static bool IsAfk(long carriedMs, long idleInDuelMs) => carriedMs >= UnratedAfterMs && idleInDuelMs >= UnratedAfterMs;
}
