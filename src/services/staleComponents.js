// Gombok és menük olyan üzeneteken, amelyeket a bot még az előző futásában küldött. A játékok és a lapozós listák gombjait a
// parancs a memóriában figyeli, ezért újraindulás után nincs, aki válaszoljon: a tag csak a Discord „A művelet nem sikerült”
// hibáját látta. Itt érthető, csak neki szóló választ kap, és az elavult gombok lekerülnek az üzenetről.
const { MessageFlags } = require('discord.js');

// A tétes játékok gombjai (a bent maradt tétet induláskor a services/stakeLedger.js téríti vissza).
const GAME_PREFIXES = ['bj:', 'bj_pvp_', 'cr:', 'mn:', 'rl:', 'rx:', 'kh:'];
// Ennyit várunk, hátha mégis van, aki kezeli (pl. a folyamatban lévő /kihívás gombjait a bot induláskor újra figyelni kezdi).
const GRACE_MS = 1200;

const GAME_TEXT = '🔄 Ez a játék már lezárult: a bot közben újraindult. Ha volt bent téted, visszajárt az egyenlegedre. Indíts egy újat a paranccsal!';
const OTHER_TEXT = '🔄 Ez az üzenet még a bot legutóbbi újraindulása előtt készült, a gombjai már nem élnek. Add ki újra a parancsot!';

async function replyToStaleComponent(interaction, { startedAt, graceMs = GRACE_MS } = {}) {
  const createdAt = interaction.message?.createdTimestamp;
  if (!Number.isFinite(createdAt) || !Number.isFinite(startedAt) || createdAt >= startedAt) return false;
  await new Promise((resolve) => { setTimeout(resolve, graceMs); });
  if (interaction.replied || interaction.deferred) return false;

  const isGame = GAME_PREFIXES.some((prefix) => interaction.customId?.startsWith(prefix));
  const answer = { content: isGame ? GAME_TEXT : OTHER_TEXT, flags: MessageFlags.Ephemeral };
  // A V2-es üzenetnél a gombsor a tartalom része: azt nem szedjük szét, csak válaszolunk.
  if (interaction.message.flags?.has?.(MessageFlags.IsComponentsV2)) {
    await interaction.reply(answer);
    return true;
  }
  await interaction.update({ components: [] });
  await interaction.followUp(answer);
  return true;
}

module.exports = { replyToStaleComponent };
