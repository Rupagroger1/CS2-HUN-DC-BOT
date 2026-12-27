const {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const { STAFF_LEVELS, resolveMemberStaffLevel } = require('../services/commandAccess');
const access = require('../admin/access');
const ui = require('../admin/ui');
const moderation = require('../admin/moderationCommands');
const memberPanel = require('../admin/memberPanel');
const warnBoard = require('../admin/warnBoard');
const channelTools = require('../admin/channelTools');
const progressTools = require('../admin/progressTools');
const giveawayTools = require('../admin/giveawayTools');
const previewTools = require('../admin/previewTools');
const websiteTools = require('../admin/websiteTools');
const usageTools = require('../admin/usageTools');
const pingTools = require('../admin/pingTools');
const modeSetupTools = require('../admin/modeSetupTools');
const arenaTools = require('../admin/arenaTools');
const auditTools = require('../admin/auditTools');

// A központi admin parancs. Minden válasz csak a parancsot kiadó adminisztrátornak látszik (V2-kártya), a lépések
// a #log csatornába is bekerülnek. A logika a src/admin/ mappában van; itt csak a parancs felépítése és az
// útválasztás. A parancs alapból csak a "Tagok moderálása" joggal rendelkezőknek látszik (mindhárom adminisztrátori rang).

const HANDLERS = {
  ...moderation.handlers,
  ...channelTools.handlers,
  ...progressTools.handlers,
  ...giveawayTools.handlers,
  ...previewTools.handlers,
  ...websiteTools.handlers,
  ...usageTools.handlers,
  ...pingTools.handlers,
  ...modeSetupTools.handlers,
  ...arenaTools.handlers,
  ...auditTools.handlers,
};

const DEFAULT_TIMEOUT_MS = 45 * 1000;
const LONG_TIMEOUTS = {
  ...previewTools.timeouts,
  ...modeSetupTools.timeouts,
  ...auditTools.timeouts,
  torles: 2 * 60 * 1000,
  'csatorna zarolas': 60 * 1000,
  'csatorna feloldas': 60 * 1000,
};

const MAX_REASON_LENGTH = 500;
const IGNORABLE_CODES = new Set([10062, 10008, 40060]);

function commandKey(interaction) {
  const group = interaction.options?.getSubcommandGroup?.(false);
  const sub = interaction.options?.getSubcommand?.(false);
  return group ? `${group} ${sub}` : sub;
}

function isIgnorable(error) {
  return IGNORABLE_CODES.has(error?.code) || error?.code === 'InteractionAlreadyReplied';
}

// --- Opció-segédek ---

const userOption = (description = 'A tag.') => (option) => option.setName('tag').setDescription(description).setRequired(true);
const reasonOption = (required, description, autocomplete = false) => (option) => option
  .setName('indok')
  .setDescription(description)
  .setRequired(required)
  .setMaxLength(MAX_REASON_LENGTH)
  .setAutocomplete(autocomplete);
const textChannelOption = (description) => (option) => option
  .setName('csatorna')
  .setDescription(description)
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
  .setRequired(false);
const giveawayOption = (option) => option
  .setName('nyeremenyjatek')
  .setNameLocalization('hu', 'nyereményjáték')
  .setDescription('Válassz a listából, vagy írd be az azonosítót / az üzenet linkjét.')
  .setRequired(true)
  .setAutocomplete(true);

const SLOWMODE_CHOICES = [
  ['Kikapcsolva', 0], ['5 másodperc', 5], ['10 másodperc', 10], ['15 másodperc', 15], ['30 másodperc', 30],
  ['1 perc', 60], ['2 perc', 120], ['5 perc', 300], ['10 perc', 600], ['15 perc', 900], ['30 perc', 1800],
  ['1 óra', 3600], ['2 óra', 7200], ['6 óra', 21600],
].map(([name, value]) => ({ name, value }));

const data = new SlashCommandBuilder()
  .setName('admin')
  .setDescription('Moderáció és szerverkezelés (csak az adminisztrátorok látják).')
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  // --- Moderáció ---
  .addSubcommand((sub) => sub
    .setName('warn')
    .setDescription('Figyelmeztetés kiadása; a lépcsőzetes következményt a bot magától alkalmazza.')
    .addUserOption(userOption('A figyelmeztetett tag.'))
    .addStringOption(reasonOption(true, 'Miért kapja? Választhatsz a szabályzatból, vagy írj sajátot.', true))
    .addStringOption((option) => option
      .setName('bizonyitek')
      .setNameLocalization('hu', 'bizonyíték')
      .setDescription('Nem kötelező: üzenetlink vagy rövid leírás.')
      .setMaxLength(1000)))
  .addSubcommand((sub) => sub
    .setName('warn-torles')
    .setNameLocalization('hu', 'warn-törlés')
    .setDescription('Egy aktív figyelmeztetés törlése.')
    .addIntegerOption((option) => option
      .setName('azonosito')
      .setNameLocalization('hu', 'azonosító')
      .setDescription('Kezdj el gépelni (név, indok vagy szám), és válassz a listából.')
      .setRequired(true)
      .setMinValue(1)
      .setAutocomplete(true))
    .addStringOption(reasonOption(false, 'Miért törlöd?')))
  .addSubcommand((sub) => sub
    .setName('warnok')
    .setDescription('Egy tag aktív figyelmeztetései, törlési lehetőséggel.')
    .addUserOption(userOption('A vizsgált tag.')))
  .addSubcommand((sub) => sub
    .setName('warnok-szerver')
    .setDescription('A szerver összes aktív figyelmeztetése tagonként, lapozva, TXT-exporttal.'))
  .addSubcommand((sub) => sub
    .setName('timeout')
    .setDescription('Timeout (némítás) beállítása, legfeljebb 28 napra.')
    .addUserOption(userOption('A némítandó tag.'))
    .addStringOption((option) => option
      .setName('idotartam')
      .setNameLocalization('hu', 'időtartam')
      .setDescription('Pl. 10p, 2ó, 1n, 1ó30p, 1 hét – vagy válassz a listából.')
      .setRequired(true)
      .setMaxLength(40)
      .setAutocomplete(true))
    .addStringOption(reasonOption(true, 'Miért kapja? Választhatsz a szabályzatból, vagy írj sajátot.', true)))
  .addSubcommand((sub) => sub
    .setName('timeout-felold')
    .setNameLocalization('hu', 'timeout-feloldás')
    .setDescription('Aktív timeout feloldása.')
    .addUserOption(userOption('A tag, akiről lekerül a timeout.'))
    .addStringOption(reasonOption(false, 'Miért oldod fel?')))
  .addSubcommand((sub) => sub
    .setName('kirugas')
    .setNameLocalization('hu', 'kirúgás')
    .setDescription('Tag kirúgása (meghívóval visszaléphet).')
    .addUserOption(userOption('A kirúgandó tag.'))
    .addStringOption(reasonOption(true, 'Miért? Választhatsz a szabályzatból, vagy írj sajátot.', true)))
  .addSubcommand((sub) => sub
    .setName('kitiltas')
    .setNameLocalization('hu', 'kitiltás')
    .setDescription('Végleges kitiltás; azonosítóval olyan is kitiltható, aki nincs a szerveren.')
    .addUserOption(userOption('A kitiltandó tag (vagy a Discord-azonosítója).'))
    .addStringOption(reasonOption(true, 'Miért? Választhatsz a szabályzatból, vagy írj sajátot.', true))
    .addIntegerOption((option) => option
      .setName('uzenetek')
      .setNameLocalization('hu', 'üzenetek')
      .setDescription('Törölje a korábbi üzeneteit? (alapból nem)')
      .addChoices(
        { name: 'Ne töröljön', value: 0 },
        { name: 'Az elmúlt 1 óra üzenetei', value: 3600 },
        { name: 'Az elmúlt 24 óra üzenetei', value: 86400 },
        { name: 'Az elmúlt 7 nap üzenetei', value: 604800 },
      )))
  .addSubcommand((sub) => sub
    .setName('kitiltas-felold')
    .setNameLocalization('hu', 'kitiltás-feloldás')
    .setDescription('Kitiltás feloldása.')
    .addStringOption((option) => option
      .setName('felhasznalo')
      .setNameLocalization('hu', 'felhasználó')
      .setDescription('Kezdd el gépelni a nevét vagy az azonosítóját, és válassz a kitiltottak közül.')
      .setRequired(true)
      .setAutocomplete(true))
    .addStringOption(reasonOption(false, 'Miért oldod fel?')))
  .addSubcommand((sub) => sub
    .setName('taginfo')
    .setNameLocalization('hu', 'taginfó')
    .setDescription('Adminisztrátori panel egy tagról: adatok, előzmények, gyorsgombok.')
    .addUserOption(userOption('A vizsgált tag (kilépett vagy kitiltott felhasználó is lehet).')))
  .addSubcommand((sub) => sub
    .setName('jegyzet')
    .setDescription('Belső adminisztrátori jegyzet egy tagról (a tag nem látja).')
    .addUserOption(userOption('Kiről szól a jegyzet?'))
    .addStringOption((option) => option
      .setName('szoveg')
      .setNameLocalization('hu', 'szöveg')
      .setDescription('A jegyzet szövege.')
      .setRequired(true)
      .setMaxLength(1000)))
  .addSubcommand((sub) => sub
    .setName('szabalyzat')
    .setNameLocalization('hu', 'szabályzat')
    .setDescription('A figyelmeztetési lépcsők és következményeik.'))
  .addSubcommand((sub) => sub
    .setName('torles')
    .setNameLocalization('hu', 'törlés')
    .setDescription('Üzenetek törlése, szűrési lehetőséggel (tag, botok, linkek, fájlok, szöveg).')
    .addIntegerOption((option) => option
      .setName('mennyiseg')
      .setNameLocalization('hu', 'mennyiség')
      .setDescription('Hány üzenetet töröljön? (1–500)')
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(500))
    .addUserOption((option) => option
      .setName('tag')
      .setDescription('Csak ennek a tagnak az üzeneteit.'))
    .addStringOption((option) => option
      .setName('szuro')
      .setNameLocalization('hu', 'szűrő')
      .setDescription('Milyen üzeneteket töröljön?')
      .addChoices(
        { name: 'Csak botok üzeneteit', value: 'botok' },
        { name: 'Csak tagok (nem botok) üzeneteit', value: 'emberek' },
        { name: 'Csak a linket tartalmazókat', value: 'linkek' },
        { name: 'Csak a képet vagy fájlt tartalmazókat', value: 'csatolmanyok' },
      ))
    .addStringOption((option) => option
      .setName('tartalmaz')
      .setDescription('Csak az ezt a szöveget tartalmazó üzeneteket.')
      .setMaxLength(100))
    .addChannelOption((option) => option
      .setName('csatorna')
      .setDescription('Melyik csatornában? (alapból ebben)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.PublicThread, ChannelType.PrivateThread)))
  .addSubcommand((sub) => sub
    .setName('felfuggesztes-felold')
    .setNameLocalization('hu', 'felfüggesztés-feloldás')
    .setDescription('A Felfüggesztett rang levétele és az alaprangok kiosztása.')
    .addUserOption(userOption('A felfüggesztett tag.')))
  .addSubcommand((sub) => sub
    .setName('kredit')
    .setDescription('Kreditegyenleg módosítása: hozzáadás, levonás vagy pontos beállítás.')
    .addUserOption(userOption('Akinek az egyenlegét módosítod.'))
    .addStringOption((option) => option
      .setName('muvelet')
      .setNameLocalization('hu', 'művelet')
      .setDescription('Mit csináljon?')
      .setRequired(true)
      .addChoices(
        { name: 'Hozzáadás', value: 'hozzaadas' },
        { name: 'Levonás', value: 'levonas' },
        { name: 'Beállítás pontos értékre', value: 'beallitas' },
      ))
    .addIntegerOption((option) => option
      .setName('osszeg')
      .setNameLocalization('hu', 'összeg')
      .setDescription('Az összeg kreditben.')
      .setRequired(true)
      .setMinValue(0)
      .setMaxValue(100_000_000))
    .addStringOption(reasonOption(false, 'Miért? (a naplóba kerül)')))
  // --- XP ---
  .addSubcommandGroup((group) => group
    .setName('xp')
    .setDescription('XP-korrekciók.')
    .addSubcommand((sub) => sub
      .setName('hozzaadas')
      .setNameLocalization('hu', 'hozzáadás')
      .setDescription('XP hozzáadása (a szintlépés kreditjutalma és a SZINT-rang is jár).')
      .addUserOption(userOption('Aki kapja.'))
      .addIntegerOption((option) => option.setName('mennyiseg').setNameLocalization('hu', 'mennyiség').setDescription('Mennyi XP?').setRequired(true).setMinValue(1).setMaxValue(10_000_000))
      .addStringOption((option) => option.setName('tipus').setNameLocalization('hu', 'típus').setDescription('Chat- vagy hang-XP?').setRequired(true)
        .addChoices({ name: 'Chat (szöveg)', value: 'text' }, { name: 'Hang', value: 'voice' }))
      .addStringOption(reasonOption(false, 'Miért? (a naplóba kerül)')))
    .addSubcommand((sub) => sub
      .setName('elvetel')
      .setNameLocalization('hu', 'elvétel')
      .setDescription('XP elvétele (legfeljebb a meglévőig); a SZINT-rang is igazodik.')
      .addUserOption(userOption('Akitől elveszed.'))
      .addIntegerOption((option) => option.setName('mennyiseg').setNameLocalization('hu', 'mennyiség').setDescription('Mennyi XP?').setRequired(true).setMinValue(1).setMaxValue(10_000_000))
      .addStringOption((option) => option.setName('tipus').setNameLocalization('hu', 'típus').setDescription('Chat- vagy hang-XP?').setRequired(true)
        .addChoices({ name: 'Chat (szöveg)', value: 'text' }, { name: 'Hang', value: 'voice' }))
      .addStringOption(reasonOption(false, 'Miért? (a naplóba kerül)')))
    .addSubcommand((sub) => sub
      .setName('nullazas')
      .setNameLocalization('hu', 'nullázás')
      .setDescription('XP nullázása (megerősítés után).')
      .addUserOption(userOption('Akinek nullázod.'))
      .addStringOption((option) => option.setName('tipus').setNameLocalization('hu', 'típus').setDescription('Mit nullázzon?').setRequired(true)
        .addChoices({ name: 'Chat-XP', value: 'text' }, { name: 'Hang-XP', value: 'voice' }, { name: 'Minden (teljes profil)', value: 'all' }))
      .addStringOption(reasonOption(false, 'Miért? (a naplóba kerül)'))))
  // --- Csatorna ---
  .addSubcommandGroup((group) => group
    .setName('csatorna')
    .setDescription('Csatornaeszközök.')
    .addSubcommand((sub) => sub
      .setName('lassitas')
      .setNameLocalization('hu', 'lassítás')
      .setDescription('Lassítás (slowmode) beállítása vagy kikapcsolása.')
      .addIntegerOption((option) => option.setName('ido').setNameLocalization('hu', 'idő').setDescription('Ennyi idő teljen el két üzenet között.').setRequired(true).addChoices(...SLOWMODE_CHOICES))
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Melyik csatornában? (alapból ebben)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildForum, ChannelType.GuildVoice, ChannelType.PublicThread, ChannelType.PrivateThread)))
    .addSubcommand((sub) => sub
      .setName('zarolas')
      .setNameLocalization('hu', 'zárolás')
      .setDescription('Csatorna zárolása: a tagok nem írhatnak, az adminisztrátorok igen. Feloldáskor minden jog visszaáll.')
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Melyik csatornát? (alapból ezt)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum))
      .addStringOption((option) => option.setName('indok').setDescription('A csatornában is megjelenik.').setMaxLength(300)))
    .addSubcommand((sub) => sub
      .setName('feloldas')
      .setNameLocalization('hu', 'feloldás')
      .setDescription('Zárolt csatorna feloldása, a korábbi jogok pontos visszaállításával.')
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Melyik csatornát? (alapból ezt)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum)))
    .addSubcommand((sub) => sub
      .setName('atvizsgalas')
      .setNameLocalization('hu', 'átvizsgálás')
      .setDescription('A teljes szerver átvizsgálása: csatornák, rangok, jogok, kihasználatlan részek (csak olvas).'))
    .addSubcommand((sub) => sub
      .setName('csapatkereso')
      .setNameLocalization('hu', 'csapatkereső')
      .setDescription('A gombos csapatkereső bekapcsolása, vagy visszaváltás a „létrehozás” szobákra.')
      .addStringOption((option) => option
        .setName('rendszer')
        .setDescription('Melyik rendszer működjön?')
        .setRequired(true)
        .addChoices({ name: 'Gombos (új)', value: 'gombos' }, { name: '„Létrehozás” szobás (régi)', value: 'regi' }))))
  // --- Ticket ---
  .addSubcommandGroup((group) => group
    .setName('ticket')
    .setDescription('Ticketrendszer.')
    .addSubcommand((sub) => sub
      .setName('panel')
      .setDescription('A ticketnyitó panel azonnali újraküldése.'))
    .addSubcommand((sub) => sub
      .setName('lezaras')
      .setNameLocalization('hu', 'lezárás')
      .setDescription('Ticket lezárása és a csatorna törlése (napló + átirat a #log-ba).')
      .addChannelOption((option) => option
        .setName('csatorna')
        .setDescription('Melyik ticketet? (alapból ezt)')
        .addChannelTypes(ChannelType.GuildText))
      .addStringOption((option) => option.setName('indok').setDescription('A lezárás indoka.').setMaxLength(500))))
  // --- Nyereményjáték ---
  .addSubcommandGroup((group) => group
    .setName('nyeremenyjatek')
    .setNameLocalization('hu', 'nyereményjáték')
    .setDescription('Nyereményjátékok.')
    .addSubcommand((sub) => sub
      .setName('befejezes')
      .setNameLocalization('hu', 'befejezés')
      .setDescription('Futó nyereményjáték azonnali lezárása és sorsolása.')
      .addStringOption(giveawayOption))
    .addSubcommand((sub) => sub
      .setName('ujrasorsolas')
      .setNameLocalization('hu', 'újrasorsolás')
      .setDescription('Új nyertes sorsolása egy lezárult nyereményjátékon (a korábbi nyertes kimarad).')
      .addStringOption(giveawayOption))
    .addSubcommand((sub) => sub
      .setName('jelentkezok')
      .setNameLocalization('hu', 'jelentkezők')
      .setDescription('A jelentkezők listája (a teljes lista TXT-ben).')
      .addStringOption(giveawayOption)))
  // --- Weboldal ---
  .addSubcommand((sub) => sub
    .setName('weboldal')
    .setDescription('A weboldal Discord-gombjainak kattintásai az elmúlt 7 és 30 napban, forrásonként.'))
  .addSubcommand((sub) => sub
    .setName('parancshasznalat')
    .setNameLocalization('hu', 'parancshasználat')
    .setDescription('Melyik parancsot hányszor és hány tag használta az elmúlt 30 napban (a sosem használtak is).'))
  .addSubcommand((sub) => sub
    .setName('ping')
    .setDescription('A bot válaszideje: élő kapcsolat, üzenet oda-vissza, adatbázis, üzemidő.'))
  .addSubcommand((sub) => sub
    .setName('rush-beallitas')
    .setNameLocalization('hu', 'rush-beállítás')
    .setDescription('A Roham (3v3) mód beállítása: rang, kategória, csatornák, csapatszobák, csapatkereső, rangválasztó.'))
  // --- 1v1 aréna ---
  .addSubcommandGroup((group) => group
    .setName('arena')
    .setNameLocalization('hu', 'aréna')
    .setDescription('1v1 aréna: versenyfelhívás, ELO-nullázás, feltűnő párok és az ELO-magyarázat.')
    .addSubcommand((sub) => sub
      .setName('verseny-felhivas')
      .setNameLocalization('hu', 'verseny-felhívás')
      .setDescription('A nyitás és a decemberi verseny bejelentése: előnézet, vagy kiküldés egy szobába.')
      .addChannelOption(textChannelOption('Ha megadod, ide küldi ki. Alapból csak te látod.'))
      .addBooleanOption((option) => option.setName('ping').setDescription('@everyone ping a bejelentés elején (csak csatornával).')))
    .addSubcommand((sub) => sub
      .setName('elo-nullazas')
      .setNameLocalization('hu', 'elo-nullázás')
      .setDescription('Mindenki ELO-jának nullázása (0 ELO, 0–0, Silver I), megerősítés után.'))
    .addSubcommand((sub) => sub
      .setName('jatekos-nullazas')
      .setNameLocalization('hu', 'játékos-nullázás')
      .setDescription('Egy játékos ELO-jának nullázása (pl. csalás miatt) és privát figyelmeztetése, megerősítés után.')
      .addStringOption((option) => option.setName('jatekos').setNameLocalization('hu', 'játékos')
        .setDescription('A játékos (keress a nevére, a Discord-nevére vagy a SteamID-jére).').setRequired(true).setAutocomplete(true))
      .addBooleanOption((option) => option.setName('figyelmeztetes').setNameLocalization('hu', 'figyelmeztetés')
        .setDescription('Privát figyelmeztetés neki, hogy ha folytatja, kitiltjuk (alapból igen).'))
      .addStringOption((option) => option.setName('indok')
        .setDescription('Az indok a figyelmeztetésben és a naplóban (alapból: csalás).').setMaxLength(300)))
    .addSubcommand((sub) => sub
      .setName('gyanus-parok')
      .setNameLocalization('hu', 'gyanús-párok')
      .setDescription('ELO-farmolásra utaló jelek a párbajokból (jelzés, nem bizonyíték; semmit nem módosít).')
      .addStringOption((option) => option.setName('jatekos').setNameLocalization('hu', 'játékos')
        .setDescription('Csak az ő ellenfelei (keress a nevére, a Discord-nevére vagy a SteamID-jére).').setAutocomplete(true)))
    .addSubcommand((sub) => sub
      .setName('elo-magyarazat')
      .setNameLocalization('hu', 'elo-magyarázat')
      .setDescription('Az ELO-rendszer magyarázata: előnézet, vagy kiküldés egy szobába.')
      .addChannelOption(textChannelOption('Ha megadod, ide küldi ki. Alapból csak te látod.'))
      .addBooleanOption((option) => option.setName('ping').setDescription('@everyone ping a kártya elején (csak csatornával).'))))
  // --- Előnézetek ---
  .addSubcommandGroup((group) => group
    .setName('teszt')
    .setDescription('Előnézetek (alapból csak te látod).')
    .addSubcommand((sub) => sub
      .setName('cs2-frissites')
      .setNameLocalization('hu', 'cs2-frissítés')
      .setDescription('CS2-frissítés előnézete, vagy egy kimaradt poszt kézi kiküldése.')
      .addIntegerOption((option) => option.setName('sorszam').setNameLocalization('hu', 'sorszám').setDescription('Hányadik legutóbbi Steam-poszt (1 = a legfrissebb).').setMinValue(1).setMaxValue(10))
      .addChannelOption(textChannelOption('Ha megadod, ide küldi ki (ping nélkül). Alapból csak te látod.'))
      .addBooleanOption((option) => option.setName('eles').setNameLocalization('hu', 'éles').setDescription('Kiküldés élesben a hírcsatornába (pinggel, közzététellel).')))
    .addSubcommand((sub) => sub
      .setName('heti-xp')
      .setDescription('A heti XP toplista előnézete a mostani állásból.')
      .addChannelOption(textChannelOption('Ha megadod, ide küldi ki. Alapból csak te látod.')))
    .addSubcommand((sub) => sub
      .setName('event-felhivas')
      .setNameLocalization('hu', 'event-felhívás')
      .setDescription('Az aktivitási event felhívása (a kés bannerével): előnézet, vagy kiküldés egy szobába.')
      .addChannelOption(textChannelOption('Ha megadod, ide küldi ki (élesben). Alapból csak te látod.')))
    .addSubcommand((sub) => sub
      .setName('event-utolso-hivas')
      .setNameLocalization('hu', 'event-utolsó-hívás')
      .setDescription('Felhívás azoknak, akiknek megvan a pontja, de még nincsenek bent a sorsolásban (képpel).')
      .addChannelOption(textChannelOption('Ha megadod, ide küldi ki (ping nélkül). Alapból csak te látod.'))));

