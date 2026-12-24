// A büntetések olvasása az adminpanelhez, a SimpleAdmin tábláiból (sa_bans, sa_mutes, sa_warns; ugyanaz az adatbázis, mint
// a skineké). Csak olvas: minden módosítás a SimpleAdmin parancsain át történik (AdminDesk.cs).
//
// A lekérdezés a háttérben fut, a menü addig a betöltés szövegét mutatja; az eredmény RecordsMs-ig friss, és egy végrehajtott
// művelet után elavul. Az idők a táblákban magyar idő szerint vannak (a telepítő a SimpleAdmint így állítja be).
using CounterStrikeSharp.API;
using CS2HUN.Menu;
using MySqlConnector;
using System.Globalization;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    // Value: a legutóbbi eredmény (a frissítés alatt is ez látszik); Problem: a legutóbbi kérés nem sikerült.
    private sealed class AdminLoad<T> where T : class
    {
        public T? Value;
        public bool Problem;
        public bool Busy;
        public bool Stale = true;
        public long At = long.MinValue / 2;
    }

    private const long RecordsMs = 10_000;
    private const int RecordsShown = 98;
    private const int FilesKept = 40;
    private readonly Dictionary<MenuPage, AdminLoad<IReadOnlyList<Penalty>>> _penalties = new();
    private readonly Dictionary<ulong, AdminLoad<AdminFile>> _adminFiles = new();

    private AdminLoad<IReadOnlyList<Penalty>> PenaltiesOf(MenuPage page)
    {
        if (!_penalties.TryGetValue(page, out var load)) load = _penalties[page] = new AdminLoad<IReadOnlyList<Penalty>>();
        Refresh(load, database => ReadPenalties(database, page));
        return load;
    }

    private AdminLoad<AdminFile> FileOf(ulong id)
    {
        if (!_adminFiles.TryGetValue(id, out var load))
        {
            if (_adminFiles.Count >= FilesKept) _adminFiles.Remove(_adminFiles.MinBy(f => f.Value.At).Key);
            load = _adminFiles[id] = new AdminLoad<AdminFile>();
        }
        Refresh(load, database => ReadFileAsync(database, id));
        return load;
    }

    private IEnumerable<Penalty> KnownPenalties() => _penalties.Values.SelectMany(l => l.Value ?? Array.Empty<Penalty>()).Concat(_adminFiles.Values.SelectMany(f => f.Value?.Active ?? Array.Empty<Penalty>()));

    // A listák sora: Item = a büntetés sorszáma * 10 + a fajtája (AdminPages.Penalties).
    private Penalty? PenaltyAt(int item) => KnownPenalties().FirstOrDefault(p => p.Id * 10 + (int)p.Kind == item);

    private bool MutedNow(ulong id) => PenaltiesOf(MenuPage.AdminMutes).Value?.Any(p => p.SteamId == id) == true;

    // Egy művelet után: a következő rajzolás újra lekéri.
    private void ForgetPenalties()
    {
        foreach (var load in _penalties.Values) load.Stale = true;
        foreach (var load in _adminFiles.Values) load.Stale = true;
    }

    private void Refresh<T>(AdminLoad<T> load, Func<string, Task<T>> read) where T : class
    {
        if (load.Busy || (!load.Stale && NowMs - load.At < RecordsMs)) return;
        // Ha nem sikerült, ne kérje minden rajzolásnál.
        if (load.Problem && NowMs - load.At < 5_000) return;
        load.Busy = true;
        load.Stale = false;
        load.At = NowMs;
        InBackground(read, result =>
        {
            load.Busy = false;
            load.Problem = result == null;
            if (result != null) load.Value = result;
        });
    }

    // Egy játékos friss adatai a művelet ellenőrzéséhez (a gyorsítótár nélkül). Null: nem olvasható.
    private void ReadFile(ulong id, Action<AdminFile?> then) => InBackground(database => ReadFileAsync(database, id), then);

    private void InBackground<T>(Func<string, Task<T>> read, Action<T?> then) where T : class
    {
        var database = _skinDatabase ?? ReadSkinDatabase();
        if (database == null)
        {
            Server.NextFrame(() => ArenaSafely(() => then(null)));
            return;
        }
        Task.Run(async () =>
        {
            T? result = null;
            try
            {
                result = await read(database);
            }
            catch (Exception)
            {
                // Az adatbázis most nem elérhető: a menü ezt írja ki.
            }
            Server.NextFrame(() => ArenaSafely(() => then(result)));
        });
    }

    // --- Lekérdezések (a háttérben) -----------------------------------------------------------------------------------
    private static async Task<IReadOnlyList<Penalty>> ReadPenalties(string database, MenuPage page)
    {
        await using var connection = new MySqlConnection(database);
        await connection.OpenAsync();
        var now = PenaltyClock.Now();
        if (page == MenuPage.AdminBans) return await ReadRows(connection, PenaltyKind.Ban, PenaltyRows.ActiveOnly, now);
        if (page == MenuPage.AdminMutes) return await ReadRows(connection, PenaltyKind.Mute, PenaltyRows.ActiveOnly, now);
        var all = new List<Penalty>();
        foreach (var kind in new[] { PenaltyKind.Ban, PenaltyKind.Mute, PenaltyKind.Warn }) all.AddRange(await ReadRows(connection, kind, "1 = 1", now));
        return all.OrderByDescending(p => p.Created).Take(RecordsShown).ToList();
    }

    private static async Task<AdminFile> ReadFileAsync(string database, ulong id)
    {
        await using var connection = new MySqlConnection(database);
        await connection.OpenAsync();
        var now = PenaltyClock.Now();
        var counts = new Dictionary<PenaltyKind, int>();
        var active = new List<Penalty>();
        foreach (var kind in new[] { PenaltyKind.Ban, PenaltyKind.Mute, PenaltyKind.Warn })
        {
            await using (var command = new MySqlCommand($"SELECT COUNT(*) FROM {PenaltyRows.TableOf(kind)} WHERE player_steamid = @id", connection))
            {
                command.Parameters.AddWithValue("@id", id);
                counts[kind] = Convert.ToInt32(await command.ExecuteScalarAsync(), CultureInfo.InvariantCulture);
            }
            if (counts[kind] > 0) active.AddRange(await ReadRows(connection, kind, $"{PenaltyRows.ActiveOnly} AND player_steamid = @id", now, id));
        }
        return new AdminFile(counts[PenaltyKind.Ban], counts[PenaltyKind.Mute], counts[PenaltyKind.Warn], active);
    }

    // where: csak a kódban írt feltétel; ami az adminpanelről jön, paraméterként megy.
    private static async Task<List<Penalty>> ReadRows(MySqlConnection connection, PenaltyKind kind, string where, DateTime now, ulong id = 0)
    {
        await using var command = new MySqlCommand(PenaltyRows.Select(kind, where, RecordsShown), connection);
        command.Parameters.AddWithValue("@now", now);
        if (id != 0) command.Parameters.AddWithValue("@id", id);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<Penalty>();
        while (await reader.ReadAsync())
        {
            string Text(int at) => reader.IsDBNull(at) ? "" : Convert.ToString(reader.GetValue(at), CultureInfo.InvariantCulture) ?? "";
            rows.Add(PenaltyRows.Of(kind, reader.GetInt32(0), Text(1), Text(2), Text(3), Text(4), reader.GetInt32(5), reader.GetDateTime(6), reader.IsDBNull(7) ? null : reader.GetDateTime(7), Text(8), Text(9), now));
        }
        return rows;
    }
}
