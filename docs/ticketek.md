# Ticketrendszer

A kód a `src/ticketManager.js`-ben (működés, kártyák) és a `src/tickets.js`-ben (adatbázis) van.

## Témák

A panelen négy téma látszik: Általános kérdés, Játékos jelentése, Ötlet/javaslat, Partnerség. Az ötletek 2026-12-22 óta itt
érkeznek, az elrejtett #ötletek szoba helyett. A „Felfüggesztés feloldása” téma csak a biztonsági privát üzenet gombjáról nyílik.
Új téma a `DEFAULT_CATEGORIES` listába kerül; a panelt a bot ettől magától újraküldi.

## Egy ticket útja

1. A tag kitölti az űrlapot, és nyílik egy privát csatorna. A kártyán ez áll: „Adminisztrátorra vár”.
2. Az „Átveszem” gombbal az admin magához veszi („Folyamatban”). A „Leadom” gombbal bármelyik admin visszaadhatja.
3. A „Lezárás” gombnál az admin beírhatja az eredményt. **Ezt a tag is megkapja privát üzenetben**, tehát belső megjegyzés ne
   kerüljön bele. A naplóba az átirat és a csatolmányok is bekerülnek, utána a csatorna törlődik.

## Emlékeztetők

A bot óránként megnézi a nyitott ticketeket. Egy várakozásról egyszer szól, és magától nem zár le semmit.

- Ha 24 órája a tag vár válaszra, a napló-csatornában szól a ticket kezelőjének, vagy ha nincs, a stábnak.
- Ha 48 órája a stáb vár a tagra, a ticketben szól a tagnak.

## Próbák

`node scripts/ticket-test/closing.js` és `node scripts/ticket-test/suspension.js`
