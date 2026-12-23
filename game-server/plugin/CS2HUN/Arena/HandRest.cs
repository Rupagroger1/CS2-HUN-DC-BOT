// A kéz pihenője a győztesnél (2026-12-23, a tulajdonos: „a fegyvert a karakterem nagyon furcsa, hibás pozícióban tartja,
// viszont amint célzok vele, helyreáll”; SSG 08). A CounterStrikeSharp nélkül, így a próba is futtatja (scripts/arena-core-test).
//
// A játékos gépén a kéz és a fegyver mozgását egy állapotgép viszi. Tiszta lappal csak akkor indul újra, ha a kéz legalább
// 0,1 mp-ig nem látszott, és utána fegyver van benne (a kliens kódjából, 1.42.0.2: C_CS2HudModelArms); különben a futó
// állapotgép vált át egyik fegyverről a másikra. A vesztesnél a halál és az újraéledés között nincs kéz, nála mindig újraindul.
// Az élve maradt győztes régi fegyvere viszont ugyanabban a képkockában tűnt el, amelyikben az új megjött: nála soha. A képen
// (győztes, SSG 08 után SSG 08) a kéz és a fegyver az állapotgép alaphelyzetében áll, vagyis a fegyver ága nem adott mozdulatot;
// a célzás azért hozza helyre, mert a távcső alatt a kéz elrejtve van, és utána tiszta lappal indul.
//
// Ezért a győztes keze is pihen: a régi fegyverei a párosításkor elkerülnek, és a helyére tevés, az újraéledés és az új fegyver
// Seconds múlva jön, továbbra is egyetlen képkockában (FrameStart.cs), hogy a fegyver ne jöjjön elő kétszer. A körök ettől nem
// lassabbak: a párosítás ennyivel hamarabb történik (RequeueAfter), a párbaj vége és az új kör között ugyanannyi idő telik el.
namespace CS2HUN.Arena;

internal sealed class HandRest
{
    // Ennyi ideig nem látszó kéz után indul tiszta lappal a kliensen.
    public const float ClientRestartSeconds = 0.1f;

    // A határ két és félszerese: néhány késő vagy elveszett frissítés mellett is megvan.
    public const float Seconds = 0.25f;

    private readonly Dictionary<ulong, long> _emptySince = new();

    // Az utolsó összesítés óta: hány győztes keze pihent eleget, és hánynál maradt ez el; és a legrövidebb pihenő (ms).
    public int Rested { get; private set; }
    public int Missed { get; private set; }
    public long ShortestMs { get; private set; }

    // A párbaj vége után mikor kerüljenek a várakozók közé, hogy az új kör a pihenővel együtt respawnDelay múlva induljon.
    public static float RequeueAfter(float respawnDelay) => Math.Max(0.05f, respawnDelay - Seconds);

    // Az élve maradt játékos keze most ürült ki.
    public void Emptied(ulong id, long now) => _emptySince[id] = now;

    // Az élve maradt játékos most kapja az új fegyvert. armed: közben mégis volt nála fegyver (nem volt pihenő).
    public void Placed(ulong id, bool armed, long now)
    {
        var known = _emptySince.Remove(id, out var since);
        var rest = known && !armed ? now - since : 0;
        if (rest < ClientRestartSeconds * 1000) Missed += 1;
        else Rested += 1;
        ShortestMs = Rested + Missed == 1 ? rest : Math.Min(ShortestMs, rest);
    }

    // Kilépett, vagy elmaradt a párbaja.
    public void Forget(ulong id) => _emptySince.Remove(id);

    public void ClearPlayers() => _emptySince.Clear();

    public void ResetCounts()
    {
        Rested = 0;
        Missed = 0;
        ShortestMs = 0;
    }
}
