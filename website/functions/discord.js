// GET /discord – átirányítás a szerver aktuális meghívójára. A meghívót a bot küldi a pillanatképben, így ha
// változik, ez a link akkor is működik; ha még nincs adat, a mostani állandó meghívóra mutat.
const FALLBACK_INVITE = 'https://discord.gg/counter-strike-2-hungary-1111997202513006613';
const INVITE_PATTERN = /^https:\/\/discord\.(?:gg|com\/invite)\/[A-Za-z0-9-]{2,100}$/;

export async function onRequestGet({ env }) {
  let target = FALLBACK_INVITE;
  try {
    const snapshot = JSON.parse((await env.SITE_DATA?.get('snapshot')) ?? 'null');
    const invite = snapshot?.guild?.inviteUrl;
    if (typeof invite === 'string' && INVITE_PATTERN.test(invite)) target = invite;
  } catch {
    // Hibás vagy hiányzó adat: marad az alapértelmezett meghívó.
  }
  return new Response(null, {
    status: 302,
    headers: { location: target, 'cache-control': 'no-store' },
  });
}
