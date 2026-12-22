// A lezárt ticketek csatolmányainak megőrzése. Az átirat eddig csak a képek linkjét tartalmazta, a link viszont a csatornával
// együtt megszűnik: egy cheater-jelentés bizonyítéka a lezárás után pár másodperccel elveszett. Itt a fájlok letöltődnek, és a
// napló-csatornába kerülnek az átirat alá.
const { AttachmentBuilder, MessageFlags } = require('discord.js');

const MB = 1024 * 1024;
const FILES_PER_MESSAGE = 10;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_500;
// Egy üzenetnyi fájl egyszerre van a memóriában, ezért a szerver magasabb feltöltési korlátját sem használjuk ki teljesen.
const MAX_BATCH_BYTES = 45 * MB;
const UPLOAD_LIMIT_BY_TIER = { 2: 45 * MB, 3: 45 * MB };
const DEFAULT_UPLOAD_LIMIT = 9 * MB;

async function withRetry(task, { attempts = ATTEMPTS, delayMs = RETRY_DELAY_MS } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await task();
    } catch (error) {
      if (attempt >= attempts) throw error;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => { setTimeout(resolve, delayMs * attempt); });
    }
  }
}

function safeFileName(name) {
  const cleaned = String(name ?? '').normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^[._]+/, '');
  return cleaned.slice(-60) || 'fajl';
}

// Az üzenetek csatolmányai sorszámozott fájlnévvel (az átirat ezzel a névvel hivatkozik rájuk).
function planAttachments(messages, { premiumTier = 0 } = {}) {
  const limit = UPLOAD_LIMIT_BY_TIER[Number(premiumTier)] ?? DEFAULT_UPLOAD_LIMIT;
  const plan = new Map();
  let index = 0;
  for (const message of messages) {
    for (const attachment of message.attachments?.values?.() ?? []) {
      index += 1;
      const size = Number(attachment.size) || 0;
      plan.set(attachment.id ?? attachment.url, {
        name: `${String(index).padStart(2, '0')}-${safeFileName(attachment.name)}`,
        url: attachment.url,
        size,
        tooLarge: size > limit,
      });
    }
  }
  return plan;
}

// Üzenetenként legfeljebb 10 fájl és MAX_BATCH_BYTES.
function splitBatches(files) {
  const batches = [];
  let current = [];
  let bytes = 0;
  for (const file of files) {
    if (current.length && (current.length >= FILES_PER_MESSAGE || bytes + file.size > MAX_BATCH_BYTES)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(file);
    bytes += file.size;
  }
  if (current.length) batches.push(current);
  return batches;
}

async function download(url, fetchImpl) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

// A csatolmányok letöltése és elküldése a napló-csatornába. Ha egy fájl többszöri próbára sem menthető, hibát dob: a hívó
// ilyenkor nem törli a ticket csatornáját.
async function archiveAttachments({ logChannel, label, plan, fetchImpl = globalThis.fetch }) {
  const files = [...plan.values()].filter((file) => !file.tooLarge);
  const batches = splitBatches(files);
  for (const [index, batch] of batches.entries()) {
    const uploads = [];
    for (const file of batch) {
      // eslint-disable-next-line no-await-in-loop
      const data = await withRetry(() => download(file.url, fetchImpl)).catch((error) => {
        throw new Error(`a(z) ${file.name} csatolmány nem tölthető le (${error.message})`);
      });
      uploads.push(new AttachmentBuilder(data, { name: file.name }));
    }
    // eslint-disable-next-line no-await-in-loop
    await withRetry(() => logChannel.send({
      content: `📎 Csatolmányok · ${label}${batches.length > 1 ? ` (${index + 1}/${batches.length})` : ''}`,
      files: uploads,
      allowedMentions: { parse: [] },
      flags: MessageFlags.SuppressNotifications,
    }));
  }
  return files.length;
}

module.exports = { archiveAttachments, planAttachments, withRetry };