async function execute(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: 'Ez a parancs csak a szerveren használható.', flags: MessageFlags.Ephemeral });
    return;
  }
  const key = commandKey(interaction);
  const handler = HANDLERS[key];
  const res = ui.createResponder(interaction);
  const denial = resolveMemberStaffLevel(interaction.member) === STAFF_LEVELS.NONE
    ? 'Ez a parancs csak adminisztrátorok számára érhető el.'
    : access.denialText(interaction.member, key);
  if (denial) {
    await res.show(ui.errorCard(denial, '⛔ Nincs jogosultságod'));
    return;
  }
  if (!handler) {
    await res.show(ui.errorCard('Ismeretlen admin alparancs.'));
    return;
  }

  try {
    await handler(interaction, res);
  } catch (error) {
    if (isIgnorable(error)) return;
    if (!error.userFacing) console.error(`/admin ${key} hiba: ${error.message}`);
    await res.show(ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error))).catch(() => {});
  }
}

async function autocomplete(interaction) {
  if (resolveMemberStaffLevel(interaction.member) === STAFF_LEVELS.NONE) {
    await interaction.respond([]).catch(() => {});
    return;
  }
  const key = commandKey(interaction);
  let choices = [];
  try {
    if (key === 'arena jatekos-nullazas' || key === 'arena gyanus-parok') choices = await arenaTools.autocomplete(interaction);
    else if (key?.startsWith('nyeremenyjatek ')) choices = await giveawayTools.autocomplete(interaction, key);
    else choices = await moderation.autocomplete(interaction, key);
  } catch (error) {
    if (!isIgnorable(error)) console.warn(`/admin ${key} autocomplete hiba: ${error.message}`);
  }
  await interaction.respond((choices ?? []).slice(0, 25)).catch((error) => {
    console.warn(`/admin ${key}: a választólista nem ment el: ${error.message}`);
  });
}

