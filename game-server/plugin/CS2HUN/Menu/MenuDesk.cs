// Az új menü a játékban: megnyitás (az I billentyű: MenuKey.cs, vagy a !menu), kattintások, bezárás. Hogy egy oldalon mi van:
// MenuPages.cs, AdminPages.cs; az adminműveletek végrehajtása: AdminDesk.cs.
//
// Amíg a menü nyitva van, a játékos nem tud mozogni (a kattintásokat a panel kapja), ezért
//   - nem kap ellenfelet (HudMenuHold; a párosítás a menü bezárása után azonnal folytatódik), és a páratlan létszám botja is
//     nélküle számol (InstantArena.cs, FillBot);
//   - párbaj közben kérve a párbaj végén nyílik ki, pályaszavazás alatt a szavazás után; aki közben meggondolja, ugyanazzal
//     a gombbal visszavonja;
//   - IdleSeconds kattintás nélkül bezárul.
// Ahol az új menü nem mehet (HudFor, vagy a szerver Workshop-csomagja még a régi), ott a !menu egy egyszerű WASD-menü.
using CounterStrikeSharp.API;
using CounterStrikeSharp.API.Core;
using CounterStrikeSharp.API.Modules.Commands;
using CounterStrikeSharp.API.Modules.Utils;
using CS2HUN.Arena;
using CS2HUN.Hud;
using CS2HUN.Menu;
using System.Text.Json;

namespace CS2HUN;

public sealed partial class CS2HUNPlugin
{
    private sealed class MenuSession
    {
        public required MenuTrail Trail { get; init; }
        // Válasz egy műveletre: a fejléc fölött, NoticeUntil-ig vagy a következő kattintásig.
        public string? Notice;
        public long NoticeUntil;
        // Az épp összeállított adminművelet (AdminDesk.cs).
        public AdminDraft? Draft;
        public required long OpenedAt { get; init; }
        public long ClickedAt;
        public long NextAt;
        public IReadOnlyDictionary<string, MenuAction> Clicks = new Dictionary<string, MenuAction>();
    }

    private const int HudMenuIdleSeconds = 90;
    // Ennyi nyitva töltött idő után számít távollévőnek (hogy egy gyors kattintás miatt ne lépjen be és ki a bot).
    private const long HudMenuAwayMs = 3_000;
    private const long MenuNoticeMs = 4_000;
    // Ennyi időnként frissül magától, ami közben változhat (ki van fent, a büntetések, a toplista).
    private const long MenuRefreshMs = 1_000;
    private readonly AddonCheck _menuAddon = new();
    // A menüben most kiválasztott skinek (a fegyver azonosítója → festék): a lista rögtön mutassa, ne a mentés után.
    private readonly Dictionary<(ulong Player, int Defindex), int> _hudSkins = new();
    // Ugyanígy a kése („weapon_knife_karambit”), a kesztyűje („5030:10048”) és a két ügynöke; üres: a gyári.
    private readonly Dictionary<(ulong Player, string What), string> _hudLooks = new();

    private void LoadHudMenu()
    {
        foreach (var name in new[] { "css_menu", "css_menü" })
        {
            AddCommand(name, "Menü: játékosok, fegyverek, skinek, segítség (vagy az I billentyű)", (player, _) => ArenaSafely(() => ToggleMenu(player)));
        }
        // A SimpleAdmin saját menüje a telepítő beállítása szerint css_saadmin néven él tovább, tartaléknak.
        AddCommand("css_admin", "Adminpanel", (player, _) => ArenaSafely(() => OnAdminCommand(player)));
        LoadMenuKey();
    }

    private bool MenuInAddon() => InAddon(_menuAddon, HudIds.MenuCompiled, "új menü", "az egyszerű menü");
    private bool MenuFor(CCSPlayerController? player) => HudFor(player) && MenuInAddon();

    // Az I billentyű és a !menu: nyit, nyitott menünél zár, a párbaj végére kért menüt visszavonja.
    private void ToggleMenu(CCSPlayerController? player)
    {
        if (player is not { IsValid: true, IsBot: false }) return;
        if (!MenuFor(player))
        {
            OpenPlainMenu(player);
            return;
        }
        if (KnownSeat(player) is { } seat && (seat.Menu != null || seat.MenuLater != null)) CloseHudMenu(player);
        else OpenHudMenu(player, MenuPage.Home);
    }

    // A !guns, a !ws és a /report innen nyílik, ha a játékosnál megy az új menü (különben hamis: a hívó a régi menüt nyitja).
    private bool TryOpenHudMenu(CCSPlayerController player, MenuPage page, int item = 0)
    {
        if (!MenuFor(player)) return false;
        OpenHudMenu(player, page, item);
        return true;
    }

