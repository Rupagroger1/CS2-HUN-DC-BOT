const {
  SlashCommandBuilder,
} = require('discord.js');
const {
  XP_TYPES,
  getUserStats,
  resetExperience,
  resetUserProgress,
} = require('../leveling');
const { ensureRoleAccess, ADMIN_ROLE_IDS } = require('../services/commandAccess');
const { syncMemberLevelRole } = require('../services/levelRoles');

module.exports = {
  legacyAdmin: true,
  data: new SlashCommandBuilder()
    .setName('resetxp')
    .setDescription('Staff parancs az XP nullázásához.')
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Akinek nulláznád az XP-jét.')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('tipus')
      .setDescription('Szöveg vagy hang XP?')
      .setRequired(true)
      .addChoices(
        { name: 'Szöveg', value: 'text' },
        { name: 'Hang', value: 'voice' },
        { name: 'Minden XP', value: 'all' },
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
    const typeOption = interaction.options.getString('tipus', true);
    const xpType = typeOption === 'voice' ? XP_TYPES.VOICE : XP_TYPES.TEXT;
    const resetAll = typeOption === 'all';

    await interaction.deferReply();

    const before = await getUserStats(interaction.guild.id, targetUser.id);
    const updated = resetAll
      ? await resetUserProgress(interaction.guild.id, targetUser.id)
      : (await resetExperience(interaction.guild.id, targetUser.id, xpType), await getUserStats(interaction.guild.id, targetUser.id));

    // A SZINT-rang a csökkent profilszinthez igazodik.
    const member = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (member) {
      await syncMemberLevelRole(member, updated?.profileLevel ?? 0).catch((error) => {
        console.warn(`SZINT-rang frissítése sikertelen (${targetUser.id}): ${error.message}`);
      });
    }

    await interaction.editReply({
      content: resetAll
        ? [
          `✅ Minden XP nullázva ${targetUser.tag} felhasználónál.`,
          `Szöveg XP: **${Number(before.textXP ?? 0).toLocaleString('hu-HU')}** -> **${Number(updated.textXP ?? 0).toLocaleString('hu-HU')}**`,
          `Hang XP: **${Number(before.voiceXP ?? 0).toLocaleString('hu-HU')}** -> **${Number(updated.voiceXP ?? 0).toLocaleString('hu-HU')}**`,
          `Összes XP: **${Number(before.profileXP ?? 0).toLocaleString('hu-HU')}** -> **${Number(updated.profileXP ?? 0).toLocaleString('hu-HU')}**`,
          `Profil szint: **${Number(before.profileLevel ?? 0).toLocaleString('hu-HU')}** -> **${Number(updated.profileLevel ?? 0).toLocaleString('hu-HU')}**`,
        ].join('\n')
        : [
          `✅ ${xpType === XP_TYPES.TEXT ? 'Szöveg' : 'Hang'} XP nullázva ${targetUser.tag} felhasználónál.`,
          `${xpType === XP_TYPES.TEXT ? 'Szöveg' : 'Hang'} XP: **${Number((xpType === XP_TYPES.TEXT ? before.textXP : before.voiceXP) ?? 0).toLocaleString('hu-HU')}** -> **${Number((xpType === XP_TYPES.TEXT ? updated.textXP : updated.voiceXP) ?? 0).toLocaleString('hu-HU')}**`,
          `${xpType === XP_TYPES.TEXT ? 'Szöveg' : 'Hang'} szint: **${Number((xpType === XP_TYPES.TEXT ? before.textLevel : before.voiceLevel) ?? 0).toLocaleString('hu-HU')}** -> **${Number((xpType === XP_TYPES.TEXT ? updated.textLevel : updated.voiceLevel) ?? 0).toLocaleString('hu-HU')}**`,
          `Összes XP: **${Number(before.profileXP ?? 0).toLocaleString('hu-HU')}** -> **${Number(updated.profileXP ?? 0).toLocaleString('hu-HU')}**`,
          `Profil szint: **${Number(before.profileLevel ?? 0).toLocaleString('hu-HU')}** -> **${Number(updated.profileLevel ?? 0).toLocaleString('hu-HU')}**`,
        ].join('\n'),
    });
  },
};
