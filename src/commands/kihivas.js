// /kihívás – 1v1 párbaj-sorozat a CS2 szerveren, kreditre (a tulajdonos kérése, 2026-11-18). A sorozat menete és a pénz
// kezelése: src/services/arenaChallenges.js; a kártya: src/services/challengeCard.js; a játékszerver oldala:
// game-server/plugin/CS2HUN/Arena/ChallengeSync.cs.
//
// Menet a Discordon: a kihívó megadja az ellenfelet, a tétet és hogy hány győzelemig tart (1, 2 vagy 3). Mindkettőjüknek
// össze kell kötnie a Steam-fiókját a /párosítás paranccsal, és a szervernek elérhetőnek kell lennie. A kihívó tétje rögtön
// levonódik; az ellenfél 5 percig fogadhatja el (az ő tétje is levonódik) vagy utasíthatja el, a kihívó visszavonhatja.
// Elfogadás után a kártya élőben mutatja a gyülekezést, az állást és az eredményt; a gyülekezés alatt bármelyikük
// lemondhatja (mindkét tét visszajár).
const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
} = require('discord.js');
const { addCredits, removeCredits, getCreditBalance } = require('../services/economy');
const { cardDisplayName } = require('../services/cardText');
const { getLinkedSteamId } = require('../services/steamLinkService');
const { renderChallengeCard } = require('../services/challengeCard');
const { GATHER_MS, MAX_MS } = require('../services/arenaChallenges');
const { formatNumber, loadAvatarImage } = require('../services/leaderboardCard');

const ACCEPT_TIMEOUT_MS = 5 * 60_000;
const AVATAR_TIMEOUT_MS = 2500;
const GRANT_RETRY_DELAY_MS = 400;

const pendingUsers = new Set();
const messages = new Map(); // kihívás azonosító → Discord-üzenet (ha a bot ezt a példányt küldte vagy már előkereste)
const avatars = new Map(); // Discord-azonosító → profilkép (vagy null)
const collectors = new Map();
let attachedService = null;

function getMaxStake() {
  const parsed = Number.parseInt(process.env.CASINO_MAX_STAKE ?? '25000', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : Infinity;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function grantCredits(guildId, userId, amount, context) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await addCredits(guildId, userId, amount);
      return true;
    } catch (error) {
      if (attempt === 2) {
        console.error(`Kihívás: nem sikerült jóváírni ${amount} kreditet (${context}, userId=${userId}): ${error.message}`);
        return false;
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(GRANT_RETRY_DELAY_MS);
    }
  }
  return false;
}

// A kártyára kerülő név: díszbetűs becenévnél a Discord-felhasználónév (cardText.js).
function displayName(member, user) {
  return cardDisplayName(member, user, 'Ismeretlen');
}

async function avatarOf(client, discordId) {
  if (avatars.has(discordId)) return avatars.get(discordId);
  const user = await client?.users?.fetch?.(discordId).catch(() => null);
  const image = user ? await loadAvatarImage(user.displayAvatarURL?.({ extension: 'png', size: 256 }), AVATAR_TIMEOUT_MS).catch(() => null) : null;
  avatars.set(discordId, image ?? null);
  return image ?? null;
}

function connectUrl(client) {
  const url = client?.arenaServer?.connectUrl ?? client?.arenaServer?.pageUrl ?? null;
  return /^https:\/\//.test(String(url ?? '')) ? url : null;
}

const PHASE_LABEL = { pending: 'Kihívás', gathering: 'Gyülekező', live: 'Élő', won: 'Győzelem', closed: 'Lezárva' };

function altOf(view) {
  const parts = [
    'Kihívás',
    PHASE_LABEL[view.phase],
    `A: ${view.a.name}`,
    `B: ${view.b.name}`,
    `Állás: ${view.score?.a ?? 0}–${view.score?.b ?? 0}`,
    `Első: ${view.firstTo}`,
    `Tét: ${formatNumber(view.stake)}`,
  ];
  if (view.phase === 'won') parts.push(`Győztes: ${view.winnerSide === 'a' ? view.a.name : view.b.name}`, `Ok: ${view.reason}`);
  if (view.phase === 'closed') parts.push(`Ok: ${view.reason}`);
  return parts.join(' | ');
}

