// POST /api/push – ide tölti fel a bot a pillanatképet. Csak a SYNC_TOKEN titokkal (Bearer) fogadjuk el;
// a titok a Cloudflare-en `wrangler pages secret put SYNC_TOKEN`, a botnál WEBSITE_SYNC_TOKEN.
const MAX_BYTES = 64 * 1024;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

// Időzítésfüggetlen összehasonlítás: mindkét oldal SHA-256 lenyomatát vetjük össze.
async function tokenMatches(header, secret) {
  const match = /^Bearer\s+(.+)$/i.exec(header ?? '');
  if (!match) return false;
  const encoder = new TextEncoder();
  const [given, expected] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(match[1].trim())),
    crypto.subtle.digest('SHA-256', encoder.encode(secret)),
  ]);
  return crypto.subtle.timingSafeEqual(given, expected);
}

function isValidSnapshot(data) {
  return data
    && data.v === 1
    && typeof data.generatedAt === 'number'
    && data.stats && typeof data.stats === 'object'
    && Array.isArray(data.topLevels)
    && data.topLevels.length <= 25;
}

export async function onRequestPost({ request, env }) {
  if (!env.SYNC_TOKEN || !env.SITE_DATA) {
    return json({ ok: false, error: 'not_configured' }, 503);
  }
  if (!(await tokenMatches(request.headers.get('authorization'), env.SYNC_TOKEN))) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }
  const text = await request.text();
  if (text.length > MAX_BYTES) {
    return json({ ok: false, error: 'too_large' }, 413);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400);
  }
  if (!isValidSnapshot(data)) {
    return json({ ok: false, error: 'invalid_snapshot' }, 400);
  }
  data.receivedAt = Date.now();
  await env.SITE_DATA.put('snapshot', JSON.stringify(data));
  return json({ ok: true });
}
