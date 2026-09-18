const DEFAULT_CHUNK_SIZE = 3800;

const cs2NewsGlossary = require('../cs2NewsGlossary.json');
const { runWithRetry, parseRetryAfterMs } = require('./networkRetry');

const TRANSLATE_REQUEST_TIMEOUT_MS = Number.isFinite(Number.parseInt(process.env.TRANSLATE_REQUEST_TIMEOUT_MS ?? '8000', 10))
  ? Math.max(1000, Number.parseInt(process.env.TRANSLATE_REQUEST_TIMEOUT_MS ?? '8000', 10))
  : 8000;
const TRANSLATE_REQUEST_MAX_ATTEMPTS = Number.isFinite(Number.parseInt(process.env.TRANSLATE_REQUEST_MAX_ATTEMPTS ?? '3', 10))
  ? Math.max(1, Math.min(6, Number.parseInt(process.env.TRANSLATE_REQUEST_MAX_ATTEMPTS ?? '3', 10)))
  : 3;
const TRANSLATE_RETRY_BASE_DELAY_MS = Number.isFinite(Number.parseInt(process.env.TRANSLATE_RETRY_BASE_DELAY_MS ?? '600', 10))
  ? Math.max(100, Number.parseInt(process.env.TRANSLATE_RETRY_BASE_DELAY_MS ?? '600', 10))
  : 600;
const TRANSLATE_RETRY_MAX_DELAY_MS = Number.isFinite(Number.parseInt(process.env.TRANSLATE_RETRY_MAX_DELAY_MS ?? '10000', 10))
  ? Math.max(500, Number.parseInt(process.env.TRANSLATE_RETRY_MAX_DELAY_MS ?? '10000', 10))
  : 10000;
const LOG_TRANSLATE_ERRORS = String(process.env.TRANSLATE_LOG_ERRORS || '0').trim() === '1';
const TRANSLATE_PROVIDER_ORDER = String(process.env.TRANSLATE_PROVIDER_ORDER || 'google,mymemory,libre')
  .split(',')
  .map((provider) => provider.trim().toLowerCase())
  .filter(Boolean);
const MYMEMORY_TRANSLATE_URL = (process.env.MYMEMORY_TRANSLATE_URL || 'https://api.mymemory.translated.net/get').trim();
const GOOGLE_TRANSLATE_URL = (process.env.GOOGLE_TRANSLATE_URL || 'https://translate.googleapis.com/translate_a/single').trim();
const HUNGARIAN_DIACRITICS_RE = /[\u00e1\u00e9\u00ed\u00f3\u00f6\u0151\u00fa\u00fc\u0171]/i;
const ENGLISH_HINT_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'through', 'when', 'where', 'this', 'that',
  'these', 'those', 'more', 'less', 'update', 'added', 'removed', 'available', 'weapon',
  'weapons', 'map', 'maps', 'guide', 'guides', 'reload', 'reloading', 'ammo', 'magazine',
  'magazines', 'round', 'rounds', 'friends', 'party', 'full', 'current', 'supports',
  'default', 'limited', 'disabled', 'editable', 'practice', 'workshop', 'count', 'counts',
  'join', 'joined', 'playing', 'starter', 'minimal', 'now', 'below', 'depending', 'shells',
  'bullets', 'competitive', 'retakes', 'is', 'as', 'of', 'or', 'on', 'either', 'number',
  'represented', 'if', 'they', 'have', 'set',
]);
const HUNGARIAN_HINT_WORDS = new Set([
  'es', 'vagy', 'hogy', 'lett', 'most', 'alatt', 'felett', 'frissites', 'jegyzetek',
  'megjelenik', 'fegyver', 'fegyverenkent', 'tartalek', 'loszer', 'tar', 'tarak', 'kor',
  'korok', 'baratlista', 'nyitott', 'parti', 'kompetitiv', 'palya', 'palyak', 'utmutato',
  'utmutatok', 'hozzaadva', 'tamogat', 'korlatozott', 'letiltva', 'szerkesztheto',
  'alapertelmezett', 'teljes', 'ujratoltes', 'aktiv', 'jelenlegi',
]);