// A szolgáltatás kihívásából a kártya nézete.
function viewOfChallenge(challenge, now = Date.now()) {
  const base = {
    a: { id: challenge.a.discordId, name: challenge.a.name },
    b: { id: challenge.b.discordId, name: challenge.b.name },
    stake: challenge.stake,
    firstTo: challenge.firstTo,
    score: { ...challenge.score },
  };
  if (challenge.phase === 'gathering') {
    return { ...base, phase: 'gathering', minutesLeft: Math.ceil((challenge.acceptedAt + GATHER_MS - now) / 60_000) };
  }
  if (challenge.phase === 'live') return { ...base, phase: 'live' };
  if (challenge.result?.type === 'win') return { ...base, phase: 'won', winnerSide: challenge.result.side, reason: challenge.result.reason };
  return { ...base, phase: 'closed', reason: challenge.result?.reason ?? 'closed' };
}

function buildComponents(id, phase, client) {
  const row = new ActionRowBuilder();
  if (phase === 'pending') {
    row.addComponents(
      new ButtonBuilder().setCustomId(`kh:${id}:accept`).setStyle(ButtonStyle.Success).setLabel('Elfogadom'),
      new ButtonBuilder().setCustomId(`kh:${id}:decline`).setStyle(ButtonStyle.Danger).setLabel('Elutasítom'),
      new ButtonBuilder().setCustomId(`kh:${id}:cancel`).setStyle(ButtonStyle.Secondary).setLabel('Visszavonom'),
    );
    return [row];
  }
  if (phase === 'gathering' || phase === 'live') {
    const url = connectUrl(client);
    if (url) row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setEmoji('🎮').setLabel('Csatlakozás a szerverhez'));
    if (phase === 'gathering') {
      row.addComponents(new ButtonBuilder().setCustomId(`kh:${id}:withdraw`).setStyle(ButtonStyle.Secondary).setLabel('Lemondás (a tétek visszajárnak)'));
    }
    return row.components.length ? [row] : [];
  }
  return [];
}

async function buildPayload(client, id, view, { content = '' } = {}) {
  const components = buildComponents(id, view.phase, client);
  try {
    const [imageA, imageB] = await Promise.all([avatarOf(client, view.a.id), avatarOf(client, view.b.id)]);
    const image = await renderChallengeCard({ ...view, a: { ...view.a, image: imageA }, b: { ...view.b, image: imageB } });
    return {
      content,
      embeds: [],
      files: [new AttachmentBuilder(image, { name: `kihivas-${Date.now().toString(36)}.png`, description: altOf(view) })],
      attachments: [],
      components,
    };
  } catch (error) {
    console.error(`Kihívás: a kártya nem rajzolható, szöveges tartalékra váltok: ${error.message}`);
    const embed = new EmbedBuilder()
      .setColor(0xff5a67)
      .setTitle(`⚔️ Kihívás · ${PHASE_LABEL[view.phase]}`)
      .setDescription(altOf(view).split(' | ').slice(2).join('\n'));
    return { content, embeds: [embed], files: [], attachments: [], components };
  }
}

// A kihívás üzenete (ha nincs a memóriában, a mentett csatorna- és üzenetazonosítóból).
async function messageOf(client, challenge) {
  if (messages.has(challenge.id)) return messages.get(challenge.id);
  if (!challenge.channelId || !challenge.messageId) return null;
  const channel = await client?.channels?.fetch?.(challenge.channelId).catch(() => null);
  const message = channel ? await channel.messages?.fetch?.(challenge.messageId).catch(() => null) : null;
  if (message) messages.set(challenge.id, message);
  return message ?? null;
}

