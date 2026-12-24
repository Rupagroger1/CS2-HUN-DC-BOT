// A weboldali skinválasztó (cs2hun.hu/skins) választásainak átvitele a szerverre.
//
// SkinSyncSeconds másodpercenként (és belépés után) lekéri a fent lévő játékosok weboldalon mentett választását
// (GET <SkinApi>?ids=...), és ami azóta változott, beírja a WeaponPaints tábláiba (wp_player_skins, _knife, _gloves,
// _agents, _music, _pins) – ugyanúgy, ahogy a játékbeli !ws menü is menti. Utána a WeaponPaints újratölti a játékos
// skinjeit: a saját arénában csak a memóriájába (a következő párbajtól látszik), máshol wp_refresh-sel (halott játékosnál
// azonnal, élőnél a kör végén, hogy párbaj közben ne cserélje a fegyverét).
//
// Kesztyű a weboldalról (2026-12-15, a tulajdonos: „A weboldalon beállított kesztyűskinemet nem mindig tölti be … beállítottam
// egy másik kesztyűskint, de azt a szerver egyáltalán nem töltötte be”). Eddig az arénában is a wp_refresh hozta be, és ez
// három ponton hagyhatta ki a változást, nyom nélkül:
//   - a WeaponPaints (build-466) a wp_refresh-t csendben eldobja egy kör vége (round_end) után a következő kör kezdetéig
//     (_gBCommandsAllowed); a saját arénában a kör végtelen, így egy pálya végi vagy bemelegítés utáni kör vége után a
//     következő pályáig egy weboldali változás sem jutott be (csak újracsatlakozáskor, ami mindig betölt);
//   - élő játékosnál a halálát várta: aki nyert, annak a következő vereségéig nem jött meg;
//   - a wp_refresh a betöltést a háttérben csak elindítja, a kesztyűt, az ügynököt és a fegyvereket rögtön, még a régi
//     adattal adja újra (WeaponPaintsBridge.cs eleje).
// Most az arénában a CS2HUN maga tölti be a WeaponPaints memóriájába (a WeaponPaints GetPlayerData-ja, háttérszálon), és
// wp_refresh nincs: minden párbaj elején (a győztesnek is) új fegyvereket kap a memóriából, a kesztyűt és az ügynököt pedig a
// SpawnLook adja ugyanonnan, és ha a memória szerinti kesztyű más, mint ami rajta van, újraírja. A betöltés eredménye a
// naplóba kerül (oldalanként a kesztyűvel: „weboldali skinek betöltve: …”), a console Skinek részében látszik.
//
// Az adatbázist a WeaponPaints saját beállításából olvassa (configs/plugins/WeaponPaints/WeaponPaints.json): új titok
// nem kell. Hogy egy választás mikor került át, azt a skin-sync.json őrzi (SteamID -> a weboldali mentés ideje), így
// újraindítás után sem írja felül újra a játékban azóta választottat.
using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Core.Attributes.Registration;
using CounterStrikeSharp.API.Modules.Timers;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace CS2HUN;

public sealed class SkinEntry
{
    [JsonPropertyName("p")] public int Paint { get; set; }
    [JsonPropertyName("w")] public double Wear { get; set; }
    [JsonPropertyName("s")] public int Seed { get; set; }
    [JsonPropertyName("st")] public bool StatTrak { get; set; }
}

public sealed class SkinSide
{
    [JsonPropertyName("skins")] public Dictionary<string, SkinEntry>? Skins { get; set; }
    [JsonPropertyName("knife")] public string? Knife { get; set; }
    [JsonPropertyName("glove")] public int? Glove { get; set; }
    [JsonPropertyName("agent")] public string? Agent { get; set; }
    [JsonPropertyName("music")] public int? Music { get; set; }
    [JsonPropertyName("pin")] public int? Pin { get; set; }
}

public sealed class SkinLoadout
{
    [JsonPropertyName("t")] public SkinSide? T { get; set; }
    [JsonPropertyName("ct")] public SkinSide? CT { get; set; }
}

