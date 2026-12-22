// A ticket lezárása: az átirat és a beküldött fájlok a naplóba kerülnek, és a csatorna csak ezután törlődik.
// Valódi ticketkezelő és valódi ticket-SQL (memóriás SQLite, a gazdasági próbák keretével), kamu Discord-objektumokkal.
// Futtatás: node scripts/ticket-test/closing.js
const { Collection } = require('discord.js');
const { boot, createRunner, src } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 6 });
  const { check, section, expectConsole, finish } = createRunner(env);
  const TicketManager = require(src('ticketManager.js'));
  const { createTicketRecord, getTicketByChannel } = require(src('tickets.js'));

  const GUILD_ID = '900000000000000001';
  const STAFF_ROLE = '900000000000000002';
  const BOT_ID = '900000000000000003';
  const LOG_ID = '900000000000000004';
  const channels = new Collection();
  const guild = {
    id: GUILD_ID,
    premiumTier: 0,
    roles: { cache: new Collection() },
    channels: { cache: channels, async fetch(id) { return channels.get(id) ?? null; } },
  };
  const makeChannel = (id) => {
    const channel = {
      id,
      name: `csatorna-${id.slice(-3)}`,
      guild,
      deletable: true,
      deleted: false,
      sent: [],
      history: [],
      failSend: 0,
      failFetch: 0,
      isTextBased: () => true,
      permissionOverwrites: { async edit() {} },
      async send(payload) {
        if (channel.failSend > 0) { channel.failSend -= 1; throw new Error('próba: a Discord nem fogadta'); }
        channel.sent.push(payload);
        return payload;
      },
      async delete() { channel.deleted = true; channels.delete(id); },
      messages: {
        async fetch({ limit, before }) {
          if (channel.failFetch > 0) { channel.failFetch -= 1; throw new Error('próba: 503'); }
          const newestFirst = [...channel.history].reverse().filter((message) => !before || BigInt(message.id) < BigInt(before));
          return new Collection(newestFirst.slice(0, limit).map((message) => [message.id, message]));
        },
      },
    };
    channels.set(id, channel);
    return channel;
  };
  const log = makeChannel(LOG_ID);
  const manager = new TicketManager({ user: { id: BOT_ID }, guilds: { cache: new Map([[GUILD_ID, guild]]) } }, {
    guildId: GUILD_ID, supportRoleIds: [STAFF_ROLE], logChannelId: LOG_ID,
  });

  // A Discord fájlkiszolgálója.
  const files = new Map();
  let failDownloads = 0;
  globalThis.fetch = async (url) => {
    if (failDownloads > 0) { failDownloads -= 1; throw new Error('próba: hálózati hiba'); }
    const data = files.get(url);
    return data ? { ok: true, status: 200, arrayBuffer: async () => data } : { ok: false, status: 404 };
  };

  const owner = { id: '920000000000000001', username: 'bejelento' };
  const admin = { id: '920000000000000009', username: 'admin' };
  let messageId = 930000000000000000n;
  const say = (channel, author, content, attachments = []) => {
    messageId += 1n;
    channel.history.push({
      id: String(messageId),
      createdTimestamp: Date.now(),
      content,
      author,
      member: { displayName: author.username },
      attachments: new Collection(attachments.map(({ name, size, data }, index) => {
        const url = `https://cdn.example/${messageId}/${index}/${name}`;
        files.set(url, Buffer.from(data ?? name));
        return [`${messageId}${index}`, { id: `${messageId}${index}`, name, size: size ?? 1000, url }];
      })),
    });
  };
  let number = 0;
  async function openTicket() {
    number += 1;
    const channel = makeChannel(`91000000000000${String(number).padStart(4, '0')}`);
    await createTicketRecord({
      guildId: GUILD_ID, channelId: channel.id, ticketNumber: number, userId: owner.id, category: 'cheater-report', metadata: {},
    });
    return channel;
  }
  // Megvárja a műveletet, közben az óra is megy (ismételt próbálkozások közti szünet).
  async function settled(promise) {
    let done = false;
    promise.finally(() => { done = true; }).catch(() => {});
    await env.until(() => done);
    return promise;
  }
  const close = (channel) => settled(manager.closeTicket({ guild, channelId: channel.id, closedBy: admin, reason: 'megoldva' }));
  const transcriptOf = (payload) => payload.files[0].attachment.toString('utf8');
  const logged = () => log.sent.splice(0);

  await section('TL1 átirat és csatolmányok a naplóban, utána törlődik a csatorna', async () => {
    const channel = await openTicket();
    say(channel, owner, 'Ez a játékos falon át lő, itt a felvétel.', [{ name: 'képernyő kép.png', data: 'KEP' }, { name: 'demo.dem', data: 'DEMO' }]);
    say(channel, admin, 'Köszönjük, megnézzük.');
    const result = await close(channel);
    const sent = logged();
    check('a lezárás sikeres', result.success && !result.archiveError);
    check('a naplóba két bejegyzés ment: a fájlok és az összegző', sent.length === 2, String(sent.length));
    const uploaded = sent[0]?.files ?? [];
    check('mindkét fájl tartalma megvan, olvasható névvel', uploaded.map((file) => `${file.name}=${file.attachment}`).join() === '01-képernyő_kép.png=KEP,02-demo.dem=DEMO',
      uploaded.map((file) => file.name).join());
    check('az átirat a fájlok nevére hivatkozik', transcriptOf(sent[1]).includes('📎 01-képernyő_kép.png') && transcriptOf(sent[1]).includes('📎 02-demo.dem')
      && transcriptOf(sent[1]).includes('Ez a játékos falon át lő'));
    check('a csatorna még él (8 mp)', !channel.deleted);
    await env.advance(9_000);
    check('majd törlődik', channel.deleted);
  });

  await section('TL2 átmeneti hibák: újra próbálja', async () => {
    const channel = await openTicket();
    say(channel, owner, 'Kép:', [{ name: 'a.png' }]);
    channel.failFetch = 2;
    failDownloads = 2;
    log.failSend = 2;
    const result = await close(channel);
    check('mind a naplóba került', !result.archiveError && logged().length === 2);
    await env.advance(9_000);
    check('a csatorna törlődött', channel.deleted);
  });

  await section('TL3 tartós hiba: a csatorna megmarad, a Lezárás gomb újra megpróbálja', async () => {
    const channel = await openTicket();
    say(channel, owner, 'Bizonyíték', [{ name: 'b.png' }]);
    failDownloads = 100;
    expectConsole(/Ticket lezárás naplózása sikertelen/);
    const result = await close(channel);
    await env.advance(60_000);
    check('a ticket lezárt, de a csatorna megmaradt', result.success && Boolean(result.archiveError) && !channel.deleted
      && (await getTicketByChannel(GUILD_ID, channel.id)).status === 'closed');
    check('a csatornában ott az értesítés', /nem sikerült a naplóba menteni/.test(channel.sent.at(-1)?.content ?? ''), JSON.stringify(channel.sent.at(-1)));
    failDownloads = 0;
    logged();
    const interaction = {
      customId: 'ticket:close', guild, channelId: channel.id, user: admin, reply: async () => {}, deferReply: async () => {},
      member: { roles: { cache: new Collection([[STAFF_ROLE, {}]]) } }, memberPermissions: { has: () => true },
      async editReply(payload) { this.answer = payload.content; },
    };
    await settled(manager.handleCloseRequest(interaction));
    check('a gomb újra megpróbálta, és sikerült', logged().length === 2 && /Az átirat mentve/.test(interaction.answer ?? ''), interaction.answer);
    await env.advance(9_000);
    check('ezután törlődik', channel.deleted);
  });

  await section('TL4 két admin egyszerre zárja: a mentés közben nem törlődik', async () => {
    const channel = await openTicket();
    say(channel, owner, 'Kép', [{ name: 'c.png' }]);
    failDownloads = 1;
    const first = manager.closeTicket({ guild, channelId: channel.id, closedBy: admin });
    await env.advance(500);
    const second = await settled(manager.closeTicket({ guild, channelId: channel.id, closedBy: owner }));
    check('a második „már lezárult” választ kap, a csatorna él', second.code === 'already_closed' && !channel.deleted);
    await settled(first);
    check('egy összegző ment a naplóba, a képpel', logged().length === 2);
    await env.advance(9_000);
    check('a végén törlődött', channel.deleted);
  });

  await section('TL5 túl nagy fájl, sok fájl, hosszú beszélgetés', async () => {
    const channel = await openTicket();
    say(channel, owner, 'Nagy felvétel', [{ name: 'nagy.mp4', size: 60 * 1024 * 1024 }]);
    for (let i = 0; i < 12; i += 1) say(channel, owner, '', [{ name: `k${i}.png` }]);
    for (let i = 0; i < 1100; i += 1) say(channel, admin, `sor ${i}`);
    const result = await close(channel);
    const sent = logged();
    check('12 kép két üzenetben (10 + 2)', !result.archiveError && sent.length === 3 && sent[0].files.length === 10 && sent[1].files.length === 2);
    const text = transcriptOf(sent[2]);
    check('a túl nagy fájl jelölve van', text.includes('nagy.mp4 (túl nagy, 60 MB: nincs elmentve)') && /1 túl nagy csatolmány/.test(JSON.stringify(sent[2].components[0].toJSON())));
    check('az 1100 üzenet mind benne van', text.includes('sor 0') && text.includes('sor 1099'));
    await env.advance(9_000);
  });

  finish();
})();
