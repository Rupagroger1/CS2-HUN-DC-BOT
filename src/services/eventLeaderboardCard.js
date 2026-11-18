// Az event toplista kártyája (nyilvános kép): a Community Event pontgyűjtőinek rangsora.
//
// A tulajdonos kérése (2026-11-18): „az event toplista is legyen hasonló, mint a többi toplista”. Ezért ugyanaz a kártya,
// mint a /toplista többi kategóriájáé (leaderboardCard.renderRankedListCard): „Event toplista” cím, oldalszám, soronként a
// pont és az állapot (Bent · N jegy / Jelentkezhet! / Még X pont kell / Túl friss fiók, színezve). Az event adatai
// (nyeremény, sorsolás, ki van bent, hány tag jelentkezhet még, a kiadó helye) a kártya fölötti rövid szövegbe kerülnek
// (summaryText). Korábban saját, kés-fejléces kártya volt.
const {
  IMAGE_TEXT,
  IMAGE_MUTED,
  formatNumber,
  renderRankedListCard,
} = require('./leaderboardCard');
const { ORANGE_LIGHT, GREEN } = require('./eventCard');
const { prizeLabel } = require('./eventPrize');

// A „jelentkezhetne, de még nincs bent” kiemelése: élénkebb narancs, mint a pontszámok halvány narancsa.
const ATTENTION = '#ffa94d';
const YOUNG = '#fca5a5';

// Egy sor felirata és színei az állapot szerint.
function rowStyle(row) {
  if (row.status === 'entered') {
    return { subText: `Bent · ${formatNumber(row.tickets)} jegy`, subColor: GREEN, valueColor: GREEN };
  }
  if (row.status === 'eligible') return { subText: 'Jelentkezhet!', subColor: ATTENTION, valueColor: ATTENTION };
  if (row.status === 'young') return { subText: 'Túl friss fiók', subColor: YOUNG };
  return { subText: `Még ${formatNumber(row.missing)} pont kell`, subColor: IMAGE_MUTED };
}

// A parancs kiadójának sora a láblécben: hol áll, és mi a teendője.
function viewerLine(viewer, page) {
  if (!viewer) return { text: '', color: IMAGE_TEXT };
  if (!viewer.rank) {
    if (viewer.status === 'entered') return { text: `Te: bent vagy · ${formatNumber(viewer.tickets)} jegy`, color: GREEN };
    return { text: 'Te: még nincs pontod – írj a szobákba vagy gyere voice-ba!', color: ORANGE_LIGHT };
  }
  const where = viewer.page && viewer.page !== page ? ` (${formatNumber(viewer.page)}. oldal)` : '';
  const head = `Te: #${formatNumber(viewer.rank)}${where} · ${formatNumber(viewer.points)} pont`;
  if (viewer.status === 'entered') return { text: `${head} · bent vagy, ${formatNumber(viewer.tickets)} jegy`, color: GREEN };
  if (viewer.status === 'eligible') return { text: `${head} · jelentkezz a lenti gombbal!`, color: ATTENTION };
  if (viewer.status === 'young') return { text: `${head} · ehhez az eventhez friss a fiókod`, color: YOUNG };
  return { text: `${head} · még ${formatNumber(viewer.missing)} pont a jelentkezéshez`, color: ORANGE_LIGHT };
}

// A kártya: a közös toplista-kártya, az event soraival.
async function renderEventLeaderboardCard({ rows = [], page = 1, totalPages = 1 }) {
  return renderRankedListCard({
    title: 'Event toplista',
    pillLabel: `Oldal ${formatNumber(page)}/${formatNumber(Math.max(1, totalPages))}`,
    entries: rows.map((row) => {
      const style = rowStyle(row);
      return {
        rank: row.rank,
        userId: row.userId,
        name: row.name,
        avatarUrl: row.avatarUrl,
        decorations: row.decorations ?? null,
        subText: style.subText,
        subColor: style.subColor,
        valueText: formatNumber(row.points),
        valueColor: style.valueColor,
      };
    }),
    emptyText: 'Még senki nem gyűjtött pontot',
    emptyHint: 'Írj a szobákba vagy gyere voice-ba: így gyűlik a pont',
  });
}

// A kártya fölötti rövid szöveg: nyeremény, sorsolás, ki van bent, hány tag jelentkezhet még, és a kiadó helye.
function summaryText({ prize, endTime, entrants = 0, totalTickets = 0, waiting = 0, viewer = null, page = 1 }) {
  const head = [
    `🎁 **${prizeLabel(prize)}**`,
    Number.isFinite(endTime) ? `sorsolás <t:${Math.floor(endTime / 1000)}:R>` : null,
    `${formatNumber(entrants)} tag bent, ${formatNumber(totalTickets)} jegy`,
    waiting > 0 ? `**${formatNumber(waiting)} tag** még jelentkezhet` : null,
  ].filter(Boolean).join(' · ');
  const mine = viewer ? viewerLine(viewer, page).text : '';
  return [head, mine ? `📍 ${mine}` : null].filter(Boolean).join('\n');
}

module.exports = {
  renderEventLeaderboardCard,
  summaryText,
  rowStyle,
  viewerLine,
};