    // !ws: a kézben lévő fegyver skinjei; ha annak nincs (vagy nincs fegyver a kezében), a fegyverek listája.
    private void OpenHudSkins(CCSPlayerController player)
    {
        var weapon = player.PawnIsAlive ? player.PlayerPawn.Value?.WeaponServices?.ActiveWeapon.Value : null;
        int defindex = weapon is { IsValid: true } ? weapon.AttributeManager.Item.ItemDefinitionIndex : 0;
        if (SkinCatalog.ForWeapon(LoadSkinCatalog(), defindex).Count > 0) OpenHudMenu(player, MenuPage.SkinList, defindex);
        // A gyári késnek nincs skinje: előbb kést választ.
        else if (defindex is 42 or 59 && HasLooks(MenuPage.Knives)) OpenHudMenu(player, MenuPage.Knives);
        else OpenHudMenu(player, MenuPage.Skins);
    }

    // Kihívás érkezett: egy kis panel, vagy ha épp a menüt nézi, ott egy sor (a chat-sor mellett).
    private void ShowHudInvite(CCSPlayerController? target, CCSPlayerController from)
    {
        if (target is not { IsValid: true, IsBot: false } || !HudFor(target)) return;
        if (KnownSeat(target)?.Menu != null) Reply(target, "cs2hun.hud_invite_menu", NameOf(from));
        else ShowHud(target, HudIds.Note, HudViews.Note("i-duel", HudLine("cs2hun.hud_invite", NameOf(from)), HudLine("cs2hun.hud_invite_sub")), NoteSeconds);
    }

    private void OpenHudMenu(CCSPlayerController player, MenuPage page, int item = 0) => OpenHudMenu(player, new MenuPlace(page, item));

    private void OpenHudMenu(CCSPlayerController player, MenuPlace place)
    {
        var seat = SeatOf(player);
        var vote = _mapVoteSince > 0 || _mapEnding;
        // Előbb eldönti, játszik-e vagy néz (HudEntryPanel.cs): a menü utána nyílik.
        if (!vote && _entry.Of(ArenaId(player)) == EntryChoice.Deciding)
        {
            seat.MenuLater = place;
            return;
        }
        if (vote || (_duelOf.TryGetValue(ArenaId(player), out var duel) && !duel.Over))
        {
            seat.MenuLater = place;
            ShowHud(player, HudIds.Note, HudViews.Note("i-menu", HudLine(vote ? "cs2hun.hud_menu_vote" : "cs2hun.hud_menu_later"), HudLine("cs2hun.hud_menu_later_sub")), 3f);
            return;
        }
        seat.MenuLater = null;
        HideHud(player, HudIds.Note, HudIds.Hello);
        var now = NowMs;
        if (seat.Menu is { } open) open.Trail.Open(place);
        else seat.Menu = new MenuSession { Trail = new MenuTrail(place), OpenedAt = now };
        seat.Menu.ClickedAt = now;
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
        // A párbaj végére kért menüt visszavonja: a panelje se ígérje tovább.
        if (seat.MenuLater != null) HideHud(player, HudIds.Note);
        var waited = seat.MenuLater != null;
        seat.MenuLater = null;
        if (seat.Menu == null)
        {
            if (waited) SchedulePairing();
            return;
        }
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
            if (_mapVoteSince > 0 || _mapEnding || now - menu.ClickedAt > HudMenuIdleSeconds * 1000L || !MenuFor(player)) CloseHudMenu(player);
            else if (now >= menu.NextAt) RenderHudMenu(player, seat);
            return;
        }
        if (seat.MenuLater is not { } later || _mapVoteSince > 0 || _mapEnding) return;
        // Közben kikapcsolt az új panel: a menü már nem nyílik ki, és a párosítás se várjon rá (HudMenuHold).
        if (!MenuFor(player))
        {
            seat.MenuLater = null;
            SchedulePairing();
            return;
        }
        if (_entry.Of(seat.Owner) == EntryChoice.Deciding) return;
        if (_duelOf.TryGetValue(seat.Owner, out var duel) && !duel.Over) return;
        OpenHudMenu(player, later);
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