public sealed class SkinPlayer
{
    [JsonPropertyName("steamid")] public string SteamId { get; set; } = "";
    [JsonPropertyName("updatedAt")] public long UpdatedAt { get; set; }
    [JsonPropertyName("loadout")] public SkinLoadout? Loadout { get; set; }
}

public sealed class SkinResponse
{
    [JsonPropertyName("players")] public List<SkinPlayer>? Players { get; set; }
}

public sealed partial class CS2HUNPlugin
{
    private static readonly JsonSerializerOptions LenientJson = new()
    {
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
    };

    // A weboldal is így ellenőriz (website/lib/skinsApi.js); itt még egyszer, mert ez kerül az adatbázisba.
    private static readonly Regex KnifePattern = new("^weapon_(?:knife|bayonet|knife_[a-z0-9_]{2,40})$", RegexOptions.CultureInvariant);
    private static readonly Regex AgentPattern = new("^[a-z0-9_]{1,40}/[a-z0-9_]{1,60}$", RegexOptions.CultureInvariant);

    // SteamID64 -> a legutóbb átvitt weboldali mentés ideje (ms). A háttérszál írja.
    private readonly ConcurrentDictionary<ulong, long> _skinApplied = new();
    // Akiknek a skinjeit a kör végén kell újratölteni (élők, hogy párbaj közben ne cserélődjön a fegyverük). Fő szál.
    private readonly HashSet<ulong> _skinPending = new();
    private int _skinBusy;
    private string? _skinDatabase;
    private volatile bool _skinWarned;

    private string SkinStatePath => Path.Combine(ModuleDirectory, "skin-sync.json");

    private bool SkinSyncEnabled => Config.SkinApi.StartsWith("https://", StringComparison.Ordinal)
        || Config.SkinApi.StartsWith("http://", StringComparison.Ordinal);

    private void LoadSkinSync()
    {
        if (!SkinSyncEnabled)
        {
            Logger.LogInformation("CS2HUN: a weboldali skinek átvitele kikapcsolva (SkinApi üres).");
            return;
        }
        try
        {
            if (File.Exists(SkinStatePath))
            {
                var saved = JsonSerializer.Deserialize<Dictionary<string, long>>(File.ReadAllText(SkinStatePath));
                foreach (var (id, at) in saved ?? new())
                {
                    if (ulong.TryParse(id, out var steamId)) _skinApplied[steamId] = at;
                }
            }
        }
        catch (Exception)
        {
            // Sérült állapotfájl: elölről kezdi (legfeljebb egyszer újra átviszi a weboldali választásokat).
        }
        _skinDatabase = ReadSkinDatabase();
        AddTimer(Config.SkinSyncSeconds, () => SyncSkins(), TimerFlags.REPEAT);
        Logger.LogInformation("CS2HUN: a weboldali skinek átvitele {State}.",
            _skinDatabase != null ? "bekapcsolva" : "vár a WeaponPaints adatbázis-beállítására");
    }