function stripDiacritics(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

function normalizeWord(word) {
  return stripDiacritics(word).toLowerCase();
}

function normalizeComparisonText(text) {
  return stripDiacritics(String(text || ''))
    .normalize('NFKC')
    .toLowerCase()
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractWords(text) {
  const matches = String(text || '').match(/\p{L}+/gu) ?? [];
  return matches
    .map((word) => normalizeWord(word))
    .filter(Boolean);
}

function countHintWords(words, dictionary) {
  return words.reduce((count, word) => count + (dictionary.has(word) ? 1 : 0), 0);
}

function getTranslationSignalScore(text) {
  const translatedWords = extractWords(text);
  const englishHints = countHintWords(translatedWords, ENGLISH_HINT_WORDS);
  const hungarianHints = countHintWords(translatedWords, HUNGARIAN_HINT_WORDS);
  const hasHungarianDiacritics = HUNGARIAN_DIACRITICS_RE.test(text);

  return (
    (hasHungarianDiacritics ? 20 : 0)
    + (hungarianHints * 4)
    - (englishHints * 3)
    + Math.min(translatedWords.length, 40)
  );
}

function applyGlossary(text) {
  if (!text) {
    return {
      text: '',
      replacements: 0,
    };
  }

  let output = String(text);
  let replacements = 0;

  for (const entry of cs2NewsGlossary) {
    if (!entry?.pattern || !entry?.replacement) {
      continue;
    }

    const regex = new RegExp(entry.pattern, 'giu');
    output = output.replace(regex, () => {
      replacements += 1;
      return entry.replacement;
    });
  }

  return {
    text: output,
    replacements,
  };
}

function assessHungarianTranslation(sourceText, translatedText) {
  const source = String(sourceText || '').trim();
  const translated = String(translatedText || '').trim();

  if (!translated) {
    return { ok: false, reason: 'empty-result' };
  }

  const normalizedSource = normalizeComparisonText(source);
  const normalizedTranslated = normalizeComparisonText(translated);
  if (normalizedSource && normalizedTranslated === normalizedSource) {
    return { ok: false, reason: 'unchanged-result' };
  }

  const translatedWords = extractWords(translated);
  if (!translatedWords.length) {
    return { ok: false, reason: 'no-words' };
  }

  const englishHints = countHintWords(translatedWords, ENGLISH_HINT_WORDS);
  const hungarianHints = countHintWords(translatedWords, HUNGARIAN_HINT_WORDS);
  const hasHungarianDiacritics = HUNGARIAN_DIACRITICS_RE.test(translated);
  const englishRatio = translatedWords.length ? englishHints / translatedWords.length : 0;

  if (!hasHungarianDiacritics && hungarianHints === 0 && englishHints >= 4) {
    return { ok: false, reason: 'too-english' };
  }

  if (hungarianHints <= 1 && translatedWords.length >= 10 && englishRatio >= 0.25) {
    return { ok: false, reason: 'english-heavy' };
  }

  const sourceWords = extractWords(source);
  if (sourceWords.length >= 8 && translatedWords.length >= 8) {
    const sourceWordSet = new Set(sourceWords);
    const overlapCount = translatedWords.reduce((count, word) => count + (sourceWordSet.has(word) ? 1 : 0), 0);
    const overlapRatio = translatedWords.length ? overlapCount / translatedWords.length : 0;
    if (overlapRatio >= 0.7 && englishHints >= 2) {
      return { ok: false, reason: 'high-source-overlap' };
    }
    if (overlapRatio >= 0.5 && englishHints >= 4 && englishHints >= hungarianHints) {
      return { ok: false, reason: 'high-source-overlap' };
    }
  }

  return { ok: true, reason: null };
}

function chunkText(text, maxLength = DEFAULT_CHUNK_SIZE) {
  if (!text) {
    return [];
  }

  const sentences = text.split(/(?<=[.!?])\s+/);
  const chunks = [];
  let current = '';

  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) {
      continue;
    }

    const tentative = current ? `${current} ${trimmed}` : trimmed;
    if (tentative.length > maxLength && current) {
      chunks.push(current);
      current = trimmed;
    } else if (tentative.length > maxLength) {
      chunks.push(trimmed.slice(0, maxLength));
      current = trimmed.slice(maxLength);
    } else {
      current = tentative;
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks;
}

async function translateWithLibreTranslate(text) {
  const endpoint = (process.env.LIBRETRANSLATE_URL || 'https://libretranslate.de/translate').trim();
  if (!endpoint) {
    return null;
  }

  const apiKey = (process.env.LIBRETRANSLATE_API_KEY || '').trim();
  const chunks = chunkText(text, 4000);
  const results = [];

  for (const chunk of chunks) {
    try {
      const payload = {
        q: chunk,
        source: 'auto',
        target: 'hu',
        format: 'text',
      };
      if (apiKey) {
        payload.api_key = apiKey;
      }

      const response = await runWithRetry(
        async () => {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), TRANSLATE_REQUEST_TIMEOUT_MS);
          try {
            const result = await fetch(endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify(payload),
              signal: controller.signal,
            });

            if (!result.ok) {
              const requestError = new Error(`LibreTranslate valasz: ${result.status}`);
              requestError.status = result.status;
              requestError.retryAfterMs = parseRetryAfterMs(result.headers?.get('retry-after'));
              throw requestError;
            }

            return result;
          } catch (error) {
            if (error?.name === 'AbortError') {
              const timeoutError = new Error('LibreTranslate timeout');
              timeoutError.code = 'TRANSLATE_TIMEOUT';
              throw timeoutError;
            }
            throw error;
          } finally {
            clearTimeout(timeout);
          }
        },
        {
          maxAttempts: TRANSLATE_REQUEST_MAX_ATTEMPTS,
          baseDelayMs: TRANSLATE_RETRY_BASE_DELAY_MS,
          maxDelayMs: TRANSLATE_RETRY_MAX_DELAY_MS,
          shouldRetry: (error) => {
            const status = Number(error?.status ?? 0);
            if (status === 429 || status >= 500) {
              return true;
            }
            return error?.code === 'TRANSLATE_TIMEOUT' || error?.name === 'AbortError';
          },
          onRetry: ({ attempt, maxAttempts, delayMs, error }) => {
            if (!LOG_TRANSLATE_ERRORS) {
              return;
            }

            const nextAttempt = Math.min(maxAttempts, attempt + 1);
            const status = Number(error?.status ?? 0) || 'n/a';
            console.warn(`LibreTranslate retry: ${nextAttempt}/${maxAttempts} ${delayMs}ms mulva (status: ${status})`);
          },
        },
      );

      const data = await response.json();
      const translated = data?.translatedText ?? data?.translation ?? null;
      results.push(translated?.trim() || chunk);
    } catch (error) {
      if (LOG_TRANSLATE_ERRORS) {
        console.warn(`LibreTranslate hiba: ${error.message}`);
      }
      results.push(chunk);
    }
  }

  return results.join(' ').trim();
}