    // --- Rajzolás -----------------------------------------------------------------------------------------------------
    private void RenderHudMenu(CCSPlayerController player, HudSeat seat)
    {
        if (seat.Menu is not { } menu) return;
        var now = NowMs;
        menu.NextAt = now + MenuRefreshMs;
        if (menu.Notice != null && now >= menu.NoticeUntil) menu.Notice = null;
        var has = RightsOf(player);
        var admin = AdminRules.IsAdmin(has);
        // Közben megszűnt a joga: az adminpanel nála bezárul.
        if (MenuPlace.IsAdmin(menu.Trail.Now.Page) && !admin)
        {
            menu.Draft = null;
            menu.Trail.Open(new MenuPlace(MenuPage.Home));
        }
        var screen = MenuPlace.IsAdmin(menu.Trail.Now.Page) ? AdminScreenOf(player, menu, has) : MenuScreenOf(player, menu.Trail.Now, admin);
        // Az oldal kiválasztása közben kiderülhetett, hogy máshol kell lennie (elavult piszkozat, eltűnt játékos): a hely az irányadó.
        var shown = MenuView.Render(HudLine, MenuSideOf(player, admin), screen with { Notice = menu.Notice }, menu.Trail.HasBack, menu.Trail.Now.Index);
        menu.Clicks = shown.Clicks;
        menu.Trail.Now.Index = shown.Index;
        SendHud(player, seat.State.Show(HudIds.Menu, shown.Part));
    }

    private MenuSide MenuSideOf(CCSPlayerController player, bool admin)
    {
        var id = ArenaId(player);
        var elo = _stats.TryGetValue(id, out var stats) ? stats.Elo : null;
        return new MenuSide(player.PlayerName, elo is int points ? HudLine("cs2hun.hud_elo", points) : HudLine("cs2hun.hud_me_unranked"), HudIds.RankIcon(HudTierOf(id)),
            Watching: !InTeam(player), admin, HumanPlayers().Count(p => ArenaId(p) != id), InviterName(id) != null, MenuKeyWorks(id));
    }

    private string? InviterName(ulong id) => _duelInvites.InviterOf(id, NowMs) is ulong from ? ArenaPlayer(from)?.PlayerName : null;

    private MenuPlayer MenuPlayerOf(CCSPlayerController player, ulong? partner)
    {
        var id = ArenaId(player);
        _stats.TryGetValue(id, out var stats);
        var state = _duelOf.TryGetValue(id, out var duel) && !duel.Over ? PlayerState.Dueling : InTeam(player) ? PlayerState.Waiting : PlayerState.Watching;
        return new MenuPlayer(id, player.PlayerName, stats?.Elo, HudTierOf(id), stats?.Rank, state, RoleOf(player), partner == id);
    }

    private List<MenuPlayer> OtherPlayers(ulong me)
    {
        var partner = _duelInvites.PartnerOf(me);
        return HumanPlayers().Where(p => ArenaId(p) != me).Select(p => MenuPlayerOf(p, partner)).ToList();
    }

    private MenuScreen MenuScreenOf(CCSPlayerController player, MenuPlace place, bool admin)
    {
        var id = ArenaId(player);
        switch (place.Page)
        {
            case MenuPage.Players:
                return MenuPages.Players(HudLine, OtherPlayers(id), InviterName(id));
            case MenuPage.Profile when ArenaPlayer(place.Player) is { IsValid: true, IsBot: false } other:
                return MenuPages.Profile(HudLine, MenuPlayerOf(other, _duelInvites.PartnerOf(id)), _headToHead.Record(id, place.Player, NowMs), admin);
            // Közben kilépett, akinek a lapját nézte.
            case MenuPage.Profile:
                return MenuPages.Players(HudLine, OtherPlayers(id), InviterName(id));
            case MenuPage.Guns:
                return MenuPages.Guns(HudLine, ArenaWeapons.Categories(ArenaRounds), ItemName,
                    key => HudIds.WeaponIcon(ArenaRounds.FirstOrDefault(r => ArenaWeapons.PrefKey(r) == key) is { } round ? ArenaWeapons.PrefWeapon(round) : key),
                    key => _weaponPrefs.Enabled(id, key));
            case MenuPage.Skins:
                return MenuPages.Skins(HudLine, HudSkinWeapons());
            case MenuPage.SkinList:
                return MenuPages.SkinList(HudLine, place.Item, SkinCatalog.ForWeapon(LoadSkinCatalog(), place.Item),
                    _hudSkins.TryGetValue((id, place.Item), out var paint) ? paint : WeaponPaintsBridge.SkinOf(player.Slot, place.Item));
            case MenuPage.Knives:
                return MenuPages.Knives(HudLine, SkinCatalog.Knives(LoadSkinCatalog()), LookOf(player, "kés", () => WeaponPaintsBridge.KnifeOf(player.Slot)));
            case MenuPage.Gloves:
                return MenuPages.Gloves(HudLine, SkinCatalog.Items(LoadGloveCatalog()), GloveNow(player)?.Defindex);
            case MenuPage.GloveList:
                var glove = GloveNow(player);
                return MenuPages.GloveList(HudLine, SkinCatalog.ForWeapon(LoadGloveCatalog(), place.Item), glove?.Defindex == place.Item ? glove?.Paint : null);
            case MenuPage.Agents:
                var team = place.Item is 2 or 3 ? place.Item : player.Team == CsTeam.CounterTerrorist ? 3 : 2;
                return MenuPages.Agents(HudLine, team, SkinCatalog.AgentsOf(LoadAgentCatalog(), team), LookOf(player, $"ügynök {team}", () => WeaponPaintsBridge.AgentOf(player.Slot, (CsTeam)team)));
            case MenuPage.Help:
                return MenuPages.Help(HudLine, MenuKeyWorks(id));
            case MenuPage.ReportReason when DraftOf(player.SteamID) is { Target: { } target }:
                return MenuPages.ReportReason(HudLine, target.Name);
            case MenuPage.Report:
            case MenuPage.ReportReason:
                return MenuPages.Report(HudLine, DraftOf(player.SteamID)?.Choices ?? NewReportDraft(player).Choices, LastOpponentOf(id), HudTierOf);
            default:
                return MenuPages.Home(HudLine, new MenuHome(HudMeOf(id) ?? new HudMe(null, null, null), HumanPlayers().Count(), _duelOf.Values.Distinct().Count(d => !d.Over),
                    !InTeam(player), InviterName(id), MenuTop(id)), Config.SkillGroupElo, elo => SkillGroupOf(elo) - 1);
        }
    }

