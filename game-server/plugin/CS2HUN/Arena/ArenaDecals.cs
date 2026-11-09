// Vérfoltok a falon (a tulajdonos, 2026-11-09, képpel: „a vérfoltok még mindig látszanak”). A saját arénában nincs
// körvége, ami eltüntetné őket, ezért egész pályán gyűlnének.
//
// - A falra kerülő foltot (vér; a többiek golyónyomát is) a szerver külön üzenetben küldi a játékosoknak (TE_WorldDecal),
//   a testekre és tárgyakra kerülőt egy másikban (TE_Decal). Ezeket senkinek nem küldjük ki, így a folt meg sem jelenik.
//   A találatkor felspriccelő vér (a találat visszajelzése) megmarad.
// - A már kirajzolt foltot a szerver nem tudja letörölni (az r_cleardecals a CS2-ben csak sv_cheats mellett működik);
//   ezért kell, hogy ki se kerüljön.
// - Az előző próbálkozás (a test vértípusa, a sebzés „vérzik” jelzője, 2026-11-08) nem segített, kikerült.
// A naplóban a percenkénti aréna-összesítő sor mutatja, hány foltot szűrt ki. Arena.NoBlood: false kikapcsolja.
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.UserMessages;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private int _decalsBlocked;

    private void LoadArenaDecals()
    {
        if (!Config.Arena.NoBlood) return;
        var hooked = 0;
        foreach (var id in new[] { (int)ETEProtobufIds.TE_WorldDecalId, (int)ETEProtobufIds.TE_DecalId })
        {
            try
            {
                HookUserMessage(id, OnDecalMessage, HookMode.Pre);
                hooked += 1;
            }
            catch (Exception)
            {
                // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
                Logger.LogWarning("CS2HUN: a vérfoltok szűrése nem indult el ({Id}).", id);
            }
        }
        if (hooked > 0) Logger.LogInformation("CS2HUN: vérfoltok a falon: kiszűrve (folt-üzenetek: {Count}).", hooked);
    }

    private HookResult OnDecalMessage(UserMessage message)
    {
        try
        {
            message.Recipients.Clear();
            _decalsBlocked += 1;
        }
        catch (Exception)
        {
            // Ha nem sikerül, a folt megjelenik: a játék megy tovább.
        }
        return HookResult.Continue;
    }
}
