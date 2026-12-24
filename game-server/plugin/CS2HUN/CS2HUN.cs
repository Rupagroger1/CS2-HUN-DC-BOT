// A CS2 HUN 1v1 Aréna saját pluginja (CounterStrikeSharp 1.0.378):
// - rangkép a táblán: a bot ELO-jából (ugyanaz, mint a Discordon és a cs2hun.hu/1v1 oldalon) a CS2 versenymódjának
//   18 fokozatú rangképe (Silver I … Global Elite), vagy beállítással a Premier-féle szám;
// - belépési üzenet névvel, országgal (GeoIp.cs), ELO-val és helyezéssel – SteamID és IP nélkül; a gyári be-/kilépő és
//   csapatváltó üzenetek helyett (a K4-Arenas minden körben csapatot vált, ezek teleírnák a chatet);
// - !elo / !rank [név], !top, !dc / !discord, !web, !parancsok / !help;
// - párbaj után az ELO-változás (DuelFeed.cs), rtv/nominate ! nélkül
//   (ChatTriggers.cs); belépéskor legfeljebb két chat-sor (ChatFilter.cs);
// - az új toplista-első bejelentése (a győzelmi sorozatok: Arena/Streak.cs);
// - a weboldali skinválasztó (cs2hun.hu/skins) választásainak átvitele a WeaponPaints tábláiba (SkinSync.cs);
// - a játékszerver adminjai a Discord-rangból (AdminSync.cs).
// Az adatokat a bot olvasó végpontjáról kéri (GET <ApiBase>/players?ids=..., GET <ApiBase>/top?limit=N); ha a bot nem
// érhető el, a plugin ELO nélkül megy tovább, és ezt egyszer figyelmeztetésként naplózza.
using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.UserMessages;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed class CS2HUNConfig : BasePluginConfig
{
    // A bot olvasó végpontja: http://<a bot IP-je>:<port>/cs2-api/<ARENA_LOG_TOKEN>. Az install-addons írja be a
    // server.cfg napló-továbbításából; üresen a plugin ELO nélkül működik.
    [JsonPropertyName("ApiBase")] public string ApiBase { get; set; } = "";

    // Ilyen gyakran frissíti a szerveren lévők ELO-ját (másodperc, 10–600).
    [JsonPropertyName("RefreshSeconds")] public int RefreshSeconds { get; set; } = 30;

    [JsonPropertyName("ShowEloOnScoreboard")] public bool ShowEloOnScoreboard { get; set; } = true;

    // A táblán: „skillgroup” = a CS2 versenymódjának rangképe (18 fokozat, az ELO-ból; a tulajdonos döntése, 2026-11-01),
    // „premier” = a Premier-féle szám (maga az ELO).
    [JsonPropertyName("ScoreboardRank")] public string ScoreboardRank { get; set; } = "skillgroup";

    // A rangképek ELO-határai: az 1. fokozat (Silver I) ez alatt, a 2.–18. fokozat (Silver II … Global Elite) ettől
    // kezdve. Növekvő, 17 szám. 2026-12-03 óta 0-tól, 100 pontonként (2026-12-01 és 12-03 között 35-ösével): a kezdő 0 ELO
    // a Silver I (a szerveren lévő értéket az install-addons a game-server/configs/arena.json-ból írja felül). Ha a bot a
    // megszerzett (védett) rangot is küldi (PlayerStats.Tier), a tábla azt mutatja.
    [JsonPropertyName("SkillGroupElo")] public List<int> SkillGroupElo { get; set; } = DefaultSkillGroupElo();

    // A belépési üzenetben az ország (GeoIp.cs, MmdbReader.cs). Az adatbázis útja a plugin mappájához képest.
    // 2026-11-02-én a régi változat a MaxMind.Db könyvtárral kétszer leállította a szervert; azóta a saját olvasó
    // (MmdbReader.cs, külső könyvtár nélkül) olvassa. Bekapcsolva 2026-11-07 óta.
    [JsonPropertyName("ShowCountry")] public bool ShowCountry { get; set; } = true;
    [JsonPropertyName("GeoIpDatabase")] public string GeoIpDatabase { get; set; } = "../Advertisement/GeoLite2-Country.mmdb";

    public static List<int> DefaultSkillGroupElo() => new()
    {
        40, 80, 120, 160, 200, 270, 340, 410, 480, 570, 660, 740, 810, 870, 920, 960, 1000,
    };
    [JsonPropertyName("AnnounceConnect")] public bool AnnounceConnect { get; set; } = true;

    // Személyes tippek a párbajok között (Chat.cs): ritkán, csak akinek érdekes, ugyanaz soha kétszer; !tippek kapcsolja.
    [JsonPropertyName("Tips")] public bool Tips { get; set; } = true;
    // Az emlékeztető sor a /report parancsról (Reports.cs).
    [JsonPropertyName("ReportReminder")] public bool ReportReminder { get; set; } = true;

    // Nincs bemelegítés: a pálya indulásakor és belépéskor lezárja, ha a CS2 mégis elkezdte (Warmup.cs).
    [JsonPropertyName("SkipWarmup")] public bool SkipWarmup { get; set; } = true;

    // SZERVERHONLAP gomb a TAB-táblán: a motd.txt címe a játék InfoPanel táblájába (ServerWebsite.cs).
    [JsonPropertyName("ServerWebsite")] public bool ServerWebsite { get; set; } = true;

    // Saját aréna (azonnali új ellenfél): Arena/ArenaConfig.cs; alapból „k4” (a K4-Arenas fut).
    [JsonPropertyName("Arena")] public ArenaConfig Arena { get; set; } = new();

    // Admin és VIP kiemelése a TAB-on, a chatben és a belépési üzenetben (RoleTags.cs).
    [JsonPropertyName("RoleTags")] public bool RoleTags { get; set; } = true;

    // Rangjelvény a TAB-on a név előtt (a kitett érme helyén): tulaj, admin, VIP (RoleBadges.cs; 0 = nincs).
    [JsonPropertyName("RoleBadges")] public RoleBadgeConfig RoleBadges { get; set; } = new();

    // Foglalt hely a VIP-eknek és az adminoknak (ReservedSlots.cs): ha az sv_visiblemaxplayers kisebb a valódi
    // helyszámnál, a nyilvános helyek betelte után csak VIP vagy admin léphet be.
    [JsonPropertyName("ReservedSlots")] public bool ReservedSlots { get; set; } = true;

    // !ws / !skin: a kézben lévő fegyver skinjei (SkinMenu.cs); a teljes menü a WeaponPaints !skins parancsa.
    [JsonPropertyName("SkinMenu")] public bool SkinMenu { get; set; } = true;
    [JsonPropertyName("HideDefaultJoinLeave")] public bool HideDefaultJoinLeave { get; set; } = true;

    // A !top ennyi sort ír (1–10).
    [JsonPropertyName("TopCount")] public int TopCount { get; set; } = 5;

    // A weboldali skinválasztó végpontja (cs2hun.hu/skins); üresen a weboldali skinek nem jutnak át a szerverre.
    // Az adatbázist a WeaponPaints saját beállításából olvassa (új titok nem kell).
    [JsonPropertyName("SkinApi")] public string SkinApi { get; set; } = "https://cs2hun.hu/api/skins/loadouts";

    // Ilyen gyakran nézi meg a fent lévők weboldali választását (másodperc, 5–300).
    [JsonPropertyName("SkinSyncSeconds")] public int SkinSyncSeconds { get; set; } = 15;

    // Ilyen gyakran kéri le a bottól az adminlistát (Discord-rang + /párosítás Steam-összekötés; másodperc, 15–600).
    [JsonPropertyName("AdminSyncSeconds")] public int AdminSyncSeconds { get; set; } = 60;

    // A Discord-rangokhoz tartozó jogok és védettség (AdminSync.cs). A szerveren átírható.
    [JsonPropertyName("AdminRanks")] public Dictionary<string, AdminRankConfig> AdminRanks { get; set; } = CS2HUNPlugin.DefaultAdminRanks();

    // Párbaj után az ELO-változás a chatben mindkét játékosnak (DuelFeed.cs), és ilyen gyakran kéri le (mp, 1–30).
    [JsonPropertyName("ShowDuelElo")] public bool ShowDuelElo { get; set; } = true;
    [JsonPropertyName("DuelFeedSeconds")] public int DuelFeedSeconds { get; set; } = 2;
    // Ranglépéskor hang és animáció a győztesnek (Arena/RankUp.cs). RankUpSound: a CS2 hangeseménye (a versenymód „új rang”
    // hangja; ha a CS2 nem ismeri, az Arena.SpecialSound szól).
    [JsonPropertyName("RankUpEffect")] public bool RankUpEffect { get; set; } = true;
    [JsonPropertyName("RankUpSound")] public string RankUpSound { get; set; } = "UIPanorama.gameover_newskillgroup";
    // Győzelmi sorozat ELO nélkül (Arena/Streak.cs): 5, 10, 15 … győzelemnél és egy legalább 5-ös sorozat megszakításakor az
    // egész szerver látja, hanggal. StreakSound: a CS2 hangeseménye (ha a CS2 nem ismeri, az Arena.SpecialSound szól).
    [JsonPropertyName("StreakAnnounce")] public bool StreakAnnounce { get; set; } = true;
    [JsonPropertyName("StreakSound")] public string StreakSound { get; set; } = "UI.ArmsRace.BecomeMatchLeader";
    // A /kihívás sorozatai: ilyen gyakran kéri le a plugin a bottól (és jelenti, kik játszanak) – Arena/ChallengeSync.cs.
    [JsonPropertyName("ChallengeSyncSeconds")] public int ChallengeSyncSeconds { get; set; } = 3;

    // Előtag nélküli chat-parancsok (ChatTriggers.cs): a chatbe írt szó -> a lefuttatott parancs (csak css_ kezdetű).
    // Üresen kikapcsolva.
    [JsonPropertyName("ChatTriggers")] public Dictionary<string, string> ChatTriggers { get; set; } = CS2HUNPlugin.DefaultChatTriggers();

    // Téli-karácsonyi hangulat (nov. 15. – jan. 6., mint a weboldalon; Season.cs).
    [JsonPropertyName("Season")] public SeasonConfig Season { get; set; } = new();

    [JsonPropertyName("ConfigVersion")] public override int Version { get; set; } = 1;
}

