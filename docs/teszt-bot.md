# Külön teszt Discord-szerver és tesztbot

Új parancs kipróbálása úgy, hogy a tagok nem látják, és az éles adatbázishoz nem ér hozzá. A Discord-oldal ingyenes; a tesztbot
a saját gépeden fut, csak addig, amíg próbálod.

## Egyszer kell beállítani

1. Discordban: bal oldalt **+** → **Saját létrehozása**. Név: pl. „CS2 HUN teszt”.
2. <https://discord.com/developers/applications> → **New Application** (pl. „CS2 HUN teszt”). Ne az éles bot alkalmazását használd!
3. **Bot** fül: kapcsold be a **Server Members Intent** és a **Message Content Intent** kapcsolót, majd **Reset Token**.
   A tokent csak a saját géped `.env` fájljába írd, chatbe vagy GitHubra soha.
4. **OAuth2** fül → URL Generator: `bot` és `applications.commands`, jogosultság: Administrator (ez csak a tesztszerver). A
   kapott címen hívd meg a botot a tesztszerverre.
5. A gépeden, a repó mappájában egy új `.env`:

   ```
   DISCORD_TOKEN=(a tesztbot tokenje)
   APPLICATION_ID=(a tesztalkalmazás azonosítója)
   GUILD_ID=(a tesztszerver azonosítója)
   RESTRICT_GUILD_ID=(ugyanaz)
   DATABASE_PROVIDER=sqlite
   REGISTER_GLOBAL_COMMANDS=0
   ```

6. `npm ci`, majd `npm start`.

## Amit tudni kell

- Az éles bot tokenjét és MySQL-adatait **soha** ne tedd a tesztbot `.env` fájljába: két bot futna ugyanazokon a krediteken.
- Néhány csatorna és rang azonosítója az éles szerveré (pl. rangválasztó, parancscsatornák). Ezek a funkciók a tesztszerveren
  nem működnek, vagy figyelmeztetést írnak a naplóba; a legtöbb a `.env`-ben átállítható (`.env.example`).
- A legtöbb módosításhoz nem kell tesztbot: a kamu Discordos próbák (`docs/gazdasagi-tesztek.md`) ugyanazt a kódot futtatják.
