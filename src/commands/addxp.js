const {
  SlashCommandBuilder,
  PermissionFlagsBits,
} = require('discord.js');
const {
  XP_TYPES,
  addExperience,
  getUserStats,
} = require('../leveling');
const { ensureVipReward } = require('../services/vipReward');
const { sendProfileLevelUpNotification } = require('../services/levelUpNotification');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('addxp')
    .setDescription('Staff parancs XP hozzáadásához.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('A felhasználó, akinek XP-t adnál.')
      .setRequired(true))
    .addIntegerOption((option) => option
      .setName('mennyiseg')
      .setNameLocalization('hu', 'mennyiseg')
      .setDescription('Mennyit adjunk hozzá?')
      .setMinValue(1)
      .setRequired(true))
    .addStringOption((option) => option
      .setName('tipus')
      .setNameLocalization('hu', 'tipus')
      .setDescription('Szöveg vagy hang XP?')
      .setRequired(true)
      .addChoices(
        { name: 'Szöveg', value: XP_TYPES.TEXT },
        { name: 'Hang', value: XP_TYPES.VOICE },
      )),

  async execute(interaction) {
    if (!interaction.guild) {
      await interaction.reply({
        content: 'Ezt a parancsot csak szerveren használhatod.',
      });
      return;
    }

    const hasAccess = await ensureRoleAccess(
      interaction,
      ADMIN_ROLE_IDS,
      'Ehhez a parancshoz a kijelölt admin rang szükséges.',
    );
    if (!hasAccess) return;

    const targetUser = interaction.options.getUser('tag', true);
    const amount = interaction.options.getInteger('mennyiseg', true);
    const typeInput = interaction.options.getString('tipus', true);
    const xpType = typeInput === XP_TYPES.VOICE ? XP_TYPES.VOICE : XP_TYPES.TEXT;

    try {
      const statsBefore = await getUserStats(interaction.guildId, targetUser.id);

      const result = await addExperience(interaction.guildId, targetUser.id, amount, xpType);
      const statsAfter = await getUserStats(interaction.guildId, targetUser.id);

      if (result.profileLeveledUp) {
        await sendProfileLevelUpNotification({
          guild: interaction.guild,
          user: targetUser,
          profileLevel: result.profileLevel,
          fallbackChannel: interaction.channel,
          source: result.leveledUp ? { type: xpType, level: result.newLevel } : null,
        });
      }

      await ensureVipReward({
        guild: interaction.guild,
        userId: targetUser.id,
        user: targetUser,
        stats: statsAfter,
        fallbackChannel: interaction.channel,
      });

      const typeLabel = xpType === XP_TYPES.VOICE ? 'hang' : 'szöveg';
      const typeXpBefore = xpType === XP_TYPES.VOICE ? statsBefore.voiceXP : statsBefore.textXP;
      const typeXpAfter = xpType === XP_TYPES.VOICE ? statsAfter.voiceXP : statsAfter.textXP;
      const typeLevelBefore = xpType === XP_TYPES.VOICE ? statsBefore.voiceLevel : statsBefore.textLevel;
      const typeLevelAfter = xpType === XP_TYPES.VOICE ? statsAfter.voiceLevel : statsAfter.textLevel;
      await interaction.reply({
        content: [
          `✅ ${targetUser} kapott **${amount.toLocaleString('hu-HU')}** ${typeLabel} XP-t.`,
          `${typeLabel[0].toUpperCase()}${typeLabel.slice(1)} XP: **${Number(typeXpBefore ?? 0).toLocaleString('hu-HU')}** -> **${Number(typeXpAfter ?? 0).toLocaleString('hu-HU')}**`,
          `${typeLabel[0].toUpperCase()}${typeLabel.slice(1)} szint: **${Number(typeLevelBefore ?? 0).toLocaleString('hu-HU')}** -> **${Number(typeLevelAfter ?? 0).toLocaleString('hu-HU')}**`,
          `Összes XP: **${Number(statsBefore.profileXP ?? 0).toLocaleString('hu-HU')}** -> **${Number(statsAfter.profileXP ?? 0).toLocaleString('hu-HU')}**`,
          `Profil szint: **${Number(statsBefore.profileLevel ?? 0).toLocaleString('hu-HU')}** -> **${Number(statsAfter.profileLevel ?? 0).toLocaleString('hu-HU')}**`,
        ].join('\n'),
      });
    } catch (error) {
      console.error(`addxp hiba (userId=${targetUser.id}): ${error.message}`);
      await interaction.reply({
        content: 'Hiba történt az XP hozzáadása közben. Próbáld meg újra kicsit később.',
      }).catch(() => {});
    }
  },
};
