// A 10 fős sorbaállás (PUG) kártyája: egyetlen üzenet a csatornában, amely a lobby állapotát követi (gyűjtés → pályatiltás →
// meccs → vége). A gombok azonosítója `pug:<művelet>:<lobby>[:<pálya>]`, így újraindítás után is működnek.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} = require('discord.js');
const { formatRating, teamSum } = require('./pugRating');

const PREFIX = 'pug:';
const LOBBY_SIZE = 10;

const STATUS = {
  OPEN: 'open',
  VETO: 'veto',
  LIVE: 'live',
  FINISHED: 'finished',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
};

const ACTIVE_STATUSES = [STATUS.OPEN, STATUS.VETO, STATUS.LIVE];

const TEAMS = {
  A: { emoji: '🔵', name: 'A csapat' },
  B: { emoji: '🟠', name: 'B csapat' },
};

const COLORS = {
  open: 0x22c55e,
  veto: 0xf59e0b,
  live: 0x3b82f6,
  finished: 0x64748b,
  cancelled: 0x64748b,
  expired: 0x64748b,
};

const END_REASONS = {
  button: 'A meccset lezárták.',
  empty: 'A hangszobák kiürültek.',
  timeout: 'Lejárt a meccs leghosszabb ideje.',
  closed: 'A lobbyt lezárták.',
  empty_lobby: 'Mindenki kilépett a lobbyból.',
  message_deleted: 'A lobby kártyáját törölték.',
  expired: 'Nem jött össze a 10 fő.',
};

const customId = (action, lobbyId, arg) => `${PREFIX}${action}:${lobbyId}${arg === undefined ? '' : `:${arg}`}`;

const unix = (ms) => Math.floor(Number(ms) / 1000);

function clip(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function teamLabel(team) {
  return `${TEAMS[team].emoji} ${TEAMS[team].name}`;
}

function playersOf(lobby, team) {
  return lobby.players.filter((player) => player.team === team);
}

function playerLine(player, { captainId = null, numbered = null } = {}) {
  const prefix = numbered !== null ? `\`${String(numbered).padStart(2, ' ')}.\` ` : '';
  const crown = player.userId === captainId ? '👑 ' : '';
  return `${prefix}${crown}<@${player.userId}> · ${clip(player.label ?? '', 60)} (≈${formatRating(player.rating)})`;
}

function teamField(lobby, team) {
  const players = playersOf(lobby, team);
  const captainId = lobby.state.teams?.[team]?.captainId ?? null;
  const average = players.length ? teamSum(players) / players.length : 0;
  const ordered = [...players].sort((a, b) => (a.userId === captainId ? -1 : b.userId === captainId ? 1 : b.rating - a.rating));
  return {
    name: `${teamLabel(team)} · átlag ≈${formatRating(average)}`,
    value: ordered.map((player) => playerLine(player, { captainId })).join('\n') || '—',
    inline: false,
  };
}

function banLines(lobby) {
  return (lobby.state.bans ?? []).map((ban, index) => {
    const who = ban.auto ? `${TEAMS[ban.team].emoji} (lejárt az idő, a bot tiltott)` : `${TEAMS[ban.team].emoji} <@${ban.byUserId}>`;
    return `\`${index + 1}.\` ~~${ban.map}~~ – ${who}`;
  });
}

function remainingMaps(lobby) {
  const banned = new Set((lobby.state.bans ?? []).map((ban) => ban.map));
  return (lobby.state.mapPool ?? []).filter((map) => !banned.has(map));
}

function roomsLine(lobby) {
  const rooms = lobby.state.rooms ?? {};
  if (lobby.state.roomsDeletedAt) return null;
  if (rooms.A || rooms.B) {
    return `🔊 Hangszobák: ${rooms.A ? `${TEAMS.A.emoji} <#${rooms.A}>` : '—'} · ${rooms.B ? `${TEAMS.B.emoji} <#${rooms.B}>` : '—'}`;
  }
  if (lobby.state.roomError) return '🔇 A csapatok hangszobáit most nem sikerült létrehozni (az adminisztrátorok értesítve vannak).';
  return null;
}

function button(id, label, style, { emoji = null, disabled = false } = {}) {
  const built = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);
  if (emoji) built.setEmoji(emoji);
  return built;
}

function openView(lobby) {
  const count = lobby.players.length;
  const embed = new EmbedBuilder()
    .setColor(COLORS.open)
    .setTitle(`🎮 PUG #${lobby.id} · 10 fős meccs (${count}/${LOBBY_SIZE})`)
    .setDescription([
      `<@${lobby.creatorId}> 10 fős meccset szervez. Állj be a **Csatlakozom** gombbal!`,
      'Ha összejön a 10 fő, a bot két kiegyensúlyozott csapatot rak össze (Faceit ELO vagy a rangod alapján), a két kapitány felváltva tilt a pályákból, és mindkét csapat saját hangszobát kap.',
      `⏳ Ha addig nem telik meg, lejár: <t:${unix(lobby.expiresAt)}:R>`,
    ].join('\n\n'))
    .addFields(
      {
        name: `Játékosok (${count}/${LOBBY_SIZE})`,
        value: lobby.players.map((player, index) => playerLine(player, { numbered: index + 1 })).join('\n') || '—',
      },
      { name: 'Pályák', value: (lobby.state.mapPool ?? []).join(' · ') || '—' },
    )
    .setFooter({ text: 'Tipp: kösd össze a Steam-fiókodat (/stat steam:… mentés:True), és a bot a Faceit ELO-dat használja.' });
  const row = new ActionRowBuilder().addComponents(
    button(customId('join', lobby.id), 'Csatlakozom', ButtonStyle.Success, { emoji: '✅' }),
    button(customId('leave', lobby.id), 'Kilépek', ButtonStyle.Secondary, { emoji: '🚪' }),
    button(customId('close', lobby.id), 'Lezárás', ButtonStyle.Danger),
  );
  return { embeds: [embed], components: [row] };
}