async function translateWithMyMemory(text) {
  if (!MYMEMORY_TRANSLATE_URL) {
    return null;
  }

  const chunks = chunkText(text, 450);
  const results = [];

  for (const chunk of chunks) {
    try {
      const url = new URL(MYMEMORY_TRANSLATE_URL);
      url.searchParams.set('q', chunk);
      url.searchParams.set('langpair', 'en|hu');

      const response = await runWithRetry(
        async () => {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), TRANSLATE_REQUEST_TIMEOUT_MS);
          try {
            const result = await fetch(url, {
              method: 'GET',
              headers: {
                Accept: 'application/json',
              },
              signal: controller.signal,
            });

            if (!result.ok) {
              const requestError = new Error(`MyMemory valasz: ${result.status}`);
              requestError.status = result.status;
              requestError.retryAfterMs = parseRetryAfterMs(result.headers?.get('retry-after'));
              throw requestError;
            }

            return result;
          } catch (error) {
            if (error?.name === 'AbortError') {
              const timeoutError = new Error('MyMemory timeout');
              timeoutError.code = 'TRANSLATE_TIMEOUT';
              throw timeoutError;
            }
            throw error;
          } finally {
            clearTimeout(timeout);
          }
        },
        {
          maxAttempts: TRANSLATE_REQUEST_MAX_ATTEMPTS,
          baseDelayMs: TRANSLATE_RETRY_BASE_DELAY_MS,
          maxDelayMs: TRANSLATE_RETRY_MAX_DELAY_MS,
          shouldRetry: (error) => {
            const status = Number(error?.status ?? 0);
            if (status === 429 || status >= 500) {
              return true;
            }
            return error?.code === 'TRANSLATE_TIMEOUT' || error?.name === 'AbortError';
          },
          onRetry: ({ attempt, maxAttempts, delayMs, error }) => {
            if (!LOG_TRANSLATE_ERRORS) {
              return;
            }

            const nextAttempt = Math.min(maxAttempts, attempt + 1);
            const status = Number(error?.status ?? 0) || 'n/a';
            console.warn(`MyMemory retry: ${nextAttempt}/${maxAttempts} ${delayMs}ms mulva (status: ${status})`);
          },
        },
      );

      const data = await response.json();
      const translated = data?.responseData?.translatedText
        ?? data?.matches?.find((match) => match?.translation)?.translation
        ?? null;
      results.push(translated?.trim() || chunk);
    } catch (error) {
      if (LOG_TRANSLATE_ERRORS) {
        console.warn(`MyMemory hiba: ${error.message}`);
      }
      results.push(chunk);
    }
  }

  return results.join(' ').trim();
}

