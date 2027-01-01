// A csapatkereső próbakörnyezete: hamis Discord-szerver + a valódi LfgManager + a valódi SQL egy ideiglenes SQLite-on.
// Futtatás a tároló gyökeréből: `node scripts/lfg-test/run-all.js` (vagy egy-egy fájl: main.js, stress.js, soak.js, router.js).
//
// FIGYELEM: a teszt a `data/levels.sqlite` fájlt használja ideiglenes adatbázisnak, és a végén törli. Ha ez a fájl már létezik
// (helyi fejlesztői adatbázis), a teszt nem indul el, hogy ne írja felül. Futtasd tiszta munkamásolatban:
//   git worktree add ../lfg-teszt origin/audit   (+ egy `node_modules` hivatkozás a főmappáéra)
const fs = require('fs');
const path = require('path');

const SRC_ROOT = process.env.LFG_SRC || path.resolve(__dirname, '..', '..');
process.env.DATABASE_PROVIDER = 'sqlite';
const DB_FILE = path.join(SRC_ROOT, 'data', 'levels.sqlite');
if (fs.existsSync(DB_FILE)) {
  process.stderr.write(`A(z) ${DB_FILE} már létezik, a teszt felülírná. Futtasd tiszta munkamásolatban (lásd a fájl elejét).\n`);
  process.exit(3);
}

const { PermissionsBitField } = require('discord.js');
const { World, defaultModalValues } = require('./fakes.js');

// A valódi MODES csatorna-azonosítók, hogy a manager megtalálja a csatornákat.
const MODE_CHANNEL_IDS = {
  premier: '1112063360679293018',
  versengo: '1268164921795809352',
  szarnyseged: '1268165013596672023',
  faceit: '1268262074597773372',
};

const MODE_KEY_BY_LABEL = { Premier: 'premier', Versengő: 'versengo', Szárnysegéd: 'szarnyseged', Faceit: 'faceit', Rush: 'rush' };

function src(relative) { return path.join(SRC_ROOT, 'src', relative); }

// Realisztikus Onboarding-adatok (a rangok és a hozzájuk tartozó szerepkörök).
function buildOnboarding(world) {
  const roleFor = (name) => world.addRole(name).id;
  const emoji = (name) => {
    const id = String(Math.floor(Math.random() * 1e15) + 1e17);
    world.guild.emojis.cache.set(id, { id, name, animated: false });
    return { id, name, animated: false };
  };
  const option = (title, roleName, emojiName) => ({
    id: String(Math.floor(Math.random() * 1e15) + 2e17),
    title,
    role_ids: [roleFor(roleName)],
    emoji: emojiName ? emoji(emojiName) : null,
  });
  const modeRoles = {
    premier: roleFor('Premier'),
    versengo: roleFor('Versengő'),
    szarnyseged: roleFor('Szárnysegéd'),
    faceit: roleFor('Faceit'),
  };
  return {
    prompts: [
      {
        id: '1113155020473499680', title: 'Milyen játékmódokat játszol?',
        options: [
          { id: 'm1', title: 'Premier', role_ids: [modeRoles.premier] },
          { id: 'm2', title: 'Versengő', role_ids: [modeRoles.versengo] },
          { id: 'm3', title: 'Szárnysegéd', role_ids: [modeRoles.szarnyseged] },
          { id: 'm4', title: 'Faceit', role_ids: [modeRoles.faceit] },
        ],
      },
      {
        id: '1160574685218607168', title: 'Premier értékelés',
        options: [
          option('1,000-4,999', 'Premier 1k', 'p1'), option('5,000-9,999', 'Premier 5k', 'p2'), option('10,000-14,999', 'Premier 10k', 'p3'),
          option('15,000-19,999', 'Premier 15k', 'p4'), option('20,000-24,999', 'Premier 20k', 'p5'), option('25,000-29,999', 'Premier 25k', 'p6'),
          option('30,000-35,000', 'Premier 30k', 'p7'),
        ],
      },
      {
        id: '1116691539171758192', title: 'Versengő rang',
        options: [
          option('Silver', 'Versengő Silver', 'silver'), option('Gold Nova', 'Versengő Gold Nova', 'gn'), option('Master Guardian', 'Versengő MG', 'mg'),
          option('Legendary Eagle', 'Versengő LE', 'le'), option('Supreme', 'Versengő Supreme', 'smfc'), option('Global Elite', 'Versengő GE', 'ge'),
        ],
      },
      {
        id: '1116691539419201670', title: 'Szárnysegéd rang',
        options: [
          option('Silver', 'Szárnysegéd Silver', 'wsilver'), option('Gold Nova', 'Szárnysegéd Gold Nova', 'wgn'), option('Master Guardian', 'Szárnysegéd MG', 'wmg'),
          option('Legendary Eagle', 'Szárnysegéd LE', 'wle'), option('Supreme', 'Szárnysegéd Supreme', 'wsmfc'), option('Global Elite', 'Szárnysegéd GE', 'wge'),
        ],
      },
      {
        id: '1268259939063955629', title: 'Faceit szint',
        options: Array.from({ length: 10 }, (_, i) => option(`${i + 1}. szint`, `Faceit ${i + 1}`, `fl${i + 1}`)),
      },
    ],
  };
}