function vetoView(lobby) {
  const { turn, turnDeadline } = lobby.state;
  const captainId = lobby.state.teams?.[turn]?.captainId;
  const remaining = remainingMaps(lobby);
  const embed = new EmbedBuilder()
    .setColor(COLORS.veto)
    .setTitle(`🗺️ PUG #${lobby.id} · pályatiltás`)
    .setDescription([
      `Megvan a 10 fő! A kapitányok (👑) felváltva tiltanak, amíg egy pálya marad.`,
      `Most **${teamLabel(turn)}** tilt: <@${captainId}> · ⏳ <t:${unix(turnDeadline)}:R> (utána a bot tilt véletlenszerűen)`,
      roomsLine(lobby),
    ].filter(Boolean).join('\n\n'))
    .addFields(teamField(lobby, 'A'), teamField(lobby, 'B'));
  const bans = banLines(lobby);
  if (bans.length) embed.addFields({ name: 'Tiltások', value: bans.join('\n') });
  embed.setFooter({ text: `Még ${remaining.length - 1} tiltás van hátra.` });

  const banned = new Set((lobby.state.bans ?? []).map((ban) => ban.map));
  const mapButtons = (lobby.state.mapPool ?? []).map((map, index) => (banned.has(map)
    ? button(customId('ban', lobby.id, index), map, ButtonStyle.Secondary, { emoji: '❌', disabled: true })
    : button(customId('ban', lobby.id, index), map, ButtonStyle.Primary)));
  const rows = [];
  for (let i = 0; i < mapButtons.length; i += 5) rows.push(new ActionRowBuilder().addComponents(...mapButtons.slice(i, i + 5)));
  rows.push(new ActionRowBuilder().addComponents(button(customId('close', lobby.id), 'Lezárás', ButtonStyle.Danger)));
  return { embeds: [embed], components: rows };
}

function liveView(lobby) {
  const embed = new EmbedBuilder()
    .setColor(COLORS.live)
    .setTitle(`⚔️ PUG #${lobby.id} · ${lobby.state.map}`)
    .setDescription([
      `A pálya: **${lobby.state.map}**. Jó játékot! Az oldalt késkör dönti el.`,
      roomsLine(lobby),
      'A meccs után a kapitányok vagy a szervező a **Meccs vége** gombbal zárják le, ekkor a bot törli a hangszobákat.',
    ].filter(Boolean).join('\n\n'))
    .addFields(teamField(lobby, 'A'), teamField(lobby, 'B'));
  const bans = banLines(lobby);
  if (bans.length) embed.addFields({ name: 'Tiltások', value: bans.join('\n') });
  const row = new ActionRowBuilder().addComponents(
    button(customId('end', lobby.id), 'Meccs vége', ButtonStyle.Primary, { emoji: '🏁' }),
  );
  return { embeds: [embed], components: [row] };
}

function closedView(lobby) {
  const titles = {
    [STATUS.FINISHED]: `🏁 PUG #${lobby.id} · véget ért${lobby.state.map ? ` (${lobby.state.map})` : ''}`,
    [STATUS.CANCELLED]: `✖️ PUG #${lobby.id} · lezárva`,
    [STATUS.EXPIRED]: `⌛ PUG #${lobby.id} · lejárt`,
  };
  const reason = END_REASONS[lobby.state.endReason] ?? null;
  const by = lobby.state.endedBy ? ` (<@${lobby.state.endedBy}>)` : '';
  const embed = new EmbedBuilder()
    .setColor(COLORS[lobby.status] ?? COLORS.finished)
    .setTitle(titles[lobby.status] ?? `PUG #${lobby.id}`)
    .setDescription([
      reason ? `${reason}${by}` : null,
      'Új meccshez írd be: `/pug`',
    ].filter(Boolean).join('\n'));
  if (lobby.state.teams) {
    embed.addFields(teamField(lobby, 'A'), teamField(lobby, 'B'));
  } else if (lobby.players.length) {
    embed.addFields({
      name: `Játékosok (${lobby.players.length}/${LOBBY_SIZE})`,
      value: lobby.players.map((player, index) => playerLine(player, { numbered: index + 1 })).join('\n'),
    });
  }
  return { embeds: [embed], components: [] };
}

function buildLobbyCard(lobby) {
  switch (lobby.status) {
    case STATUS.OPEN: return openView(lobby);
    case STATUS.VETO: return vetoView(lobby);
    case STATUS.LIVE: return liveView(lobby);
    default: return closedView(lobby);
  }
}

// Privát megerősítés a lezáráshoz / a meccs végéhez.
function buildConfirmView(lobby, action) {
  const ending = action === 'endok';
  return {
    content: ending
      ? `Biztosan véget ért a PUG #${lobby.id} meccs? A bot törli a csapatok hangszobáit.`
      : `Biztosan lezárod a PUG #${lobby.id} lobbyt?${lobby.state.teams ? ' A bot törli a csapatok hangszobáit.' : ''}`,
    components: [new ActionRowBuilder().addComponents(
      button(customId(action, lobby.id), ending ? 'Igen, vége' : 'Igen, lezárom', ButtonStyle.Danger),
      button(customId('keep', lobby.id), 'Mégse', ButtonStyle.Secondary),
    )],
  };
}

module.exports = {
  ACTIVE_STATUSES,
  LOBBY_SIZE,
  PREFIX,
  STATUS,
  TEAMS,
  buildConfirmView,
  buildLobbyCard,
  clip,
  remainingMaps,
  teamLabel,
};
