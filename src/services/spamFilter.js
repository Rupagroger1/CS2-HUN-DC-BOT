// A régi kulcsszavas és linkes spamszűrő döntései (az index.js-ből kiemelve, szó szerint): tiltott domain, mentesség
// (adminisztrátor, Üzenetek kezelése jog, engedélyezett rang vagy csatorna), és a törlés oka.
const { PermissionFlagsBits } = require('discord.js');
const { memberHasAnyRole, ADMIN_ROLE_IDS } = require('./commandAccess');
const {
  attachmentCount,
  collectMessageText,
  extractUrls,
  hostnameOf: getHostname,
} = require('./messageContent');
const {
  SPAM_KEYWORDS,
  SPAM_DOMAINS,
  SPAM_KEYWORD_PATTERNS,
  SPAM_ALLOW_ROLE_IDS,
  SPAM_ALLOW_CHANNEL_IDS,
  SPAM_BLOCK_IMAGE_ONLY,
} = require('./botConfig');

function isBlockedDomain(hostname) {
  if (!hostname) {
    return false;
  }
  for (const blocked of SPAM_DOMAINS) {
    if (hostname === blocked || hostname.endsWith(`.${blocked}`)) {
      return true;
    }
  }
  return false;
}

function isSpamFilterExempt(message) {
  const member = message?.member;
  if (!member) {
    return false;
  }
  if (member.permissions?.has(PermissionFlagsBits.Administrator)
    || member.permissions?.has(PermissionFlagsBits.ManageMessages)
    || memberHasAnyRole(member, ADMIN_ROLE_IDS)) {
    return true;
  }
  if (SPAM_ALLOW_ROLE_IDS.size > 0
    && member.roles?.cache?.some((role) => SPAM_ALLOW_ROLE_IDS.has(role.id))) {
    return true;
  }
  return false;
}

function shouldDeleteSpamMessage(message) {
  if (!message?.guild) {
    return null;
  }

  if (!SPAM_KEYWORDS.length && !SPAM_DOMAINS.length && !SPAM_BLOCK_IMAGE_ONLY) {
    return null;
  }

  if (SPAM_ALLOW_CHANNEL_IDS.has(message.channelId) || isSpamFilterExempt(message)) {
    return null;
  }

  const text = collectMessageText(message);
  const lower = text.toLowerCase();
  const urls = extractUrls(text);
  const domains = urls.map(getHostname).filter(Boolean);
  const hasBlockedDomain = domains.some((domain) => isBlockedDomain(domain));
  if (hasBlockedDomain) {
    return 'blocked-domain';
  }

  // Szó eleji illesztés: az „eth” a „Seth” / „Kenneth” névben nem találat, az „ethereum” / „claims” viszont az.
  const hasKeyword = SPAM_KEYWORD_PATTERNS.some((pattern) => pattern.test(lower));
  const hasPromoSignal = urls.length > 0
    || attachmentCount(message) > 0
    || (message.embeds?.length ?? 0) > 0;
  if (hasKeyword && hasPromoSignal) {
    return 'keyword-promo';
  }

  if (SPAM_BLOCK_IMAGE_ONLY && (message.attachments?.size ?? 0) > 0 && !message.content?.trim()) {
    return 'image-only';
  }

  return null;
}

module.exports = {
  isSpamFilterExempt,
  shouldDeleteSpamMessage,
};