public sealed class PlayerStats
{
    [JsonPropertyName("elo")] public int? Elo { get; set; }
    // A megszerzett (védett) rang: 0 = Silver I … 17 = Global Elite (a bot küldi; rangvédelem, 2026-12-03). Ha nincs, az
    // ELO-ból (SkillGroupElo).
    [JsonPropertyName("tier")] public int? Tier { get; set; }
    [JsonPropertyName("rank")] public int? Rank { get; set; }
    [JsonPropertyName("wins")] public int Wins { get; set; }
    [JsonPropertyName("losses")] public int Losses { get; set; }
    [JsonPropertyName("ranked")] public bool Ranked { get; set; }
    // ELO 3 (2026-12-08): a párosítás értéke, a bot rejtett tudásértéke (src/services/arenaSkill.js; a még nem játszotté
    // 500). Régebbi bot esetén nincs: akkor a látható ELO.
    [JsonPropertyName("mmr")] public int? Mmr { get; set; }
    // Most jár itt először: se párbaja, se korábbi játékideje (2026-12-22; Chat.cs). Régebbi botnál nincs: akkor nem tudjuk.
    [JsonPropertyName("first")] public bool First { get; set; }
}

public sealed class PlayersResponse
{
    [JsonPropertyName("players")] public Dictionary<string, PlayerStats>? Players { get; set; }
    [JsonPropertyName("minDuels")] public int? MinDuels { get; set; }
    // Az egymás elleni mérleg a fent lévők között (2026-12-20, Arena/HeadToHead.cs); régebbi botnál nincs.
    [JsonPropertyName("h2h")] public HeadToHeadResponse? HeadToHead { get; set; }
}

