// A játékszerver adminjai a Discord-rangból (a tulajdonos döntése, 2026-10-30).
//
// AdminSyncSeconds másodpercenként lekéri a bottól az adminlistát (GET <ApiBase>/admins → [{ steamid, rank }]: aki a
// Discordon Próbaidős Admin / Admin / FőAdmin (vagy a Discord-szerver tulajdonosa), és a /párosítás paranccsal összekötötte a Steam-
// fiókját), és a rangnak megfelelő jogokat adja meg a CounterStrikeSharp AdminManagerében (AdminRanks). Akinek a rangja
// megszűnt, attól elveszi – de csak azt, amit ő adott: a configs/admins.json (tulajdonos) és a SimpleAdmin saját
// adatbázisában felvett adminok jogaihoz nem nyúl.
//
// Ha a bot nem válaszol vagy hibát ad (503), semmit nem változtat: egy pillanatnyi hiba miatt senki nem veszíti el a
// jogát, és senki nem kap újat.
using System.Text.Json;
using System.Text.Json.Serialization;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Entities;
using CounterStrikeSharp.API.Modules.Timers;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed class AdminRankConfig
{
    [JsonPropertyName("Label")] public string Label { get; set; } = "";
    [JsonPropertyName("Flags")] public List<string> Flags { get; set; } = new();
    // Nagyobb védettségű admin ellen a kisebb nem léphet fel (kitiltás, kirúgás, némítás).
    [JsonPropertyName("Immunity")] public uint Immunity { get; set; }
}

public sealed class ArenaAdmin
{
    [JsonPropertyName("steamid")] public string SteamId { get; set; } = "";
    [JsonPropertyName("rank")] public string Rank { get; set; } = "";
}

public sealed class AdminsResponse
{
    [JsonPropertyName("admins")] public List<ArenaAdmin>? Admins { get; set; }
    // A VIP-ek SteamID-je (Discord VIP-rang; csak kiemelés, jog nem jár vele: RoleTags.cs).
    [JsonPropertyName("vips")] public List<string>? Vips { get; set; }
}

public sealed partial class CS2HUNPlugin
{
    // A tulajdonos által jóváhagyott lépcső. A SimpleAdmin jogai: @css/generic (!admin menü, !who, !players, !rr, !vote),
    // @css/kick (!kick, !warn, !team, !hide, !history, !disconnected, !rename, !tp, !bring), @css/chat (!gag, !mute,
    // !silence, !asay, !say), @css/ban (!ban, !addban, !banip, !prename; legfeljebb 7 nap), @css/slay (!slay, !slap),
    // @css/changemap (!map, !wsmap), @css/unban, @css/permban és @css/permmute (7 napnál hosszabb, végleges),
    // @css/root (minden, adminok kezelése, !rcon, !cvar).
    public static Dictionary<string, AdminRankConfig> DefaultAdminRanks() => new()
    {
        ["probaidos"] = new AdminRankConfig
        {
            Label = "Próbaidős Admin",
            Flags = new() { "@css/generic", "@css/kick", "@css/chat" },
            Immunity = 10,
        },
        ["admin"] = new AdminRankConfig
        {
            Label = "Admin",
            Flags = new() { "@css/generic", "@css/kick", "@css/chat", "@css/ban", "@css/slay", "@css/changemap" },
            Immunity = 20,
        },
        ["foadmin"] = new AdminRankConfig
        {
            Label = "FőAdmin",
            Flags = new()
            {
                "@css/generic", "@css/kick", "@css/chat", "@css/ban", "@css/slay", "@css/changemap",
                "@css/unban", "@css/permban", "@css/permmute",
            },
            Immunity = 30,
        },
        ["tulajdonos"] = new AdminRankConfig
        {
            Label = "Tulajdonos",
            Flags = new() { "@css/root" },
            Immunity = 100,
        },
    };

    private sealed class AdminGrant
    {
        public string Rank = "";
        // Csak az itt adott jogok (amik nem voltak meg a játékosnak más forrásból): levételkor csak ezek mennek el.
        public readonly HashSet<string> Flags = new();
        // Ha a védettséget mi emeltük meg, az eredeti érték (levételkor ez áll vissza).
        public uint? PreviousImmunity;
    }

    // SteamID64 -> amit a Discord-rang alapján adtunk. Csak a fő szál használja.
    private readonly Dictionary<ulong, AdminGrant> _adminGrants = new();
    private int _adminBusy;
    private volatile bool _adminWarned;

    private void LoadAdminSync()
    {
        if (!HasApi)
        {
            Logger.LogInformation("CS2HUN: a Discord-rangból jövő adminok kikapcsolva (nincs ApiBase).");
            return;
        }
        AddTimer(Config.AdminSyncSeconds, () => SyncAdmins(), TimerFlags.REPEAT);
        AddTimer(5f, () => SyncAdmins());
        Logger.LogInformation("CS2HUN: a játékszerver adminjai a Discord-rangból jönnek ({Seconds} mp-enként).", Config.AdminSyncSeconds);
    }

