// A kattintható menü (!menu, !guns, !ws) a játékban: megnyitás, kattintások, bezárás. Az oldalak tartalma: HudMenu.cs.
//
// Amíg a menü nyitva van, a játékos nem tud mozogni (a kattintásokat a panel kapja), ezért
//   - nem kap ellenfelet (HudMenuHold; a párosítás a menü bezárása után azonnal folytatódik), és a páratlan létszám botja is
//     nélküle számol (InstantArena.cs, FillBot);
//   - párbaj közben kérve a párbaj végén nyílik ki, pályaszavazás alatt a szavazás után;
//   - IdleSeconds kattintás nélkül bezárul.
// Akinél az új panel nem megy (HudFor), ott a !guns és a !ws a régi WASD-menü, a !menu pedig egy WASD-menü ugyanezekkel.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using CS2HUN.Hud;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed class HudMenuState
    {
        public HudPage Page;
        // Melyik fegyver, kés vagy kesztyű listája; az ügynököknél az oldal (2 = T, 3 = CT).
        public int Defindex;
        public int PageIndex;
        // Egy művelet eredménye az oldal alcíme helyén (pl. „Kihívtad: Matyi”), a következő kattintásig.
        public string? Notice;
        public bool Refused;
        public long OpenedAt;
        public long ClickedAt;
        public IReadOnlyDictionary<string, HudAction> Clicks = new Dictionary<string, HudAction>();
    }

    private const int HudMenuIdleSeconds = 90;
    // Ennyi nyitva töltött idő után számít távollévőnek (hogy egy gyors kattintás miatt ne lépjen be és ki a bot).
    private const long HudMenuAwayMs = 3_000;
    // A menüben most kiválasztott skinek (a fegyver azonosítója → festék): a lista rögtön mutassa, ne a mentés után.
    private readonly Dictionary<(ulong Player, int Defindex), int> _hudSkins = new();
    // Ugyanígy a kése („weapon_knife_karambit”), a kesztyűje („5030:10048”) és a két ügynöke; üres: a gyári.
    private readonly Dictionary<(ulong Player, string What), string> _hudLooks = new();

    private void LoadHudMenu()
    {
        foreach (var name in new[] { "css_menu", "css_menü" })
        {
            AddCommand(name, "Menü: fegyverek, skinek, párbaj, statisztika, segítség", (player, _) => ArenaSafely(() => OnMenuCommand(player)));
        }
    }

    private void OnMenuCommand(CCSPlayerController? player)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        if (!HudFor(player))
        {
            OpenPlainMenu(player);
            return;
        }
        // Nyitott menünél a parancs bezárja.
        if (KnownSeat(player)?.Menu != null) CloseHudMenu(player);
        else OpenHudMenu(player, HudPage.Guns);
    }

    // A !guns és a !ws innen nyílik, ha a játékosnál megy az új panel (különben hamis: a hívó a régi menüt nyitja).
    private bool TryOpenHudMenu(CCSPlayerController player, HudPage page, int defindex = 0)
    {
        if (!HudFor(player)) return false;
        OpenHudMenu(player, page, defindex);
        return true;
    }

    // !ws: a kézben lévő fegyver skinjei; ha annak nincs (vagy nincs fegyver a kezében), a fegyverek listája.
    private void OpenHudSkins(CCSPlayerController player)
    {
        var weapon = player.PawnIsAlive ? player.PlayerPawn.Value?.WeaponServices?.ActiveWeapon.Value : null;
        int defindex = weapon is { IsValid: true } ? weapon.AttributeManager.Item.ItemDefinitionIndex : 0;
        if (SkinCatalog.ForWeapon(LoadSkinCatalog(), defindex).Count > 0) OpenHudMenu(player, HudPage.SkinList, defindex);
        // A gyári késnek nincs skinje: előbb kést választ.
        else if (defindex is 42 or 59 && HasLooks(HudPage.Knives)) OpenHudMenu(player, HudPage.Knives);
        else OpenHudMenu(player, HudPage.Skins);
    }

    // Kihívás érkezett: egy kis panel, vagy ha épp a menüt nézi, ott egy sor (a chat-sor mellett).
    private void ShowHudInvite(CCSPlayerController? target, CCSPlayerController from)
    {
        if (target is not { IsValid: true, IsBot: false } || !HudFor(target)) return;
        if (KnownSeat(target)?.Menu != null) Reply(target, "cs2hun.hud_invite_menu", NameOf(from));
        else ShowHud(target, HudIds.Note, HudViews.Note("i-duel", HudLine("cs2hun.hud_invite", NameOf(from)), HudLine("cs2hun.hud_invite_sub")), NoteSeconds);
    }

    private void OpenHudMenu(CCSPlayerController player, HudPage page, int defindex = 0)
    {
        var seat = SeatOf(player);
        var vote = _mapVoteSince > 0 || _mapEnding;
        // Előbb eldönti, játszik-e vagy néz (HudEntryPanel.cs): a menü utána nyílik.
        if (!vote && _entry.Of(ArenaId(player)) == EntryChoice.Deciding)
        {
            seat.MenuLater = (page, defindex);
            return;
        }
        if (vote || (_duelOf.TryGetValue(ArenaId(player), out var duel) && !duel.Over))
        {
            seat.MenuLater = (page, defindex);
            ShowHud(player, HudIds.Note, HudViews.Note("i-menu", HudLine(vote ? "cs2hun.hud_menu_vote" : "cs2hun.hud_menu_later"), HudLine("cs2hun.hud_menu_later_sub")), 3f);
            return;
        }
        seat.MenuLater = null;
        HideHud(player, HudIds.Note, HudIds.Hello);
        var now = NowMs;
        seat.Menu ??= new HudMenuState { OpenedAt = now };
        seat.Menu.ClickedAt = now;
        GoToPage(seat.Menu, page, defindex);
        RenderHudMenu(player, seat);
        CaptureHud(player, true);
    }

    // Mindjárt indul a párbaja (elfogadott kihívás): a menü bezárul, a párosításhoz nem nyúl.
    private void CloseHudMenuForDuel(ulong id)
    {
        if (_hudSeats.Values.FirstOrDefault(s => s.Owner == id && s.Menu != null) is { } seat && ArenaPlayer(id) is { IsValid: true } player) DropHudMenu(player, seat);
    }

    private void DropHudMenu(CCSPlayerController player, HudSeat seat)
    {
        seat.Menu = null;
        SendHud(player, seat.State.Hide(HudIds.Menu));
        CaptureHud(player, false);
    }

    private void CloseHudMenu(CCSPlayerController player)
    {
        if (KnownSeat(player) is not { } seat) return;
        seat.MenuLater = null;
        if (seat.Menu == null) return;
        DropHudMenu(player, seat);
        // Vissza a párosításba: a várakozása most kezdődik (a menüben töltött idő nem a párosítóé).
        var id = ArenaId(player);
        if (_matchmaker.Contains(id))
        {
            _matchmaker.Remove(id);
            JoinArena(player);
        }
        else SchedulePairing();
    }

    private void HudMenuTick(CCSPlayerController player, HudSeat seat, long now)
    {
        if (seat.Menu is { } menu)
        {
            if (_mapVoteSince > 0 || _mapEnding || now - menu.ClickedAt > HudMenuIdleSeconds * 1000L || !HudFor(player)) CloseHudMenu(player);
            return;
        }
        if (seat.MenuLater is not { } later || _mapVoteSince > 0 || _mapEnding) return;
        // Közben kikapcsolt az új panel: a menü már nem nyílik ki, és a párosítás se várjon rá (HudMenuHold).
        if (!HudFor(player))
        {
            seat.MenuLater = null;
            SchedulePairing();
            return;
        }
        if (_entry.Of(seat.Owner) == EntryChoice.Deciding) return;
        if (_duelOf.TryGetValue(seat.Owner, out var duel) && !duel.Over) return;
        OpenHudMenu(player, later.Page, later.Defindex);
    }

    // Akik most a menüt nézik (vagy a párbajuk végén rögtön kinyílik nekik): nem kapnak ellenfelet.
    private HashSet<ulong> HudMenuHold() =>
        _hudSeats.Values.Where(s => s.Menu != null || s.MenuLater != null).Select(s => s.Owner).Concat(ReportHold()).ToHashSet();

    // Hány csapatban lévő ember van már egy ideje a menüben: a páratlan létszám botjához (FillBot).
    private int HudMenuAway(long now)
    {
        var away = _hudSeats.Values.Where(s => s.Menu is { } menu && now - menu.OpenedAt >= HudMenuAwayMs).Select(s => s.Owner).ToHashSet();
        return away.Count == 0 ? 0 : ArenaPlayers().Count(p => !p.IsBot && away.Contains(ArenaId(p)));
    }

    // --- Oldalak ------------------------------------------------------------------------------------------------------
    private static void GoToPage(HudMenuState menu, HudPage page, int defindex = 0)
    {
        menu.Page = page;
        menu.Defindex = defindex;
        menu.PageIndex = HudMenu.AtChosen;
        menu.Notice = null;
        menu.Refused = false;
    }

    private void RenderHudMenu(CCSPlayerController player, HudSeat seat)
    {
        if (seat.Menu is not { } menu) return;
        var screen = HudScreenOf(player, menu);
        if (menu.Notice != null) screen = screen with { Sub = menu.Notice, Ask = true };
        var view = HudMenu.Render(HudLine, screen, menu.PageIndex);
        menu.Clicks = view.Clicks;
        menu.PageIndex = view.PageIndex;
        SendHud(player, seat.State.Show(HudIds.Menu, view.Part));
    }

    private HudScreen HudScreenOf(CCSPlayerController player, HudMenuState menu)
    {
        var id = ArenaId(player);
        var paused = !InTeam(player);
        switch (menu.Page)
        {
            case HudPage.Skins:
                return HudMenu.Skins(HudLine, HudSkinWeapons(), paused);
            case HudPage.SkinList:
                var skins = SkinCatalog.ForWeapon(LoadSkinCatalog(), menu.Defindex);
                return HudMenu.SkinList(HudLine, menu.Defindex, skins,
                    _hudSkins.TryGetValue((id, menu.Defindex), out var paint) ? paint : WeaponPaintsBridge.SkinOf(player.Slot, menu.Defindex), paused,
                    knife: SkinCatalog.Knives(skins).Count > 0);
            case HudPage.Knives:
                return HudMenu.Knives(HudLine, SkinCatalog.Knives(LoadSkinCatalog()), LookOf(player, "kés", () => WeaponPaintsBridge.KnifeOf(player.Slot)), paused);
            case HudPage.Gloves:
                return HudMenu.Gloves(HudLine, SkinCatalog.Items(LoadGloveCatalog()), GloveNow(player)?.Defindex, paused);
            case HudPage.GloveList:
                var glove = GloveNow(player);
                return HudMenu.GloveList(HudLine, SkinCatalog.ForWeapon(LoadGloveCatalog(), menu.Defindex), glove?.Defindex == menu.Defindex ? glove?.Paint : null, paused);
            case HudPage.Agents:
                if (menu.Defindex == 0) menu.Defindex = player.Team == CsTeam.CounterTerrorist ? 3 : 2;
                return HudMenu.Agents(HudLine, menu.Defindex, SkinCatalog.AgentsOf(LoadAgentCatalog(), menu.Defindex),
                    LookOf(player, $"ügynök {menu.Defindex}", () => WeaponPaintsBridge.AgentOf(player.Slot, (CsTeam)menu.Defindex)), paused);
            case HudPage.Duel:
                var rivals = HumanPlayers().Where(p => ArenaId(p) != id)
                    .Select(p => new HudRival(ArenaId(p), p.PlayerName, _stats.TryGetValue(ArenaId(p), out var s) ? s.Elo : null, InTeam(p), HudTierOf(ArenaId(p)))).ToList();
                var inviter = _duelInvites.InviterOf(id, NowMs) is ulong from ? ArenaPlayer(from)?.PlayerName : null;
                return HudMenu.Duel(HudLine, rivals, _duelInvites.PartnerOf(id), inviter, paused);
            case HudPage.Me:
                return HudMenu.Me(HudLine, HudMeOf(id) ?? new HudMe(null, null, null), Config.SkillGroupElo, paused);
            case HudPage.Help:
                return HudMenu.Help(HudLine, paused);
            case HudPage.ReportReason when DraftOf(player.SteamID) is { Target: { } target }:
                return HudMenu.ReportReason(HudLine, target.Name, paused);
            case HudPage.Report:
            case HudPage.ReportReason:
                return HudMenu.Report(HudLine, DraftOf(player.SteamID)?.Choices ?? NewReportDraft(player).Choices, LastOpponentOf(id), paused, HudTierOf);
            default:
                return HudMenu.Guns(HudLine, ArenaWeapons.Categories(ArenaRounds), HudCategoryName, ItemName,
                    key => HudIds.WeaponIcon(ArenaRounds.FirstOrDefault(r => ArenaWeapons.PrefKey(r) == key) is { } round ? ArenaWeapons.PrefWeapon(round) : key),
                    key => _weaponPrefs.Enabled(id, key), paused, menu.Refused);
        }
    }

    // Kilépett, vagy a weboldalon választott mást: onnantól megint az számít, amit a WeaponPaints betöltött.
    private void ForgetMenuLooks(ulong id)
    {
        foreach (var key in _hudSkins.Keys.Where(k => k.Player == id).ToList()) _hudSkins.Remove(key);
        foreach (var key in _hudLooks.Keys.Where(k => k.Player == id).ToList()) _hudLooks.Remove(key);
    }

    // A menüben most választott, különben ami a WeaponPaints szerint rajta van; null: a gyári.
    private string? LookOf(CCSPlayerController player, string what, Func<string?> worn) =>
        _hudLooks.TryGetValue((ArenaId(player), what), out var chosen) ? (chosen.Length > 0 ? chosen : null) : worn();

    private (int Defindex, int Paint)? GloveNow(CCSPlayerController player)
    {
        var glove = LookOf(player, "kesztyű", () => (WeaponPaintsBridge.WantedGlove(player.Slot, CsTeam.Terrorist)
            ?? WeaponPaintsBridge.WantedGlove(player.Slot, CsTeam.CounterTerrorist)) is { } worn ? $"{worn.Def}:{worn.Paint}" : null)?.Split(':');
        return glove is [var def, var paint] ? (int.Parse(def), int.Parse(paint)) : null;
    }

    private HudMe? HudMeOf(ulong id) => _stats.TryGetValue(id, out var stats) ? new HudMe(stats.Elo, HudTierOf(id), stats.Rank) : null;

    // A rangja (0–17); null: még nincs ELO-ja, vagy nem tudjuk.
    private int? HudTierOf(ulong id) =>
        !_stats.TryGetValue(id, out var stats) || stats.Elo is not int elo ? null : stats.Tier is int tier and >= 0 and <= 17 ? tier : SkillGroupOf(elo) - 1;

    private string HudCategoryName(string id)
    {
        var text = Localizer[$"cs2hun.hud_cat_{id}"];
        return text.ResourceNotFound ? CategoryName(id) : text.Value;
    }

    // Az aréna fegyverei, amelyekhez van skin (a WeaponPaints listájából), a körök sorrendjében.
    private List<(int Defindex, string Icon, string Name)> HudSkinWeapons()
    {
        var defindex = LoadSkinCatalog().GroupBy(s => s.WeaponName).ToDictionary(g => g.Key, g => g.First().Defindex);
        return ArenaRounds.SelectMany(r => new[] { r.T, r.Ct, r.TSecondary, r.CtSecondary }).Where(w => !string.IsNullOrWhiteSpace(w)).Distinct()
            .Where(defindex.ContainsKey).Take(HudIds.TilesPerGroup * (HudIds.Groups - 1))
            .Select(w => (defindex[w], HudIds.WeaponIcon(w), ArenaWeapons.MenuName(w))).ToList();
    }

    // --- Kattintás ----------------------------------------------------------------------------------------------------
    private void HudClicked(int slot, ulong id, nint layout, string button)
    {
        if (_hud is not { IsValid: true } hud || hud.Handle != layout) return;
        if (Utilities.GetPlayerFromSlot(slot) is not { IsValid: true, IsBot: false } player || ArenaId(player) != id) return;
        _hudProven.Add(id);
        var seat = SeatOf(player);
        if (seat.Entry is { } entry)
        {
            EntryClicked(player, entry, button);
            return;
        }
        // Csak ami épp kint van: a késve megérkező kattintásnak nincs jelentése.
        if (seat.Menu is not { } menu || !menu.Clicks.TryGetValue(button, out var action)) return;
        menu.ClickedAt = NowMs;
        menu.Notice = null;
        menu.Refused = false;
        switch (action)
        {
            case HudAction.Close:
                CloseHudMenu(player);
                return;
            case HudAction.Switch:
                CloseHudMenu(player);
                if (!InTeam(player)) ChoosePlay(player, "a menüben");
                else if (!WatchAfterThisDuel(player)) ChooseWatch(player, "a menüben");
                return;
            case HudAction.Open { Page: HudPage.Knives or HudPage.Gloves or HudPage.Agents } looks when !HasLooks(looks.Page):
                // A tárgylista most nem olvasható: a WeaponPaints saját menüje a képernyő közepére rajzol, előbb ez bezárul.
                CloseHudMenu(player);
                Server.NextFrame(() => ArenaSafely(() =>
                {
                    if (player.IsValid) OpenOldLooks(player, looks.Page);
                }));
                return;
            case HudAction.Open { Page: HudPage.Report }:
                if (!MayReport(player, NowMs)) return;
                // Máshonnan nyitva új jelentés; az okoktól visszalépve ugyanaz.
                if (menu.Page != HudPage.ReportReason) NewReportDraft(player);
                GoToPage(menu, HudPage.Report);
                break;
            case HudAction.Open open:
                GoToPage(menu, open.Page);
                break;
            case HudAction.Reported reported:
                if (ChooseReported(player.SteamID, reported.Player)) GoToPage(menu, HudPage.ReportReason);
                break;
            case HudAction.Reason reason:
                // Előbb bezárul: a leíráshoz a chat kell, és a visszajelzés is oda jön.
                CloseHudMenu(player);
                PickReason(player, reason.Id);
                return;
            case HudAction.WeaponSkins weapon:
                GoToPage(menu, HudPage.SkinList, weapon.Defindex);
                break;
            case HudAction.Turn turn:
                menu.PageIndex = Math.Max(0, menu.PageIndex + turn.By);
                break;
            case HudAction.Toggle toggle:
                menu.Refused = !SetGuns(player.SteamID, new[] { toggle.Key }, on: !_weaponPrefs.Enabled(player.SteamID, toggle.Key));
                UsedFeature(player, "guns");
                break;
            case HudAction.AllRounds:
                if (_weaponPrefs.Reset(player.SteamID)) ScheduleWeaponPrefsSave();
                UsedFeature(player, "guns");
                break;
            case HudAction.PickSkin skin:
                if (ChooseSkin(player, skin.Defindex, skin.Paint, skin.Label, quiet: true)) _hudSkins[(id, skin.Defindex)] = skin.Paint;
                break;
            case HudAction.PickKnife knife:
                if (!ChooseKnife(player, knife.Weapon)) break;
                _hudLooks[(id, "kés")] = knife.Defindex == 0 ? "" : knife.Weapon;
                if (knife.Defindex != 0) GoToPage(menu, HudPage.SkinList, knife.Defindex);
                break;
            case HudAction.GloveSkins gloves:
                GoToPage(menu, HudPage.GloveList, gloves.Defindex);
                break;
            case HudAction.PickGlove glove:
                if (ChooseGlove(player, glove.Defindex, glove.Paint)) _hudLooks[(id, "kesztyű")] = glove.Defindex == 0 ? "" : $"{glove.Defindex}:{glove.Paint}";
                break;
            case HudAction.AgentSide side:
                GoToPage(menu, HudPage.Agents, side.Team);
                break;
            case HudAction.PickAgent agent:
                if (ChooseAgent(player, agent.Team, agent.Model)) _hudLooks[(id, $"ügynök {agent.Team}")] = agent.Model ?? "";
                break;
            case HudAction.Challenge challenge:
                if (ArenaPlayer(challenge.Player) is { IsValid: true, IsBot: false } target && MayChallenge(player)) Challenge(player, target, NowMs);
                break;
            case HudAction.Answer answer:
                OnDuelChallenge(player, answer.Accept ? "igen" : "nem");
                break;
        }
        // A művelet közben a menü bezárulhatott (pl. elfogadott kihívás).
        if (seat.Menu == menu) RenderHudMenu(player, seat);
    }

    // Válasz a játékosnak: nyitott menünél az oldal alcímében (a menü takarja a chatet), különben chat-sor.
    private void Reply(CCSPlayerController? player, string key, params object[] args)
    {
        if (player is not { IsValid: true }) return;
        if (KnownSeat(player) is { Menu: { } menu } seat)
        {
            menu.Notice = HudLine(key, args);
            RenderHudMenu(player, seat);
            return;
        }
        player.PrintToChat(Msg(key, args));
    }

    // --- Tartalék: a !menu új panel nélkül ----------------------------------------------------------------------------
    private void OpenPlainMenu(CCSPlayerController player)
    {
        StopCenter(player);
        var menu = NewSkinMenu("CS2 HUN");
        foreach (var (label, command) in new[]
        {
            ("cs2hun.hud_nav_guns", "css_guns"), ("cs2hun.hud_nav_skins", "css_ws"), ("cs2hun.hud_skins_knife", "css_knife"),
            ("cs2hun.hud_skins_gloves", "css_gloves"), ("cs2hun.hud_nav_me", "css_elo"), ("cs2hun.hud_nav_help", "css_help"),
            InTeam(player) ? ("cs2hun.hud_nav_watch", "css_spec") : ("cs2hun.hud_nav_play", "css_play"),
        })
        {
            menu.AddMenuOption(HudLine(label), (p, _) => Server.NextFrame(() => ArenaSafely(() =>
            {
                if (p.IsValid) p.ExecuteClientCommandFromServer(command);
            })));
        }
        CloseAfterSelect(menu);
        menu.Open(player);
    }
}