public sealed class HeadToHeadResponse
{
    // A bot naplójának legnagyobb azonosítója, ameddig számolt (az ennél újabb párbajokat a hírfolyam hozza).
    [JsonPropertyName("upTo")] public long UpTo { get; set; }
    [JsonPropertyName("pairs")] public List<HeadToHeadPair>? Pairs { get; set; }
}

public sealed class HeadToHeadPair
{
    [JsonPropertyName("w")] public string Winner { get; set; } = "";
    [JsonPropertyName("l")] public string Loser { get; set; } = "";
    [JsonPropertyName("n")] public int Count { get; set; }
}

public sealed class TopEntry
{
    [JsonPropertyName("rank")] public int Rank { get; set; }
    [JsonPropertyName("name")] public string Name { get; set; } = "?";
    [JsonPropertyName("elo")] public int Elo { get; set; }
    [JsonPropertyName("wins")] public int Wins { get; set; }
    [JsonPropertyName("losses")] public int Losses { get; set; }
}

public sealed class TopResponse
{
    [JsonPropertyName("players")] public List<TopEntry>? Players { get; set; }
}

[MinimumApiVersion(378)]
public sealed partial class CS2HUNPlugin : BasePlugin, IPluginConfig<CS2HUNConfig>
{
    public override string ModuleName => "CS2HUN";
    public override string ModuleVersion => "1.0.0";
    public override string ModuleAuthor => "CS2 HUN (cs2hun.hu)";
    public override string ModuleDescription => "ELO a táblán, !elo, !top, !dc, belépési üzenet, sorozatok, tiszta chat";