function isAdminComponent(customId) {
  return typeof customId === 'string' && customId.startsWith('admin:');
}

// A /admin üzenetein lévő gombok, menük és űrlapok (taginfó-panel, lapozás, megerősítés).
async function handleComponent(interaction) {
  if (!interaction.inGuild() || !interaction.guild) return;
  if (resolveMemberStaffLevel(interaction.member) === STAFF_LEVELS.NONE) {
    await interaction.reply({ ...ui.errorCard('Ez csak adminisztrátorok számára érhető el.', '⛔ Nincs jogosultságod'), flags: ui.V2_EPHEMERAL }).catch(() => {});
    return;
  }
  const kind = interaction.customId.split(':')[1];
  try {
    if (kind === 'ws' || kind === 'wsx') await warnBoard.handleComponent(interaction);
    else if (kind === 'cf') await progressTools.handleConfirmation(interaction);
    else if (kind === 'ar') await arenaTools.handleComponent(interaction);
    else await memberPanel.handleComponent(interaction);
  } catch (error) {
    if (isIgnorable(error)) return;
    if (!error.userFacing) console.error(`/admin gomb (${interaction.customId}) hiba: ${error.message}`);
    const payload = ui.errorCard(error.userFacing ? error.message : ui.describeFailure(error));
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ ...payload, flags: ui.V2_EPHEMERAL }).catch(() => {});
    } else {
      await interaction.reply({ ...payload, flags: ui.V2_EPHEMERAL }).catch(() => {});
    }
  }
}

module.exports = {
  data,
  execute,
  autocomplete,
  isAdminComponent,
  handleComponent,
  // Az /admin maga intézi a válaszok láthatóságát (mind csak az adminisztrátornak szól), ezért a közös
  // "hibaüzenet legyen privát" átirányítás itt nem kell.
  disablePrivateErrorTransport: true,
  timeoutMs: DEFAULT_TIMEOUT_MS,
  resolveTimeoutMs: (interaction) => LONG_TIMEOUTS[commandKey(interaction)] ?? DEFAULT_TIMEOUT_MS,
  resolveSlowWarnMs: (interaction) => LONG_TIMEOUTS[commandKey(interaction)] ?? null,
};
