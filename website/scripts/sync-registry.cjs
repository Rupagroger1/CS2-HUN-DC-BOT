// A bot parancsainak pillanatképe a weboldalnak: ugyanúgy tölti be a src/commands fájljait, mint az index.js, és a
// nevekkel, leírásokkal, opciókkal együtt a website/data/registry.json fájlba írja. A /parancsok oldal ebből veszi a
// valódi (magyar) neveket, így nem térhet el a bottól. Futtatás: node website/scripts/sync-registry.cjs
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const ROOT = path.resolve(__dirname, '..', '..');
process.chdir(ROOT);

// Az adatbázis-modul csonkolva: a parancsfájlok betöltésekor ne induljon kapcsolat.
const realLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  try {
    return realLoad.apply(this, arguments);
  } catch (error) {
    if (/database|mysql/i.test(request)) return new Proxy(function stub() {}, { get: () => () => {}, apply: () => {} });
    throw error;
  }
};

const { withHungarianNames } = require(path.join(ROOT, 'src/services/commandLocales.js'));
const TYPES = { 1: 'subcommand', 2: 'group', 3: 'string', 4: 'integer', 5: 'boolean', 6: 'user', 7: 'channel', 8: 'role', 9: 'mentionable', 10: 'number', 11: 'attachment' };
const DISABLED = new Set(['akasztofa', 'szocsata']); // ugyanaz, mint az index.js loadCommands()-ban

function mapOption(option) {
  return {
    name: option.name,
    hu: option.name_localizations?.hu ?? option.name,
    type: TYPES[option.type] ?? String(option.type),
    description: option.description,
    required: Boolean(option.required),
    choices: option.choices?.map((choice) => ({ name: choice.name, value: choice.value })),
    min: option.min_value,
    max: option.max_value,
    autocomplete: option.autocomplete || undefined,
    options: option.options?.map(mapOption),
  };
}

const dir = path.join(ROOT, 'src/commands');
const commands = [];
for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.js')).sort()) {
  const command = require(path.join(dir, file));
  if (command?.legacyAdmin || !command?.data || !command?.execute || DISABLED.has(command.data.name)) continue;
  const json = withHungarianNames(command.data.toJSON());
  commands.push({
    name: json.name,
    hu: json.name_localizations?.hu ?? json.name,
    description: json.description,
    staffOnly: json.default_member_permissions != null,
    options: json.options?.map(mapOption) ?? [],
  });
}
commands.sort((a, b) => a.name.localeCompare(b.name));

const target = path.join(ROOT, 'website', 'data', 'registry.json');
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, `${JSON.stringify({ commands }, null, 2)}\n`);
console.log(`${commands.length} parancs → ${path.relative(ROOT, target)}`);
