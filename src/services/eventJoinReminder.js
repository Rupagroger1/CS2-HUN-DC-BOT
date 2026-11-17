// Jelentkezési emlékeztető a Community Eventhez (a tulajdonos kérése, 2026-11-03): aki összegyűjtötte a jelentkezéshez
// kellő pontot, de még nem jelentkezett, egyszer privát üzenetet kap a bottól. Sokan ugyanis elérik a pontot, de nem
// tudják, hogy a gombot is meg kell nyomni.
//
// - 2 percenként fut; egy körben legfeljebb 5 üzenet megy ki, köztük 2 mp szünettel, hogy a bot ne tűnjön tömeges
//   üzenetküldőnek (az induláskori „hátralék” így is kb. fél óra alatt kimegy). Éjfél és reggel 8 között (budapesti idő)
//   nem küld, a reggeli kör pótolja.
// - Csak a szerveren lévő, nem bot, elég régi fiókú (a feltétel szerinti) tag kap, aki még nincs bent. Mindenki eventenként
//   egyszer: a nyilvántartás az event állapotában van (joinReminders), így újraindítás után sem megy ki újra. Ha a tag
//   privát üzenetei zárva vannak, vagy a Discord szerint nincs közös szerverük a bottal (pl. közben kilépett), azt is
//   megjegyzi (nem próbálja újra, és a sorban utána következőket sem tartja fel); hálózati hibánál a következő kör
//   újrapróbálja.
// - Az üzenetben nincs jelentkezés gomb: a bot csak a saját szerveréről fogad gombnyomást (RESTRICT_GUILD_ID), ezért egy
//   linkgomb visz a nyereményjáték posztjára, ott egy kattintás a jelentkezés.
// - Egy körről egy sor kerül a #log-ba (kik kapták meg).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { getGiveawayById, listEntries } = require('../giveaways');
const { accountCreatedAt } = require('./activityGiveaway');
const { filterRealMembers } = require('./memberDirectory');
const { prizeLabel } = require('./eventPrize');

const DEFAULT_INTERVAL_MS = 2 * 60 * 1000;
const DEFAULT_BATCH_SIZE = 5;
const DEFAULT_GAP_MS = 2000;
const MEMBER_FETCH_LIMIT = 10;
const QUIET_FROM_HOUR = 0;
const QUIET_TO_HOUR = 8;
// Ezekkel a hibákkal a tagnak most sem és később sem lehet privát üzenetet küldeni: megjegyezzük, és megyünk tovább.
// 50007: zárt privát üzenetek; 50278: nincs közös szerver (2026-11-07: ez korábban átmeneti hibának számított, ezért
// minden kör ennél a tagnál megállt, és a sorban utána következők nem kapták meg az emlékeztetőt).
const UNREACHABLE_CODES = new Set([50007, 50278]);

const BUDAPEST_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Budapest', hour: 'numeric', hourCycle: 'h23' });

function budapestHour(now) {
  return Number.parseInt(BUDAPEST_HOUR.format(new Date(now)), 10);
}

function isQuietTime(now) {
  const hour = budapestHour(now);
  return hour >= QUIET_FROM_HOUR && hour < QUIET_TO_HOUR;
}

const unix = (ms) => Math.floor(ms / 1000);

function postUrl(giveaway) {
  return `https://discord.com/channels/${giveaway.guild_id}/${giveaway.channel_id}/${giveaway.message_id}`;
}

// Az emlékeztető üzenete: miért kapja, hány pontja van, mennyi jegy jár, és hogyan jelentkezhet.
function buildReminder({ activity, state, giveaway, standing, guildName }) {
  const prize = String(giveaway.prize ?? '').replace(/^★\s*/, '');
  const embed = new EmbedBuilder()
    .setColor(0xf97316)
    .setTitle('🎟️ Megvan a pontod a Community Eventhez!')
    .setDescription([
      `A **${guildName}** szerveren összegyűjtötted a jelentkezéshez kellő **${state.minPoints} aktivitási pontot** `
        + `(most **${standing.points} pont**), de még **nem vagy bent a sorsolásban** a **${prizeLabel(prize)}** nyereményért.`,
      '',
      '**Így jelentkezhetsz:** kattints a lenti gombra, és a nyereményjáték posztján nyomd meg a **Jelentkezés / állásom** '
        + 'gombot. Ennyi, és bent vagy.',
      '',
      `Ha most jelentkezel: ${activity.ticketText(state, standing)}.`,
      `Sorsolás: <t:${unix(state.endTime)}:F> (<t:${unix(state.endTime)}:R>).`,
    ].join('\n'))
    .setFooter({ text: 'Ezt az üzenetet csak egyszer kapod meg. Az állásod a szerveren: /event · toplista: /event-toplista' });
  const components = [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel('Jelentkezés a nyereményjátékban')
      .setEmoji('🎟️')
      .setURL(postUrl(giveaway)),
  )];
  return { embeds: [embed], components };
}