    // --- A toplista eleje a főoldalon ---------------------------------------------------------------------------------
    private const long MenuTopMs = 60_000;
    private List<TopEntry>? _menuTop;
    private long _menuTopAt = long.MinValue / 2;

    // A sajátja: ugyanaz a helyezés és pont, amit a bot róla külön is elküldött.
    private List<(int Place, string Name, int Elo, bool Mine)>? MenuTop(ulong id)
    {
        if (HasApi && NowMs - _menuTopAt >= MenuTopMs)
        {
            _menuTopAt = NowMs;
            var url = $"{Config.ApiBase}/top?limit={HudIds.TopRows}";
            Task.Run(async () =>
            {
                try
                {
                    var top = JsonSerializer.Deserialize<TopResponse>(await Http.GetStringAsync(url))?.Players;
                    if (top != null) Server.NextFrame(() => _menuTop = top);
                }
                catch (Exception)
                {
                    // Marad az előző lista; egy perc múlva újra kéri.
                }
            });
        }
        _stats.TryGetValue(id, out var me);
        return _menuTop is { Count: > 0 } list ? list.Take(HudIds.TopRows).Select(t => (t.Rank, t.Name, t.Elo, t.Rank == me?.Rank && t.Elo == me?.Elo)).ToList() : null;
    }

    // --- Skinek -------------------------------------------------------------------------------------------------------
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

    // Az aréna fegyverei, amelyekhez van skin (a WeaponPaints listájából), a körök sorrendjében.
    private List<(int Defindex, string Icon, string Name)> HudSkinWeapons()
    {
        var defindex = LoadSkinCatalog().GroupBy(s => s.WeaponName).ToDictionary(g => g.Key, g => g.First().Defindex);
        return ArenaRounds.SelectMany(r => new[] { r.T, r.Ct, r.TSecondary, r.CtSecondary }).Where(w => !string.IsNullOrWhiteSpace(w)).Distinct()
            .Where(defindex.ContainsKey).Take(HudIds.TilesPerRow * HudIds.TileRows)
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
        // Csak ami épp kint van: a késve megérkező vagy hamisított kattintásnak nincs jelentése.
        if (seat.Menu is not { } menu || !menu.Clicks.TryGetValue(button, out var action)) return;
        menu.ClickedAt = NowMs;
        menu.Notice = null;
        if (action is MenuAction.Deed or MenuAction.DeedReason or MenuAction.DeedMinutes or MenuAction.DeedReview or MenuAction.DeedDo or MenuAction.DeedMap) AdminClicked(player, menu, action);
        else if (!MenuClicked(player, menu, action)) return;
        // A művelet közben a menü bezárulhatott (pl. elfogadott kihívás).
        if (seat.Menu == menu) RenderHudMenu(player, seat);
    }