    public CS2HUNConfig Config { get; set; } = new();

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(5) };

    // A szerveren lévők adatai (SteamID64 -> a bot adata). A háttérszál írja, a fő szál olvassa.
    private readonly ConcurrentDictionary<ulong, PlayerStats> _stats = new();
    // Az egymás elleni mérleg (Arena/HeadToHead.cs): csak a fő szál írja és olvassa.
    private readonly HeadToHead _headToHead = new();
    private string? _leader;
    private int _minDuels = 10;
    private volatile bool _apiWarned;

    public void OnConfigParsed(CS2HUNConfig config)
    {
        config.RefreshSeconds = Math.Clamp(config.RefreshSeconds, 10, 600);
        config.TopCount = Math.Clamp(config.TopCount, 1, 10);
        config.ApiBase = (config.ApiBase ?? "").Trim().TrimEnd('/');
        config.SkinApi = (config.SkinApi ?? "").Trim();
        config.SkinSyncSeconds = Math.Clamp(config.SkinSyncSeconds, 5, 300);
        config.AdminSyncSeconds = Math.Clamp(config.AdminSyncSeconds, 15, 600);
        config.DuelFeedSeconds = Math.Clamp(config.DuelFeedSeconds, 1, 30);
        config.ChallengeSyncSeconds = Math.Clamp(config.ChallengeSyncSeconds, 2, 30);
        config.ScoreboardRank = (config.ScoreboardRank ?? "").Trim().ToLowerInvariant() == "premier" ? "premier" : "skillgroup";
        if (config.SkillGroupElo == null || config.SkillGroupElo.Count != 17) config.SkillGroupElo = CS2HUNConfig.DefaultSkillGroupElo();
        config.SkillGroupElo = config.SkillGroupElo.OrderBy(value => value).ToList();
        config.GeoIpDatabase = string.IsNullOrWhiteSpace(config.GeoIpDatabase) ? "../Advertisement/GeoLite2-Country.mmdb" : config.GeoIpDatabase.Trim();
        config.ChatTriggers = (config.ChatTriggers ?? new())
            .Where(pair => pair.Key.Trim().Length > 0 && pair.Value.Trim().StartsWith("css_"))
            .ToDictionary(pair => pair.Key.Trim().ToLowerInvariant(), pair => pair.Value.Trim());
        if (config.AdminRanks == null || config.AdminRanks.Count == 0) config.AdminRanks = DefaultAdminRanks();
        Config = config;
    }

    public override void Load(bool hotReload)
    {
        // Elsőként: a késleltetett feladatok ütemezője és a teljesítménynapló (PerfMonitor.cs).
        LoadScheduler();
        AddTimer(Config.RefreshSeconds, () => Refresh(), TimerFlags.REPEAT);
        // Játékost/entitást csak a pálya betöltése után kérdezünk le (lásd MapReady).
        MapReady = hotReload;
        // A győzelmi sorozat pályaváltáskor megmarad (2026-11-10, átnézés: a 15 perces pályán a sorozat nem érhetett nagyot);
        // csak a vereség és a kilépés nullázza.
        RegisterListener<Listeners.OnMapStart>(_ => MapReady = true);
        if (hotReload)
        {
            Server.NextFrame(() => Refresh());
        }
        Logger.LogInformation("CS2HUN: ELO-forrás {State}.", HasApi ? "beállítva" : "nincs (ELO nélkül megy)");
        LoadSkinSync();
        LoadAdminSync();
        LoadDuelFeed();
        LoadChatTriggers();
        LoadRankReveal();
        LoadChatFilter();
        LoadChat();
        LoadReports();
        LoadWarmupSkip();
        LoadServerWebsite();
        LoadInstantArena();
        // Az új középső panelek (Hud/HudPanels.cs).
        LoadHud(hotReload);
        LoadTab(hotReload);
        LoadBotTakeoverGuard();
        LoadChallengeSync();
        LoadRoleTags();
        LoadSkinMenu();
        LoadMenuGuard();
        LoadVoteNumbers();
        LoadLoadTest();
        LoadReservedSlots();
        LoadMapRotation();
        // Utoljára: a !guns-beállítások és a skin-szinkron állapota már betöltve (PlayerErasure.cs).
        LoadPlayerErasure();
    }

    public override void Unload(bool hotReload)
    {
        UnloadGeoIp();
        SaveWeaponPrefsIfPending();
        // A WeaponPaints születéskori kezelőjét visszaadja (SpawnLook.cs), hogy a CS2HUN nélkül is a régi módon működjön.
        GiveBackSpawnLook();
        UnloadHud();
        UnloadTab();
    }

    private bool HasApi => Config.ApiBase.Length > 0;

    // Óvatosságból játékost/entitást csak a pálya betöltése után kérdezünk le (a hot reload futó pályán történik): a
    // CounterStrikeSharp 1.0.378-ban a pálya előtti sikertelen entitás-lekérdezés „beragad” (a 1.0.379 javítja: „do not
    // persist failed entity list lookup”). A 2026-11-01/02-i összeomlásokat nem ez okozta, hanem az országadatbázis
    // megnyitása a MaxMind.Db könyvtárral (lásd MmdbReader.cs).
    private static volatile bool MapReady;

    private static IEnumerable<CCSPlayerController> HumanPlayers() =>
        !MapReady
            ? Enumerable.Empty<CCSPlayerController>()
            : Utilities.GetPlayers().Where(p => p is { IsValid: true, IsBot: false, IsHLTV: false }
                && p.Connected == PlayerConnectedState.Connected);

    private string Prefix => Localizer["cs2hun.prefix"];

    // Egy chat-sor az előtaggal (a színkódok csak akkor működnek, ha a sor szóközzel kezdődik), egységes elválasztóval.
    private string Msg(string key, params object[] args) => $" {Prefix.Trim(' ')} {ChatText.Style(Localizer[key, args].Value)}";

    // Egy chat-sor előtag nélkül (pl. a !top sorai).
    private string Line(string key, params object[] args) => $" {ChatText.Style(Localizer[key, args].Value)}";

    // --- Adatok a bottól ------------------------------------------------------------------------------------------------
    // A fő szálon gyűjti az azonosítókat, a hálózati kérés a háttérben megy, az eredményt a fő szál alkalmazza.
    private void Refresh(ulong? announceFor = null)
    {
        if (!HasApi)
        {
            if (announceFor is { } id) AnnounceConnect(id, answered: false);
            return;
        }
        var ids = HumanPlayers().Select(p => p.SteamID).Where(id => id != 0).Distinct().ToList();
        if (ids.Count == 0) return;
        var playersUrl = $"{Config.ApiBase}/players?ids={string.Join(',', ids)}";
        var topUrl = $"{Config.ApiBase}/top?limit=1";
        var requestedAt = Environment.TickCount64;
        Task.Run(async () =>
        {
            PlayersResponse? players = null;
            string? leader = null;
            try
            {
                players = JsonSerializer.Deserialize<PlayersResponse>(await Http.GetStringAsync(playersUrl));
                leader = JsonSerializer.Deserialize<TopResponse>(await Http.GetStringAsync(topUrl))?.Players?.FirstOrDefault()?.Name;
                if (_apiWarned)
                {
                    _apiWarned = false;
                    Logger.LogInformation("CS2HUN: a bot ELO-végpontja újra elérhető.");
                }
            }
            catch (Exception error)
            {
                if (!_apiWarned)
                {
                    _apiWarned = true;
                    // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné, pedig ez
                    // csak azt jelenti, hogy a bot épp nem válaszol (pl. újraindul).
                    var reason = error switch
                    {
                        TaskCanceledException => "időtúllépés",
                        JsonException => "érthetetlen válasz",
                        _ => "nincs kapcsolat",
                    };
                    Logger.LogWarning("CS2HUN: a bot ELO-végpontja nem válaszol ({Reason}); ELO nélkül megy tovább.", reason);
                }
            }
            Server.NextFrame(() => Apply(players, leader, announceFor, requestedAt));
        });
    }

    private void Apply(PlayersResponse? response, string? leader, ulong? announceFor, long requestedAt)
    {
        if (response?.Players != null)
        {
            // Csak aki még fent van: aki a kérés közben kilépett, annak az adata már törlődött (OnPlayerDisconnect).
            var online = HumanPlayers().Select(p => p.SteamID).ToHashSet();
            foreach (var (id, stats) in response.Players)
            {
                if (stats != null && ulong.TryParse(id, out var steamId) && online.Contains(steamId)) _stats[steamId] = stats;
            }
        }
        if (response?.HeadToHead is { } h2h)
        {
            var pairs = (h2h.Pairs ?? new())
                .Where(pair => ulong.TryParse(pair.Winner, out _) && ulong.TryParse(pair.Loser, out _))
                .Select(pair => (ulong.Parse(pair.Winner), ulong.Parse(pair.Loser), pair.Count));
            _headToHead.SetBase(h2h.UpTo, pairs, requestedAt);
        }
        if (response?.MinDuels is int minDuels && minDuels > 0) _minDuels = minDuels;
        foreach (var player in HumanPlayers()) ApplyScoreboard(player);
        if (announceFor is { } who) AnnounceConnect(who, answered: response?.Players?.ContainsKey(who.ToString()) == true);
        if (!string.IsNullOrWhiteSpace(leader))
        {
            // Ha ketten egymást váltják az élen, ugyanaz a név óránként legfeljebb egyszer.
            if (_leader != null && leader != _leader && _chatOnce.Try($"leader:{leader}", NowMs, 3_600_000))
            {
                Server.PrintToChatAll(Msg("cs2hun.new_leader", ChatText.Name(leader)));
            }
            _leader = leader;
        }
    }

    // A táblán a név mellett a rangkép (a CS2 versenymódjának 18 fokozata az ELO-ból), vagy a Premier-féle szám. A CS2
    // csak 10 győzelemtől rajzolja ki, és csak ha a szerver TAB-nál „felfedi” (LoadRankReveal). A győzelmek száma ezért
    // mindig 10: a valódi győzelem–vereség sehol nem jelenik meg (a tulajdonos döntése, 2026-11-01).
    //
    // A CS2 maga is írja ezeket a mezőket (pl. csapatváltáskor; a K4-Arenas minden körben csapatot vált): 2026-11-07-én a
    // csak frissítéskor és körkezdéskor beírt rang nem látszott. Ezért a képkocka-figyelő folyamatosan ellenőrzi, és csak
    // ha eltér, írja vissza (ahogy a működő rang-pluginok, pl. a partiusfabaa/cs2-ranks FakeRank modulja).
    private const int ScoreboardWins = ScoreboardRanks.Wins;

    private void ApplyScoreboard(CCSPlayerController player)
    {
        if (!Config.ShowEloOnScoreboard || !player.IsValid) return;
        // A bot és a még ELO nélküli játékos: nincs rangkép (ne maradjon ott a hely előző gazdájáé; RankRevealGate.cs).
        if (player.IsBot || !_stats.TryGetValue(player.SteamID, out var stats) || stats.Elo is not int elo)
        {
            ClearScoreboardRank(player);
            return;
        }
        var premier = Config.ScoreboardRank == "premier";
        sbyte type = premier ? (sbyte)11 : (sbyte)12;
        var value = premier ? elo : ScoreboardRanks.For(false, stats.Tier is int tier and >= 0 and <= 17 ? tier : SkillGroupOf(elo) - 1).Ranking;
        NoteRankOverwrite(player, type, value);
        if (player.CompetitiveRankType != type)
        {
            player.CompetitiveRankType = type;
            Utilities.SetStateChanged(player, "CCSPlayerController", "m_iCompetitiveRankType");
        }
        if (player.CompetitiveRanking != value)
        {
            player.CompetitiveRanking = value;
            Utilities.SetStateChanged(player, "CCSPlayerController", "m_iCompetitiveRanking");
        }
        if (player.CompetitiveWins != ScoreboardWins)
        {
            player.CompetitiveWins = ScoreboardWins;
            Utilities.SetStateChanged(player, "CCSPlayerController", "m_iCompetitiveWins");
        }
    }

    // A név előtti XP-ikon (a CS2 „XP-csíkja”, a heti XP-korláton túl szerzett pont jele) ki a tábláról: a nevek így egy
    // vonalban kezdődnek (2026-12-09, a tulajdonos képe: „ne lógjon ki a sorból senki se a tab-on”). Csak ha nem 0,
    // akkor ír (a CS2 vissza-visszaírhatja; a figyelő minden képkocka után ellenőrzi).
    private static void ClearXpTrail(CCSPlayerController player)
    {
        if (player.InventoryServices is not { } inventory || inventory.PersonaDataXpTrailLevel == 0) return;
        inventory.PersonaDataXpTrailLevel = 0;
        Utilities.SetStateChanged(player, "CCSPlayerController", "m_pInventoryServices");
    }

    private static void ClearScoreboardRank(CCSPlayerController player)
    {
        if (player.CompetitiveRanking != 0)
        {
            player.CompetitiveRanking = 0;
            Utilities.SetStateChanged(player, "CCSPlayerController", "m_iCompetitiveRanking");
        }
        if (player.CompetitiveWins != 0)
        {
            player.CompetitiveWins = 0;
            Utilities.SetStateChanged(player, "CCSPlayerController", "m_iCompetitiveWins");
        }
    }

    // Mérés (2026-11-07: a tulajdonos szerint 4 játékosnál villognak a rangképek, 2-nél nem). A CS2 táblája csak akkor
    // rajzolja újra a rangképet, ha a rangérték változik (scoreboard.js, „skillgroup”), a villogás tehát azt jelenti, hogy
    // valami más is átírja a mezőket, és mi visszaírjuk. Itt feljegyezzük, ha a legutóbb általunk beírt értéket más írta
    // át: ki, hányszor, mire; 5 percenként egy összesítő sor a naplóba (a console művelet a CS2HUN sorait mutatja).
    //
    // Ellenőrzés (2026-11-08, a visszaírás az OnServerPostEntityThink-be került): a képkocka végén (OnTick) megnézzük,
    // megvan-e még, amit visszaírtunk. Ha nincs, a játék a visszaírásunk UTÁN is átírta, vagyis a 0 kimehetett a
    // kliensekhez (villoghat); ezt a sor második fele számolja („a küldés után is átírva”). Ha ez 0, a javítás működik.
    private const int RankReportMinutes = 5;
    private readonly Dictionary<ulong, (sbyte Type, int Ranking, int Wins)> _rankWritten = new();
    private readonly Dictionary<ulong, (string Name, int Count, string Last)> _rankOverwrites = new();
    private readonly Dictionary<ulong, (string Name, int Count)> _rankLeaks = new();
    private DateTime _rankReportAt = DateTime.UtcNow.AddMinutes(RankReportMinutes);

    private void NoteRankOverwrite(CCSPlayerController player, sbyte type, int value)
    {
        var id = player.SteamID;
        var current = (player.CompetitiveRankType, player.CompetitiveRanking, player.CompetitiveWins);
        if (_rankWritten.TryGetValue(id, out var written) && current != written)
        {
            var count = _rankOverwrites.TryGetValue(id, out var seen) ? seen.Count : 0;
            _rankOverwrites[id] = (player.PlayerName, count + 1, $"{current.Item1}/{current.Item2}/{current.Item3}");
        }
        _rankWritten[id] = (type, value, ScoreboardWins);
        if (DateTime.UtcNow < _rankReportAt) return;
        _rankReportAt = DateTime.UtcNow.AddMinutes(RankReportMinutes);
        if (_rankOverwrites.Count == 0 && _rankLeaks.Count == 0) return;
        var summary = string.Join(", ", _rankOverwrites.Values.Select(o => $"{o.Name}: {o.Count}× (utoljára típus/rang/győzelem {o.Last})"));
        var leaks = _rankLeaks.Count == 0
            ? "senkinél (a rangkép nem villoghat)"
            : string.Join(", ", _rankLeaks.Values.Select(l => $"{l.Name}: {l.Count}×"));
        Logger.LogInformation("CS2HUN: rang a táblán, utolsó {Minutes} perc: a játék átírta (a küldés előtt visszaírtuk): {Summary}; a küldés után is átírva: {Leaks}",
            RankReportMinutes, summary.Length == 0 ? "senkinél" : summary, leaks);
        _rankOverwrites.Clear();
        _rankLeaks.Clear();
    }

    // A képkocka végén (OnTick): megvan-e még, amit az entitások frissítése után visszaírtunk.
    private void NoteRankLeak(CCSPlayerController player)
    {
        if (!_rankWritten.TryGetValue(player.SteamID, out var written)) return;
        if ((player.CompetitiveRankType, player.CompetitiveRanking, player.CompetitiveWins) == written) return;
        var count = _rankLeaks.TryGetValue(player.SteamID, out var seen) ? seen.Count : 0;
        _rankLeaks[player.SteamID] = (player.PlayerName, count + 1);
    }

    // ELO -> 1–18 (Silver I … Global Elite).
    private int SkillGroupOf(int elo)
    {
        var group = 1;
        foreach (var threshold in Config.SkillGroupElo)
        {
            if (elo >= threshold) group += 1;
        }
        return Math.Clamp(group, 1, 18);
    }

    // A CS2 a táblán csak akkor mutatja a rangokat, ha a szerver felfedi őket: a TAB lenyomásakor elküldjük a „rangok
    // felfedése” üzenetet (RankRevealGate.cs). 2026-11-07 és 11-08 között minden képkockán ment, amíg a TAB nyomva volt
    // (a FakeRank modul mintájára): ettől villogtak a rangképek.
    private void LoadRankReveal()
    {
        if (!Config.ShowEloOnScoreboard) return;
        // Csak a pálya betöltése után fut (MapReady), és minden hibát elkap: egy kivétel itt nem állíthatja le a szervert.
        //
        // A rangmezőket közvetlenül az entitások frissítése UTÁN írjuk vissza (OnServerPostEntityThink). A mérés szerint
        // (2026-11-08) a CS2 egy játékosnál percenként ~640-szer (6 képkockánként) 0-ra írja a rangot és a győzelmeket; az
        // OnTick-ben (a CounterStrikeSharp-ban a játék képkockája, a GameFrame után) visszaírt érték így is időnként
        // 0-ként ment ki, és a kliens tábláján a rangkép eltűnt–megjelent, váltakozott (több játékosnál feltűnőbben).
        RegisterListener<Listeners.OnServerPostEntityThink>(Measure("rangtábla", () =>
        {
            if (!MapReady) return;
            try
            {
                foreach (var player in HumanPlayers())
                {
                    ClearXpTrail(player);
                    ApplyScoreboard(player);
                    ApplyRoleBadge(player);
                    ApplyIconTest(player);
                }
                // A bot sosem kap rangképet (2026-12-04, a tulajdonos képe: „sokszor a botra is akar adni rangot”).
                foreach (var bot in Utilities.GetPlayers())
                {
                    if (bot is { IsValid: true, IsBot: true }) ApplyScoreboard(bot);
                }
            }
            catch (Exception)
            {
                // Egy pillanatnyi hiba (pl. épp kilépő játékos) miatt a következő képkockán újra próbálja.
            }
        }).Invoke);
        RegisterListener<Listeners.OnTick>(Measure("rangfelfedés", () =>
        {
            if (!MapReady) return;
            try
            {
                ScoreboardTick();
            }
            catch (Exception)
            {
                // Lásd fent.
            }
        }).Invoke);
    }

    // A rangok felfedése annak, aki most nyomta le a TAB-ot (RankRevealGate.cs: lenyomáskor és fél másodperc múlva, nem
    // minden képkockán – attól villogtak a rangképek), és az ellenőrzés. A mezőket az OnServerPostEntityThink írja.
    private readonly RankRevealGate _rankReveal = new();

    private void ScoreboardTick()
    {
        RecipientFilter? reveal = null;
        var now = Environment.TickCount64;
        foreach (var player in HumanPlayers())
        {
            NoteRankLeak(player);
            if (_rankReveal.ShouldReveal(player.SteamID, HoldsScoreboard(player), now, IsPlaying(player))) (reveal ??= new()).Add(player);
        }
        if (reveal != null) UserMessage.FromPartialName("CCSUsrMsg_ServerRankRevealAll").Send(reveal);
    }

    // Kipróbáláshoz (2026-12-06, a TAB-os rangvillanás): a rangfelfedés módja magadon (RankRevealGate: 1 régi, 2 csak előre,
    // 3 csak lenyomáskor, 4 csak játék közben – alap). Kilépéskor visszaáll az alapra.
    [ConsoleCommand("css_rangfelfedes", "Próba: a rangok felfedésének módja magadon (1 régi, 2 csak előre, 3 csak lenyomáskor, 4 csak játék közben – alap)")]
    [CommandHelper(minArgs: 1, usage: "<1|2|3|4>", whoCanExecute: CommandUsage.CLIENT_ONLY)]
    [RequiresPermissions("@css/root")]
    public void OnRankRevealModeCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true } || !int.TryParse(command.GetArg(1), out var mode) || mode < 1 || mode > 4)
        {
            command.ReplyToCommand(" [CS2-HUN] Használat: !rangfelfedes 1 (régi), 2 (csak előre), 3 (csak lenyomáskor), 4 (csak játék közben – alap)");
            return;
        }
        _rankReveal.SetMode(caller.SteamID, mode);
        var name = mode switch { 2 => "csak előre (TAB nélkül fél másodpercenként)", 3 => "csak lenyomáskor", 4 => "csak játék közben (mozgás/lövés alatt; ESC-menüben nem) – alap", _ => "régi (lenyomáskor is)" };
        command.ReplyToCommand($" [CS2-HUN] Rangfelfedés: {mode} – {name}. Nyomd meg röviden a TAB-ot többször, és figyeld a rangokat.");
        Logger.LogInformation("CS2HUN: rangfelfedés-próba: {Name} → {Mode}. mód.", caller.PlayerName, mode);
    }

    // Nyom-e épp mozgás- vagy lőgombot (az ESC-menüben nem): a 4-es rangfelfedés-módhoz (RankRevealGate).
    private const PlayerButtons PlayButtons = PlayerButtons.Forward | PlayerButtons.Back | PlayerButtons.Moveleft | PlayerButtons.Moveright
        | PlayerButtons.Attack | PlayerButtons.Attack2 | PlayerButtons.Jump | PlayerButtons.Duck;

    private static bool IsPlaying(CCSPlayerController player)
    {
        try
        {
            return (player.Buttons & PlayButtons) != 0;
        }
        catch (Exception)
        {
            return false;
        }
    }

    // Nyomva tartja-e a TAB-ot (a halott, nézőként váró játékos is: a jelenlegi testének gombjai számítanak).
    private static bool HoldsScoreboard(CCSPlayerController player)
    {
        try
        {
            return player.Pawn.Value is { IsValid: true } pawn && pawn.MovementServices != null
                && (player.Buttons & PlayerButtons.Scoreboard) != 0;
        }
        catch (Exception)
        {
            return false;
        }
    }

    // --- Események ------------------------------------------------------------------------------------------------------
    [GameEventHandler]
    public HookResult OnPlayerConnectFull(EventPlayerConnectFull @event, GameEventInfo info)
    {
        var player = @event.Userid;
        if (player is not { IsValid: true, IsBot: false, IsHLTV: false }) return HookResult.Continue;
        Refresh(player.SteamID);
        // A weboldalon mentett skinek a belépés után (a WeaponPaints addigra betöltötte a régieket).
        After(3f, () => SyncSkins());
        var steamId = player.SteamID;
        After(6f, () => GreetAdmin(steamId));
        return HookResult.Continue;
    }

    // A gyári „X csatlakozott a játékhoz” helyett a fenti, ELO-s üzenet.
    [GameEventHandler(HookMode.Pre)]
    public HookResult OnPlayerConnect(EventPlayerConnect @event, GameEventInfo info)
    {
        if (Config.HideDefaultJoinLeave) info.DontBroadcast = true;
        return HookResult.Continue;
    }

    [GameEventHandler(HookMode.Pre)]
    public HookResult OnPlayerDisconnect(EventPlayerDisconnect @event, GameEventInfo info)
    {
        if (Config.HideDefaultJoinLeave) info.DontBroadcast = true;
        var player = @event.Userid;
        if (player is { IsValid: true, IsBot: false, IsHLTV: false })
        {
            var steamId = player.SteamID;
            _stats.TryRemove(steamId, out _);
            _rankWritten.Remove(steamId);
            _rankOverwrites.Remove(steamId);
            _rankLeaks.Remove(steamId);
            _rankReveal.Forget(steamId);
            _skinPending.Remove(steamId);
            AnnounceLeave(steamId, player.PlayerName);
        }
        return HookResult.Continue;
    }

    // A K4-Arenas minden körben csapatot vált: a gyári „X átment a terroristákhoz” üzenetek nélkül tiszta a chat.
    [GameEventHandler(HookMode.Pre)]
    public HookResult OnPlayerTeam(EventPlayerTeam @event, GameEventInfo info)
    {
        if (Config.HideDefaultJoinLeave) info.DontBroadcast = true;
        return HookResult.Continue;
    }

    [GameEventHandler]
    public HookResult OnRoundStart(EventRoundStart @event, GameEventInfo info)
    {
        foreach (var player in HumanPlayers()) ApplyScoreboard(player);
        return HookResult.Continue;
    }

    // --- Parancsok ------------------------------------------------------------------------------------------------------
    [ConsoleCommand("css_elo", "ELO és helyezés: !elo [név]")]
    [ConsoleCommand("css_rank", "ELO és helyezés: !rank [név]")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnEloCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true }) return;
        var target = caller;
        var query = command.ArgCount > 1 ? command.ArgString.Trim().Trim('"') : "";
        if (query.Length > 0)
        {
            var found = HumanPlayers().FirstOrDefault(p => p.PlayerName.Contains(query, StringComparison.OrdinalIgnoreCase));
            if (found == null)
            {
                caller.PrintToChat(Msg("cs2hun.not_found", ChatText.Name(query)));
                return;
            }
            target = found;
        }
        if (!HasApi)
        {
            caller.PrintToChat(Msg("cs2hun.web"));
            return;
        }
        if (_stats.TryGetValue(target.SteamID, out var stats) && stats.Elo is int elo)
        {
            string place = stats.Rank is int rank ? Localizer["cs2hun.rank_place", rank] : Localizer["cs2hun.rank_unranked", _minDuels];
            caller.PrintToChat(MsgFit(Text("cs2hun.elo", NameOf(target), elo), place));
            UsedFeature(caller, "top");
        }
        else
        {
            caller.PrintToChat(Msg("cs2hun.elo_none", NameOf(target)));
        }
    }

    [ConsoleCommand("css_top", "Az ELO-toplista eleje")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnTopCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true }) return;
        if (!HasApi)
        {
            caller.PrintToChat(Msg("cs2hun.web"));
            return;
        }
        UsedFeature(caller, "top");
        var (slot, steamId) = (caller.Slot, caller.SteamID);
        var url = $"{Config.ApiBase}/top?limit={Config.TopCount}";
        Task.Run(async () =>
        {
            List<TopEntry>? top = null;
            var failed = false;
            try
            {
                top = JsonSerializer.Deserialize<TopResponse>(await Http.GetStringAsync(url))?.Players;
            }
            catch (Exception)
            {
                failed = true;
            }
            Server.NextFrame(() =>
            {
                var player = Utilities.GetPlayerFromSlot(slot);
                // Ha közben kilépett, és más ült a helyére, annak nem írunk.
                if (player is not { IsValid: true } || player.SteamID != steamId) return;
                if (failed)
                {
                    player.PrintToChat(Msg("cs2hun.offline"));
                    return;
                }
                if (top == null || top.Count == 0)
                {
                    player.PrintToChat(Msg("cs2hun.top_empty", _minDuels));
                    return;
                }
                player.PrintToChat(Msg("cs2hun.top_title"));
                foreach (var entry in top)
                {
                    player.PrintToChat(Line("cs2hun.top_line", entry.Rank, ChatText.Name(entry.Name), entry.Elo));
                }
                player.PrintToChat(Line("cs2hun.top_more"));
            });
        });
    }

    [ConsoleCommand("css_dc", "A Discord-szerver")]
    [ConsoleCommand("css_discord", "A Discord-szerver")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnDiscordCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is { IsValid: true }) caller.PrintToChat(Msg("cs2hun.discord"));
    }

    [ConsoleCommand("css_web", "A weboldal (ELO-toplista, profil)")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnWebCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is { IsValid: true }) caller.PrintToChat(Msg("cs2hun.web"));
    }

    // A parancsok témák szerint, soronként néhány (2026-12-22-ig parancsonként egy hosszú sor volt, 11 sorban). A „k4”
    // üzemmódban a K4-Arenas parancsai (!guns, !rounds) mások, a !párbaj és a !vissza pedig nincs.
    private static readonly string[] CommandHelpKeys =
    {
        "cs2hun.help.play_k4", "cs2hun.help.elo", "cs2hun.help.skins", "cs2hun.help.map", "cs2hun.help.report", "cs2hun.help.other",
    };

    private static readonly string[] InstantCommandHelpKeys =
    {
        "cs2hun.help.play", "cs2hun.help.duel", "cs2hun.help.elo", "cs2hun.help.skins", "cs2hun.help.map", "cs2hun.help.report", "cs2hun.help.other",
    };

    [ConsoleCommand("css_parancsok", "A szerver parancsai")]
    [ConsoleCommand("css_help", "A szerver parancsai")]
    [ConsoleCommand("css_commands", "A szerver parancsai")]
    [CommandHelper(whoCanExecute: CommandUsage.CLIENT_ONLY)]
    public void OnCommandsCommand(CCSPlayerController? caller, CommandInfo command)
    {
        if (caller is not { IsValid: true }) return;
        caller.PrintToChat(Msg("cs2hun.help_title"));
        foreach (var key in ArenaOn ? InstantCommandHelpKeys : CommandHelpKeys) caller.PrintToChat(Line(key));
        if (ArenaOn && ShadowsForAll) caller.PrintToChat(Line("cs2hun.help.shadow"));
        if (TabAvailable(caller)) caller.PrintToChat(Line("cs2hun.help.tab"));
    }
}
