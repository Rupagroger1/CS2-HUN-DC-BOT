// A „Felfüggesztés feloldása” ticket (2026-11-17): a felfüggesztési privát üzenet „Feloldás kérése” gombja privát üzenetből
// nyitja az űrlapot, a ticket a szerveren nyílik (csak a tag és a stáb látja), a nyilvános ticketpanelen nem látszik.
// Valódi ticketkezelő és valódi ticket-SQL (memóriás SQLite, a gazdasági próbák keretével), kamu Discord-objektumokkal.
// Futtatás: node scripts/ticket-test/suspension.js
const { boot, createRunner, src } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 5 });
  const { check, section, finish } = createRunner(env);
  const TicketManager = require(src('ticketManager.js'));
  const { buildSecurityHoldMessage } = require(src('services/securityNotice.js'));

  const GUILD_ID = '900000000000000001';
  const STAFF_ROLE = '900000000000000002';
  const BOT_ID = '900000000000000003';
  let channelCounter = 0;
  const channels = new Map();
  const members = new Map();
  const guild = {
    id: GUILD_ID,
    name: 'Counter-Strike 2 Hungary',
    roles: { everyone: { id: GUILD_ID } },
    members: {
      me: { id: BOT_ID },
      cache: members,
      async fetch(id) {
        if (!members.has(id)) throw Object.assign(new Error('Unknown Member'), { code: 10007 });
        return members.get(id);
      },
    },
    channels: {
      cache: channels,
      async fetch(id) { return channels.get(id) ?? null; },
      async create(options) {
        channelCounter += 1;
        const channel = {
          id: `91000000000000${String(channelCounter).padStart(4, '0')}`,
          name: options.name,
          options,
          sent: [],
          async send(payload) { channel.sent.push(payload); return payload; },
          async setName(name) { channel.name = name; },
          async delete() { channels.delete(channel.id); },
        };
        channels.set(channel.id, channel);
        return channel;
      },
    },
  };
  const client = {
    user: { id: BOT_ID },
    guilds: { cache: new Map([[GUILD_ID, guild]]), async fetch() { return guild; } },
  };
  const manager = new TicketManager(client, { guildId: GUILD_ID, supportRoleIds: [STAFF_ROLE] });

  const makeUser = (id, username) => ({ id, username, tag: username, toString: () => `<@${id}>` });
  const addMember = (user) => members.set(user.id, { id: user.id, user, displayName: user.username });

  // Privát üzenetből (guild nélkül) a „Feloldás kérése” gomb, majd az űrlap elküldése.
  async function openFromDm(user, values, customId = TicketManager.SUSPENSION_TICKET_BUTTON_ID) {
    let modal = null;
    await manager.handleButton({
      customId, guild: null, guildId: null, user, async showModal(built) { modal = built.toJSON(); }, async reply() {},
    });
    if (!modal) return { modal: null, reply: null };
    const submit = {
      customId: modal.custom_id,
      guild: null,
      guildId: null,
      user,
      deferred: false,
      replied: false,
      reply: null,
      fields: { getTextInputValue: (id) => values[id] ?? '' },
      async deferReply() { submit.deferred = true; },
      async editReply(payload) { submit.reply = payload; },
    };
    await manager.handleModal(submit);
    return { modal, reply: submit.reply };
  }

  await section('TS1 a privát üzenet gombja a felfüggesztési ticket űrlapját nyitja', async () => {
    const dm = buildSecurityHoldMessage({ guild: { id: GUILD_ID, name: guild.name, iconURL: () => null }, member: { user: {} }, kind: 'young' });
    const buttons = dm.components[0].toJSON().components;
    check('a DM-ben „Feloldás kérése” gomb, a felfüggesztési ticket azonosítójával', buttons.some((button) => button.label === 'Feloldás kérése'
      && button.custom_id === TicketManager.SUSPENSION_TICKET_BUTTON_ID), JSON.stringify(buttons));
    check('a DM szövege a gombra mutat', /Feloldás kérése/.test(JSON.stringify(dm.embeds[0].toJSON())));
    check('a ticketkezelő fogadja privát üzenetből a gombot és az űrlapot', manager.isDmTicketInteraction('ticket:create:suspension')
      && manager.isDmTicketInteraction('ticket:modal:create:suspension'));
    check('a többi kategóriát privát üzenetből nem fogadja', !manager.isDmTicketInteraction('ticket:create:general')
      && !manager.isDmTicketInteraction('ticket:modal:create:cheater-report') && !manager.isDmTicketInteraction('ticket:close'));
    const model = manager.buildPanelModel(Buffer.from('banner'));
    check('a nyilvános ticketpanelen nem látszik (4 kategória marad)', model.categories.length === 4
      && !model.categories.some((category) => category.id === 'suspension'), model.categories.map((category) => category.id).join(', '));
  });

  await section('TS2 nyitás privát üzenetből: privát ticket a szerveren, link a válaszban', async () => {
    const user = makeUser('920000000000000001', 'Ricsike');
    addMember(user);
    const { modal, reply } = await openFromDm(user, { ticket_reason: 'Új fiók, a régit feltörték.', ticket_source: 'Barátom, Zsolt' });
    const inputs = (modal?.components ?? []).map((row) => row.components[0]);
    check('az űrlap: indoklás (kötelező) és „honnan ismersz” (nem kötelező)', inputs.length === 2 && inputs[0].required !== false && inputs[1].required === false
      && modal.title === 'Felfüggesztés feloldása', JSON.stringify(modal));
    const channel = [...channels.values()].at(-1);
    check('a ticket csatornája létrejött a szerveren, 🛡️ jellel', Boolean(channel) && channel.name.startsWith('🛡️┃'), channel?.name);
    const overwrites = channel?.options.permissionOverwrites ?? [];
    check('csak a tag, a stáb és a bot látja', overwrites.some((entry) => entry.id === GUILD_ID && entry.deny?.length)
      && overwrites.some((entry) => entry.id === user.id && entry.allow?.length) && overwrites.some((entry) => entry.id === STAFF_ROLE && entry.allow?.length),
    JSON.stringify(overwrites.map((entry) => entry.id)));
    check('a nyitókártya kiment a csatornába, az indoklással', channel?.sent.length === 1 && /Új fiók, a régit feltörték/.test(JSON.stringify(channel.sent[0])));
    const buttons = reply?.components?.[0]?.toJSON?.().components ?? [];
    check('a válaszban a ticket linkje (gomb is)', /A ticketed elkészült/.test(reply?.content ?? '')
      && buttons.some((button) => button.url === `https://discord.com/channels/${GUILD_ID}/${channel?.id}`), JSON.stringify(reply));
    const stored = await env.database.initDatabase().then((db) => db.get('SELECT category, status FROM tickets WHERE channel_id = ?', channel.id));
    check('az adatbázisban: felfüggesztési ticket, nyitva', stored?.category === 'suspension' && stored?.status === 'open', JSON.stringify(stored));

    const again = await openFromDm(user, { ticket_reason: 'Még egyszer' });
    check('második nyitás: a meglévő ticketre mutat, nem nyit újat', /Már van egy nyitott ticketed/.test(again.reply?.content ?? '') && channels.size === 1, again.reply?.content);
  });

  await section('TS3 aki nincs a szerveren, nem nyithat; más kategória privát üzenetből elavult', async () => {
    const stranger = makeUser('920000000000000002', 'Kilepett');
    const before = channels.size;
    const { reply } = await openFromDm(stranger, { ticket_reason: 'Engedjetek be' });
    check('nem tag: érthető üzenet, nincs csatorna', /tagja kell legyél/.test(reply?.content ?? '') && channels.size === before, reply?.content);
    const member = makeUser('920000000000000003', 'Masik');
    addMember(member);
    const submit = {
      customId: 'ticket:modal:create:general', guild: null, user: member, fields: { getTextInputValue: () => 'x' },
      async deferReply() {}, async editReply(payload) { submit.reply = payload; },
    };
    await manager.handleModal(submit);
    check('általános ticket privát üzenetből nem nyílik', /elavult/.test(submit.reply?.content ?? '') && channels.size === before, submit.reply?.content);
  });

  finish();
})().catch((error) => { process.stderr.write(`TESZT HIBA ${error.stack || error}\n`); process.exit(1); });
