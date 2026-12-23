// A párbaj kezdése a képkocka ELEJÉN (2026-12-22; docs/ujraepites.md, „A fegyverelővétel próbája”).
//
// A CounterStrikeSharp minden időzítője, NextFrame-je és OnTick-je a képkocka szimulációja UTÁN fut (Hook_GameFrame,
// utóhorog). Ha a plugin ott éleszt újra valakit és ad neki fegyvert, a test születése (IsSpawning) csak a következő
// képkockában zárul le: a fegyver egy képkockán át egy még születő test kezében van, és ezt a játékos gépe is megkaphatja. Az
// OnServerPreEntityThink-ben ugyanez a játék saját lépésén belül, egy képkockában megy végbe (feltehetően így éleszt a CS2 is egy új kör elején).
//
// A mérések: a születés a képkocka elején adott fegyvernél mindig ugyanabban a képkockában zárult le (52/52 és 30/30), a régi
// úton mindig a következőben (50/50). A dupla fegyverelővétel a régi úton 6/18 (2026-12-21) és kb. 3–5/30 (2026-12-22), így
// 0/30 (2026-12-22, a tulajdonos). Hogy a játékos gépe pontosan mitől játssza le kétszer, azt a szerverről nem látni.
//
// Ezért minden párbajnál a helyére tevés, az újraélesztés és a fegyver is innen megy, a kesztyű miatt később jövő fegyver is.
// A régi út (A mód) csak a !proba a-val, összehasonlításhoz érhető el (RoundTest.cs).
using CounterStrikeSharp.API.Core;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Ha a képkocka eleje ennyi ideig nem jön meg, a párbaj a régi módon indul: nem maradhat el.
    private const long FrameStartLimitMs = 200;
    // Ennyivel a fegyverek után nézzük meg, hogy mindkét játékos él-e, a helyére került-e, és van-e fegyvere.
    private const float StartCheckAfterSeconds = 0.25f;

    private readonly FrameStartQueue<ArenaDuel> _frameStart = new();
    // A képkocka melyik pontján járunk (a próba méréséhez).
    private string _framePhase = "képkocka után";
    // A percenkénti naplósorba (ReportArena): hány párbaj kezdését kellett javítani, és hányszor jött a fegyver a kesztyű miatt
    // később.
    private int _startsRepaired;
    private int _lateLoadouts;

    private void LoadFrameStart()
    {
        RegisterListener<Listeners.OnServerPreEntityThink>(() =>
        {
            _framePhase = "képkocka eleje";
            if (_frameStart.Count > 0) ArenaSafely(() => RunFrameStart(late: false));
            _framePhase = "játék lépése";
        });
        RegisterListener<Listeners.OnTick>(() =>
        {
            _framePhase = "képkocka után";
            if (_frameStart.Overdue(NowMs, FrameStartLimitMs)) ArenaSafely(() => RunFrameStart(late: true));
        });
    }

    private void RunFrameStart(bool late)
    {
        if (late) Logger.LogWarning("CS2HUN: aréna: a képkocka eleje nem jött meg, {Count} párbajkezdés a régi módon megy.", _frameStart.Count);
        _frameStart.Run((duel, work) =>
        {
            if (!ReadyToPlace(duel)) return;
            if (late) duel.Repaired = true;
            ArenaSafely(work);
        });
    }

    // Indulhat-e még: ha a várakozás alatt (HandRest.Seconds és egy képkocka) valamelyikük kilépett vagy nézőnek ment, a párbaj
    // elmarad, és a másik új ellenfelet kap.
    private bool ReadyToPlace(ArenaDuel duel)
    {
        if (!StillOn(duel)) return false;
        if (InTeam(ArenaPlayer(duel.A)) && InTeam(ArenaPlayer(duel.B))) return true;
        ArenaSafely(() => EndDuel(duel, winner: null, requeueDelay: 0));
        return false;
    }

    // Még ez a két játékos párbaja: közben véget érhetett, vagy egy új kör törölhette (OnArenaRoundStart), és azóta másik megy.
    private bool StillOn(ArenaDuel duel) => !duel.Over
        && _duelOf.TryGetValue(duel.A, out var a) && ReferenceEquals(a, duel)
        && _duelOf.TryGetValue(duel.B, out var b) && ReferenceEquals(b, duel);

    // Igaz: a feladat a következő képkocka elején fut le. Hamis: rögtön mehet (már ott vagyunk, vagy a régi út próbája megy).
    private bool AtFrameStart(ArenaDuel duel, Action work)
    {
        if (_frameStart.Running || !DrawTest.AtFrameStart(duel.Mode)) return false;
        _frameStart.Add(duel, work, NowMs);
        return true;
    }

    // Az induló párbaj ellenőrzése; a fegyverek a kesztyű miatt később is jöhetnek (LoadoutDelay), mindig utánuk van.
    private void CheckStartLater(ArenaDuel duel) =>
        AfterThisMap(duel.LoadoutDelay + StartCheckAfterSeconds, () => ArenaSafely(() => CheckStart(duel)));

    private void CheckStart(ArenaDuel duel)
    {
        foreach (var id in new[] { duel.A, duel.B })
        {
            if (!StillOn(duel)) return;
            if (ArenaPlayer(id) is not { } player) continue;
            string problem;
            if (!player.PawnIsAlive)
            {
                // Nem éledt újra: a párbaj döntetlenül véget ér, és a két játékos új ellenfelet kap.
                problem = "nem éledt újra";
                EndDuel(duel, winner: null, requeueDelay: 0);
            }
            else if (_placeOnSpawn.ContainsKey(id))
            {
                problem = "nem került a helyére";
                duel.Repaired = true;
                Equip(player);
            }
            else if (player.PlayerPawn.Value is { IsValid: true } pawn && !_equipToken.ContainsKey(id)
                && (pawn.WeaponServices is not { } services || !services.MyWeapons.Any(w => w.IsValid)))
            {
                problem = "nem kapott fegyvert";
                foreach (var weapon in ArenaRules.GiveOrder(duel.Loadout.Primary, duel.Loadout.Secondary, duel.Loadout.Knife)) player.GiveNamedItem(weapon);
            }
            else continue;
            _startsRepaired += 1;
            foreach (var give in duel.TestGives.Values) give.Counts = false;
            Logger.LogWarning("CS2HUN: aréna: párbajkezdés javítva: a(z) {Slot}. játékos {Problem} (mód: {Mode}).", player.Slot, problem, duel.Mode.ToString());
        }
    }
}
