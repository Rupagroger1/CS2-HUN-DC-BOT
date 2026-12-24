// A chat küldése egy helyen (a tulajdonos kérése, 2026-12-22: a chatrendszer átvizsgálása és nagyobb frissítése). A leltár,
// az ismétlődések oka és a döntések: docs/chat-uzenetek.md; a szabályok (kamu adatokkal is próbálva): ChatRules.cs.
//
// A chat elvei:
// - egy eseményhez egy sor; ami a képernyő közepén vagy egy panelen már látszik, az a chatben nem ismétlődik;
// - mindenkinek csak az megy, ami mindenkit érdekel (ki jött, sorozat, komolyabb ranglépés, új első, pályaváltás);
// - színek: parancs és jó hír {lime}, név és pálya {gold}, rossz hír és hiba {lightred}, mellékes {silver}, az elválasztó
//   „ · ” halvány (ChatText.Style); egy sor legfeljebb ChatText.LineLimit látható betű;
// - tipp csak annak, akinek érdekes, ritkán, és ugyanaz soha kétszer (TipPicker).
using System.Globalization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using CS2HUN.Hud;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private readonly ChatRepeatGuard _chatRepeats = new();
    private readonly ChatOnce _chatOnce = new();
    private readonly ChatSettle _chatSettle = new();
    private readonly VisitLog _visits = new();
    private readonly TipPicker _tips = new();
    private readonly MapTally _mapTally = new();
    // Akik a tippeket kikapcsolták (!tippek), a szerver újraindításáig.
    private readonly HashSet<ulong> _tipsOff = new();
    // Aki ezeket már használta, annak a róluk szóló tipp nem kell („ws”, „guns”, „parbaj”, „top”).
    private readonly HashSet<(ulong Id, string Feature)> _usedFeatures = new();
    // Aki ma járt itt először (a bot szerint): az első értékelt párbaja után a sor jelzi, hogy megvan az első ELO-ja.
    private readonly HashSet<ulong> _newcomers = new();

    private void LoadChat()
    {
        AddTimer(ChatReportMinutes * 60f, ReportChat, TimerFlags.REPEAT);
        AddTimer(60f, () => _visits.Seen(HumanPlayers().Select(p => p.SteamID).ToList(), NowMs), TimerFlags.REPEAT);
        RegisterListener<Listeners.OnMapStart>(_ => _mapTally.Clear());
    }

    private const int ChatReportMinutes = 15;

    // A naplóba: hány chatsor ment ki, és hány ismétlést kellett visszatartani (0: minden eseményhez csak egy sor jött).
    private void ReportChat()
    {
        var (passed, swallowed, text) = _chatRepeats.TakeReport();
        if (passed == 0 && swallowed == 0) return;
        if (swallowed == 0)
        {
            Logger.LogInformation("CS2HUN: chat, utolsó {Minutes} perc: {Passed} sor ment ki, ismétlődő nem volt.", ChatReportMinutes, passed);
            return;
        }
        Logger.LogWarning("CS2HUN: chat, utolsó {Minutes} perc: {Passed} sor ment ki, {Swallowed} ismétlődő visszatartva; az utolsó: „{Text}”.",
            ChatReportMinutes, passed, swallowed, ChatText.Anonymous(text ?? "", HumanPlayers().Select(p => p.PlayerName)));
    }

    // Az előtag látható hossza, a szóközzel együtt (a sorhosszhoz).
    private int PrefixLength => ChatText.Visible(Prefix) + 1;

    private static string NameOf(CCSPlayerController? player) => ChatText.Name(player?.PlayerName);

    // Fő szöveg és utána, ami még kifér az egy sorba (fontossági sorrendben), az előtaggal.
    private string MsgFit(string main, params string?[] extras) =>
        $" {Prefix.Trim(' ')} {ChatText.Fit(ChatText.Style(main), PrefixLength, extras)}";

    private string Text(string key, params object[] args) => Localizer[key, args].Value.Trim(' ');

    // --- Belépés és kilépés -------------------------------------------------------------------------------------------
    // „Rupa csatlakozott · Magyarország · 868 ELO · 7. hely” – egyetlen sor (a tulajdonos, 2026-11-07); az IP-cím soha.
    // answered: a bot válaszolt-e erre a belépésre (ha nem, az ELO-ja nem ismert, és nem is nevezzük új játékosnak).
    private void AnnounceConnect(ulong steamId, bool answered)
    {
        var player = HumanPlayers().FirstOrDefault(p => p.SteamID == steamId);
        if (player == null) return;
        var visit = _visits.Arrive(steamId, NowMs);
        _tips.Arrive(steamId, NowMs);
        if (visit == VisitKind.Silent) return;
        if (visit == VisitKind.New) After(8f, () => TellAdminsAboutPenalties(steamId));
        if (!Config.AnnounceConnect) return;
        var name = NameWithRole(player);
        if (visit == VisitKind.Back)
        {
            Server.PrintToChatAll(Msg("cs2hun.join_back", name));
            return;
        }
        var countryName = Config.ShowCountry ? CountryOf(player.IpAddress) : null;
        var country = countryName == null ? null : $"{ChatColors.Silver}{countryName}{ChatColors.Default}";
        _stats.TryGetValue(steamId, out var stats);
        if (answered && stats is { First: true })
        {
            _newcomers.Add(steamId);
            var line = MsgFit(Text("cs2hun.join_first", name), country);
            foreach (var other in HumanPlayers().Where(p => p.SteamID != steamId)) other.PrintToChat(line);
            // Őt magát köszöntjük, amikor már látja a pályát; ha még a belépési választó van nála, a döntése után (EntryFlow.cs).
            After(3f, () =>
            {
                if (_entry.Of(steamId) == EntryChoice.Deciding) _welcomeAfterEntry.Add(steamId);
                else WelcomeNewcomer(steamId);
            });
            return;
        }
        Server.PrintToChatAll(MsgFit(Text("cs2hun.join", name), country,
            stats?.Elo is int elo ? Text("cs2hun.join_elo", elo) : null,
            stats?.Rank is int rank ? Text("cs2hun.rank_place", rank) : null));
    }

    // Aki először jár itt: három rövid sor – hol van, mi történik vele, és a három legfontosabb parancs.
    private void WelcomeNewcomer(ulong steamId)
    {
        if (HumanPlayers().FirstOrDefault(p => p.SteamID == steamId) is not { } player) return;
        // Az új panelen ugyanez olvashatóbban, a pálya szélén (Hud/HudGame.cs).
        if (HudFor(player))
        {
            ShowHud(player, HudIds.Hello, HudViews.Hello(HudLine, NameOf(player), MenuKeyWorks(steamId)), HelloSeconds);
            return;
        }
        player.PrintToChat(Msg("cs2hun.welcome", NameOf(player)));
        player.PrintToChat(Line("cs2hun.welcome_how"));
        player.PrintToChat(Line("cs2hun.welcome_commands"));
    }

    // Kilépés: ConfirmSeconds múlva egy halvány sor, ha közben nem váltott a pálya, és nem jött vissza (VisitLog).
    private void AnnounceLeave(ulong steamId, string playerName)
    {
        var token = _visits.Leave(steamId, NowMs);
        if (token == 0 || !Config.HideDefaultJoinLeave || !Config.AnnounceConnect) return;
        var name = ChatText.Name(playerName);
        AfterThisMap(VisitLog.ConfirmSeconds, () =>
        {
            if (_visits.LeaveConfirmed(steamId, token)) Server.PrintToChatAll(Msg("cs2hun.leave", name));
        });
    }

    // --- Adminoknak ---------------------------------------------------------------------------------------------------
    // Az admin rangja és a két fő parancs: rangonként egyszer, amíg a szerver fut (nem minden belépéskor).
    private void TellAdmin(ulong steamId, string rankKey, string label)
    {
        if (HumanPlayers().FirstOrDefault(p => p.SteamID == steamId) is not { } player) return;
        if (_chatOnce.Try($"admin:{steamId}:{rankKey}", NowMs)) player.PrintToChat(Msg("cs2hun.admin_granted", label));
    }

    private Type? _simpleAdminType;
    private bool _simpleAdminLookedUp;

    // A belépő korábbi büntetései az adminoknak: egyszer, és csak ha van mit mondani (PenaltyRecord).
    private void TellAdminsAboutPenalties(ulong steamId)
    {
        try
        {
            var player = HumanPlayers().FirstOrDefault(p => p.SteamID == steamId);
            if (player == null) return;
            var admins = HumanPlayers().Where(p => p.SteamID != steamId
                && (AdminManager.PlayerHasPermissions(p, "@css/kick") || AdminManager.PlayerHasPermissions(p, "@css/ban"))).ToList();
            if (admins.Count == 0) return;
            if (!_simpleAdminLookedUp)
            {
                _simpleAdminLookedUp = true;
                _simpleAdminType = AppDomain.CurrentDomain.GetAssemblies()
                    .Select(assembly => assembly.GetType("CS2_SimpleAdmin.CS2_SimpleAdmin", false)).FirstOrDefault(type => type != null);
            }
            if (PenaltyRecord.Read(_simpleAdminType, steamId) is not { Interesting: true } record) return;
            string? Part(string key, int count) => count > 0 ? Text(key, count) : null;
            var line = MsgFit(Text("cs2hun.penalties", NameOf(player)),
                Part("cs2hun.penalties_ban", record.Bans), Part("cs2hun.penalties_silence", record.Silences),
                Part("cs2hun.penalties_gag", record.Gags), Part("cs2hun.penalties_mute", record.Mutes),
                Part("cs2hun.penalties_warn", record.Warns),
                record.OtherNames.Count > 0 ? Text("cs2hun.penalties_accounts", string.Join(", ", record.OtherNames.Take(2))) : null);
            foreach (var admin in admins) admin.PrintToChat(line);
        }
        catch (Exception)
        {
            // Csak tájékoztató sor: hibánál elmarad.
        }
    }

    // --- Összevont visszajelzés ---------------------------------------------------------------------------------------
    // Gyors egymás utáni változások (menükattintások) után egyetlen sor: amikor seconds ideje nem jött újabb.
    private void TellSettled(CCSPlayerController player, string topic, float seconds, Func<CCSPlayerController, string?> text)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        var steamId = player.SteamID;
        var key = $"{topic}:{steamId}";
        var token = _chatSettle.Touch(key);
        After(seconds, () =>
        {
            if (!_chatSettle.Settled(key, token)) return;
            if (HumanPlayers().FirstOrDefault(p => p.SteamID == steamId) is not { } now) return;
            if (text(now) is { } line) now.PrintToChat(line);
        });
    }

    private void UsedFeature(CCSPlayerController player, string feature) => _usedFeatures.Add((player.SteamID, feature));

    // --- Tippek -------------------------------------------------------------------------------------------------------
    // A párbaj végén (InstantArena, EndDuel): ha ideje van, egy tipp annak, akinek érdekes. Az ünnepi köszöntés is ide
    // tartozik (Season.cs): az első helyen, játékosonként egyszer.
    private void OfferTip(ulong id)
    {
        if (!IsHumanId(id) || _mapVoteSince > 0 || ArenaPlayer(id) is not { IsValid: true, IsBot: false } player) return;
        // A /report emlékeztetője nem tipp: a !tippek nem kapcsolja ki (Reports.cs).
        if (OfferReportReminder(player) || !Config.Tips || _tipsOff.Contains(id)) return;
        if (_tips.Next(id, TipsFor(player), NowMs) is not { } tip) return;
        _reportReminder.Delay(id, NowMs);
        var first = _chatOnce.Try($"tips:{id}", NowMs);
        player.PrintToChat(MsgFit(Text(tip.StartsWith("season", StringComparison.Ordinal) ? $"cs2hun.{tip}" : $"cs2hun.tip_{tip}"),
            first ? Text("cs2hun.tip_off_hint") : null));
    }

    private IEnumerable<ChatTip> TipsFor(CCSPlayerController player)
    {
        var id = player.SteamID;
        bool Used(string feature) => _usedFeatures.Contains((id, feature));
        var many = ArenaPlayers().Count(p => p is { IsValid: true, IsBot: false }) >= 3;
        yield return new ChatTip(SeasonKey(), SeasonActive);
        yield return new ChatTip("skins", !Used("ws") && !_skinApplied.ContainsKey(id));
        yield return new ChatTip("guns", !Used("guns") && ArenaWeapons.ActiveRounds(ArenaRounds).All(round => AllowsRound(id, round)));
        yield return new ChatTip("rematch", many && !Used("parbaj"));
        yield return new ChatTip("elo", !Used("top") && _stats.TryGetValue(id, out var stats) && stats.Elo != null);
        yield return new ChatTip("delay", true);
        yield return new ChatTip("discord", true);
        yield return new ChatTip("rtv", Server.CurrentTime - _mapStartedAt > 300);
        yield return new ChatTip("duel", many && !Used("parbaj"));
        yield return new ChatTip("link", true);
        yield return new ChatTip("favorite", true);
        yield return new ChatTip("support", ResolveRole(player) == PlayerRole.None);
    }

    [ConsoleCommand("css_tippek", "A tippek ki- és bekapcsolása a chatben")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnTipsCommand(CCSPlayerController? player, CommandInfo command)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        var id = player.SteamID;
        var on = _tipsOff.Remove(id);
        if (!on) _tipsOff.Add(id);
        player.PrintToChat(Msg(on ? "cs2hun.tips_on" : "cs2hun.tips_off"));
    }

    // --- A pálya végi mérleg ------------------------------------------------------------------------------------------
    // A pályaszavazás elején, amikor az aréna megáll: ki-ki a saját mérlege ezen a pályán (legalább MapTally.MinDuels után).
    private void ShowMapTally(CCSPlayerController player)
    {
        if (player is not { IsValid: true, IsBot: false } || _mapTally.Take(player.SteamID) is not { } tally) return;
        if (HudFor(player))
        {
            ShowHudTally(player, tally.Wins, tally.Losses, tally.Points, tally.BestStreak);
            return;
        }
        var points = $"{(tally.Points < 0 ? "−" : "+")}{DuelPointsText.Format(Math.Abs(tally.Points))}";
        player.PrintToChat(Msg(tally.Points < 0 ? "cs2hun.map_tally_minus" : "cs2hun.map_tally",
            tally.Wins.ToString(CultureInfo.InvariantCulture), tally.Losses.ToString(CultureInfo.InvariantCulture), points));
    }
}
