const {
  SlashCommandBuilder,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { withTimeout } = require('../services/asyncUtils');

function parseSnowflake(rawValue) {
  const trimmed = typeof rawValue === 'string' ? rawValue.trim() : '';
  return /^\d{17,20}$/.test(trimmed) ? trimmed : null;
}

const DEFAULT_VIP_LOBBY_ID = '1421874440358199317';
const VIP_LOBBY_ID = parseSnowflake(process.env.TEMP_VOICE_VIP_LOBBY_CHANNEL_ID) ?? DEFAULT_VIP_LOBBY_ID;
const STATUS_FETCH_TIMEOUT_MS = 5000;

function formatChannel(id) {
  return id ? `<#${id}>` : 'nincs beállítva';
}

function formatSeconds(ms) {
  if (!Number.isFinite(ms)) {
    return 'n/a';
  }
  return `${Math.max(0, Math.ceil(ms / 1000))} mp`;
}

function formatUserLimit(limit) {
  if (!Number.isFinite(limit)) {
    return 'n/a';
  }
  return limit === 0 ? 'végtelen' : `${limit}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('tempvoice')
    .setDescription('Ideiglenes hangszobák beállítása.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('Megmutatja az aktuális temp voice konfigurációt.'))
    .addSubcommand((sub) =>
      sub
        .setName('beallit')
        .setDescription('Temp voice konfiguráció módosítása.')
        .addChannelOption((option) =>
          option
            .setName('lobby')
            .setDescription('A csatorna, ahonnan az ideiglenes szobák létrejönnek.')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildVoice),
        )
        .addChannelOption((option) =>
          option
            .setName('kategoria')
            .setDescription('Opcionális kategória, ahová a szobák kerüljenek.')
            .addChannelTypes(ChannelType.GuildCategory)
            .setRequired(false),
        )
        .addStringOption((option) =>
          option
            .setName('prefix')
            .setDescription('Az ideiglenes szobák neve (pl.: Csapat).')
            .setMaxLength(50)
            .setRequired(false),
        )
        .addIntegerOption((option) =>
          option
            .setName('felhasznalo_limit')
            .setDescription('Szoba felhasználói limitje (0 = végtelen, max 99).')
            .setMinValue(0)
            .setMaxValue(99),
        )
        .addIntegerOption((option) =>
          option
            .setName('cooldown')
            .setDescription('Másodpercben: ennyi időnként hozható létre új szoba.')
            .setMinValue(0)
            .setMaxValue(3600),
        )
        .addIntegerOption((option) =>
          option
            .setName('lobby_ido')
            .setDescription('Másodpercben: mennyi ideig maradhat valaki a lobbyban (0 = nincs).')
            .setMinValue(0)
            .setMaxValue(3600),
        ))
    .addSubcommand((sub) =>
      sub
        .setName('torol')
        .setDescription('Összes temp voice beállítás törlése (VIP lobby kivételével).')),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const hasPermission = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)
      || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
    if (!hasPermission) {
      await interaction.reply({
        content: 'Ehhez a parancshoz “Manage Channels” vagy admin jogosultság kell.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const manager = interaction.client.tempVoiceManager;
    if (!manager) {
      await interaction.reply({
        content: 'A temp voice rendszer nincs engedélyezve ezen a boton.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();

    if (subcommand === 'status') {
      try {
        await interaction.deferReply().catch(() => {});
        const guildId = interaction.guild.id;
        const allConfigs = manager.getConfigs();
        const guildConfigs = allConfigs.filter((config) => {
          if (config.lobbyChannelId === VIP_LOBBY_ID) {
            return false; // VIP config rejtve
          }
          if (config.guildId && config.guildId !== guildId) {
            return false;
          }
          if (config.guildId === guildId) {
            return true;
          }
          const lobbyChannel = interaction.guild.channels.cache.get(config.lobbyChannelId);
          return lobbyChannel?.guild?.id === guildId;
        });

        if (!guildConfigs.length) {
          await interaction.editReply({
            content: 'Nincs aktív temp voice konfiguráció ezen a szerveren. Használd a `/tempvoice beallit` parancsot egy lobby beállításához.',
          }).catch(() => {});
          return;
        }

        const lines = guildConfigs.map((config, index) => {
          return [
            `#${index + 1}`,
            `Lobby: ${formatChannel(config.lobbyChannelId)}`,
            `Kategória: ${config.categoryId ? `<#${config.categoryId}>` : 'a lobby kategóriája alapján'}`,
            `Prefix: ${config.namePrefix ?? 'nincs'}`,
            `Felhasználói limit: ${formatUserLimit(config.userLimit)}`,
            `Cooldown: ${formatSeconds(config.cooldownMs)}`,
            `Lobby idő: ${formatSeconds(config.lobbyTimeoutMs)} (0 = nincs)`,
          ].join('\n');
        });

        await interaction.editReply({ content: lines.join('\n\n') }).catch(() => {});
        return;
      } catch (error) {
        await interaction.editReply({
          content: `Nem sikerült lekérni a temp voice beállításokat: ${error.message}`,
        }).catch(() => {});
        return;
      }
    }

    if (subcommand === 'beallit') {
      try {
        const replyFlags = MessageFlags.Ephemeral;
        let deferred = false;
        try {
          await interaction.deferReply({ flags: replyFlags });
          deferred = true;
        } catch {
          // ha már válaszolt vagy nem sikerült, megyünk tovább reply-vel
        }

        if (manager.lockedConfigs) {
          const payload = {
            content: 'A temp voice konfiguráció rögzített (tempVoiceConfigs.fixed.json). A /tempvoice beallit parancs itt le van tiltva.',
            flags: replyFlags,
          };
          if (deferred) {
            await interaction.editReply(payload);
          } else {
            await interaction.reply(payload);
          }
          return;
        }

        const lobbyChannel = interaction.options.getChannel('lobby', true);
        if (lobbyChannel.id === VIP_LOBBY_ID) {
          const payload = {
            content: 'A VIP temp voice beállítását itt nem lehet módosítani (az rögzített). Válassz másik lobbyt.',
            flags: replyFlags,
          };
          if (deferred) {
            await interaction.editReply(payload);
          } else {
            await interaction.reply(payload);
          }
          return;
        }
        if (!lobbyChannel.isVoiceBased()) {
          const payload = {
            content: 'Csak hangcsatornát választhatsz lobbyként.',
            flags: replyFlags,
          };
          if (deferred) {
            await interaction.editReply(payload);
          } else {
            await interaction.reply(payload);
          }
          return;
        }

        const categoryChannel = interaction.options.getChannel('kategoria');
        if (categoryChannel && categoryChannel.type !== ChannelType.GuildCategory) {
          const payload = {
            content: 'A kategória opciónál csak kategória típusú csatorna adható meg.',
            flags: replyFlags,
          };
          if (deferred) {
            await interaction.editReply(payload);
          } else {
            await interaction.reply(payload);
          }
          return;
        }

        const prefixRaw = interaction.options.getString('prefix');
        const userLimit = interaction.options.getInteger('felhasznalo_limit');
        const cooldownSeconds = interaction.options.getInteger('cooldown');
        const lobbySeconds = interaction.options.getInteger('lobby_ido');

        const prefix = typeof prefixRaw === 'string' && prefixRaw.trim().length > 0
          ? prefixRaw.trim()
          : null;

        const updatedConfig = await withTimeout(
          manager.updateSettings({
            guildId: interaction.guildId,
            lobbyChannelId: lobbyChannel.id,
            categoryId: categoryChannel?.id ?? null,
            namePrefix: prefix,
            userLimit: Number.isInteger(userLimit) ? userLimit : undefined,
            cooldownMs: Number.isInteger(cooldownSeconds) ? cooldownSeconds * 1000 : undefined,
            lobbyTimeoutMs: Number.isInteger(lobbySeconds) ? lobbySeconds * 1000 : undefined,
            forcePersist: true,
          }),
          STATUS_FETCH_TIMEOUT_MS,
        );
        await withTimeout(manager.persistConfigs(), STATUS_FETCH_TIMEOUT_MS);

        const summary = [
          '✅ Temp voice beállítva:',
          `• Lobby: ${formatChannel(updatedConfig.lobbyChannelId)}`,
          `• Kategória: ${updatedConfig.categoryId ? `<#${updatedConfig.categoryId}>` : 'a lobby kategóriája alapján (automatikus)'}`,
          `• Prefix: ${updatedConfig.namePrefix ?? 'nincs'}`,
          `• Felhasználói limit: ${formatUserLimit(updatedConfig.userLimit)}`,
          `• Cooldown: ${formatSeconds(updatedConfig.cooldownMs)}`,
          `• Lobby idő: ${formatSeconds(updatedConfig.lobbyTimeoutMs)} (0 = nincs)`,
        ].join('\n');

        const payload = { content: summary, flags: replyFlags };
        if (deferred) {
          await interaction.editReply(payload);
        } else {
          await interaction.reply(payload);
        }
        return;
      } catch (error) {
        console.error('tempvoice beallit hiba:', error);
        const payload = {
          content: `Hiba történt a temp voice beállításakor. Ellenőrizd a megadott csatornákat/értékeket, és próbáld újra. (Részlet: ${error?.message ?? error})`,
          flags: MessageFlags.Ephemeral,
        };
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply(payload).catch(() => interaction.followUp(payload).catch(() => {}));
        } else {
          await interaction.reply(payload).catch(() => {});
        }
        return;
      }
    }

    if (subcommand === 'torol') {
      try {
        const guildId = interaction.guild.id;
        const configs = manager.getConfigs();
        let removed = 0;
        for (const cfg of configs) {
          if (cfg.lobbyChannelId === VIP_LOBBY_ID) {
            continue; // VIP marad
          }
          if (cfg.guildId && cfg.guildId !== guildId) {
            continue; // masik szerver konfiguracioja, ne nyuljunk hozza
          }
          manager.configs.delete(cfg.lobbyChannelId);
          removed += 1;
        }
        await manager.persistConfigs();
        await interaction.reply({
          content: removed > 0
            ? `Törölve ${removed} temp voice konfiguráció (a VIP érintetlen maradt).`
            : 'Nem volt törölhető temp voice konfiguráció (a VIP érintetlen maradt).',
          flags: MessageFlags.Ephemeral,
        });
        return;
      } catch (error) {
        console.error('tempvoice torol hiba:', error);
        await interaction.reply({
          content: `Hiba történt a törlésnél. (Részlet: ${error?.message ?? error})`,
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
        return;
      }
    }

    await interaction.reply({
      content: 'Ismeretlen temp voice alparancs.',
      flags: MessageFlags.Ephemeral,
    });
  },
};
