// A csapatkereső szabad szövege (megjegyzés): a hirdetést a bot teszi ki, így a szűrő (spamszűrő, linkszűrő) a
// szövegre nem fut. Ezért itt tisztítjuk: nincs link és meghívó, nincs pingelés, nincs rejtett vezérlőkarakter.
const MAX_NOTE_LENGTH = 300;

// Láthatatlan / vezérlő / irányító karakterek (nulla szélességű, jobbról-balra felülbírálás stb.).
const INVISIBLE_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f­​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

const LINK_PATTERNS = [
  /(?:https?|ftp):\/\//i,
  /\bwww\./i,
  /discord(?:app)?\s*\.\s*(?:gg|com|me)/i,
  /\bd\s*i\s*s\s*c\s*o\s*r\s*d\s*\.?\s*g\s*g\b/i,
  /\bdsc\.gg\b/i,
  /\.gg\s*\//i,
  /\b[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:com|net|org|gg|io|me|hu|ru|xyz|info|ly|tv|co|cc|to|app|dev|link|click|top|site|online|store|shop|live|fun|gift|ru|cn|tk|ml|ga|cf)\b/iu,
];

function containsLink(text) {
  return LINK_PATTERNS.some((pattern) => pattern.test(text));
}

// { ok: true, text } vagy { ok: false, reason: 'link' }. Üres szövegnél text = null.
function sanitizeNote(raw, maxLength = MAX_NOTE_LENGTH) {
  let text = String(raw ?? '')
    .normalize('NFC')
    .replace(INVISIBLE_CHARACTERS, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return { ok: true, text: null };
  if (containsLink(text)) return { ok: false, reason: 'link' };

  text = text
    // Discord-hivatkozások: felhasználó-, rang-, csatorna-említés, emoji: eltávolítjuk.
    .replace(/<(?:@[!&]?|#|a?:\w+:)\d*>?/g, '')
    // @everyone / @here: egy láthatatlan karakterrel megtörjük (a bot egyébként sem engedi a pinget).
    .replace(/@(everyone|here)/gi, '@​$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return { ok: true, text: null };
  return { ok: true, text: text.slice(0, maxLength) };
}

module.exports = { MAX_NOTE_LENGTH, containsLink, sanitizeNote };
