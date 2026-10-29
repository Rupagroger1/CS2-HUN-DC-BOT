# Aktivitási nyereményjáték

Olyan nyereményjáték, amelyre csak az jelentkezhet, aki a kihirdetés óta elég aktív volt a szerveren. A sorsolás a
megszokott módon, véletlenszerűen megy, de a nagyon aktívak legfeljebb háromszoros esélyt kapnak (jegyek).

## Indítás

A `/nyereményjáték` (Támogatók, adminok) vagy az `/admin nyereményjáték indítás` parancs **`pontküszöb`** opciójával:

```
/nyereményjáték nyeremény: Ursus Knife | Vanilla  időtartam: 1 hét  pontküszöb: 100  kép: <a hirdetés képe>
```

Az időtartam a kihirdetés pillanatától számít (pl. szombat 18:00 → a következő szombat 18:00). Ha a `pontküszöb` üres,
a nyereményjáték a régi módon működik, feltétel nélkül.

## Szabályok

| | |
| --- | --- |
| **Pont** | 1 üzenet = 1 pont, 3 perc voice = 1 pont, csak a kihirdetés után gyűjtött számít |
| **Érvényes üzenet** | az XP szabályai szerint: legalább 8 karakter, 10 percen belül nem ismétlés, 20 mp-enként csak egy számít; a válasz-üzenet (reply) is |
| **Érvényes voice** | ami XP-t ér: nem némítva, nem egyedül, nem az AFK-szobában |
| **Jelentkezés** | a gomb csak az elért ponttal vesz fel; addig privát üzenetben megmutatja az állást (hány pont van meg, mennyi hiányzik, meddig lehet gyűjteni) |
| **Jegyek** | a küszöb 1× = 1 jegy, 2× = 2 jegy, 3× vagy több = 3 jegy (a sorsoláskori pont számít) |
| **Fiók** | legalább 30 napos Discord-fiók (a friss, kamu fiókok ellen) |
| **Sorsolás** | a jegyek arányában; aki közben kilépett a szerverről, kimarad |

A poszton látszik a feltétel és az, hogy hányan vannak már bent. A végén a bot kihirdeti a nyertest (a jogosultak és a
jegyek számával), a #log-ba pedig a nyertes állása is bekerül (pont, üzenet, voice, jegy).

## Adminoknak

- `/admin nyereményjáték jelentkezők`: minden jelentkező pontja és jegye (futó játéknál az élő, lezártnál a sorsoláskori
  állás), a teljes lista TXT-ben.
- `/admin nyereményjáték újrasorsolás`: a jegyek szerint sorsol újra, a korábbi nyertes és a kilépettek nélkül.
- `/admin nyereményjáték befejezés`: azonnali lezárás és sorsolás.

## Működés

- `src/services/activityGiveaway.js`: a pontszámítás, a jelentkezési feltétel és a súlyozott sorsolás.
- Az üzeneteket a bot memóriában számolja, és percenként (meg leállításkor) menti; egy váratlan újraindítás legfeljebb az
  utolsó perc üzeneteit veszítheti el. A voice-pontok a `user_stats.voice_seconds` növekedéséből jönnek: a kihirdetéskor
  a bot mindenki állását elmenti, és a különbség számít.
- Minden az `app_state` táblában van (`giveaway_activity:<id>`, `giveaway_activity_base:<id>`), az adatbázis szerkezete
  nem változott.
- Ha az adatbázis nem érhető el, a gomb hibát jelez, és senkit nem vesz fel ellenőrzés nélkül.

## Próba

```
node scripts/giveaway-test/activity.js             # a teljes forgatókönyv kamu szerveren (a CI is futtatja)
SHOW_TEXTS=1 node scripts/giveaway-test/activity.js # a poszt és a válaszok szövegével
```

Ellenőrzi: indítás, a poszt és a #log, pont nélküli kattintás, az üzenetszabályok (rövid, ismételt, túl gyors, reply,
@everyone, rendszer- és botüzenet), voice- és vegyes pontok, fiatal fiók, ismételt kattintás, újraindítás utáni folytatás,
adatbázis-hiba, jegyek, a vége utáni üzenet, kilépett jelentkező, lezárás és kihirdetés, újrasorsolás, jelentkezőlista,
a súlyozás aránya (6000 sorsolással), és hogy a feltétel nélküli nyereményjáték változatlanul működik.