class EventJoinReminder {
  constructor(manager, {
    intervalMs = DEFAULT_INTERVAL_MS,
    batchSize = DEFAULT_BATCH_SIZE,
    gapMs = DEFAULT_GAP_MS,
    warn = (text) => console.warn(text),
  } = {}) {
    this.manager = manager;
    this.intervalMs = intervalMs;
    this.batchSize = batchSize;
    this.gapMs = gapMs;
    this.warn = warn;
    this.timer = null;
    this.running = null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.run().catch((error) => this.warn(`giveaway: a jelentkezési emlékeztető hibára futott: ${error.message}`));
    }, this.intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // Egy kör: minden futó aktivitási eventben kiküldi a soron következő emlékeztetőket. Visszatérés: a kiküldöttek
  // ({ giveawayId, sent: [userId], closed: [userId] } eventenként). Egyszerre csak egy kör fut.
  run(now = Date.now()) {
    if (!this.running) {
      this.running = this.runOnce(now).finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  async runOnce(now) {
    if (isQuietTime(now)) return [];
    const { activity } = this.manager;
    const results = [];
    for (const state of [...activity.states.values()]) {
      if (!activity.isOpen(state)) continue;
      // eslint-disable-next-line no-await-in-loop
      const result = await this.remindFor(state).catch((error) => {
        this.warn(`giveaway: a jelentkezési emlékeztető nem futott le (${state.giveawayId}): ${error.message}`);
        return null;
      });
      if (result) results.push(result);
    }
    return results;
  }

  // A soron következő tagok (a legtöbb ponttal kezdve), akiknek megvan a pontjuk, még nincsenek bent, és nem kaptak még
  // emlékeztetőt.
  async candidatesFor(state, guild, giveaway) {
    const { activity } = this.manager;
    const ranking = await activity.ranking(state);
    const reached = ranking.list.filter((entry) => entry.points >= state.minPoints && !activity.wasReminded(state, entry.userId));
    if (!reached.length) return [];
    const entered = new Set((await listEntries(giveaway.id)).map((entry) => String(entry.userId)));
    return filterRealMembers(guild, reached.filter((entry) => !entered.has(entry.userId)));
  }

  async remindFor(state) {
    const { activity, client } = this.manager;
    const guild = client.guilds?.cache?.get(state.guildId) ?? null;
    const giveaway = await getGiveawayById(state.giveawayId);
    if (!guild || !giveaway || giveaway.status !== 'active' || !giveaway.message_id || !giveaway.channel_id) return null;

    const candidates = await this.candidatesFor(state, guild, giveaway);
    const sent = [];
    const closed = [];
    let fetches = 0;
    for (const candidate of candidates) {
      if (sent.length + closed.length >= this.batchSize) break;
      let member = guild.members.cache.get(candidate.userId) ?? null;
      if (!member && fetches < MEMBER_FETCH_LIMIT) {
        fetches += 1;
        // eslint-disable-next-line no-await-in-loop
        member = await guild.members.fetch(candidate.userId).catch(() => null);
      }
      if (!member || member.user?.bot) continue;
      if (accountCreatedAt(member.user) + state.minAccountAgeMs > Date.now()) continue;
      // Friss állás közvetlenül küldés előtt (a rangsor legfeljebb egy perces; közben jelentkezhetett is).
      // eslint-disable-next-line no-await-in-loop
      const standing = await activity.standingOf(state, candidate.userId);
      if (standing.points < state.minPoints) continue;
      // eslint-disable-next-line no-await-in-loop
      if ((await listEntries(giveaway.id)).some((entry) => String(entry.userId) === candidate.userId)) continue;

      if (sent.length + closed.length > 0 && this.gapMs > 0) {
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { setTimeout(resolve, this.gapMs); });
      }
      try {
        // eslint-disable-next-line no-await-in-loop
        await member.user.send(buildReminder({ activity, state, giveaway, standing, guildName: guild.name }));
        sent.push(candidate.userId);
      } catch (error) {
        if (UNREACHABLE_CODES.has(Number(error?.code))) {
          closed.push(candidate.userId);
        } else {
          // Átmeneti hiba: most abbahagyjuk, a következő kör újrapróbálja (az eddigieket elmentjük).
          this.warn(`giveaway: a jelentkezési emlékeztető nem ment ki (${candidate.userId}): ${error.message}`);
          break;
        }
      }
    }
    if (!sent.length && !closed.length) return null;

    await activity.markReminded(state, [...sent, ...closed]).catch((error) => {
      // A memóriában megvan (ebben a futásban nem megy ki újra); a percenkénti mentés újrapróbálja.
      this.warn(`giveaway: az emlékeztetők mentése sikertelen (${state.giveawayId}): ${error.message}`);
    });
    await this.manager.logGiveawayEvent?.({
      guildId: state.guildId,
      title: 'Event-emlékeztető kiküldve',
      description: 'Megvan a jelentkezéshez kellő pontjuk, de még nem jelentkeztek: privát üzenetben szólt nekik a bot.',
      color: 0xf97316,
      fields: [
        { name: 'Megkapta', value: sent.length ? sent.map((id) => `<@${id}>`).join(', ').slice(0, 1024) : '-', inline: false },
        closed.length
          ? { name: 'Zárt vagy nem elérhető privát üzenet (nem ment ki)', value: closed.map((id) => `<@${id}>`).join(', ').slice(0, 1024), inline: false }
          : null,
        { name: 'Nyeremény', value: String(giveaway.prize ?? '-').slice(0, 1024), inline: false },
      ].filter(Boolean),
    }).catch(() => {});
    return { giveawayId: state.giveawayId, sent, closed };
  }
}

module.exports = {
  EventJoinReminder,
  buildReminder,
  isQuietTime,
};