async function boot({ withPanel = false, verifyFaceit = null, rankDirectory = null } = {}) {
  const world = new World();
  world.installClock();
  world.captureConsole();
  world.setupBot();
  world.installTempVoice();

  const channels = {};
  for (const [mode, id] of Object.entries(MODE_CHANNEL_IDS)) {
    channels[mode] = world.addTextChannel({ id, name: `${mode}-kereso`, parentId: '5000000000000000001' });
  }
  const configRoom = world.addTextChannel({ name: 'bot-config' });
  const alertRoom = world.addTextChannel({ name: 'admin-riasztas' });

  const onboarding = buildOnboarding(world);
  const { buildDirectoryFromOnboarding } = require(src('services/lfgRanks.js'));
  const directory = rankDirectory ?? buildDirectoryFromOnboarding(world.guild, onboarding);
  const rankProvider = { get: async () => directory, invalidate() {} };

  const LfgManager = require(src('services/lfgManager.js'));
  const manager = new LfgManager(world.client, {
    guildId: world.guild.id,
    rankDirectory: rankProvider,
    verifyFaceit: verifyFaceit ?? (async () => null),
    getAlertChannelId: () => alertRoom.id,
    sweepIntervalMs: 60 * 1000,
    roomDebounceMs: 20,
    roomEmptiedDelayMs: 20,
    cardRemoveDelayMs: 0,
  });
  world.client.lfgManager = manager;
  // „Szólj, ha keresnek”: a próbák napszaktól függetlenek (az éjszakai csendet külön próba nézi), az üzenetek várakozás nélkül.
  manager.alerts.isQuiet = () => false;
  manager.alertGapMs = 0;
  // A rang-ping nyilvántartás is a próba órája szerint számoljon (world.advance), ne a valódi idő szerint.
  manager.pingLedger.now = () => Date.now();
  manager.registerListeners();
  await manager.pingLedger.ensureLoaded();

  const commandModule = require(src('commands/csapattars.js'));

  return { world, manager, channels, configRoom, alertRoom, directory, commandModule, rolesByName: (name) => [...world.guild.roles.cache.values()].find((r) => r.name === name) };
}

// A felhasználó nézete: a legutóbb látott privát üzenet(ek), és a rajta lévő gombok kattintása.
class Session {
  constructor(env, member) {
    this.env = env;
    this.world = env.world;
    this.member = member;
    this.user = member.user;
    this.view = null; // az utolsó privát üzenet
    this.lastModal = null;
    this.lastInteraction = null;
    this.channel = env.channels.premier;
  }

