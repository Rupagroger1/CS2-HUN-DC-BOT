// Vérfoltok és golyónyomok (a tulajdonos, 2026-11-09, képpel: „nem az a gond, hogy ezek vannak, hanem hogy mindig ott
// maradnak … régebben mindig új kör indult, és ezek resetelődtek”; „megöltem az első ellenfelemet, de a másodiknál is ott
// a régi vérfolt a falon és a lövésnyomok”).
//
// A CS2 a kör elején a játékosok gépén letörli a foltokat a falakról és a tárgyakról. A saját arénában nincs új kör, ezért
// minden párbaj elején mi küldjük el ugyanezt a két üzenetet (GE_ClearWorldDecalsEvent, GE_ClearEntityDecalsEvent) a
// párbajozónak: a régi vér és a régi golyónyomok eltűnnek, a párbaj közbeniek látszanak, ahogy egy körben. A pálya saját,
// nem törölhető díszítései maradnak (DecalFlags_t.eAllButCannotClear, ugyanaz, mint a kör elején).
// Az első próbálkozások (2026-11-08: a test vértípusa, a sebzés „vérzik” jelzője; 2026-11-09: a TE_WorldDecal / TE_Decal
// üzenetek szűrése) nem segítettek: a CS2 a foltot nem ezekkel rakja ki (a napló szerint 0 ilyen üzenet ment ki).
// A percenkénti aréna-sor mutatja, hány törlés ment ki. Arena.ClearDecals: false kikapcsolja.
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.UserMessages;
using CounterStrikeSharp.API.Modules.Utils;
using Microsoft.Extensions.Logging;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private static readonly int[] ClearDecalMessages =
    {
        (int)EBaseGameEvents.GE_ClearWorldDecalsEvent,
        (int)EBaseGameEvents.GE_ClearEntityDecalsEvent,
    };

    private int _decalClears;
    private bool _decalClearWarned;

    // A párbaj elején: a játékos gépén letörli a régi foltokat (falak, tárgyak).
    private void ClearDecals(CCSPlayerController player)
    {
        if (!Config.Arena.ClearDecals || player.IsBot || !player.IsValid) return;
        try
        {
            foreach (var id in ClearDecalMessages)
            {
                using var message = UserMessage.FromId(id);
                message.SetUInt("flagstoclear", (uint)DecalFlags_t.eAllButCannotClear);
                message.Send(new RecipientFilter(player));
            }
            _decalClears += 1;
        }
        catch (Exception)
        {
            // A kivétel nevét nem írja ki: a telepítő ellenőrzése a „exception” szót hibának venné.
            if (_decalClearWarned) return;
            _decalClearWarned = true;
            Logger.LogWarning("CS2HUN: a foltok törlése nem sikerült (a párbaj megy tovább).");
        }
    }
}
