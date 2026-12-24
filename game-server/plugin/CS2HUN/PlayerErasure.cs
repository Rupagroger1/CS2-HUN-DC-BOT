// Egy játékos adatainak törlése a játékszerveren, kérésenként egyszer (a tulajdonos kérése, 2026-12-16: „teljesen törölnéd
// az összes hozzám kapcsolódó szerveradatot … valamint minden tulajdonosi, adminisztrátori és egyéb jogosultságomat …
// amikor legközelebb felcsatlakozom a szerverre, a rendszer teljesen új játékosként kezeljen”; a többi játékos adata
// maradjon). A bot a saját részét (ELO, játékidő, Steam-összekötés, weboldal) maga törli: src/services/arenaPlayerErasure.js.
//
// Itt, a plugin betöltésekor (a kérések: PlayerErasureRules.Requests; a kész kérések: player-erasure.json):
// 1. A CounterStrikeSharp admins.json-jából a játékos bejegyzései (a repóból is kikerült, a telepítő így nem írja vissza),
//    és a memóriából a jogai (AdminManager.RemovePlayerAdminData).
// 2. A !guns-beállítása (weapon-prefs.json), a régi !tab-beállítása (tab-prefs.json) és a weboldali skinek átvitelének nyoma (skin-sync.json).
// 3. A játékszerver adatbázisa (a WeaponPaints beállításából, az elérhető összes adatbázisban; a háttérben): minden tábla,
//    amelynek egy „steam” nevű oszlopában a játékos szerepel (WeaponPaints skinek, kés, kesztyű, ügynök, zene, kitűző;
//    SimpleAdmin IP-napló, büntetések; PlayerSettings; a régi K4-Arenas beállítások): a sor törlődik. Az „admin” nevű
//    oszlopban (aki a büntetést adta) csak az azonosítója és a neve megy ki (PlayerErasureRules.AnonymousAdmin): a büntetés
//    a büntetett játékosé, megmarad.
// A napló táblánként írja, mi történt. Ha az adatbázis nem érhető el, a kérés nem lesz kész: a következő betöltéskor újra.
using System.Text.Json;
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Modules.Admin;
using CounterStrikeSharp.API.Modules.Entities;
using Microsoft.Extensions.Logging;
using MySqlConnector;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private string ErasureStatePath => Path.Combine(ModuleDirectory, "player-erasure.json");

    private Dictionary<string, string> ReadErasureState()
    {
        try
        {
            if (File.Exists(ErasureStatePath))
            {
                return JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(ErasureStatePath)) ?? new();
            }
        }
        catch (Exception)
        {
            // Sérült állapotfájl: a kérések újra lefutnak (mindegyik többször is futtatható).
        }
        return new();
    }

    private void MarkErasureDone(string id, string summary)
    {
        try
        {
            var state = ReadErasureState();
            state[id] = $"{DateTime.UtcNow:O} {summary}";
            var temp = ErasureStatePath + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(state, new JsonSerializerOptions { WriteIndented = true }));
            File.Move(temp, ErasureStatePath, true);
        }
        catch (Exception)
        {
            Logger.LogWarning("CS2HUN: adattörlés ({Id}): a kész jelzés nem írható; a következő betöltéskor újra lefut.", id);
        }
    }

    private void LoadPlayerErasure()
    {
        var done = ReadErasureState();
        foreach (var request in PlayerErasureRules.Requests)
        {
            if (done.ContainsKey(request.Id)) continue;
            var local = EraseLocal(request);
            EraseFromDatabase(request, local);
        }
    }

    // A fájlok és a memória (fő szál). A visszatérési érték a naplóba megy.
    private string EraseLocal(PlayerErasureRules.Request request)
    {
        var parts = new List<string>();
        var steamId = new SteamID(request.SteamId);

        // 1. Admin: a CounterStrikeSharp admins.json-ja és a memória.
        try
        {
            var path = Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "..", "configs", "admins.json"));
            if (File.Exists(path))
            {
                var (json, removed) = PlayerErasureRules.RemoveAdmin(File.ReadAllText(path), request.SteamId);
                if (json != null)
                {
                    var temp = path + ".tmp";
                    File.WriteAllText(temp, json);
                    File.Move(temp, path, true);
                }
                parts.Add($"admins.json: {removed.Count} bejegyzés");
            }
            else
            {
                parts.Add("admins.json: nincs");
            }
        }
        catch (Exception)
        {
            parts.Add("admins.json: nem írható");
        }
        try
        {
            AdminManager.RemovePlayerAdminData(steamId);
            parts.Add("a jogai a memóriából kivéve");
        }
        catch (Exception)
        {
            parts.Add("a jogai a memóriából nem vehetők ki");
        }

        // 2. A !guns-beállítás és a skinek átvitelének nyoma.
        if (_weaponPrefs.Reset(request.SteamId))
        {
            SaveWeaponPrefs();
            parts.Add("!guns-beállítás törölve");
        }
        else
        {
            parts.Add("!guns-beállítás nem volt");
        }
        _tabStock.Remove(request.SteamId);
        if (RemoveFromOldTabPrefs(request.SteamId)) parts.Add("régi !tab-beállítás törölve");
        if (_skinApplied.TryRemove(request.SteamId, out _))
        {
            SaveSkinState();
            parts.Add("skin-átvitel nyoma törölve");
        }
        else if (RemoveFromSkinStateFile(request.SteamId))
        {
            // A skin-szinkron ki van kapcsolva (az állapotot nem töltötte be), de a régi fájlban még szerepelt.
            parts.Add("skin-átvitel nyoma törölve");
        }
        else
        {
            parts.Add("skin-átvitel nyoma nem volt");
        }
        var summary = string.Join(", ", parts);
        Logger.LogInformation("CS2HUN: adattörlés ({Id}): {Summary}.", request.Id, summary);
        return summary;
    }

    // 2026-12-24-ig a !tab választása mentődött (tab-prefs.json); azóta nem használjuk, de a szerveren ott maradhatott.
    private bool RemoveFromOldTabPrefs(ulong steamId)
    {
        var path = Path.Combine(ModuleDirectory, "tab-prefs.json");
        try
        {
            if (!File.Exists(path)) return false;
            var saved = JsonSerializer.Deserialize<HashSet<ulong>>(File.ReadAllText(path));
            if (saved == null || !saved.Remove(steamId)) return false;
            File.WriteAllText(path, JsonSerializer.Serialize(saved));
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    // A skin-szinkron állapotfájljából csak a játékos sora (a többieké marad). true: volt mit kivenni.
    private bool RemoveFromSkinStateFile(ulong steamId)
    {
        try
        {
            if (!File.Exists(SkinStatePath)) return false;
            var saved = JsonSerializer.Deserialize<Dictionary<string, long>>(File.ReadAllText(SkinStatePath));
            if (saved == null || !saved.Remove(steamId.ToString())) return false;
            var temp = SkinStatePath + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(saved));
            File.Move(temp, SkinStatePath, true);
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    // 3. Az adatbázis (háttérben). Ha kész, a kérés kész (player-erasure.json).
    private void EraseFromDatabase(PlayerErasureRules.Request request, string local)
    {
        var database = ReadSkinDatabase();
        if (database == null)
        {
            Logger.LogWarning("CS2HUN: adattörlés ({Id}): a játékszerver adatbázisa nincs beállítva (WeaponPaints); a következő betöltéskor újra.", request.Id);
            return;
        }
        Task.Run(async () =>
        {
            try
            {
                var report = await EraseFromDatabaseAsync(database, request);
                Logger.LogInformation("CS2HUN: adattörlés ({Id}): adatbázis kész – {Report}.", request.Id, report.Summary);
                foreach (var line in report.Lines) Logger.LogInformation("CS2HUN: adattörlés ({Id}):   {Line}", request.Id, line);
                Server.NextFrame(() => MarkErasureDone(request.Id, $"{local}; adatbázis: {report.Summary}"));
            }
            catch (MySqlException error)
            {
                // A MySQL szövegét nem írja ki: a telepítő naplóellenőrzése az angol hibaszavakat hibának venné.
                Logger.LogWarning("CS2HUN: adattörlés ({Id}): az adatbázis nem érhető el (MySQL-kód {Code}); a következő betöltéskor újra.",
                    request.Id, error.Number);
            }
            catch (Exception)
            {
                Logger.LogWarning("CS2HUN: adattörlés ({Id}): váratlan helyzet az adatbázisban; a következő betöltéskor újra.", request.Id);
            }
        });
    }

    private sealed record ErasureReport(string Summary, List<string> Lines);

    private static async Task<ErasureReport> EraseFromDatabaseAsync(string connectionString, PlayerErasureRules.Request request)
    {
        await using var connection = new MySqlConnection(connectionString);
        await connection.OpenAsync();
        // Minden elérhető adatbázis „steam” nevű oszlopai (a rendszeradatbázisok nélkül), és melyik táblában van admin_name.
        var columns = new List<(string Schema, string Table, string Column, string Type)>();
        var adminNames = new HashSet<(string, string)>();
        await using (var command = connection.CreateCommand())
        {
            command.CommandText = @"SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE
                FROM information_schema.COLUMNS c
                JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
                WHERE t.TABLE_TYPE = 'BASE TABLE'
                  AND c.TABLE_SCHEMA NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
                  AND (LOWER(c.COLUMN_NAME) LIKE '%steam%' OR LOWER(c.COLUMN_NAME) = 'admin_name')
                ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION";
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                var entry = (reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3));
                if (PlayerErasureRules.IsAdminNameColumn(entry.Item3)) adminNames.Add((entry.Item1, entry.Item2));
                else columns.Add(entry);
            }
        }

        var forms = PlayerErasureRules.SteamIdForms(request.SteamId);
        var lines = new List<string>();
        int deleted = 0, anonymized = 0, failed = 0, tables = 0;
        // Előbb a névtelenítés (más játékos sorai), utána a törlés (a játékos sorai).
        foreach (var action in new[] { ErasureColumnAction.Anonymize, ErasureColumnAction.Delete })
        {
            foreach (var (schema, table, column, type) in columns.Where(c => PlayerErasureRules.ColumnAction(c.Column) == action))
            {
                var target = $"{PlayerErasureRules.Quote(schema)}.{PlayerErasureRules.Quote(table)}";
                var where = $"CAST({PlayerErasureRules.Quote(column)} AS CHAR) IN ({string.Join(", ", forms.Select((_, i) => $"@f{i}"))})";
                string sql;
                if (action == ErasureColumnAction.Delete)
                {
                    sql = $"DELETE FROM {target} WHERE {where}";
                }
                else
                {
                    var value = PlayerErasureRules.IsNumericType(type) ? "0" : "@anon";
                    var name = adminNames.Contains((schema, table)) ? $", {PlayerErasureRules.Quote("admin_name")} = @anon" : "";
                    sql = $"UPDATE {target} SET {PlayerErasureRules.Quote(column)} = {value}{name} WHERE {where}";
                }
                try
                {
                    await using var command = connection.CreateCommand();
                    command.CommandText = sql;
                    for (var i = 0; i < forms.Count; i++) command.Parameters.AddWithValue($"@f{i}", forms[i]);
                    command.Parameters.AddWithValue("@anon", PlayerErasureRules.AnonymousAdmin);
                    var rows = await command.ExecuteNonQueryAsync();
                    tables++;
                    if (rows <= 0) continue;
                    if (action == ErasureColumnAction.Delete) deleted += rows;
                    else anonymized += rows;
                    lines.Add($"{schema}.{table}.{column}: {rows} sor {(action == ErasureColumnAction.Delete ? "törölve" : "névtelenítve")}");
                }
                catch (MySqlException error)
                {
                    failed++;
                    lines.Add($"{schema}.{table}.{column}: nem sikerült (MySQL-kód {error.Number})");
                }
            }
        }
        var summary = $"{tables} oszlop átnézve, {deleted} sor törölve, {anonymized} sor névtelenítve"
            + (failed > 0 ? $", {failed} oszlopnál nem sikerült" : "");
        return new ErasureReport(summary, lines);
    }
}
