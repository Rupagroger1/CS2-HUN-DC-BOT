// A Workshop-pályák belső nevéből olvasható pályanév (a weboldalnak és a Discord állapotkártyájának). A nyílt nyitás előtti
// átnézés (2026-11-13): a szerver a belső nevet adja (pl. „forgottenyard_arenas”, „am_minecraft_pierdolnik”), ami csonkolva
// látszott a weboldalon, és az egyik trágár lengyel szó. Az ismert pályáknak saját nevük van, a többit a szabály tisztítja:
// az „am_”/„aim_”/„fy_” előtag és a szerzők jelölései („_p”, „_wf”, „_kat”, „_arenas” …) nélkül, szavanként nagybetűvel.
const KNOWN = {
  am_blackline: 'Blackline',
  forgottenyard_arenas: 'Forgotten Yard',
  am_italy_p: 'Italy',
  am_redline_ngnw: 'Redline',
  am_minecraft_pierdolnik: 'Minecraft',
  am_minecraft_p: 'Minecraft',
  am_must2_kat: 'Must 2',
  am_mirage_mid_p: 'Mirage Mid',
  am_anubis_p: 'Anubis',
  am_pro_wf: 'Pro',
  am_winterbound: 'Winterbound',
  am_snowfall_wf: 'Snowfall',
  // A gyűjtemény pályái (2026-12-04: az „am_map” a kártyán „Map”-ként látszott): az eredeti pályák ismert nevével.
  am_map: 'Aim Map',
  am_map2: 'Aim Map 2',
  am_usp: 'Aim USP',
  am_india: 'AWP India',
  aim_redline: 'Redline',
  am_aztec: 'Aztec',
  am_arctic: 'Arctic',
  am_snow: 'Snow',
  am_iceworld: 'Iceworld',
};

const PREFIX = /^(am|aim|fy|awp|de|cs|ar|1v1|multi1v1)_/;
const NOISE = new Set(['p', 'fp', 'wf', 'kat', 'eg', 'arena', 'arenas', 'multi', 'ngnw', 'fixed', 'final', 'cs2']);

function mapLabel(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const base = text.toLowerCase().split('/').pop();
  if (KNOWN[base]) return KNOWN[base];
  const words = base.replace(PREFIX, '').split(/[_\s-]+/)
    .filter((word) => word && !NOISE.has(word) && !/^v\d+$/.test(word))
    .map((word) => word.replace(/([a-z])(\d)/g, '$1 $2'))
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1));
  const label = words.join(' ').trim();
  return label ? label.slice(0, 40) : text.slice(0, 40);
}

module.exports = { mapLabel };
