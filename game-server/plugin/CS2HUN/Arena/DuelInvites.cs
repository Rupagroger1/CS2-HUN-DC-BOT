// !párbaj (a tulajdonos kérése, 2026-12-09): kihívás a játékban, kredit nélkül. A párbaj ugyanúgy számít az ELO-ba, mint
// bármelyik másik (a 85%-os és a farmolás elleni szabály itt is véd: src/services/arenaSkill.js).
//
// Ez az osztály csak a kérések és az elfogadott párok nyilvántartása (a CounterStrikeSharp nélkül, így a próba is futtatja:
// scripts/arena-core-test). A chat és a párosítás: DuelChallenge.cs.
//   - Egy játékosnak egyszerre egy kimenő kérése lehet; az újabb felülírja a régit.
//   - A kérés InviteMs-ig él. Ha a meghívott is kihívja a kihívót, az elfogadás.
//   - Az elfogadott pár a következő szabad pillanatban egymás ellen kap arénát (a párosító „forced” párja); ha AcceptedMs
//     alatt sem jön össze (pl. az egyikük nézőnek ment), elmarad.
//   - Ugyanaz a játékos egyszerre csak egy elfogadott párban lehet.
namespace CS2HUN.Arena;

internal enum InviteResult
{
    Sent,
    Accepted,
    AlreadySent,
    Cooldown,
    Self,
    SelfBusy,
    TargetBusy,
    NoInvite,
}

internal sealed class DuelInvites
{
    public const long InviteMs = 60_000;
    public const long AcceptedMs = 120_000;
    public const long CooldownMs = 5_000;

    private sealed record Invite(ulong From, ulong To, long At);

    private sealed record Accepted(ulong A, ulong B, long At);

    private readonly List<Invite> _invites = new();
    private readonly List<Accepted> _accepted = new();
    private readonly Dictionary<ulong, long> _lastSent = new();

    // Akivel az id párban van (elfogadva), vagy null.
    public ulong? PartnerOf(ulong id)
    {
        var pair = _accepted.FirstOrDefault(p => p.A == id || p.B == id);
        return pair == null ? null : pair.A == id ? pair.B : pair.A;
    }

    // Kihívás: from kihívja to-t. Ha to már kihívta from-ot, ez az elfogadás.
    public InviteResult Send(ulong from, ulong to, long now)
    {
        if (from == to) return InviteResult.Self;
        if (PartnerOf(from) != null) return InviteResult.SelfBusy;
        if (PartnerOf(to) != null) return InviteResult.TargetBusy;
        var back = _invites.FirstOrDefault(i => i.From == to && i.To == from && now - i.At <= InviteMs);
        if (back != null)
        {
            Pair(from, to, now);
            return InviteResult.Accepted;
        }
        if (_invites.Any(i => i.From == from && i.To == to && now - i.At <= InviteMs)) return InviteResult.AlreadySent;
        if (_lastSent.TryGetValue(from, out var last) && now - last < CooldownMs) return InviteResult.Cooldown;
        _invites.RemoveAll(i => i.From == from);
        _invites.Add(new Invite(from, to, now));
        _lastSent[from] = now;
        return InviteResult.Sent;
    }

    // A legutóbbi, to-nak szóló kérés elfogadása; a kihívó azonosítója (vagy null, ha nincs ilyen).
    public (InviteResult Result, ulong? From) AcceptLatest(ulong to, long now)
    {
        var invite = LatestTo(to, now);
        if (invite == null) return (InviteResult.NoInvite, null);
        if (PartnerOf(to) != null) return (InviteResult.SelfBusy, invite.From);
        if (PartnerOf(invite.From) != null) return (InviteResult.TargetBusy, invite.From);
        Pair(invite.From, to, now);
        return (InviteResult.Accepted, invite.From);
    }

    // A legutóbbi, to-nak szóló kérés elutasítása; a kihívó (vagy null).
    public ulong? DeclineLatest(ulong to, long now)
    {
        var invite = LatestTo(to, now);
        if (invite == null) return null;
        _invites.Remove(invite);
        return invite.From;
    }

    public bool HasInviteFor(ulong to, long now) => LatestTo(to, now) != null;

    // Aki legutóbb kihívta (még él a kérése), vagy null.
    public ulong? InviterOf(ulong to, long now) => LatestTo(to, now)?.From;

    // Az elfogadott párok (a párosítónak).
    public IReadOnlyList<(ulong A, ulong B)> Pairs() => _accepted.Select(p => (p.A, p.B)).ToList();

    // A pár párbaja elindult: a kérés teljesült.
    public bool Consume(ulong a, ulong b) =>
        _accepted.RemoveAll(p => (p.A == a && p.B == b) || (p.A == b && p.B == a)) > 0;

    // Lejárt kérések (a kihívónak szólunk) és elmaradt párok (mindkettőnek).
    public (List<(ulong From, ulong To)> Invites, List<(ulong A, ulong B)> Pairs) Expire(long now)
    {
        var invites = _invites.Where(i => now - i.At > InviteMs).Select(i => (i.From, i.To)).ToList();
        _invites.RemoveAll(i => now - i.At > InviteMs);
        var pairs = _accepted.Where(p => now - p.At > AcceptedMs).Select(p => (p.A, p.B)).ToList();
        _accepted.RemoveAll(p => now - p.At > AcceptedMs);
        foreach (var key in _lastSent.Where(kv => now - kv.Value > InviteMs).Select(kv => kv.Key).ToList()) _lastSent.Remove(key);
        return (invites, pairs);
    }

    // A játékos kilépett vagy nézőnek ment: a kérései és az elfogadott párja elmarad. Akinek szólni kell róla.
    public List<ulong> Remove(ulong id)
    {
        var notify = new List<ulong>();
        notify.AddRange(_invites.Where(i => i.From == id).Select(i => i.To));
        notify.AddRange(_accepted.Where(p => p.A == id || p.B == id).Select(p => p.A == id ? p.B : p.A));
        _invites.RemoveAll(i => i.From == id || i.To == id);
        _accepted.RemoveAll(p => p.A == id || p.B == id);
        return notify.Distinct().ToList();
    }

    private Invite? LatestTo(ulong to, long now) =>
        _invites.Where(i => i.To == to && now - i.At <= InviteMs).OrderByDescending(i => i.At).FirstOrDefault();

    private void Pair(ulong a, ulong b, long now)
    {
        // A két játékos minden más függő kérése elmarad (egy elfogadott párbaj egyszerre).
        _invites.RemoveAll(i => i.From == a || i.To == a || i.From == b || i.To == b);
        _accepted.Add(new Accepted(a, b, now));
    }
}