    // Hamis: a menü bezárult, nincs mit újrarajzolni.
    private bool MenuClicked(CCSPlayerController player, MenuSession menu, MenuAction action)
    {
        var id = ArenaId(player);
        var trail = menu.Trail;
        switch (action)
        {
            case MenuAction.Close:
                CloseHudMenu(player);
                return false;
            case MenuAction.Switch:
                CloseHudMenu(player);
                if (!InTeam(player)) ChoosePlay(player, "a menüben");
                else if (!WatchAfterThisDuel(player)) ChooseWatch(player, "a menüben");
                return false;
            case MenuAction.Open { Place.Page: MenuPage.Knives or MenuPage.Gloves or MenuPage.Agents } looks when !HasLooks(looks.Place.Page):
                // A tárgylista most nem olvasható: a WeaponPaints saját menüje a képernyő közepére rajzol, előbb ez bezárul.
                CloseHudMenu(player);
                Server.NextFrame(() => ArenaSafely(() =>
                {
                    if (player.IsValid) OpenOldLooks(player, looks.Place.Page);
                }));
                return false;
            case MenuAction.Go { Place.Page: MenuPage.Report }:
                if (!MayReport(player, NowMs)) break;
                NewReportDraft(player);
                trail.Go(new MenuPlace(MenuPage.Report));
                break;
            case MenuAction.Open open:
                trail.Open(open.Place);
                break;
            case MenuAction.Go go:
                trail.Go(go.Place);
                break;
            case MenuAction.Back:
                trail.Back();
                break;
            case MenuAction.Turn turn:
                trail.Now.Index = Math.Max(0, trail.Now.Index + turn.By);
                break;
            case MenuAction.Reported reported:
                // A listából a piszkozat már megvan; egy játékos lapjáról most kezdődik.
                if (trail.Now.Page != MenuPage.Report)
                {
                    if (!MayReport(player, NowMs)) break;
                    NewReportDraft(player);
                }
                if (ChooseReported(player.SteamID, reported.Player)) trail.Go(new MenuPlace(MenuPage.ReportReason));
                break;
            case MenuAction.Reason reason:
                // Előbb bezárul: a leíráshoz a chat kell, és a visszajelzés is oda jön.
                CloseHudMenu(player);
                PickReason(player, reason.Id);
                return false;
            case MenuAction.Toggle toggle:
                if (!SetGuns(player.SteamID, new[] { toggle.Key }, on: !_weaponPrefs.Enabled(player.SteamID, toggle.Key))) Reply(player, "cs2hun.hud_guns_keep_one");
                UsedFeature(player, "guns");
                break;
            case MenuAction.AllRounds:
                if (_weaponPrefs.Reset(player.SteamID)) ScheduleWeaponPrefsSave();
                UsedFeature(player, "guns");
                break;
            case MenuAction.PickSkin skin:
                if (ChooseSkin(player, skin.Defindex, skin.Paint, skin.Label, quiet: true)) _hudSkins[(id, skin.Defindex)] = skin.Paint;
                break;
            case MenuAction.PickKnife knife:
                if (!ChooseKnife(player, knife.Weapon)) break;
                _hudLooks[(id, "kés")] = knife.Defindex == 0 ? "" : knife.Weapon;
                if (knife.Defindex != 0) trail.Go(new MenuPlace(MenuPage.SkinList, knife.Defindex));
                break;
            case MenuAction.PickGlove glove:
                if (ChooseGlove(player, glove.Defindex, glove.Paint)) _hudLooks[(id, "kesztyű")] = glove.Defindex == 0 ? "" : $"{glove.Defindex}:{glove.Paint}";
                break;
            case MenuAction.PickAgent agent:
                if (ChooseAgent(player, agent.Team, agent.Model)) _hudLooks[(id, $"ügynök {agent.Team}")] = agent.Model ?? "";
                break;
            case MenuAction.Challenge challenge:
                if (ArenaPlayer(challenge.Player) is { IsValid: true, IsBot: false } target && MayChallenge(player)) Challenge(player, target, NowMs);
                break;
            case MenuAction.Answer answer:
                OnDuelChallenge(player, answer.Accept ? "igen" : "nem");
                break;
        }
        return true;
    }

    // Válasz a játékosnak: nyitott menünél a fejléce fölött (a menü takarja a chatet), különben chat-sor.
    private void Reply(CCSPlayerController? player, string key, params object[] args)
    {
        if (player is not { IsValid: true }) return;
        if (KnownSeat(player) is { Menu: { } menu } seat)
        {
            menu.Notice = HudLine(key, args);
            menu.NoticeUntil = NowMs + MenuNoticeMs;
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
