// !párbaj (a tulajdonos kérése, 2026-12-09): kihívás a játékban, kredit nélkül; a párbaj a szokott szabályokkal számít az
// ELO-ba. A nyilvántartás: DuelInvites.cs.
//   !párbaj <név>   kihívás (ha ő már kihívott téged, ez az elfogadás)
//   !párbaj         a legutóbbi kérés elfogadása (ugyanez: !párbaj igen)
//   !párbaj nem     elutasítás
//   !vissza         visszavágó: kihívás a legutóbbi ellenfélnek, név nélkül
// Ékezetes parancsot a CounterStrikeSharp nem regisztrál, ezért a „!párbaj” és a „/párbaj” a chatből jön (a „/” alakot
// a többiek nem látják); mellette van ékezet nélküli css_parbaj (!parbaj), és a K4-ből megszokott !duel és !challenge.
// Az elfogadott pár a párosítóban a /kihívás párjai után következik (Matchmaker: forced); aki a párjára vár, mert az még
// párbajban van, nem kap közben más ellenfelet (hold).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CS2HUN.Arena;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private readonly DuelInvites _duelInvites = new();

    private static readonly HashSet<string> AcceptWords = new(StringComparer.OrdinalIgnoreCase) { "igen", "ok", "yes", "elfogad", "accept" };
    private static readonly HashSet<string> DeclineWords = new(StringComparer.OrdinalIgnoreCase) { "nem", "no", "elutasit", "elutasít", "decline" };

    private void LoadDuelChallenge()
    {
        foreach (var name in new[] { "css_parbaj", "css_duel", "css_challenge" })
        {
            AddCommand(name, "Párbajkérés: !párbaj <név> · elfogadás: !párbaj · elutasítás: !párbaj nem",
                (player, info) => ArenaSafely(() => OnDuelChallenge(player, info.ArgCount > 1 ? info.ArgString : "")));
        }
        foreach (var name in new[] { "css_vissza", "css_visszavago", "css_rematch" })
        {
            AddCommand(name, "Visszavágó a legutóbbi ellenfeled ellen", (player, _) => ArenaSafely(() => OnRematch(player)));
        }
        AddCommandListener("say", OnDuelChallengeSay, HookMode.Pre);
        AddCommandListener("say_team", OnDuelChallengeSay, HookMode.Pre);
    }

    // A chatből: „!párbaj …” (mindenki látja) és „/párbaj …” (csak a parancs fut).
    private HookResult OnDuelChallengeSay(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true, IsBot: false }) return HookResult.Continue;
        var text = info.ArgString.Trim().Trim('"').Trim();
        if (text.Length < 7 || (text[0] != '!' && text[0] != '/')) return HookResult.Continue;
        var space = text.IndexOf(' ');
        var word = (space < 0 ? text[1..] : text[1..space]).ToLowerInvariant();
        if (word != "párbaj") return HookResult.Continue;
        var argument = space < 0 ? "" : text[(space + 1)..];
        Server.NextFrame(() => ArenaSafely(() =>
        {
            if (player.IsValid) OnDuelChallenge(player, argument);
        }));
        return text[0] == '/' ? HookResult.Handled : HookResult.Continue;
    }

    private void OnDuelChallenge(CCSPlayerController? player, string argument)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        var me = ArenaId(player);
        var now = NowMs;
        var query = argument.Trim().Trim('"').Trim();
        if (query.Length > 48) query = query[..48];

        if (query.Length == 0 || AcceptWords.Contains(query))
        {
            if (!_duelInvites.HasInviteFor(me, now))
            {
                player.PrintToChat(Msg(query.Length == 0 ? "cs2hun.pd_usage" : "cs2hun.pd_none"));
                return;
            }
            if (!InTeam(player))
            {
                player.PrintToChat(Msg("cs2hun.pd_spectator"));
                return;
            }
            if (InDiscordChallenge(me))
            {
                player.PrintToChat(Msg("cs2hun.pd_challenge_running"));
                return;
            }
            var (result, from) = _duelInvites.AcceptLatest(me, now);
            ReportInvite(player, result, from is ulong id ? ArenaPlayer(id) : null);
            return;
        }
        if (DeclineWords.Contains(query))
        {
            if (_duelInvites.DeclineLatest(me, now) is not ulong from)
            {
                player.PrintToChat(Msg("cs2hun.pd_none"));
                return;
            }
            var sender = ArenaPlayer(from);
            player.PrintToChat(Msg("cs2hun.pd_declined_ok", NameOf(sender)));
            sender?.PrintToChat(Msg("cs2hun.pd_declined", NameOf(player)));
            return;
        }

        if (!InTeam(player))
        {
            player.PrintToChat(Msg("cs2hun.pd_spectator"));
            return;
        }
        if (InDiscordChallenge(me))
        {
            player.PrintToChat(Msg("cs2hun.pd_challenge_running"));
            return;
        }
        // A meghívott: pontos névegyezés előbb, különben a névrészlet (ha több játékosra illik, pontosabb név kell).
        var candidates = HumanPlayers().Where(p => ArenaId(p) != me).ToList();
        var exact = candidates.Where(p => string.Equals(p.PlayerName, query, StringComparison.OrdinalIgnoreCase)).ToList();
        var found = exact.Count > 0 ? exact : candidates.Where(p => p.PlayerName.Contains(query, StringComparison.OrdinalIgnoreCase)).ToList();
        if (found.Count == 0)
        {
            player.PrintToChat(Msg(player.PlayerName.Contains(query, StringComparison.OrdinalIgnoreCase) ? "cs2hun.pd_self" : "cs2hun.pd_not_found", ChatText.Name(query)));
            return;
        }
        if (found.Count > 1)
        {
            player.PrintToChat(Msg("cs2hun.pd_ambiguous", ChatText.Name(query)));
            return;
        }
        Challenge(player, found[0], now);
    }

    // !vissza (2026-12-22): visszavágó a legutóbbi emberi ellenfélnek, név nélkül. Ugyanaz a kérés, mint a !párbaj: neki is el
    // kell fogadnia, és ugyanúgy számít az ELO-ba.
    private void OnRematch(CCSPlayerController? player)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        var me = ArenaId(player);
        if (!InTeam(player))
        {
            player.PrintToChat(Msg("cs2hun.pd_spectator"));
            return;
        }
        if (InDiscordChallenge(me))
        {
            player.PrintToChat(Msg("cs2hun.pd_challenge_running"));
            return;
        }
        // A legutóbbi ember; ha közben kilépett, nem egy korábbit hívunk ki helyette.
        ulong? last = RecentOpponents(me)?.Where(IsHumanId).Select(id => (ulong?)id).FirstOrDefault();
        if (last is not ulong opponent || ArenaPlayer(opponent) is not { IsValid: true, IsBot: false } target)
        {
            player.PrintToChat(Msg(last == null ? "cs2hun.pd_rematch_none" : "cs2hun.pd_rematch_gone"));
            return;
        }
        Challenge(player, target, NowMs);
    }

    private void Challenge(CCSPlayerController player, CCSPlayerController target, long now)
    {
        UsedFeature(player, "parbaj");
        var me = ArenaId(player);
        if (!InTeam(target))
        {
            player.PrintToChat(Msg("cs2hun.pd_target_away", NameOf(target)));
            return;
        }
        if (InDiscordChallenge(ArenaId(target)))
        {
            player.PrintToChat(Msg("cs2hun.pd_target_challenge", NameOf(target)));
            return;
        }
        var sent = _duelInvites.Send(me, ArenaId(target), now);
        ReportInvite(player, sent, target);
    }

    private void ReportInvite(CCSPlayerController player, InviteResult result, CCSPlayerController? other)
    {
        var otherName = NameOf(other);
        switch (result)
        {
            case InviteResult.Sent:
                player.PrintToChat(Msg("cs2hun.pd_sent", otherName, DuelInvites.InviteMs / 1000));
                other?.PrintToChat(Msg("cs2hun.pd_received", NameOf(player)));
                break;
            case InviteResult.Accepted:
                player.PrintToChat(Msg("cs2hun.pd_accepted", otherName));
                other?.PrintToChat(Msg("cs2hun.pd_accepted", NameOf(player)));
                SchedulePairing();
                break;
            case InviteResult.AlreadySent:
                player.PrintToChat(Msg("cs2hun.pd_already", otherName));
                break;
            case InviteResult.Cooldown:
                player.PrintToChat(Msg("cs2hun.pd_cooldown"));
                break;
            case InviteResult.Self:
                player.PrintToChat(Msg("cs2hun.pd_self"));
                break;
            case InviteResult.SelfBusy:
                var partner = _duelInvites.PartnerOf(ArenaId(player)) is ulong id ? NameOf(ArenaPlayer(id)) : null;
                player.PrintToChat(Msg("cs2hun.pd_busy_self", partner ?? "?"));
                break;
            case InviteResult.TargetBusy:
                player.PrintToChat(Msg("cs2hun.pd_busy_target", otherName));
                break;
            default:
                player.PrintToChat(Msg("cs2hun.pd_none"));
                break;
        }
    }

    private bool InDiscordChallenge(ulong id) =>
        _challenges.Any(c => c.A == id.ToString() || c.B == id.ToString());

    // A párosítóhoz: az elfogadott párok, akik most mind a ketten játszanak (és nincs futó /kihívásuk), és akik a párjukra
    // várnak, mert az még párbajban van.
    private (List<(ulong A, ulong B)> Pairs, HashSet<ulong> Hold) InvitePairing()
    {
        var pairs = new List<(ulong A, ulong B)>();
        var hold = new HashSet<ulong>();
        foreach (var (a, b) in _duelInvites.Pairs())
        {
            if (!InTeam(ArenaPlayer(a)) || !InTeam(ArenaPlayer(b)) || InDiscordChallenge(a) || InDiscordChallenge(b)) continue;
            pairs.Add((a, b));
            // Párbajban, vagy a párbaja után az 1 mp-es szünetben (InPlay): addig a párja nem kap mást.
            var aBusy = InPlay(a, NowMs);
            var bBusy = InPlay(b, NowMs);
            if (_matchmaker.Contains(a) && bBusy) hold.Add(a);
            if (_matchmaker.Contains(b) && aBusy) hold.Add(b);
        }
        return (pairs, hold);
    }

    // Egy kért párbaj indult: a kérés teljesült, és a két játékos tudja, hogy ez az.
    private void AnnounceInviteDuel(ulong a, ulong b)
    {
        if (!_duelInvites.Consume(a, b)) return;
        var playerA = ArenaPlayer(a);
        var playerB = ArenaPlayer(b);
        playerA?.PrintToChat(Msg("cs2hun.pd_start", NameOf(playerB)));
        playerB?.PrintToChat(Msg("cs2hun.pd_start", NameOf(playerA)));
    }

    // Az ütemből: a lejárt kérések és az elmaradt párok.
    private void ExpireInvites(long now)
    {
        var (invites, pairs) = _duelInvites.Expire(now);
        foreach (var (from, to) in invites)
        {
            ArenaPlayer(from)?.PrintToChat(Msg("cs2hun.pd_expired", NameOf(ArenaPlayer(to))));
        }
        foreach (var (a, b) in pairs)
        {
            ArenaPlayer(a)?.PrintToChat(Msg("cs2hun.pd_pair_expired", NameOf(ArenaPlayer(b))));
            ArenaPlayer(b)?.PrintToChat(Msg("cs2hun.pd_pair_expired", NameOf(ArenaPlayer(a))));
        }
    }

    // Kilépett vagy nézőnek ment: a kérései elmaradnak.
    private void DropInvites(ulong id)
    {
        var name = NameOf(ArenaPlayer(id));
        foreach (var other in _duelInvites.Remove(id)) ArenaPlayer(other)?.PrintToChat(Msg("cs2hun.pd_cancelled", name));
    }
}