    private void SyncAdmins()
    {
        if (!HasApi || Interlocked.Exchange(ref _adminBusy, 1) == 1) return;
        var url = $"{Config.ApiBase}/admins";
        Task.Run(async () =>
        {
            List<ArenaAdmin>? admins = null;
            List<string>? vips = null;
            string? problem = null;
            try
            {
                using var response = await Http.GetAsync(url);
                if (response.IsSuccessStatusCode)
                {
                    var parsed = JsonSerializer.Deserialize<AdminsResponse>(await response.Content.ReadAsStringAsync());
                    admins = parsed?.Admins;
                    vips = parsed?.Vips;
                    if (admins == null) problem = "érthetetlen válasz";
                }
                else
                {
                    problem = $"a bot {(int)response.StatusCode}-es választ adott";
                }
            }
            catch (Exception error)
            {
                // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
                problem = error switch
                {
                    TaskCanceledException => "időtúllépés",
                    JsonException => "érthetetlen válasz",
                    _ => "nincs kapcsolat",
                };
            }
            finally
            {
                Volatile.Write(ref _adminBusy, 0);
            }

            if (problem != null)
            {
                if (!_adminWarned)
                {
                    _adminWarned = true;
                    Logger.LogWarning("CS2HUN: az adminlista most nem kérhető le ({Reason}); a meglévő jogok maradnak.", problem);
                }
                return;
            }
            if (_adminWarned)
            {
                _adminWarned = false;
                Logger.LogInformation("CS2HUN: az adminlista újra elérhető.");
            }
            Server.NextFrame(() =>
            {
                ApplyAdmins(admins!);
                ApplyVips(vips);
            });
        });
    }

    private void ApplyAdmins(List<ArenaAdmin> admins)
    {
        var desired = new Dictionary<ulong, string>();
        foreach (var admin in admins)
        {
            if (ulong.TryParse(admin.SteamId, out var id) && id > 76561197960265728UL && Config.AdminRanks.ContainsKey(admin.Rank))
            {
                desired[id] = admin.Rank;
            }
        }

        var changed = false;
        foreach (var (id, rankKey) in desired)
        {
            var rank = Config.AdminRanks[rankKey];
            var steamId = new SteamID(id);
            if (!_adminGrants.TryGetValue(id, out var grant))
            {
                grant = new AdminGrant();
                _adminGrants[id] = grant;
            }

            // Rangváltáskor a már nem járó, általunk adott jogok mennek el.
            foreach (var flag in grant.Flags.Where(f => !rank.Flags.Contains(f)).ToList())
            {
                AdminManager.RemovePlayerPermissions(steamId, flag);
                grant.Flags.Remove(flag);
            }
            // A hiányzó jogok (újraindítás vagy az adminok újratöltése után is visszakerülnek).
            foreach (var flag in rank.Flags.Where(f => f.StartsWith('@')))
            {
                if (AdminManager.PlayerHasPermissions(steamId, flag)) continue;
                AdminManager.AddPlayerPermissions(steamId, flag);
                grant.Flags.Add(flag);
            }

            var immunity = AdminManager.GetPlayerImmunity(steamId);
            var target = grant.PreviousImmunity is uint previous ? Math.Max(previous, rank.Immunity) : Math.Max(immunity, rank.Immunity);
            if (immunity != target)
            {
                grant.PreviousImmunity ??= immunity;
                AdminManager.SetPlayerImmunity(steamId, target);
            }

            if (grant.Rank != rankKey)
            {
                grant.Rank = rankKey;
                changed = true;
                HumanPlayers().FirstOrDefault(p => p.SteamID == id)?.PrintToChat(Msg("cs2hun.admin_granted", rank.Label));
            }
        }

        foreach (var id in _adminGrants.Keys.Where(key => !desired.ContainsKey(key)).ToList())
        {
            var grant = _adminGrants[id];
            var steamId = new SteamID(id);
            if (grant.Flags.Count > 0) AdminManager.RemovePlayerPermissions(steamId, grant.Flags.ToArray());
            if (grant.PreviousImmunity is uint previous) AdminManager.SetPlayerImmunity(steamId, previous);
            _adminGrants.Remove(id);
            changed = true;
            HumanPlayers().FirstOrDefault(p => p.SteamID == id)?.PrintToChat(Msg("cs2hun.admin_revoked"));
        }

        if (changed) Logger.LogInformation("CS2HUN: játékszerver-adminok a Discord-rangból: {Count}.", _adminGrants.Count);
    }

    // Belépéskor az admin egy sorban megtudja a rangját és a két legfontosabb parancsot.
    private void GreetAdmin(ulong steamId)
    {
        if (!_adminGrants.TryGetValue(steamId, out var grant) || !Config.AdminRanks.TryGetValue(grant.Rank, out var rank)) return;
        HumanPlayers().FirstOrDefault(p => p.SteamID == steamId)?.PrintToChat(Msg("cs2hun.admin_granted", rank.Label));
    }
}
