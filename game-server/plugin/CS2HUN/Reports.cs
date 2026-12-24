// /report (a tulajdonos kérése, 2026-12-23): csaló vagy szabályszegő jelentése az adminoknak, akik a Discordon kapják meg.
//   /report                    a játékosok listája, utána az ok
//   /report <név>              csak az ok
//   /report <név> <leírás>     az ok, a leírással együtt megy el
// Ugyanez: /jelent, /jelentes, /jelentés. A „!” alakot is elrejti a chatből, hogy a jelentett játékos ne lássa.
//
// - Az utóbbi 10 percben kilépettek is a listán vannak (RecentLeavers).
// - „Egyéb” oknál leírás nélkül a plugin megkérdezi, mi történt: a játékos következő chatsora a leírás (a többiek nem látják).
//   Ha NoteSeconds alatt nem ír, vagy kilép, leírás nélkül megy el.
// - Párbaj közben a választó a párbaj végén nyílik ki; amíg nyitva van, a játékos nem kap ellenfelet.
// - A korlátokat (várakozás két jelentés között, napi keret, ismételt és alaptalan jelentés) a bot tartja be
//   (src/services/arenaReports.js), mert ő újraindítás után is emlékszik. A plugin csak a válaszát írja ki.
// - A fent lévő adminok a játékban is kapnak egy sort (a jelentett admin nem).
// Az emlékeztető sor: OfferReportReminder (Chat.cs hívja a párbaj végén).
using System.Net.Http.Json;
using System.Text.Json;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CS2HUN.Hud;
using CS2HUN.Menu;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed record ReportDraft(IReadOnlyList<ReportTarget> Choices, ReportTarget? Target, string? Note, long At);

    // Küldésre kész jelentés; a jelentő adataival, mert mire elmegy, már kiléphetett.
    private sealed record ReportReady(ulong Reporter, string ReporterName, ReportTarget Target, string Reason, string? Note, bool Dueled);

    private const float ReportNoteSeconds = 45f;
    private const long ReportDraftMs = 5 * 60_000;
    // A régi (WASD) menü eddig tarthatja vissza a játékost a párosítástól, ha közben otthagyja.
    private const long ReportHoldMs = 30_000;
    private static readonly HashSet<string> ReportWords = new(StringComparer.OrdinalIgnoreCase) { "report", "jelent", "jelentes", "jelentés" };

    private readonly RecentLeavers _leavers = new();
    private readonly ReportReminder _reportReminder = new();
    private readonly Dictionary<ulong, ReportDraft> _reportDrafts = new();
    // „Egyéb” ok: a leírására vár (a Token a lejáráshoz: egy újabb kérdés a régit érvényteleníti).
    private readonly Dictionary<ulong, (ReportReady Report, long Token)> _reportAsks = new();
    private long _reportToken;
    // A bot szerint eddig nem küldhet újat (hogy ne a végén derüljön ki).
    private readonly Dictionary<ulong, long> _reportWaitUntil = new();
    private readonly HashSet<ulong> _reportSending = new();
    // Ugyanazt a chatsort a saját figyelő és a CounterStrikeSharp is parancsnak veszi: az egyik elég.
    private readonly Dictionary<ulong, (string Text, long At)> _reportCommandAt = new();
    // Akinek a régi menüben nyitva van a választó (mióta), és akinek a párbaja végén nyílik ki.
    private readonly Dictionary<ulong, long> _reportMenuSince = new();
    private readonly HashSet<ulong> _reportLater = new();

    private void LoadReports()
    {
        foreach (var name in new[] { "css_report", "css_jelent", "css_jelentes" })
        {
            AddCommand(name, "Csaló vagy szabályszegő jelentése az adminoknak: /report [név] [leírás]",
                (player, info) => ArenaSafely(() => OnReportCommand(player, info.ArgCount > 1 ? info.ArgString : "")));
        }
        AddCommandListener("say", OnReportSay, HookMode.Pre);
        AddCommandListener("say_team", OnReportSay, HookMode.Pre);
        RegisterEventHandler<EventPlayerConnectFull>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true, IsBot: false } player)
            {
                _leavers.Returned(player.SteamID);
                _reportReminder.Arrive(player.SteamID, NowMs);
            }
            return HookResult.Continue;
        });
        RegisterEventHandler<EventPlayerDisconnect>((@event, _) =>
        {
            if (@event.Userid is { IsValid: true, IsBot: false, IsHLTV: false } player) ArenaSafely(() => ReportPlayerLeft(player));
            return HookResult.Continue;
        });
        RegisterListener<Listeners.OnMapStart>(_ =>
        {
            _reportDrafts.Clear();
            _reportMenuSince.Clear();
            _reportLater.Clear();
        });
    }

    private void ReportPlayerLeft(CCSPlayerController player)
    {
        var id = player.SteamID;
        if (!IsHumanId(id)) return;
        _leavers.Left(id, player.PlayerName, NowMs);
        _reportDrafts.Remove(id);
        _reportMenuSince.Remove(id);
        _reportLater.Remove(id);
        _reportCommandAt.Remove(id);
        // A leírásra már nem érdemes várni.
        if (_reportAsks.Remove(id, out var ask)) SendReport(ask.Report);
    }

    // A chatből: a parancs (elrejtve), vagy a kérdezett leírás.
    private HookResult OnReportSay(CCSPlayerController? player, CommandInfo info)
    {
        if (player is not { IsValid: true, IsBot: false }) return HookResult.Continue;
        var text = info.ArgString.Trim().Trim('"').Trim();
        if (text.Length == 0) return HookResult.Continue;
        if (text[0] is '!' or '/')
        {
            var space = text.IndexOf(' ');
            if (!ReportWords.Contains(space < 0 ? text[1..] : text[1..space])) return HookResult.Continue;
            var argument = space < 0 ? "" : text[(space + 1)..];
            Server.NextFrame(() => ArenaSafely(() =>
            {
                if (player.IsValid) OnReportCommand(player, argument);
            }));
            return HookResult.Handled;
        }
        if (!_reportAsks.Remove(player.SteamID, out var ask)) return HookResult.Continue;
        ArenaSafely(() => SendReport(ask.Report with { Note = ReportRules.CleanNote(text) }));
        return HookResult.Handled;
    }

    private void OnReportCommand(CCSPlayerController? player, string argument)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        var id = player.SteamID;
        var now = NowMs;
        var query = argument.Trim();
        if (_reportCommandAt.TryGetValue(id, out var last) && last.Text == query && now - last.At < 500) return;
        _reportCommandAt[id] = (query, now);
        if (!MayReport(player, now)) return;

        var (match, targets, note) = ReportRules.Resolve(query, ReportTargets(player));
        if (targets.Count == 0)
        {
            Reply(player, "cs2hun.report_nobody");
            return;
        }
        // Ha senkire nem illik, amit írt, az a leírás, és a listából választ.
        _reportDrafts[id] = new ReportDraft(targets, match == ReportMatch.One ? targets[0] : null, note, now);
        OpenReport(player);
    }

    // Küldhet-e most jelentést; ha nem, meg is mondja neki, miért.
    private bool MayReport(CCSPlayerController player, long now)
    {
        var id = player.SteamID;
        if (!HasApi) Reply(player, "cs2hun.report_failed");
        else if (_reportWaitUntil.TryGetValue(id, out var until) && until > now) Reply(player, "cs2hun.report_wait", ReportMinutes(until - now));
        else return !_reportSending.Contains(id);
        return false;
    }

    private static int ReportMinutes(long ms) => Math.Max(1, (int)Math.Ceiling(ms / 60_000.0));

    // Akiket jelenthet: a legutóbbi ellenfele elöl, utána a többiek név szerint, a végén, akik az imént léptek ki.
    private List<ReportTarget> ReportTargets(CCSPlayerController player)
    {
        var me = player.SteamID;
        var here = HumanPlayers().Where(p => p.SteamID != me && IsHumanId(p.SteamID)).ToList();
        var last = LastOpponentOf(me);
        return here.OrderByDescending(p => p.SteamID == last).ThenBy(p => p.PlayerName, StringComparer.OrdinalIgnoreCase)
            .Select(p => new ReportTarget(p.SteamID, p.PlayerName))
            .Concat(_leavers.List(NowMs).Where(l => l.Id != me && here.All(p => p.SteamID != l.Id))).ToList();
    }

    private ulong? LastOpponentOf(ulong id) => RecentOpponents(id)?.Where(IsHumanId).Select(other => (ulong?)other).FirstOrDefault();

    private ReportDraft? DraftOf(ulong id)
    {
        if (!_reportDrafts.TryGetValue(id, out var draft)) return null;
        if (NowMs - draft.At <= ReportDraftMs) return draft;
        _reportDrafts.Remove(id);
        return null;
    }

    // A !menu Segítség oldaláról nyitva: teljes lista, leírás nélkül.
    private ReportDraft NewReportDraft(CCSPlayerController player) =>
        _reportDrafts[player.SteamID] = new ReportDraft(ReportTargets(player), null, null, NowMs);

    // --- Választás ----------------------------------------------------------------------------------------------------
    private void OpenReport(CCSPlayerController player)
    {
        if (DraftOf(player.SteamID) is not { } draft) return;
        if (TryOpenHudMenu(player, draft.Target == null ? MenuPage.Report : MenuPage.ReportReason)) return;
        // A régi menüben a W/S/E gomb választ: párbaj közben ez vereség lenne.
        if (_duelOf.TryGetValue(ArenaId(player), out var duel) && !duel.Over)
        {
            _reportLater.Add(player.SteamID);
            player.PrintToChat(Msg("cs2hun.report_later"));
            return;
        }
        OpenPlainReport(player);
    }

    private void OpenPlainReport(CCSPlayerController player)
    {
        if (!player.IsValid || DraftOf(player.SteamID) is not { } draft) return;
        StopCenter(player);
        _reportMenuSince[player.SteamID] = NowMs;
        if (draft.Target is not { } target)
        {
            var list = NewSkinMenu(HudLine("cs2hun.hud_report"));
            foreach (var choice in draft.Choices)
            {
                list.AddMenuOption(choice.Left ? $"{MenuName(choice.Name)} ({HudLine("cs2hun.hud_report_left")})" : MenuName(choice.Name),
                    (p, _) => Server.NextFrame(() => ArenaSafely(() => PickReported(p, choice.Id))));
            }
            CloseAfterSelect(list);
            list.Open(player);
            return;
        }
        var menu = NewSkinMenu(HudLine("cs2hun.hud_report_reason", MenuName(target.Name)));
        foreach (var reason in ReportRules.Reasons)
        {
            menu.AddMenuOption(HudLine($"cs2hun.report_reason_{reason}"), (p, _) => Server.NextFrame(() => ArenaSafely(() =>
            {
                if (p.IsValid) PickReason(p, reason);
            })));
        }
        CloseAfterSelect(menu);
        menu.Open(player);
    }

    // A régi menü HTML-t rajzol: a névben ne legyen jelölő.
    private static string MenuName(string name) => name.Replace("<", "‹").Replace(">", "›");

    private void PickReported(CCSPlayerController player, ulong target)
    {
        if (!player.IsValid || !ChooseReported(player.SteamID, target)) return;
        OpenPlainReport(player);
    }

    private bool ChooseReported(ulong id, ulong target)
    {
        if (DraftOf(id) is not { } draft || draft.Choices.FirstOrDefault(c => c.Id == target) is not { } chosen) return false;
        _reportDrafts[id] = draft with { Target = chosen, At = NowMs };
        return true;
    }

    // Megvan a játékos és az ok: megy a botnak, vagy előbb a leírás kell.
    private void PickReason(CCSPlayerController player, string reason)
    {
        var id = player.SteamID;
        _reportMenuSince.Remove(id);
        if (DraftOf(id) is not { Target: { } target } draft || !ReportRules.Reasons.Contains(reason)) return;
        _reportDrafts.Remove(id);
        UsedFeature(player, "report");
        var report = new ReportReady(id, player.PlayerName, target, reason, draft.Note, LastOpponentOf(id) == target.Id);
        if (reason == ReportRules.Other && draft.Note == null)
        {
            var token = ++_reportToken;
            _reportAsks[id] = (report, token);
            player.PrintToChat(Msg("cs2hun.report_ask"));
            After(ReportNoteSeconds, () =>
            {
                if (!_reportAsks.TryGetValue(id, out var ask) || ask.Token != token) return;
                _reportAsks.Remove(id);
                SendReport(ask.Report);
            });
            return;
        }
        SendReport(report);
    }

    // Akinek a régi menüben nyitva van a választó, az addig nem kap ellenfelet (a HudMenuHold hívja).
    private IEnumerable<ulong> ReportHold()
    {
        if (_reportMenuSince.Count == 0) return Enumerable.Empty<ulong>();
        var now = NowMs;
        foreach (var (id, since) in _reportMenuSince.ToList())
        {
            var open = now - since < 1_000 || (now - since < ReportHoldMs && HumanPlayers().FirstOrDefault(p => p.SteamID == id) is { } player && MenuOpen(player));
            if (!open) _reportMenuSince.Remove(id);
        }
        return _reportMenuSince.Keys.ToList();
    }

    // A párbaj végén (InstantArena): a közben kért választó most nyílik ki.
    private void OpenLaterReport(ulong id)
    {
        if (_reportLater.Remove(id) && ArenaPlayer(id) is { IsValid: true, IsBot: false } player) OpenPlainReport(player);
    }

    // --- Küldés -------------------------------------------------------------------------------------------------------
    private void SendReport(ReportReady report)
    {
        if (!_reportSending.Add(report.Reporter)) return;
        var url = $"{Config.ApiBase}/report";
        // Az azonosítóval a bot az ismételt kérést felismeri: egy elveszett válasz után sem lesz belőle két jelentés.
        var body = new Dictionary<string, object?>
        {
            ["id"] = Guid.NewGuid().ToString("N"),
            ["reporter"] = report.Reporter.ToString(),
            ["reporterName"] = report.ReporterName,
            ["target"] = report.Target.Id.ToString(),
            ["targetName"] = report.Target.Name,
            ["targetLeft"] = HumanPlayers().All(p => p.SteamID != report.Target.Id),
            ["reason"] = report.Reason,
            ["note"] = report.Note,
            ["map"] = Server.MapName,
            ["players"] = HumanPlayers().Count(),
            ["dueled"] = report.Dueled,
        };
        Task.Run(async () =>
        {
            ReportAnswer? answer = null;
            string? problem = null;
            for (var attempt = 0; attempt < 3 && answer == null; attempt++)
            {
                if (attempt > 0) await Task.Delay(TimeSpan.FromSeconds(3 * attempt));
                try
                {
                    using var response = await Http.PostAsJsonAsync(url, body);
                    if (response.IsSuccessStatusCode) answer = JsonSerializer.Deserialize<ReportAnswer>(await response.Content.ReadAsStringAsync());
                    else problem = $"HTTP {(int)response.StatusCode}";
                }
                catch (Exception error)
                {
                    // A kivétel nevét nem írja ki: a telepítő ellenőrzése hibának venné.
                    problem = error is TaskCanceledException ? "időtúllépés" : error is JsonException ? "érthetetlen válasz" : "nincs kapcsolat";
                }
            }
            Server.NextFrame(() => ArenaSafely(() => ReportAnswered(report, answer, problem)));
        });
    }

    private void ReportAnswered(ReportReady report, ReportAnswer? answer, string? problem)
    {
        _reportSending.Remove(report.Reporter);
        if (answer is { WaitSeconds: > 0, Status: "sent" or "cooldown" }) _reportWaitUntil[report.Reporter] = NowMs + answer.WaitSeconds * 1000L;
        var sent = answer?.Status == "sent";
        if (answer == null) Logger.LogWarning("CS2HUN: egy jelentés nem jutott el a botig ({Reason}).", problem);
        else Logger.LogInformation("CS2HUN: jelentés ({Reason}): {Status}.", report.Reason, answer.Status);

        var name = ChatText.Name(report.Target.Name);
        if (HumanPlayers().FirstOrDefault(p => p.SteamID == report.Reporter) is { } reporter)
        {
            reporter.PrintToChat(answer?.Status switch
            {
                "sent" => Msg("cs2hun.report_sent", name),
                "duplicate" => Msg("cs2hun.report_duplicate", name),
                "cooldown" => Msg("cs2hun.report_wait", ReportMinutes(answer.WaitSeconds * 1000L)),
                "limit" => Msg("cs2hun.report_limit"),
                "blocked" => Msg("cs2hun.report_blocked"),
                _ => Msg("cs2hun.report_failed"),
            });
        }
        if (!sent) return;
        var line = MsgFit(Text("cs2hun.report_admin", name, HudLine($"cs2hun.report_reason_{report.Reason}")),
            Text("cs2hun.report_admin_by", ChatText.Name(report.ReporterName)));
        foreach (var admin in HumanPlayers())
        {
            if (admin.SteamID == report.Target.Id || admin.SteamID == report.Reporter) continue;
            if (AdminManager.PlayerHasPermissions(admin, "@css/kick") || AdminManager.PlayerHasPermissions(admin, "@css/ban")) admin.PrintToChat(line);
        }
    }

    // --- Emlékeztető --------------------------------------------------------------------------------------------------
    // Két párbaj között egy sor arról, hogyan lehet jelenteni (ReportReminder). Aki a szerver indulása óta már használta, vagy
    // egyedül van, annak nem kell. Igaz, ha kiment (akkor most nem jön tipp).
    private bool OfferReportReminder(CCSPlayerController player)
    {
        var id = player.SteamID;
        if (!Config.ReportReminder || !HasApi || _usedFeatures.Contains((id, "report")) || HumanPlayers().Count() < 2) return false;
        if (!_reportReminder.Take(id, NowMs)) return false;
        _tips.Delay(id, NowMs);
        player.PrintToChat(Msg("cs2hun.report_reminder"));
        return true;
    }
}

public sealed class ReportAnswer
{
    // sent, duplicate, cooldown, limit, blocked
    [System.Text.Json.Serialization.JsonPropertyName("status")] public string Status { get; set; } = "";
    // Ennyi másodperc múlva küldhet legközelebb.
    [System.Text.Json.Serialization.JsonPropertyName("wait")] public int WaitSeconds { get; set; }
}