  async dispatch(interaction) {
    this.lastInteraction = interaction;
    const manager = this.env.manager;
    // Pontosan úgy, mint az index.js-ben.
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && manager.isLfgInteraction(interaction)) {
      await manager.handleInteraction(interaction).catch((error) => {
        this.world.console.push(`ERROR Csapatkereső hiba: ${error.message}`);
        this.lastError = error;
        if (!interaction.replied && !interaction.deferred) {
          interaction.reply({ content: 'Hiba történt. Próbáld meg újra kicsit később.', flags: 64 }).catch(() => {});
        }
      });
    }
    this.captureView(interaction);
    return interaction;
  }

  captureView(interaction) {
    if (interaction.modalShown) {
      this.lastModal = interaction.modalShown;
      return;
    }
    const followUps = interaction.followUps ?? [];
    if (followUps.length) {
      this.view = followUps[followUps.length - 1];
      return;
    }
    if (interaction.deferredKind === 'update' && interaction.message) {
      this.view = interaction.message;
      return;
    }
    if (interaction.replyMessage) this.view = interaction.replyMessage;
  }

  async command(options = {}, channel = null) {
    const interaction = this.world.fakeCommand(this.user, channel ?? this.channel, options);
    this.lastError = null;
    try {
      await this.env.commandModule.execute(interaction);
    } catch (error) {
      this.world.console.push(`ERROR csapattars parancs: ${error.message}`);
      this.lastError = error;
    }
    this.captureView(interaction);
    return interaction;
  }

  // `/csapattárs mód:<mód>`: a mód kötelező, az űrlap rögtön megnyílik (vagy privát üzenet jön, ha a korlátok miatt nem indulhat).
  async start(modeLabel, channel = null) {
    const key = MODE_KEY_BY_LABEL[modeLabel] ?? modeLabel;
    return this.command({ mod: key }, channel);
  }

  findControl(message, matcher) {
    const controls = message.controls();
    const control = typeof matcher === 'string'
      ? controls.find((c) => c.label === matcher || c.customId === matcher || c.label?.includes(matcher))
      : controls.find(matcher);
    if (!control) {
      throw new Error(`Nincs ilyen gomb/menü: ${matcher}. Van: ${controls.map((c) => `[${c.kind}:${c.label || c.customId}]`).join(' ')}`);
    }
    return control;
  }

  async click(matcher, message = this.view) {
    const control = this.findControl(message, matcher);
    if (control.disabled) throw new Error(`A gomb le van tiltva: ${control.label}`);
    if (control.kind === 'button' && control.url) throw new Error(`Link gomb: ${control.label}`);
    this.lastError = null;
    const interaction = this.world.fakeComponent(this.user, message, control);
    return this.dispatch(interaction);
  }

  async select(matcher, values, message = this.view) {
    const control = this.findControl(message, matcher);
    this.lastError = null;
    const interaction = this.world.fakeComponent(this.user, message, control, values);
    return this.dispatch(interaction);
  }

  async submitModal(overrides = {}, modal = this.lastModal) {
    if (!modal) throw new Error('Nincs megnyitott űrlap');
    const values = defaultModalValues(modal, overrides);
    // A Discord kliens nem engedi elküldeni a kötelező, üres menüt.
    for (const label of modal.components ?? []) {
      const inner = label.component;
      if (inner?.type === 3 && inner.required !== false && (values[inner.custom_id] ?? []).length === 0 && (inner.min_values ?? 1) > 0) {
        throw new Error(`Az űrlap kötelező mezője üres: ${label.label}`);
      }
    }
    this.lastError = null;
    const interaction = this.world.fakeModalSubmit(this.user, modal, values, this.view?.ephemeral ? this.view : null);
    this.lastModal = null;
    return this.dispatch(interaction);
  }
}

function cleanup(world) {
  try { world?.restoreClock(); } catch { /* ignore */ }
  try { world?.releaseConsole(); } catch { /* ignore */ }
  try {
    if (fs.existsSync(DB_FILE)) fs.rmSync(DB_FILE, { force: true });
  } catch { /* ignore */ }
}

module.exports = { MODE_CHANNEL_IDS, PermissionsBitField, SRC_ROOT, Session, boot, cleanup, src };