// A gyülekezés alatti „Lemondás” gomb (újraindulás után is).
function ensureCollector(client, service, challenge, message) {
  if (collectors.has(challenge.id) || challenge.phase === 'done' || !message?.createMessageComponentCollector) return;
  const collector = message.createMessageComponentCollector({
    time: MAX_MS + 5 * 60_000,
    filter: (i) => i.customId === `kh:${challenge.id}:withdraw`,
  });
  collectors.set(challenge.id, collector);
  collector.on('collect', async (btn) => {
    const result = await service.cancel(challenge.id, btn.user.id);
    if (result.ok) {
      await btn.deferUpdate().catch(() => {});
      return;
    }
    const text = {
      not_participant: 'Ez nem a te kihívásod.',
      live: 'A sorozat már elindult, most már nem mondható le.',
      opponent_present: 'Az ellenfeled már feljött a szerverre, ezért most már nem mondhatod le. Lépj fel te is, különben a gyülekezés végén ő nyer.',
    }[result.reason] ?? 'Ez a kihívás már lezárult.';
    await btn.reply({ content: text, flags: MessageFlags.Ephemeral }).catch(() => {});
  });
  collector.on('end', () => collectors.delete(challenge.id));
}

// A szolgáltatás minden változásakor: a kártya frissítése, a végén a gombok le, és egy rövid üzenet a csatornába.
async function onUpdate(client, service, challenge) {
  const message = await messageOf(client, challenge);
  if (!message) return;
  const view = viewOfChallenge(challenge);
  let content = '';
  if (challenge.phase === 'done' && challenge.result?.paid === false) {
    content = '⚠️ Egy jóváírásnál hiba történt, kérlek jelezd egy adminnak!';
  }
  await message.edit(await buildPayload(client, challenge.id, view, { content })).catch((error) => {
    console.error(`Kihívás: az üzenet nem frissíthető (${challenge.id}): ${error.message}`);
  });
  if (challenge.phase === 'done') {
    collectors.get(challenge.id)?.stop('done');
    messages.delete(challenge.id);
    if (challenge.result?.type === 'win') {
      const winner = challenge[challenge.result.side];
      const loser = challenge[challenge.result.side === 'a' ? 'b' : 'a'];
      const prize = `**${formatNumber(challenge.stake * 2)}** kredit`;
      await message.channel?.send?.({
        content: challenge.result.reason === 'no_show'
          ? `🏆 <@${winner.discordId}> megnyerte a kihívást: <@${loser.discordId}> ${Math.round(GATHER_MS / 60_000)} perc alatt nem jött fel a szerverre. A kassza az övé: ${prize}.`
          : `🏆 <@${winner.discordId}> megnyerte a kihívást <@${loser.discordId}> ellen (${challenge.score.a}–${challenge.score.b}), és vitte a kasszát: ${prize}.`,
        allowedMentions: { users: [winner.discordId, loser.discordId], roles: [], parse: [] },
      }).catch(() => {});
    }
  } else {
    ensureCollector(client, service, challenge, message);
  }
}

// A bot indulásakor (index.js): a szolgáltatás változásai a Discordra, és a folyamatban lévő kihívások üzenetei újra.
function attach(client, service) {
  if (attachedService === service) return;
  attachedService = service;
  service.on('update', (challenge) => {
    onUpdate(client, service, challenge).catch((error) => console.error(`Kihívás: frissítési hiba (${error.message}).`));
  });
  service.load?.().then(() => {
    for (const challenge of service.active()) {
      onUpdate(client, service, challenge).catch(() => {});
    }
  }).catch(() => {});
}

