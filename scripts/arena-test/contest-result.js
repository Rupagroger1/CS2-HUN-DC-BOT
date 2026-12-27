// A verseny nyerteseinek kihirdetése (src/services/arenaContestResult.js; a tulajdonos kérése, 2026-12-27) kamu adatokkal.
//   node scripts/arena-test/contest-result.js [kép.png]
const fs = require('node:fs');
const { boot, createRunner, src } = require('../economy-test/harness.js');

(async () => {
  const env = await boot({ seed: 7, start: Date.UTC(2026, 11, 27, 1, 0, 0) });
  const { check, section, finish } = createRunner(env);
  const { profileSlug } = require(src('services/arenaProfileSlug.js'));
  const { announceContestResult } = require(src('services/arenaContestResult.js'));
  const TOKEN = 'kamu-titok';
  const guildId = env.world.guild.id;
  const ids = ['76561198000000011', '76561198000000022', '76561198000000033'];
  const members = new Set(['100000000000000011', '100000000000000033']);
  const players = [
    { steamId64: ids[0], name: '𝕂𝕒𝕞𝕦', discordId: '100000000000000011' },
    { steamId64: ids[1], name: '*Béla* @everyone', discordId: null },
    { steamId64: ids[2], name: 'kilépett', discordId: '100000000000000099' },
  ];
  const sent = [];
  let fail = false;
  const channel = {
    id: '555000000000000001', isTextBased: () => true,
    send: async (payload) => { if (fail) throw new Error('kamu Discord-hiba'); sent.push(payload); return { id: `9${sent.length}` }; },
  };
  const guild = {
    id: guildId,
    channels: { cache: new Map([[channel.id, channel]]), fetch: async () => null },
    members: { fetch: async (id) => { if (!members.has(id)) throw new Error('Unknown Member'); return { id }; } },
  };
  const client = {
    guilds: { cache: new Map([[guildId, guild]]) },
    arenaRatings: { guildId, getRankedPlayers: async () => players },
    arenaWebsite: { token: TOKEN },
    arenaServer: { statusChannelId: channel.id },
  };
  const result = ids.map((id, i) => ({ place: i + 1, slug: profileSlug(TOKEN, id), elo: [1000, 900, 800][i] }));
  const status = async (list = result) => (await announceContestResult(client, { result: list })).status;

  await section('Kihirdetés', async () => {
    check('hiányzó profilnál nem megy ki semmi', await status([...result.slice(0, 2), { place: 3, slug: '0000000000', elo: 1 }]) === 'not-found' && !sent.length);
    fail = true;
    check('küldési hibánál kivétel', await status().then(() => false, () => true));
    fail = false;
    check('hiba után újra próbálható, és kimegy', await status() === 'done' && sent.length === 1);
    check('másodszorra nem megy ki', await status() === 'already' && sent.length === 1);
    const [payload] = sent;
    const json = JSON.stringify(payload.components.map((c) => c.toJSON()));
    check('az összekötött, szerveren lévő nyertes említést kap', json.includes(`<@${players[0].discordId}>`));
    check('csak őt értesíti, @everyone nem mehet', JSON.stringify(payload.allowedMentions) === JSON.stringify({ parse: [], users: [players[0].discordId] }));
    check('a kilépett tag neve látszik, nem az azonosítója', json.includes('**kilépett**') && !json.includes(players[2].discordId));
    check('mindhárom ELO és nyeremény benne van', ['1000 ELO', '900 ELO', '800 ELO', 'Paracord Knife', 'Specialist Gloves', 'Temukau'].every((t) => json.includes(t)));
    const image = payload.files[0].attachment;
    check('a kép PNG, és a Discord korlátja alatt van', image.subarray(1, 4).toString() === 'PNG' && image.length < 9_000_000);
    if (process.argv[2]) fs.writeFileSync(process.argv[2], image);
  });
  await finish();
})().catch((error) => { console.error(error); process.exit(1); });
