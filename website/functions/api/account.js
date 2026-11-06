// GET /api/account – a Steammel belépett látogató (fejléc: x-skins-session, ugyanaz a belépés, mint a skinválasztóé):
// név, profilkép, és ha van, a saját játékosprofilja (cs2hun.hu/jatekos/<slug>). A felső sáv fiókgombja és a
// profiloldal használja; a válasz nem gyorsítótárazható.
import { avatarUrl, ensureSchema, isConfigured, sessionFrom } from '../../lib/skinsApi.js';
import { ensureArenaSchema, json } from '../../lib/arenaApi.js';

export async function onRequestGet({ request, env }) {
  if (!isConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);
  try {
    await ensureSchema(env.CARD_DB);
    const session = await sessionFrom(request, env);
    if (!session) return json({ ok: false, error: 'unauthorized' }, 401);
    await ensureArenaSchema(env.CARD_DB);
    const profile = await env.CARD_DB.prepare('SELECT slug FROM arena_profiles WHERE steamid = ?1 ORDER BY updated_at DESC LIMIT 1')
      .bind(session.steamid).first();
    return json({
      ok: true,
      user: { steamid: session.steamid, name: session.name, avatar: avatarUrl(session.avatar) },
      profile: profile ? { slug: profile.slug } : null,
    });
  } catch {
    return json({ ok: false, error: 'storage' }, 503);
  }
}
