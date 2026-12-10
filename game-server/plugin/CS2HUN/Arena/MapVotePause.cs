// Pályaszavazás alatt (2026-12-10, a tulajdonos: „ha összejön az elegendő rtv vagy lejár a 15 perc … 30 másodpercük van …
// 30 másodperc után egyből dobja is be őket a választott pályára, aki hamarább választ az pedig ne tudjon mozogni a
// pályaválasztásig”; és a döntése: a szavazás alatt az aréna áll): az !rtv-vel indult szavazás alatt is ugyanúgy áll az
// aréna, mint a pálya idejének végén (a párbajok döntetlenül, ELO nélkül véget érnek, új nem indul; CheckMapTime), és aki
// már szavazott, áll (nem mozoghat), amíg el nem dől, hol megy tovább a játék: új pálya nyert → a pályaváltásig; a
// „Maradjon ez a pálya” nyert → az aréna indul, mindenki mozoghat. A szavazás állapotát a RockTheVote-ból olvassuk
// (MapVoteState.cs); ha nem olvasható, csak a pálya idejének végén áll meg az aréna, fagyasztás nélkül (mint eddig).
// A pályaváltás: a RockTheVote a szavazás vége után 3 mp-cel vált (az !rtv után külön várakozás nélkül: a telepítő
// Rtv.MapChangeDelay 0-t ír), ennyi idő alatt mindenki látja a panelen és a chatben, melyik pálya nyert.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Memory;
using Microsoft.Extensions.Logging;
using Vector = CounterStrikeSharp.API.Modules.Utils.Vector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private RtvVoteState? _rtvVote;
    private bool _rtvVoteLookedUp;
    private bool _rtvVoteLogged;
    // Akiket a szavazás miatt megállítottunk (ArenaId); a szünet végén (ResumeAfterMapVote) újra mozoghatnak.
    private readonly HashSet<ulong> _voteFrozen = new();
    // A szavazás vége (Server.CurrentTime), ha utána pályaváltás jön (a RockTheVote kijelölte a következő pályát); 0 = nincs.
    private float _mapVoteDoneAt;

    // A fagyasztás: a mozgás típusa „érvénytelen” (a CS2-SimpleAdmin fagyasztásával azonos): a játékos körülnézhet, de
    // nem mozdul; a szünet végén vissza „gyaloglásra”.
    private const MoveType_t FrozenMoveType = MoveType_t.MOVETYPE_INVALID;

    private void ResetMapVotePause()
    {
        _rtvVote = null;
        _rtvVoteLookedUp = false;
        _voteFrozen.Clear();
        _mapVoteDoneAt = 0;
    }

    // A RockTheVote szavazásának állapota (pályánként egyszer keresi meg).
    private RtvVoteState? RtvVote()
    {
        if (_rtvVoteLookedUp) return _rtvVote;
        _rtvVoteLookedUp = true;
        try
        {
            var manager = RtvEndMapVoteManager();
            _rtvVote = manager == null ? null : RtvVoteState.Create(manager);
        }
        catch (Exception)
        {
            _rtvVote = null;
        }
        if (_rtvVote == null && !_rtvVoteLogged)
        {
            _rtvVoteLogged = true;
            Logger.LogInformation("CS2HUN: a pályaszavazás állapota a RockTheVote-ból nem olvasható: az aréna csak a pálya idejének végén áll meg, a szavazók nem állnak meg.");
        }
        return _rtvVote;
    }

    // Aki szavazott, áll (negyedmásodpercenként: az új testre is, pl. ha közben újraéledt).
    private void FreezeVoters(RtvVoteState? vote)
    {
        if (vote == null) return;
        foreach (var slot in vote.VotedSlots)
        {
            var player = Utilities.GetPlayerFromSlot(slot);
            if (player is not { IsValid: true, IsBot: false } || !InTeam(player) || !player.PawnIsAlive) continue;
            if (player.PlayerPawn.Value is not { IsValid: true } pawn) continue;
            if (pawn.MoveType != FrozenMoveType) SetMoveType(pawn, FrozenMoveType);
            if (!_voteFrozen.Add(ArenaId(player))) continue;
            pawn.Teleport(null, null, new Vector(0, 0, 0));
            player.PrintToChat(Msg("cs2hun.arena_vote_frozen", vote.VoteOf(slot) ?? "?"));
        }
    }

    private void UnfreezeVoters()
    {
        foreach (var id in _voteFrozen)
        {
            if (ArenaPlayer(id) is not { IsValid: true } player || player.PlayerPawn.Value is not { IsValid: true } pawn) continue;
            if (pawn.MoveType == FrozenMoveType) SetMoveType(pawn, MoveType_t.MOVETYPE_WALK);
        }
        _voteFrozen.Clear();
    }

    private static void SetMoveType(CCSPlayerPawn pawn, MoveType_t type)
    {
        pawn.MoveType = type;
        Schema.SetSchemaValue(pawn.Handle, "CBaseEntity", "m_nActualMoveType", (int)type);
        Utilities.SetStateChanged(pawn, "CBaseEntity", "m_MoveType");
    }
}
