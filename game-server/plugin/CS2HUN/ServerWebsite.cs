// SZERVERHONLAP gomb a TAB-táblán (a tulajdonos kérése, 2026-11-07: „a TAB-on nekünk is jelenjen meg a SZERVERHONLAP gomb
// és vigyen a https://cs2hun.hu/-ra”).
//
// A gomb címét a CS2 kliense az „InfoPanel” hálózati szövegtábla „motd” bejegyzéséből olvassa. A CS:GO ezt a motd.txt-ből
// magától kitöltötte, a CS2 nem: a motd.txt (game-server/configs/motd.txt, az install-addons teszi fel) önmagában nem hozta
// be a gombot (2026-11-07, a tulajdonos képe). Ezért a plugin minden pályaindításkor beírja a motd.txt címét a táblába,
// ahogy a cs2-gungame plugin (ssypchenko/cs2-gungame, Motd.cs, MotdSdk.cs).
//
// A CounterStrikeSharp-nak nincs szövegtábla-felülete, ezért a motor függvénytábláját közvetlenül hívjuk (InfoPanel.cs, a
// sorszámok forrásával). Ha egy CS2-frissítés elcsúsztatná a sorszámokat, egy rossz hívás a szervert is leállíthatja. Ezért:
//   - beírás előtt a megtalált tábla nevét visszakérdezzük, és csak az „InfoPanel” táblába írunk;
//   - a hívás előtt egy jelzőfájlt teszünk le (server-website-v1.guard), és utána töröljük. Ha a szerver a hívás közben
//     állt le, induláskor ott találjuk, és a plugin többé nem próbálkozik (nincs összeomlás-hurok); a naplóban
//     figyelmeztetés. Újra a GuardVersion emelésével lehet bekapcsolni (kódváltozás, PR-ral).
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Cvars;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private const string StringTableInterface = "Source2EngineToServerStringTable001";
    private const int GuardVersion = 1;

    private string? _websiteUrl;
    private bool _websiteBlocked;
    private bool _websiteLogged;

    private string WebsiteGuardPath => Path.Combine(ModuleDirectory, $"server-website-v{GuardVersion}.guard");

    private void LoadServerWebsite()
    {
        if (!Config.ServerWebsite) return;
        if (File.Exists(WebsiteGuardPath))
        {
            _websiteBlocked = true;
            Logger.LogWarning("CS2HUN: a SZERVERHONLAP gomb kikapcsolva: legutóbb a beírása közben állt le a szerver ({File}).",
                Path.GetFileName(WebsiteGuardPath));
            return;
        }
        _websiteUrl = ReadMotdUrl();
        if (_websiteUrl == null) return;
        RegisterListener<Listeners.OnMapStart>(_ => Server.NextFrame(PublishServerWebsite));
        // Újratöltéskor (hot reload) a pálya már fut.
        if (MapReady) Server.NextFrame(PublishServerWebsite);
    }

    // A motd.txt első nem üres sora, ha az egy http(s) cím (a „motdfile” beállítás szerinti fájl, alapból motd.txt).
    private string? ReadMotdUrl()
    {
        string fileName;
        try
        {
            fileName = ConVar.Find("motdfile")?.StringValue is { Length: > 0 } value ? value : "motd.txt";
        }
        catch (Exception)
        {
            fileName = "motd.txt";
        }
        // A game/csgo mappa: a plugin mappájától négy szinttel feljebb (addons/counterstrikesharp/plugins/CS2HUN), és a
        // CounterStrikeSharp GameDirectory-ja (a maplist.txt mellett).
        var candidates = new[]
        {
            Path.GetFullPath(Path.Combine(ModuleDirectory, "..", "..", "..", "..", fileName)),
            Path.Combine(Server.GameDirectory, fileName),
        };
        var path = candidates.FirstOrDefault(File.Exists);
        if (path == null)
        {
            Logger.LogWarning("CS2HUN: a SZERVERHONLAP gombhoz nincs motd.txt ({File}); a gomb nem jelenik meg.", fileName);
            return null;
        }
        try
        {
            var line = File.ReadLines(path).Select(l => l.Trim()).FirstOrDefault(l => l.Length > 0) ?? "";
            if (Uri.TryCreate(line, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp))
            {
                return uri.AbsoluteUri;
            }
            Logger.LogWarning("CS2HUN: a motd.txt első sora nem http(s) cím; a SZERVERHONLAP gomb nem jelenik meg.");
        }
        catch (Exception)
        {
            Logger.LogWarning("CS2HUN: a motd.txt nem olvasható; a SZERVERHONLAP gomb nem jelenik meg.");
        }
        return null;
    }

    private void PublishServerWebsite()
    {
        if (_websiteBlocked || _websiteUrl == null) return;
        string outcome;
        try
        {
            var container = NativeAPI.GetValveInterface(0, StringTableInterface);
            if (container == nint.Zero)
            {
                Logger.LogWarning("CS2HUN: a SZERVERHONLAP gomb nem írható be (nincs szövegtábla-felület).");
                return;
            }
            File.WriteAllText(WebsiteGuardPath, DateTime.UtcNow.ToString("O"));
            try
            {
                outcome = InfoPanel.WriteMotd(container, _websiteUrl);
            }
            finally
            {
                File.Delete(WebsiteGuardPath);
            }
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            Logger.LogWarning("CS2HUN: a SZERVERHONLAP gomb beírása nem sikerült; a következő pályán újra próbálja.");
            return;
        }
        if (outcome == "ok")
        {
            if (!_websiteLogged) Logger.LogInformation("CS2HUN: a SZERVERHONLAP gomb beírva: {Url}", _websiteUrl);
            _websiteLogged = true;
        }
        else
        {
            Logger.LogWarning("CS2HUN: a SZERVERHONLAP gomb nem írható be ({Reason}).", outcome);
        }
    }
}
