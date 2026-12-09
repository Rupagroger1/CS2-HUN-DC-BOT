// A !párbaj nyilvántartásának próbája (game-server/plugin/CS2HUN/Arena/DuelInvites.cs), kamu játékosokkal és órával.
using CS2HUN.Arena;

internal static class DuelInviteScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        const ulong anna = 1, bela = 2, cili = 3, dani = 4;
        var d = new DuelInvites();
        long t = 1_000_000;

        check("!párbaj: magát nem hívhatja ki", d.Send(anna, anna, t) == InviteResult.Self, "");
        check("!párbaj: a kérés elmegy", d.Send(anna, bela, t) == InviteResult.Sent, "");
        check("!párbaj: ugyanaz a kérés újra → már vár", d.Send(anna, bela, t + 1000) == InviteResult.AlreadySent, "");
        check("!párbaj: Bélának van kérése, Cilinek nincs", d.HasInviteFor(bela, t + 1000) && !d.HasInviteFor(cili, t + 1000), "");
        check("!párbaj: túl gyors újabb kérés másnak → várni kell", d.Send(anna, cili, t + 2000) == InviteResult.Cooldown, "");

        // Elfogadás a visszahívással (Béla kihívja Annát).
        check("!párbaj: a visszahívás az elfogadás", d.Send(bela, anna, t + 3000) == InviteResult.Accepted, "");
        check("!párbaj: elfogadva → egy pár, a kérés elfogyott",
            d.Pairs().Count == 1 && d.PartnerOf(anna) == bela && d.PartnerOf(bela) == anna && !d.HasInviteFor(bela, t + 3000), "");
        check("!párbaj: párban lévő nem kérhet újat", d.Send(anna, cili, t + 10_000) == InviteResult.SelfBusy, "");
        check("!párbaj: párban lévőt nem lehet kihívni", d.Send(cili, bela, t + 10_000) == InviteResult.TargetBusy, "");
        check("!párbaj: a párbaj elindult → a pár elfogyott", d.Consume(bela, anna) && d.Pairs().Count == 0 && d.PartnerOf(anna) == null, "");

        // Elfogadás paranccsal (!párbaj), a legutóbbi kérés.
        t += 100_000;
        d.Send(cili, dani, t);
        d.Send(anna, dani, t + 6000);
        var (accepted, from) = d.AcceptLatest(dani, t + 7000);
        check("!párbaj elfogadás: a legutóbbi kérés (Anna), a többi kérés elmarad",
            accepted == InviteResult.Accepted && from == anna && d.PartnerOf(dani) == anna && !d.HasInviteFor(dani, t + 7000), $"{accepted} {from}");
        check("!párbaj elfogadás kérés nélkül: nincs mit", d.AcceptLatest(bela, t + 7000).Result == InviteResult.NoInvite, "");

        // Kilépés: a párja értesül, a pár elmarad.
        var notify = d.Remove(anna);
        check("kilépés: Dani értesül, a pár elmarad", notify.SequenceEqual(new[] { dani }) && d.Pairs().Count == 0, string.Join(",", notify));

        // Elutasítás.
        t += 100_000;
        d.Send(bela, cili, t);
        check("!párbaj nem: a kihívó a válasz, a kérés elmarad", d.DeclineLatest(cili, t + 1000) == bela && !d.HasInviteFor(cili, t + 1000), "");
        check("!párbaj nem kérés nélkül: null", d.DeclineLatest(cili, t + 1000) == null, "");

        // Lejárat: a kérés 60 mp, az elfogadott pár 2 perc.
        t += 100_000;
        d.Send(cili, bela, t);
        var (expiredInvites, _) = d.Expire(t + DuelInvites.InviteMs + 1);
        check("lejárat: a 60 mp-nél régebbi kérés elmarad, a kihívó értesül",
            expiredInvites.SequenceEqual(new[] { (cili, bela) }) && !d.HasInviteFor(bela, t + DuelInvites.InviteMs + 1), "");
        t += 200_000;
        d.Send(cili, bela, t);
        d.AcceptLatest(bela, t + 1000);
        var (_, early) = d.Expire(t + 60_000);
        var (_, late) = d.Expire(t + 1000 + DuelInvites.AcceptedMs + 1);
        check("lejárat: az elfogadott pár 2 percig vár, utána elmarad", early.Count == 0 && late.Count == 1 && d.Pairs().Count == 0, $"{early.Count} {late.Count}");
        check("lejárat: a 60 mp-nél régebbi kérés nem fogadható el", d.Send(dani, anna, t) == InviteResult.Sent
            && d.AcceptLatest(anna, t + DuelInvites.InviteMs + 1).Result == InviteResult.NoInvite, "");
    }
}
