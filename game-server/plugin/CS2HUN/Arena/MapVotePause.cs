// Pályaszavazás alatt (2026-12-10, a tulajdonos: „ha összejön az elegendő rtv vagy lejár a 15 perc … 30 másodpercük van …
// 30 másodperc után egyből dobja is be őket a választott pályára, aki hamarább választ az pedig ne tudjon mozogni a
// pályaválasztásig”; és a döntése: a szavazás alatt az aréna áll): az !rtv-vel indult szavazás alatt is ugyanúgy áll az
// aréna, mint a pálya idejének végén (a párbajok döntetlenül, ELO nélkül véget érnek, új nem indul; CheckMapTime), és aki
// már szavazott, áll (nem mozoghat), amíg el nem dől, hol megy tovább a játék: új pálya nyert → a pályaváltásig; a
// „Maradjon ez a pálya” nyert → az aréna indul, mindenki mozoghat. A szavazás állapotát a RockTheVote-ból olvassuk
// (MapVoteState.cs); ha nem olvasható, csak a pálya idejének végén áll meg az aréna, fagyasztás nélkül (mint eddig).
// A szavazás ideje 2026-12-24 óta 15 mp (a tulajdonos kérése; game-server/configs/menu_controls.json, MapVoteSeconds).
// A pályaváltás: a RockTheVote a szavazás vége után 3 mp-cel vált (az !rtv után külön várakozás nélkül: a telepítő
// Rtv.MapChangeDelay 0-t ír), ennyi idő alatt mindenki látja a panelen és a chatben, melyik pálya nyert.
// Ha a pálya ideje lejárt, de a RockTheVote nem indít szavazást (2026-12-14: órákon át ugyanaz a pálya ment újra, „nem
// sikerült pályát választaniuk a játékosoknak”), a plugin indítja (KickMapVote), és a naplóba írja a RockTheVote állapotát.
// Ha ezután sem jön pályaváltás, a plugin vált egy másik pályára a szavazás listájából (SwitchToRotationMap): korábban csak
// lezárta a kört, amire a CS2 ugyanazt a pályát töltötte be újra.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Entities.Constants;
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
    // A mostani szünetben a plugin már megpróbálta elindítani a pálya végi szavazást (KickMapVote).
    private bool _mapVoteKicked;

    // A fagyasztás: a mozgás típusa „érvénytelen” (a CS2-SimpleAdmin fagyasztásával azonos): a játékos körülnézhet, de
    // nem mozdul; a szünet végén vissza „gyaloglásra”.
    private const MoveType_t FrozenMoveType = MoveType_t.MOVETYPE_INVALID;

    private void ResetMapVotePause()
    {
        _rtvVote = null;
        _rtvVoteLookedUp = false;
        _voteFrozen.Clear();
        _mapVoteDoneAt = 0;
        _mapVoteKicked = false;
    }

    // A pálya ideje lejárt, de a RockTheVote nem indította el a szavazást (az ő időzítője másodpercenként nézi; a szünet
    // eleje óta Arena.MapVoteStartSeconds telt el): a plugin indítja, és a naplóba írja, miért nem indult (a RockTheVote
    // állapotjelzői, bemelegítés, a meccs kezdete).
    private void KickMapVote(RtvVoteState? vote, CCSGameRules? rules, float minutes, float startedAt)
    {
        var why = $"{vote?.Describe() ?? "a RockTheVote állapota nem olvasható"}; bemelegítés: {(rules?.WarmupPeriod == true ? "igen" : "nem")}, "
            + $"GameStartTime {rules?.GameStartTime ?? 0:0.0}, most {Server.CurrentTime:0.0}, játszott idő {Server.CurrentTime - startedAt:0} mp, mp_timelimit {minutes:0.#}";
        if (vote is not { CanStart: true })
        {
            Logger.LogWarning("CS2HUN: a pálya ideje lejárt, a RockTheVote nem indított szavazást, és a plugin sem tudja elindítani ({Why}).", why);
            return;
        }
        bool started;
        try
        {
            started = vote.StartEndOfMapVote();
        }
        catch (Exception ex)
        {
            Logger.LogWarning("CS2HUN: a pálya ideje lejárt, a RockTheVote nem indított szavazást; a plugin indítása hibát dobott: {Error} ({Why}).",
                (ex.InnerException ?? ex).Message, why);
            return;
        }
        if (started)
            Logger.LogWarning("CS2HUN: a pálya ideje lejárt, de a RockTheVote nem indított szavazást: a plugin indította el ({Why}).", why);
        else
            Logger.LogWarning("CS2HUN: a pálya ideje lejárt, a RockTheVote nem indított szavazást, és a plugin indítása után sem fut ({Why}).", why);
    }

    // Utolsó lépés, ha a szavazás után sem jött pályaváltás: egy másik pálya a szavazás listájából (bot nélküli pálya nem).
    // Hamis, ha nincs hová váltani (akkor a hívó lezárja a kört, mint 2026-12-14 előtt). Ha a váltás sem sikerül, 30 mp múlva
    // a kör lezárul, hogy az aréna ne álljon.
    private bool SwitchToRotationMap(float minutes, RtvVoteState? vote)
    {
        var current = Server.MapName;
        var target = _botMaps.PickTarget(VoteMaps(), current, Random.Shared);
        if (target == null) return false;
        Logger.LogWarning("CS2HUN: a pálya ideje lejárt ({Minutes} perc), a szavazás után sem jött pályaváltás ({State}): a plugin vált: {Map} → {Target} ({Id}).",
            minutes, vote?.Describe() ?? "a RockTheVote állapota nem olvasható", current, target.Name, target.Id);
        foreach (var player in HumanPlayers()) player.PrintToChat(Msg("cs2hun.arena_map_vote_fallback", target.Name));
        Server.ExecuteCommand($"host_workshop_map {target.Id}");
        AfterThisMap(30f, () => ArenaSafely(() =>
        {
            if (Server.MapName != current) return;
            Logger.LogWarning("CS2HUN: a pályaváltás ({Target}) 30 mp alatt sem történt meg: a kör lezárva.", target.Name);
            Utilities.FindAllEntitiesByDesignerName<CCSGameRulesProxy>("cs_gamerules").FirstOrDefault()?.GameRules?
                .TerminateRound(5.0f, RoundEndReason.RoundDraw);
        }));
        return true;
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
            player.PrintToChat(Msg("cs2hun.arena_vote_frozen", ChatText.Name(vote.VoteOf(slot), 24)));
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
