// A VIP mint a támogatók köszönete (a tulajdonos döntése, 2026-11-15): „ezt valahogy úgy kéne feltüntetni, mint egyfajta
// támogatást, amit adhatnak nekünk, és mi ezért adunk is egy ilyen kicsi dolgot”. A VIP-rangot a támogatási oldal (pl.
// Ko-fi, Patreon) vagy egy admin adja a Discordon; a bot nem kezel pénzt. Amikor valaki megkapja (GuildMemberUpdate), a bot
// megköszöni privát üzenetben, leírja, mit kap köszönetként, és ha a Steam-fiókja még nincs összekötve (/párosítás), azt is,
// hogyan látszik a VIP a CS2 szerveren. Ha a privát üzenete zárva van, és van VIP_WELCOME_CHANNEL_ID, oda írja.
//
// A 25/25-ös szintért a VIP már nem jár (vipReward.js); akinek már megvan, megtartja, és üzenetet sem kap (csak az új rang
// vált ki üzenetet).
const { initDatabase } = require('../database');
const { VIP_ROLE_ID } = require('./vipReward');

// Amit a VIP köszönetként ad (csak külsőség, játékbeli előny nem jár vele). Új előnynél ide is fel kell venni.
const VIP_PERKS = Object.freeze([
  'a CS2 szerveren `[★ VIP]` címke a TAB-on, kék név a chatben és kiemelt belépési üzenet',
  'VIP jelvény a cs2hun.hu-n: a játékosprofilodon, a toplistán és a profilod megosztási képén',
  'foglalt hely a CS2 szerveren: telt háznál (30/30) is be tudsz lépni',
  'saját VIP hangszoba a Discordon: átnevezheted, bezárhatod, elrejtheted, és te döntöd el, ki jöhet be',
]);

function parseSnowflake(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^\d{17,20}$/.test(text) ? text : null;
}

function vipWelcomeText({ linked }) {
  const lines = [
    '💙 **Köszönjük, hogy támogatod a CS2 Hungary közösséget!**',
    'A támogatásod segít fenntartani a szervereinket. Köszönetként megkaptad a **VIP** rangot:',
    ...VIP_PERKS.map((perk) => `• ${perk}`),
    '',
    linked
      ? '✅ A Steam-fiókod már össze van kötve, így a CS2 szerveren pár percen belül látszik a VIP-címkéd.'
      : '🔗 Hogy a CS2 szerveren is látszódjon, kösd össze a Steam-fiókodat a Discordon: írd be a `/párosítás` parancsot, '
        + 'és lépj be a Steammel (kb. 1 perc).',
  ];
  return lines.join('\n');
}

// Új-e a rang: a régi tagállapotban nem volt meg, az újban megvan. Ha a régi állapot nem ismert (partial), nem dönthető el,
// ezért nem küld üzenetet (inkább egy elmaradó köszönet, mint ismétlődő üzenetek).
function gainedRole(oldMember, newMember, roleId) {
  if (!roleId || !oldMember || oldMember.partial || !newMember) return false;
  const had = Boolean(oldMember.roles?.cache?.has?.(roleId));
  const has = Boolean(newMember.roles?.cache?.has?.(roleId));
  return !had && has;
}

async function isSteamLinked(db, discordId) {
  try {
    const row = await db.get('SELECT steam_id64 FROM user_steam_links WHERE discord_id = ?', discordId);
    return Boolean(row?.steam_id64);
  } catch {
    return false;
  }
}

async function handleVipRoleGain(oldMember, newMember, options = {}) {
  const roleId = options.roleId ?? VIP_ROLE_ID;
  if (!newMember?.guild || newMember.user?.bot) return { sent: null, reason: 'skip' };
  if (!gainedRole(oldMember, newMember, roleId)) return { sent: null, reason: 'no_change' };

  const db = options.db ?? await initDatabase();
  const linked = await isSteamLinked(db, newMember.id);
  const content = vipWelcomeText({ linked });

  const dm = await newMember.send({ content, allowedMentions: { parse: [] } }).then(() => true).catch(() => false);
  if (dm) return { sent: 'dm', linked };

  const channelId = parseSnowflake(options.fallbackChannelId ?? process.env.VIP_WELCOME_CHANNEL_ID);
  if (channelId) {
    const channel = newMember.guild.channels?.cache?.get?.(channelId)
      ?? await newMember.guild.channels?.fetch?.(channelId).catch(() => null);
    if (channel?.isTextBased?.()) {
      const posted = await channel.send({
        content: `${newMember.toString?.() ?? `<@${newMember.id}>`}\n${content}`,
        allowedMentions: { users: [newMember.id], roles: [], parse: [] },
      }).then(() => true).catch(() => false);
      if (posted) return { sent: 'channel', linked };
    }
  }
  return { sent: null, reason: 'unreachable', linked };
}

module.exports = { handleVipRoleGain, vipWelcomeText, gainedRole, VIP_PERKS };