module.exports = {
  attach,
  viewOfChallenge,
  data: new SlashCommandBuilder()
    .setName('kihivas')
    .setNameLocalization('hu', 'kihívás')
    .setDescription('1v1 párbaj-sorozat a CS2 szerveren kreditért: aki előbb nyer, viszi mindkét tétet.')
    .addUserOption((option) => option
      .setName('ellenfel')
      .setNameLocalization('hu', 'ellenfél')
      .setDescription('Kit hívsz ki?')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('kredit')
      .setDescription('A tét fejenként, kreditben.')
      .setRequired(true)
      .setMinValue(1))
    .addIntegerOption((option) => option
      .setName('gyozelem')
      .setNameLocalization('hu', 'győzelem')
      .setDescription('Hány győzelemig tart a sorozat? (alap: 2)')
      .setRequired(false)
      .addChoices(
        { name: '1 (egy párbaj)', value: 1 },
        { name: '2 (legjobb 3-ból)', value: 2 },
        { name: '3 (legjobb 5-ből)', value: 3 },
      )),

  async execute(interaction) {
    if (!interaction.guildId) {
      await interaction.reply({ content: 'Ezt a parancsot csak szerveren használhatod.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { guildId, client } = interaction;
    const service = client.arenaChallenges ?? null;
    const challengerUser = interaction.user;
    const opponentUser = interaction.options.getUser('ellenfel', true);
    const stake = interaction.options.getInteger('kredit', true);
    const firstTo = interaction.options.getInteger('gyozelem') ?? 2;
    const maxStake = getMaxStake();

    let refusal = null;
    if (!service) refusal = 'A kihívás most nem érhető el.';
    else if (opponentUser.id === challengerUser.id) refusal = 'Magadat nem hívhatod ki.';
    else if (opponentUser.bot) refusal = 'Botot nem hívhatsz ki.';
    else if (!(stake >= 1 && stake <= maxStake)) refusal = `Érvénytelen tét. Minimum 1, maximum ${formatNumber(maxStake)} kredit.`;
    else if (![1, 2, 3].includes(firstTo)) refusal = 'A sorozat 1, 2 vagy 3 győzelemig tarthat.';
    else if (!service.isAvailable()) refusal = 'A CS2 szerver most nem fogad kihívást (nem fut, vagy épp frissül). Próbáld újra később.';
    else if (pendingUsers.has(challengerUser.id) || service.findActiveFor(challengerUser.id)) refusal = 'Már van egy folyamatban lévő kihívásod. Előbb fejezd be.';
    else if (pendingUsers.has(opponentUser.id) || service.findActiveFor(opponentUser.id)) refusal = 'Az ellenfelednek már van egy folyamatban lévő kihívása.';
    if (refusal) {
      await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
      return;
    }
    const [steamA, steamB] = await Promise.all([
      getLinkedSteamId(challengerUser.id).catch(() => null),
      getLinkedSteamId(opponentUser.id).catch(() => null),
    ]);
    if (!steamA || !steamB || steamA === steamB) {
      await interaction.reply({
        content: !steamA
          ? 'Előbb kösd össze a Steam-fiókod a `/párosítás` paranccsal: a szerver ebből tudja, hogy te vagy az.'
          : (!steamB ? `${displayName(interaction.options.getMember?.('ellenfel'), opponentUser)} még nem kötötte össze a Steam-fiókját (\`/párosítás\`), így nem hívható ki.` : 'Ugyanaz a Steam-fiók nem játszhat önmaga ellen.'),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    pendingUsers.add(challengerUser.id);
    pendingUsers.add(opponentUser.id);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      pendingUsers.delete(challengerUser.id);
      pendingUsers.delete(opponentUser.id);
    };

    try {
      await removeCredits(guildId, challengerUser.id, stake);
    } catch {
      release();
      const balance = await getCreditBalance(guildId, challengerUser.id).catch(() => null);
      await interaction.reply({
        content: `Nincs elég egyenleged ehhez a téthez.${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`,
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
      return;
    }

    const id = interaction.id;
    const a = { discordId: challengerUser.id, steamId64: steamA, name: displayName(interaction.member, challengerUser) };
    const b = { discordId: opponentUser.id, steamId64: steamB, name: displayName(interaction.options.getMember?.('ellenfel'), opponentUser) };
    const pendingView = (phase, extra = {}) => ({
      phase, a: { id: a.discordId, name: a.name }, b: { id: b.discordId, name: b.name }, stake, firstTo, score: { a: 0, b: 0 }, ...extra,
    });

    let message;
    try {
      const first = await buildPayload(client, id, pendingView('pending'), { content: `<@${opponentUser.id}>, kihívtak!` });
      delete first.attachments;
      await interaction.reply({ ...first, allowedMentions: { users: [opponentUser.id], roles: [], parse: [] } });
      message = await interaction.fetchReply();
    } catch (error) {
      console.error(`Kihívás: a kihívás nem küldhető el (${error.message}), a tét visszajár.`);
      await grantCredits(guildId, challengerUser.id, stake, 'visszatérítés: a kihívás nem ment ki');
      release();
      return;
    }
    messages.set(id, message);

    let phase = 'pending';
    const collector = message.createMessageComponentCollector({
      time: ACCEPT_TIMEOUT_MS,
      filter: (i) => ['accept', 'decline', 'cancel'].some((action) => i.customId === `kh:${id}:${action}`),
    });
    const closeWithRefund = async (reason) => {
      phase = 'closed';
      const ok = await grantCredits(guildId, challengerUser.id, stake, `visszatérítés (${reason})`);
      release();
      messages.delete(id);
      await message.edit(await buildPayload(client, id, pendingView('closed', { reason }), {
        content: ok ? '' : '⚠️ A tét visszatérítésénél hiba történt, kérlek jelezd egy adminnak!',
      })).catch(() => {});
      collector.stop('done');
    };

    collector.on('collect', async (btn) => {
      const action = btn.customId.split(':')[2];
      const userId = btn.user.id;
      if (phase !== 'pending') {
        await btn.deferUpdate().catch(() => {});
        return;
      }
      if (action === 'cancel') {
        if (userId !== challengerUser.id) {
          await btn.reply({ content: 'Csak a kihívó vonhatja vissza a kihívást.', flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }
        phase = 'closing';
        await btn.deferUpdate().catch(() => {});
        await closeWithRefund('cancelled');
        return;
      }
      if (userId !== opponentUser.id) {
        await btn.reply({ content: 'Csak a kihívott dönthet a kihívásról.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
      if (action === 'decline') {
        phase = 'closing';
        await btn.deferUpdate().catch(() => {});
        await closeWithRefund('declined');
        return;
      }
      // Elfogadás: az ellenfél tétje is levonódik, és a sorozat a szolgáltatáshoz kerül.
      phase = 'accepting';
      await btn.deferUpdate().catch(() => {});
      try {
        await removeCredits(guildId, opponentUser.id, stake);
      } catch {
        const balance = await getCreditBalance(guildId, opponentUser.id).catch(() => null);
        await btn.followUp({
          content: `Nincs elég egyenleged a kihíváshoz.${balance == null ? '' : ` Egyenleg: **${formatNumber(balance)}** kredit.`}`,
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
        await closeWithRefund('failed');
        return;
      }
      try {
        const challenge = await service.create({ id, a, b, stake, firstTo, channelId: message.channelId ?? message.channel?.id ?? null, messageId: message.id });
        phase = 'accepted';
        release();
        collector.stop('accepted');
        ensureCollector(client, service, challenge, message);
      } catch (error) {
        // Nem jött létre a sorozat: mindkét tét visszajár.
        console.error(`Kihívás: a sorozat nem indítható (${error.message}), mindkét tét visszajár.`);
        await grantCredits(guildId, opponentUser.id, stake, 'visszatérítés: a sorozat nem indult');
        await closeWithRefund('failed');
      }
    });

    collector.on('end', async () => {
      if (phase === 'pending') await closeWithRefund('pending_expired');
    });
  },
};