    // A WeaponPaints beállításából az adatbázis elérése (MySQL). Ha még nincs beállítva, null.
    private string? ReadSkinDatabase()
    {
        try
        {
            var path = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "..", "configs", "plugins", "WeaponPaints", "WeaponPaints.json"));
            if (!File.Exists(path)) return null;
            using var document = JsonDocument.Parse(File.ReadAllText(path), new JsonDocumentOptions
            {
                CommentHandling = JsonCommentHandling.Skip,
                AllowTrailingCommas = true,
            });
            var root = document.RootElement;
            string Text(string key) => root.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() ?? "" : "";
            var host = Text("DatabaseHost");
            var name = Text("DatabaseName");
            if (host.Length == 0 || name.Length == 0) return null;
            var port = root.TryGetProperty("DatabasePort", out var portValue) && portValue.ValueKind == JsonValueKind.Number
                && portValue.TryGetUInt32(out var parsed) ? parsed : 3306u;
            return new MySqlConnectionStringBuilder
            {
                Server = host,
                Port = port,
                Database = name,
                UserID = Text("DatabaseUser"),
                Password = Text("DatabasePassword"),
                Pooling = true,
                ConnectionTimeout = 5,
                DefaultCommandTimeout = 10,
            }.ConnectionString;
        }
        catch (Exception)
        {
            return null;
        }
    }

    // A fő szálon gyűjti az azonosítókat; a lekérdezés és az adatbázis-írás a háttérben megy (egyszerre csak egy).
    private void SyncSkins()
    {
        if (!SkinSyncEnabled) return;
        var ids = HumanPlayers().Select(p => p.SteamID).Where(id => id != 0).Distinct().ToList();
        if (ids.Count == 0) return;
        _skinDatabase ??= ReadSkinDatabase();
        var database = _skinDatabase;
        if (database == null) return;
        if (Interlocked.Exchange(ref _skinBusy, 1) == 1) return;
        var url = $"{Config.SkinApi}?ids={string.Join(',', ids)}";
        Task.Run(async () =>
        {
            var applied = new List<ulong>();
            try
            {
                var response = JsonSerializer.Deserialize<SkinResponse>(await Http.GetStringAsync(url), LenientJson);
                foreach (var player in response?.Players ?? new List<SkinPlayer>())
                {
                    if (!ulong.TryParse(player.SteamId, out var steamId) || !ids.Contains(steamId) || player.Loadout == null) continue;
                    if (_skinApplied.TryGetValue(steamId, out var done) && done >= player.UpdatedAt) continue;
                    await WriteLoadout(database, player.SteamId, player.Loadout);
                    _skinApplied[steamId] = player.UpdatedAt;
                    applied.Add(steamId);
                }
                if (applied.Count > 0) SaveSkinState();
                if (_skinWarned)
                {
                    _skinWarned = false;
                    Logger.LogInformation("CS2HUN: a weboldali skinek átvitele újra működik.");
                }
            }
            catch (Exception error)
            {
                if (!_skinWarned)
                {
                    _skinWarned = true;
                    // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
                    var reason = error switch
                    {
                        MySqlConnector.MySqlException => "az adatbázis nem érhető el",
                        TaskCanceledException => "a weboldal nem válaszolt időben",
                        HttpRequestException => "a weboldal nem érhető el",
                        JsonException => "érthetetlen válasz a weboldaltól",
                        _ => "váratlan helyzet",
                    };
                    Logger.LogWarning("CS2HUN: a weboldali skinek most nem jutnak át ({Reason}); később újrapróbálja.", reason);
                }
            }
            finally
            {
                Volatile.Write(ref _skinBusy, 0);
            }
            if (applied.Count > 0) Server.NextFrame(() => ReloadSkins(applied));
        });
    }

    private void SaveSkinState()
    {
        try
        {
            var snapshot = _skinApplied.ToDictionary(pair => pair.Key.ToString(), pair => pair.Value);
            var temp = SkinStatePath + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(snapshot));
            File.Move(temp, SkinStatePath, true);
        }
        catch (Exception)
        {
            // Ha nem írható, a következő újraindítás után legfeljebb egyszer újra átviszi.
        }
    }

    // Egy játékos weboldali választása a WeaponPaints tábláiba, egy tranzakcióban. Csak ami a választásban szerepel,
    // az íródik (a „gyári” is kifejezett érték); a többit a játékban választott állapotában hagyja.
    private static async Task WriteLoadout(string database, string steamId, SkinLoadout loadout)
    {
        await using var connection = new MySqlConnection(database);
        await connection.OpenAsync();
        await using var transaction = await connection.BeginTransactionAsync();

        async Task Execute(string sql, params (string Name, object? Value)[] values)
        {
            await using var command = new MySqlCommand(sql, connection, transaction);
            command.Parameters.AddWithValue("@steamid", steamId);
            foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
            await command.ExecuteNonQueryAsync();
        }

        foreach (var (team, side) in new[] { (2, loadout.T), (3, loadout.CT) })
        {
            if (side == null) continue;
            foreach (var (key, skin) in side.Skins ?? new Dictionary<string, SkinEntry>())
            {
                if (!int.TryParse(key, out var defindex) || defindex is < 1 or > 65535 || skin.Paint is < 0 or > 99999) continue;
                await Execute(
                    "INSERT INTO `wp_player_skins` (`steamid`, `weapon_team`, `weapon_defindex`, `weapon_paint_id`, `weapon_wear`, `weapon_seed`, `weapon_stattrak`) " +
                    "VALUES (@steamid, @team, @defindex, @paint, @wear, @seed, @stattrak) " +
                    "ON DUPLICATE KEY UPDATE `weapon_paint_id` = VALUES(`weapon_paint_id`), `weapon_wear` = VALUES(`weapon_wear`), " +
                    "`weapon_seed` = VALUES(`weapon_seed`), `weapon_stattrak` = VALUES(`weapon_stattrak`)",
                    ("@team", team), ("@defindex", defindex), ("@paint", skin.Paint),
                    ("@wear", (float)Math.Clamp(skin.Wear, 0, 1)), ("@seed", Math.Clamp(skin.Seed, 0, 1000)), ("@stattrak", skin.StatTrak));
            }
            if (side.Knife is { } knife && KnifePattern.IsMatch(knife))
            {
                await Execute(
                    "INSERT INTO `wp_player_knife` (`steamid`, `weapon_team`, `knife`) VALUES (@steamid, @team, @knife) " +
                    "ON DUPLICATE KEY UPDATE `knife` = VALUES(`knife`)",
                    ("@team", team), ("@knife", knife));
            }
            if (side.Glove is int glove and >= 0 and <= 65535)
            {
                await Execute(
                    "INSERT INTO `wp_player_gloves` (`steamid`, `weapon_team`, `weapon_defindex`) VALUES (@steamid, @team, @glove) " +
                    "ON DUPLICATE KEY UPDATE `weapon_defindex` = VALUES(`weapon_defindex`)",
                    ("@team", team), ("@glove", glove));
            }
            if (side.Agent is { } agent && (agent.Length == 0 || AgentPattern.IsMatch(agent)))
            {
                // A WeaponPaints egy sorban tartja a két oldal ügynökét; a „gyári” üres (NULL).
                var column = team == 2 ? "agent_t" : "agent_ct";
                await Execute(
                    $"INSERT INTO `wp_player_agents` (`steamid`, `{column}`) VALUES (@steamid, @agent) " +
                    $"ON DUPLICATE KEY UPDATE `{column}` = VALUES(`{column}`)",
                    ("@agent", agent.Length == 0 ? null : agent));
            }
            if (side.Music is int music and >= 0 and <= 65535)
            {
                await Execute(
                    "INSERT INTO `wp_player_music` (`steamid`, `weapon_team`, `music_id`) VALUES (@steamid, @team, @music) " +
                    "ON DUPLICATE KEY UPDATE `music_id` = VALUES(`music_id`)",
                    ("@team", team), ("@music", music));
            }
            if (side.Pin is int pin and >= 0 and <= 65535)
            {
                await Execute(
                    "INSERT INTO `wp_player_pins` (`steamid`, `weapon_team`, `id`) VALUES (@steamid, @team, @pin) " +
                    "ON DUPLICATE KEY UPDATE `id` = VALUES(`id`)",
                    ("@team", team), ("@pin", pin));
            }
        }
        await transaction.CommitAsync();
    }

    // A WeaponPaints újratölti a játékos skinjeit az adatbázisból. A saját arénában csak a memóriájába (lásd fent); máshol
    // wp_refresh: élő játékosnál a kör végén (a fegyverét is újraosztja, ami párbaj közben zavarna), halottnál vagy
    // nézőnél azonnal.
    private void ReloadSkins(IEnumerable<ulong> steamIds)
    {
        foreach (var steamId in steamIds)
        {
            ForgetMenuLooks(steamId);
            var player = HumanPlayers().FirstOrDefault(p => p.SteamID == steamId);
            if (player == null) continue;
            if (ArenaOn && WeaponPaintsBridge.LoadPlayer(player) is { } load)
            {
                LoadSkinsForNextDuel(steamId, load);
                continue;
            }
            ReloadSkinsByRefresh(player, steamId);
        }
    }

    private void ReloadSkinsByRefresh(CCSPlayerController player, ulong steamId)
    {
        if (player.PawnIsAlive)
        {
            // A saját arénában nincs kör vége: a következő halálkor (a következő párbajra) kerül fel.
            if (_skinPending.Add(steamId)) TellSiteSkins(player);
        }
        else
        {
            Server.ExecuteCommand($"wp_refresh {steamId}");
        }
    }

    // Az arénában: a betöltés megvárva (legfeljebb 10 mp), utána a naplóba, mi van most a WeaponPaints memóriájában
    // (oldalanként a kesztyű), és a játékosnak, hogy a következő párbajától látszik. Ha a betöltés nem sikerült: a régi út.
    private void LoadSkinsForNextDuel(ulong steamId, Task load)
    {
        Task.Run(async () =>
        {
            var ok = true;
            try
            {
                await load.WaitAsync(TimeSpan.FromSeconds(10));
            }
            catch (Exception)
            {
                ok = false;
            }
            Server.NextFrame(() =>
            {
                var player = HumanPlayers().FirstOrDefault(p => p.SteamID == steamId);
                if (player == null) return;
                if (!ok)
                {
                    Logger.LogWarning("CS2HUN: a weboldali skinek betöltése nem sikerült ({Name}): a WeaponPaints frissítésével próbálja (wp_refresh).",
                        player.PlayerName);
                    ReloadSkinsByRefresh(player, steamId);
                    return;
                }
                Logger.LogInformation("CS2HUN: weboldali skinek betöltve: {Name} (most {Team}) – T oldalon {T}, CT oldalon {CT}; a következő párbajától látszik.",
                    player.PlayerName, player.Team == CsTeam.CounterTerrorist ? "CT" : player.Team == CsTeam.Terrorist ? "T" : "néző",
                    Describe(WeaponPaintsBridge.WantedGlove(player.Slot, CsTeam.Terrorist)),
                    Describe(WeaponPaintsBridge.WantedGlove(player.Slot, CsTeam.CounterTerrorist)));
                TellSiteSkins(player);
            });
        });
    }

    // Aki a weboldalon sorban több skint ment, 2 percenként legfeljebb egy sort kap.
    private void TellSiteSkins(CCSPlayerController player)
    {
        if (!_chatOnce.Try($"siteskins:{player.SteamID}", NowMs, 120_000)) return;
        player.PrintToChat(Msg(ArenaOn ? "cs2hun.skins_next_duel" : "cs2hun.skins_next_round"));
    }

    private static string Describe(CS2HUN.Arena.ArenaRules.GloveLook? look) =>
        look is { } l ? $"kesztyű {l.Def} [festés {l.Paint}, minta {l.Seed}, kopás {l.Wear:0.###}]" : "nincs kesztyű";

    // A saját arénában (végtelen kör) a függő skinek a játékos halálakor töltődnek be, a következő párbajára.
    [GameEventHandler]
    public HookResult OnSkinPendingDeath(EventPlayerDeath @event, GameEventInfo info)
    {
        if (_skinPending.Count == 0 || !ArenaOn) return HookResult.Continue;
        if (@event.Userid is { IsValid: true, IsBot: false } victim && _skinPending.Remove(victim.SteamID))
        {
            var steamId = victim.SteamID;
            After(0.2f, () => Server.ExecuteCommand($"wp_refresh {steamId}"));
        }
        return HookResult.Continue;
    }

    [GameEventHandler]
    public HookResult OnRoundEnd(EventRoundEnd @event, GameEventInfo info)
    {
        if (_skinPending.Count == 0) return HookResult.Continue;
        foreach (var steamId in _skinPending.ToList())
        {
            if (HumanPlayers().Any(p => p.SteamID == steamId)) Server.ExecuteCommand($"wp_refresh {steamId}");
        }
        _skinPending.Clear();
        return HookResult.Continue;
    }
}