async function translateWithGoogleTranslate(text) {
  if (!GOOGLE_TRANSLATE_URL) {
    return null;
  }

  const chunks = chunkText(text, 1800);
  const results = [];

  for (const chunk of chunks) {
    try {
      const url = new URL(GOOGLE_TRANSLATE_URL);
      url.searchParams.set('client', 'gtx');
      url.searchParams.set('sl', 'auto');
      url.searchParams.set('tl', 'hu');
      url.searchParams.set('dt', 't');
      url.searchParams.set('q', chunk);

      const response = await runWithRetry(
        async () => {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), TRANSLATE_REQUEST_TIMEOUT_MS);
          try {
            const result = await fetch(url, {
              method: 'GET',
              headers: {
                Accept: 'application/json',
              },
              signal: controller.signal,
            });

            if (!result.ok) {
              const requestError = new Error(`Google Translate valasz: ${result.status}`);
              requestError.status = result.status;
              requestError.retryAfterMs = parseRetryAfterMs(result.headers?.get('retry-after'));
              throw requestError;
            }

            return result;
          } catch (error) {
            if (error?.name === 'AbortError') {
              const timeoutError = new Error('Google Translate timeout');
              timeoutError.code = 'TRANSLATE_TIMEOUT';
              throw timeoutError;
            }
            throw error;
          } finally {
            clearTimeout(timeout);
          }
        },
        {
          maxAttempts: TRANSLATE_REQUEST_MAX_ATTEMPTS,
          baseDelayMs: TRANSLATE_RETRY_BASE_DELAY_MS,
          maxDelayMs: TRANSLATE_RETRY_MAX_DELAY_MS,
          shouldRetry: (error) => {
            const status = Number(error?.status ?? 0);
            if (status === 429 || status >= 500) {
              return true;
            }
            return error?.code === 'TRANSLATE_TIMEOUT' || error?.name === 'AbortError';
          },
          onRetry: ({ attempt, maxAttempts, delayMs, error }) => {
            if (!LOG_TRANSLATE_ERRORS) {
              return;
            }

            const nextAttempt = Math.min(maxAttempts, attempt + 1);
            const status = Number(error?.status ?? 0) || 'n/a';
            console.warn(`Google Translate retry: ${nextAttempt}/${maxAttempts} ${delayMs}ms mulva (status: ${status})`);
          },
        },
      );

      const data = await response.json();
      const translated = Array.isArray(data?.[0])
        ? data[0]
          .map((part) => (Array.isArray(part) ? String(part[0] || '') : ''))
          .join('')
        : null;
      results.push(translated?.trim() || chunk);
    } catch (error) {
      if (LOG_TRANSLATE_ERRORS) {
        console.warn(`Google Translate hiba: ${error.message}`);
      }
      results.push(chunk);
    }
  }

  return results.join(' ').trim();
}

