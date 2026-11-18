// /admin parancshasználat – melyik parancsot hányszor és hány különböző tag használta (a tulajdonos kérése, 2026-11-18:
// „csak hasznos parancsok legyenek, amik ki vannak használva”). Az adat a bot saját parancsnaplójából jön
// (services/commandUsageLog.js, command_usage tábla, 180 napig); a sosem használt parancsok is szerepelnek, 0-val.
const ui = require('./ui');
const actions = require('./actions');

const NUMBER = new Intl.NumberFormat('hu-HU');

function displayNames(client) {
  const names = new Map();
  for (const [name, command] of client?.commands ?? []) {
    try {
      const json = command.data?.toJSON?.() ?? {};
      names.set(name, json.name_localizations?.hu ?? name);
    } catch {
      names.set(name, name);
    }
  }
  return names;
}

function huDate(iso) {
  if (!iso) return '–';
  return new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Budapest' })
    .format(new Date(iso));
}

function line(entry, names) {
  const count = (value) => NUMBER.format(value).padStart(5, ' ');
  return `\`${count(entry.uses30)} · ${String(entry.users30).padStart(3, ' ')} fő\` /${names.get(entry.name) ?? entry.name}`;
}

async function commandUsage(interaction, res) {
  const log = interaction.client.commandUsageLog;
  if (!log?.summarize) actions.fail('A parancsnapló most nem érhető el.');
  await res.loading('Parancshasználat…');
  let summary;
  try {
    summary = await log.summarize();
  } catch {
    actions.fail('A parancsnapló most nem olvasható. Próbáld újra pár perc múlva.');
  }
  const names = displayNames(interaction.client);
  const active = summary.commands.filter((entry) => entry.active !== false);
  const used = active.filter((entry) => entry.uses30 > 0);
  const unused = active.filter((entry) => entry.uses30 === 0);
  // A megszűnt parancsok régi hívásai csak tájékoztatásul, a 30 napon belüliek (utána úgyis kiesnek).
  const removed = summary.commands.filter((entry) => entry.active === false && entry.uses30 > 0);
  const days = summary.firstAt ? Math.max(1, Math.round((Date.now() - Date.parse(summary.firstAt)) / 86_400_000)) : 0;
  await res.show(ui.card({
    color: ui.COLORS.info,
    title: '📊 Parancshasználat',
    intro: `A napló ${huDate(summary.firstAt)} óta fut (${days} nap): összesen **${NUMBER.format(summary.total)}** hívás, **${NUMBER.format(summary.users)}** különböző tag.`,
    sections: [
      ['**Utolsó 30 nap** (hívás · különböző tag)', ...used.map((entry) => line(entry, names))],
      unused.length
        ? ['**30 napja senki nem használta**', unused.map((entry) => `/${names.get(entry.name) ?? entry.name} (összesen ${NUMBER.format(entry.uses)})`).join(', ')]
        : [],
      removed.length
        ? ['**Megszűnt parancsok** (régi hívások, 30 nap)', removed.map((entry) => `/${entry.name} (${NUMBER.format(entry.uses30)})`).join(', ')]
        : [],
    ],
    footer: 'Egy hívás = egy elindított perjeles parancs (gombnyomás nem számít). A napló 180 napig őrzi a hívásokat.',
  }));
}

module.exports = {
  handlers: {
    parancshasznalat: commandUsage,
  },
};