async function translateWithProvider(provider, text) {
  if (provider === 'libre') {
    return translateWithLibreTranslate(text);
  }
  if (provider === 'mymemory') {
    return translateWithMyMemory(text);
  }
  if (provider === 'google') {
    return translateWithGoogleTranslate(text);
  }
  return null;
}

function buildDetailedResult({
  text,
  ok,
  usedFallback,
  reason,
  glossaryReplacements,
  provider,
}) {
  return {
    text,
    ok,
    usedFallback,
    reason,
    glossaryReplacements,
    provider,
  };
}

async function translateToHungarianDetailed(text, options = {}) {
  if (!text) {
    return buildDetailedResult({
      text: '',
      ok: true,
      usedFallback: false,
      reason: null,
      glossaryReplacements: 0,
      provider: null,
    });
  }

  const allowSourceFallback = options.allowSourceFallback !== false;
  const providerOrder = TRANSLATE_PROVIDER_ORDER.length ? TRANSLATE_PROVIDER_ORDER : ['google', 'mymemory', 'libre'];
  let bestFailedCandidate = null;

  for (const provider of providerOrder) {
    const providerResult = await translateWithProvider(provider, text);
    const translatedGlossary = applyGlossary(providerResult || '');
    const translatedText = translatedGlossary.text.trim();
    const assessment = assessHungarianTranslation(text, translatedText);

    if (translatedText && assessment.ok) {
      return buildDetailedResult({
        text: translatedText,
        ok: true,
        usedFallback: false,
        reason: null,
        glossaryReplacements: translatedGlossary.replacements,
        provider,
      });
    }

    const candidate = buildDetailedResult({
      text: translatedText,
      ok: false,
      usedFallback: false,
      reason: assessment.reason ?? 'translation-failed',
      glossaryReplacements: translatedGlossary.replacements,
      provider,
    });

    if (!bestFailedCandidate) {
      bestFailedCandidate = candidate;
      continue;
    }

    if (getTranslationSignalScore(candidate.text) > getTranslationSignalScore(bestFailedCandidate.text)) {
      bestFailedCandidate = candidate;
    }
  }

  if (!allowSourceFallback) {
    return bestFailedCandidate ?? buildDetailedResult({
      text: '',
      ok: false,
      usedFallback: false,
      reason: 'translation-failed',
      glossaryReplacements: 0,
      provider: null,
    });
  }

  const sourceGlossary = applyGlossary(text);
  return buildDetailedResult({
    text: sourceGlossary.text,
    ok: false,
    usedFallback: true,
    reason: bestFailedCandidate?.reason ?? 'translation-failed',
    glossaryReplacements: sourceGlossary.replacements,
    provider: bestFailedCandidate?.provider ?? null,
  });
}

async function translateToHungarian(text) {
  const result = await translateToHungarianDetailed(text, { allowSourceFallback: true });
  return result.text;
}

module.exports = {
  applyGlossary,
  assessHungarianTranslation,
  chunkText,
  translateToHungarian,
  translateToHungarianDetailed,
};
