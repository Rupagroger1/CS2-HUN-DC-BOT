// Belépés, játék és nézés (game-server/plugin/CS2HUN/Arena/EntryDesk.cs) kamu szerverrel, több játékossal: új belépő, magától
// csapatot kérő gép, váltás oda és vissza, párbaj közben nézőnek menni, tétlenségi szünet, admin parancsok, kilépés, pályaváltás,
// szavazás, tele arénák. A tulajdonos, 2026-12-24: „a nézők ne kerüljenek véletlenül a matchmakingbe … teszteld több
// játékossal is, különböző helyzetekben”.
//
// A kamu szerver a plugin bekötését (EntryFlow.cs, InstantArena.cs) másolja: a döntések az EntryDesk-é, a párosítás a valódi
// Matchmaker-é, negyedmásodperces ütemmel.
using CS2HUN.Arena;

internal static class EntryScenarios
{
    private const long TickMs = 250;

    private sealed class Person(ulong id, int elo)
    {
        public ulong Id { get; } = id;
        public int Elo { get; } = elo;
        // 0 = csapat nélkül, 1 = néző, 2 = játékos; null: nincs a szerveren.
        public int? Team;
        public bool Idle;
        public long WaitedMax;
        public int Duels;
        public List<ulong> Recent { get; } = new();
    }

    private sealed class Game(int arenas, int seed, bool ask = true)
    {
        public readonly EntryDesk Desk = new(ask);
        public readonly Matchmaker Queue = new();
        public readonly Dictionary<ulong, Person> People = new();
        public readonly List<(ulong A, ulong B, long EndsAt)> Duels = new();
        public readonly List<string> Wrong = new();
        public readonly Random Rng = new(seed);
        private readonly List<(long At, Action Do)> _later = new();
        public long Now = 1_000_000;
        public bool Vote;
        public int KickedOut;
        public int Hints;
        // Hányszor indult párbaj úgy, hogy többen vártak, és ebből hányszor a legrégebben várakozóval.
        public (int Starts, int WithHead) Line;

        public Person Add(ulong id, int elo = 500) => People[id] = new Person(id, elo);
        public bool InDuel(ulong id) => Duels.Any(d => d.A == id || d.B == id);
        public bool Queued(ulong id) => Queue.Contains(id);
        private void Later(long ms, Action action) => _later.Add((Now + ms, action));

        // EventPlayerConnectFull → EnterServer, SeatArrival.
        public void Connect(ulong id)
        {
            var p = People[id];
            p.Team = 0;
            p.Idle = false;
            var choice = Desk.Arrive(id, Now);
            Later(choice == EntryChoice.Playing ? 2000 : 1000, () =>
            {
                if (p.Team == null) return;
                if (Desk.Of(id) == EntryChoice.Playing) Join(id, assignTeam: true);
                else p.Team = 1;
            });
        }

        public void Disconnect(ulong id)
        {
            Leave(id);
            People[id].Team = null;
        }

        // A CS2 csapatválasztója (OnArenaJoinTeam).
        public void JoinTeam(ulong id, int team)
        {
            var p = People[id];
            if (p.Team == null || Desk.Settling(id, Now)) return;
            if (team == 1)
            {
                if (Desk.Of(id) == EntryChoice.Watching && p.Team != 2) return;
                Spec(id);
            }
            else if (p.Team != 2) Play(id);
        }

        public void Play(ulong id)
        {
            if (People[id].Team == 2)
            {
                Desk.WatchAfterDuel(id, false, Now);
                return;
            }
            Desk.Play(id, Now);
            Join(id, assignTeam: true);
        }

        public void Spec(ulong id)
        {
            if (InDuel(id)) Desk.WatchAfterDuel(id, true, Now);
            else Watch(id);
        }

        public void Afk(ulong id)
        {
            if (People[id].Team != 2 && Desk.Of(id) != EntryChoice.Deciding)
            {
                Play(id);
                return;
            }
            Desk.Watch(id, Now);
            SetTeam(id, 1);
        }

        private void Watch(ulong id)
        {
            Desk.Watch(id, Now);
            People[id].Idle = false;
            SetTeam(id, 1);
        }

        // Bárki (admin, másik plugin, a tétlenség) átteszi: EventPlayerTeam.
        public void SetTeam(ulong id, int team)
        {
            if (People[id].Team == team) return;
            People[id].Team = team;
            if (team != 2) Leave(id);
            else Later(500, () => Join(id));
        }

        public void GoIdle(ulong id)
        {
            People[id].Idle = true;
            SetTeam(id, 1);
        }

        public void WakeUp(ulong id)
        {
            if (People[id].Idle && People[id].Team == 1) Join(id, assignTeam: true);
        }

        private void Join(ulong id, bool assignTeam = false)
        {
            var p = People[id];
            if (p.Team == null || !Desk.MayPlay(id)) return;
            if (Desk.WatchesNext(id) && !InDuel(id))
            {
                Watch(id);
                return;
            }
            if (ArenaRules.Join(p.Team.Value, assignTeam) == ArenaJoin.Skip) return;
            p.Team = 2;
            p.Idle = false;
            if (!InDuel(id) && !Queue.Contains(id)) Queue.Enqueue(id, p.Elo, null, Now, recent: p.Recent);
        }

        private void Leave(ulong id)
        {
            Queue.Remove(id);
            foreach (var duel in Duels.Where(d => d.A == id || d.B == id).ToList()) End(duel);
        }

        private void End((ulong A, ulong B, long EndsAt) duel)
        {
            if (!Duels.Remove(duel)) return;
            foreach (var id in new[] { duel.A, duel.B }) Later(1000, () => Join(id));
        }

        // Új pálya: mindenki tölt, a sor és a párbajok elvesznek; loadMs múlva lép be újra.
        public void ChangeMap(Func<ulong, long> loadMs)
        {
            _later.Clear();
            Duels.Clear();
            Queue.Clear();
            Vote = false;
            Desk.MapChanged(Now);
            foreach (var p in People.Values.Where(p => p.Team != null).ToList())
            {
                p.Team = null;
                Later(loadMs(p.Id), () =>
                {
                    if (p.Team == null) Connect(p.Id);
                });
            }
        }

        // Új kör (OnArenaRoundStart).
        public void RestartRound()
        {
            Duels.Clear();
            Queue.Clear();
            foreach (var p in People.Values.Where(p => p.Team == 2)) Join(p.Id);
        }

        public void Run(long ms)
        {
            for (var until = Now + ms; Now < until;)
            {
                Now += TickMs;
                foreach (var item in _later.Where(l => l.At <= Now).ToList())
                {
                    _later.Remove(item);
                    item.Do();
                }
                Desk.Prune(People.Values.Where(p => p.Team != null).Select(p => p.Id).ToHashSet(), Now);
                foreach (var p in People.Values.Where(p => p.Team != null))
                {
                    if (p.Team == 2 && !Desk.MayPlay(p.Id))
                    {
                        KickedOut += 1;
                        SetTeam(p.Id, 1);
                    }
                    Desk.LeftPlay(p.Id, p.Team != 2 && !p.Idle, Now);
                    if (Desk.TakeHint(p.Id, Now)) Hints += 1;
                }
                if (!Vote)
                {
                    foreach (var duel in Duels.Where(d => d.EndsAt <= Now).ToList()) End(duel);
                    foreach (var id in Queue.Ids) People[id].WaitedMax = Math.Max(People[id].WaitedMax, Now - Queue.SinceOf(id)!.Value);
                    var playing = Duels.SelectMany(d => new[] { People[d.A].Elo, People[d.B].Elo }).ToList();
                    ulong? head = Queue.Count > 2 ? Queue.Ids.OrderBy(id => Queue.SinceOf(id)).ThenBy(id => id).First() : null;
                    var pairs = Queue.TakePairs(arenas - Duels.Count, Now, othersPlaying: Duels.Count > 0, playingElos: playing);
                    if (pairs.Count > 0 && head is ulong oldest) Line = (Line.Starts + 1, Line.WithHead + (pairs.Any(d => d.A == oldest || d.B == oldest) ? 1 : 0));
                    foreach (var (a, b) in pairs)
                    {
                        Duels.Add((a, b, Now + 3000 + Rng.Next(9000)));
                        foreach (var (me, other) in new[] { (a, b), (b, a) })
                        {
                            People[me].Duels += 1;
                            People[me].Recent.Insert(0, other);
                            if (People[me].Recent.Count > Matchmaker.RecentDepth) People[me].Recent.RemoveAt(Matchmaker.RecentDepth);
                        }
                    }
                }
                Look();
            }
        }

        // Minden ütem után: aki nem játékos, nincs a sorban, nincs párbajban, és nincs csapatban.
        private void Look()
        {
            foreach (var p in People.Values)
            {
                var choice = Desk.Of(p.Id);
                if (Queue.Contains(p.Id) && (choice != EntryChoice.Playing || p.Team != 2)) Wrong.Add($"{Now}: {p.Id} a sorban, de {choice}, csapat {p.Team}");
                if (InDuel(p.Id) && (choice != EntryChoice.Playing || p.Team != 2)) Wrong.Add($"{Now}: {p.Id} párbajban, de {choice}, csapat {p.Team}");
                if (Queue.Contains(p.Id) && InDuel(p.Id)) Wrong.Add($"{Now}: {p.Id} a sorban és párbajban is");
            }
            if (Duels.Count > arenas) Wrong.Add($"{Now}: több párbaj, mint aréna");
            if (Duels.SelectMany(d => new[] { d.A, d.B }).GroupBy(id => id).Any(g => g.Count() > 1)) Wrong.Add($"{Now}: valaki két párbajban");
        }

        public string Text => string.Join(" | ", People.Values.Select(p => $"{p.Id}: {Desk.Of(p.Id)?.ToString() ?? "–"}, csapat {p.Team?.ToString() ?? "–"}, {p.Duels} párbaj")) + (Wrong.Count > 0 ? $" HIBA: {Wrong[0]}" : "");
    }

    public static void Run(Action<string, bool, string> check)
    {
        Arriving(check);
        Switching(check);
        Watchers(check);
        Maps(check);
        Line(check);
        Crowd(check);
    }

    // --- Belépés ------------------------------------------------------------------------------------------------------
    private static void Arriving(Action<string, bool, string> check)
    {
        var game = new Game(16, 1);
        for (ulong id = 1; id <= 5; id++) game.Add(id);
        foreach (ulong id in new ulong[] { 1, 2, 3 }) game.Connect(id);
        // A 3. gépe a betöltéskor magától csapatot kér.
        game.Run(500);
        game.JoinTeam(3, 2);
        check("belépés: a választó csak 1 mp után kell", !game.Desk.Asks(1, game.Now), "");
        game.Run(1000);
        check("belépés: utána kint van, a belépő néző", game.Desk.Asks(1, game.Now) && game.People[1].Team == 1, game.Text);
        game.JoinTeam(3, 3);
        game.Run(5 * 60_000);
        check("belépés: aki nem választ, 5 perc múlva sem játszik; a gépe saját csapatkérése nem döntés",
            game.People.Values.All(p => p.Duels == 0) && game.Desk.Of(3) == EntryChoice.Deciding && game.Wrong.Count == 0, game.Text);
        check("belépés: a chat fejenként kétszer szól neki (15 és 60 mp)", game.Hints == 6, $"{game.Hints} sor");
        game.Play(1);
        game.Play(2);
        var before = game.Now;
        while (!game.InDuel(1) && game.Now - before < 10_000) game.Run(TickMs);
        check("belépés: két „Játék indítása” után fél mp-en belül párbaj", game.Now - before <= 500 && game.InDuel(2) && !game.InDuel(3), $"{game.Now - before} ms; {game.Text}");
        game.Spec(3);
        check("belépés: „Nézőként csatlakozás”: néző, a választó eltűnik", game.Desk.Of(3) == EntryChoice.Watching && !game.Desk.Asks(3, game.Now) && game.People[3].Team == 1, game.Text);
        game.Connect(4);
        game.Run(4000);
        game.JoinTeam(4, 2);
        check("belépés: 3 mp után a CS2 csapatválasztója is döntés (játék)", game.Desk.Of(4) == EntryChoice.Playing, game.Text);
        game.Connect(5);
        game.Run(4000);
        game.JoinTeam(5, 1);
        check("belépés: ugyanaz a belépés kétszer jelezve nem kérdez újra", game.Desk.Arrive(5, game.Now) == EntryChoice.Watching && !game.Desk.Asks(5, game.Now + 5000), "");
        check("belépés: a CS2 csapatválasztója: néző", game.Desk.Of(5) == EntryChoice.Watching && game.People[5].Team == 1, game.Text);

        var old = new Game(16, 1, ask: false);
        old.Add(1);
        old.Add(2);
        old.Connect(1);
        old.Connect(2);
        old.Run(3000);
        check("belépés: AskOnJoin nélkül mindenki rögtön játszik (mint 2026-12-24 előtt)", old.InDuel(1) && old.InDuel(2), old.Text);
    }

    private static Game Playing(int arenas, int players, int seed = 3, int? lastElo = null)
    {
        var game = new Game(arenas, seed);
        for (ulong id = 1; id <= (ulong)players; id++)
        {
            game.Add(id, lastElo is int elo && id == (ulong)players ? elo : 300 + (int)(id * 60));
            game.Connect(id);
        }
        game.Run(4000);
        for (ulong id = 1; id <= (ulong)players; id++) game.Play(id);
        game.Run(3000);
        return game;
    }

    // --- Váltás -------------------------------------------------------------------------------------------------------
    private static void Switching(Action<string, bool, string> check)
    {
        var game = Playing(16, 4);
        while (!game.InDuel(1)) game.Run(TickMs);
        var duel = game.Duels.First(d => d.A == 1 || d.B == 1);
        var rival = duel.A == 1 ? duel.B : duel.A;
        game.Spec(1);
        game.Run(TickMs);
        check("váltás: párbaj közben kérve a párbaj megy tovább, az ellenfél végigjátssza", game.Duels.Contains(duel) && game.People[1].Team == 2 && game.Desk.WatchesNext(1), game.Text);
        while (game.Duels.Contains(duel)) game.Run(TickMs);
        var ended = game.Now;
        game.Run(1500);
        check("váltás: a párbaj végén néző lett, a sorba nem került vissza", game.Desk.Of(1) == EntryChoice.Watching && game.People[1].Team == 1 && !game.Queued(1) && ended >= duel.EndsAt, game.Text);
        var duels = game.People[1].Duels;
        game.Run(60_000);
        check("váltás: nézőként egy perc alatt sem kap ellenfelet, a többiek játszanak", game.People[1].Duels == duels && game.People[rival].Duels > 3 && game.Wrong.Count == 0, game.Text);
        game.Play(1);
        game.Run(8000);
        check("váltás: nézőből játékos: újra kap ellenfelet", game.People[1].Duels > duels, game.Text);

        while (!game.InDuel(2)) game.Run(TickMs);
        game.Spec(2);
        game.Play(2);
        duels = game.People[2].Duels;
        game.Run(30_000);
        check("váltás: a párbaj közbeni kérés visszavonható", game.Desk.Of(2) == EntryChoice.Playing && game.People[2].Duels > duels, game.Text);

        // Kétszer egymás után megnyomva, gyors oda-vissza váltogatás.
        for (var i = 0; i < 20; i++)
        {
            game.Spec(3);
            game.Play(3);
            game.Run(TickMs);
        }
        duels = game.People[3].Duels;
        game.Run(20_000);
        check("váltás: gyors váltogatás után is egy helye van, és játszik", game.Desk.Of(3) == EntryChoice.Playing && game.Wrong.Count == 0 && game.People[3].Duels > duels, game.Text);

        // A kérés után a kör újraindul (a párbaj eltűnik): akkor is néző lesz.
        while (!game.InDuel(4)) game.Run(TickMs);
        game.Spec(4);
        game.RestartRound();
        game.Run(1000);
        check("váltás: ha a párbajt a kör újraindítása zárja le, akkor is néző lesz", game.Desk.Of(4) == EntryChoice.Watching && !game.Queued(4) && !game.InDuel(4), game.Text);
        check("váltás: közben senki nem volt rossz helyen", game.Wrong.Count == 0, game.Wrong.FirstOrDefault() ?? "");
    }

    // --- Nézők, admin parancsok, tétlenség ----------------------------------------------------------------------------
    private static void Watchers(Action<string, bool, string> check)
    {
        var game = Playing(16, 6);
        game.Spec(5);
        game.Run(20_000);
        var duels = game.People[5].Duels;
        // Egy admin vagy egy másik plugin többször csapatba teszi.
        for (var i = 0; i < 10; i++)
        {
            game.SetTeam(5, 2);
            game.Run(2000);
        }
        game.RestartRound();
        game.Run(5000);
        check("néző: akárhányszor teszi csapatba valami, nem kerül a sorba, és visszakerül nézőnek",
            game.People[5].Duels == duels && game.People[5].Team == 1 && game.KickedOut == 10 && game.Wrong.All(w => !w.Contains(": 5 a sorban") && !w.Contains(": 5 párbajban")), $"{game.KickedOut}; {game.Text}");

        // Egy admin nézőnek teszi az egyik játékost.
        while (!game.InDuel(1)) game.Run(TickMs);
        game.SetTeam(1, 1);
        game.Run(5000);
        check("admin: akit nézőnek tesznek, az néző lesz, és magától nem kerül vissza", game.Desk.Of(1) == EntryChoice.Watching && game.People[1].Team == 1, game.Text);
        // !hide: nézőnek, majd csapat nélkül.
        while (!game.InDuel(2)) game.Run(TickMs);
        game.SetTeam(2, 1);
        game.SetTeam(2, 0);
        game.Run(5000);
        game.ChangeMap(_ => 5000);
        game.Run(30_000);
        check("admin: a !hide után a pályaváltás sem teszi vissza a játékba", game.Desk.Of(2) == EntryChoice.Watching && !game.InDuel(2) && !game.Queued(2), game.Text);

        // A tétlenség miatti szünet nem döntés: gombnyomásra visszajön.
        while (!game.InDuel(3)) game.Run(TickMs);
        game.GoIdle(3);
        game.Run(120_000);
        check("tétlenség: a szünetelő játékos marad, de nem kap ellenfelet", game.Desk.Of(3) == EntryChoice.Playing && !game.InDuel(3) && !game.Queued(3), game.Text);
        game.WakeUp(3);
        game.Run(8000);
        check("tétlenség: az első gombra visszajön", game.InDuel(3) || game.Queued(3) || game.People[3].Team == 2, game.Text);
        game.Afk(4);
        game.Run(3000);
        check("!afk: rögtön szünet, párbaj közben is", game.People[4].Team == 1 && !game.InDuel(4) && game.Desk.Of(4) == EntryChoice.Watching, game.Text);
        game.Afk(4);
        game.Run(3000);
        check("!afk újra: visszajön", game.People[4].Team == 2 && game.Desk.Of(4) == EntryChoice.Playing, game.Text);
    }

    // --- Pályaváltás, kilépés, szavazás -------------------------------------------------------------------------------
    private static void Maps(Action<string, bool, string> check)
    {
        var game = Playing(16, 5);
        game.Spec(4);
        game.Run(20_000);
        while (!game.InDuel(5)) game.Run(TickMs);
        game.Spec(5);
        // A 3. a párbaja közben kilép, és a váltás után jön vissza.
        game.Disconnect(3);
        game.Run(4000);
        var wants5 = game.Desk.WatchesNext(5) || game.Desk.Of(5) == EntryChoice.Watching;
        // Az egyik gép lassan tölt (letölti a pályát).
        game.ChangeMap(id => id == 2 ? 180_000 : 9000);
        game.Run(3000);
        check("pályaváltás: aki még tölt, annál nincs választó, és a chat sem szól", !game.Desk.Asks(1, game.Now) && !game.Desk.Asks(4, game.Now), game.Text);
        game.Run(12_000);
        check("pályaváltás: aki játszott, rögtön játszik tovább, kérdés nélkül", game.Desk.Of(1) == EntryChoice.Playing && game.People[1].Team == 2, game.Text);
        check("pályaváltás: aki nézett, néző marad, kérdés nélkül", game.Desk.Of(4) == EntryChoice.Watching && game.People[4].Team == 1, game.Text);
        check("pályaváltás: aki a párbaja végére kérte, az új pályán néző", wants5 && game.Desk.Of(5) == EntryChoice.Watching, game.Text);
        game.Run(180_000);
        check("pályaváltás: a lassan töltő is a régi választásával jön", game.Desk.Of(2) == EntryChoice.Playing && game.People[2].Duels > 0 && game.People[2].Team == 2, game.Text);
        game.Connect(3);
        game.Run(2000);
        check("kilépés: aki kilépett és visszajött, újra választ", game.Desk.Asks(3, game.Now) && game.People[3].Team == 1, game.Text);
        game.Disconnect(1);
        game.Run(500);
        game.Connect(1);
        game.Run(2000);
        check("kilépés: a gyorsan visszalépő is", game.Desk.Asks(1, game.Now), game.Text);
        check("pályaváltás: közben senki nem volt rossz helyen", game.Wrong.Count == 0, game.Wrong.FirstOrDefault() ?? "");

        // Szavazás alatt választ: a szavazás után kap ellenfelet.
        var vote = Playing(16, 3);
        vote.Add(9);
        vote.Vote = true;
        vote.Connect(9);
        vote.Run(5000);
        vote.Play(9);
        vote.Run(10_000);
        var none = vote.People[9].Duels == 0;
        vote.Vote = false;
        vote.Queue.Restart(vote.Now);
        vote.Run(12_000);
        check("szavazás: közben választva utána kap ellenfelet", none && vote.People[9].Duels > 0 && vote.Wrong.Count == 0, vote.Text);
        // Eldöntetlenül pályát váltva: az új pályán kérdezzük meg.
        vote.Add(10);
        vote.Connect(10);
        vote.Run(3000);
        vote.ChangeMap(_ => 6000);
        vote.Run(9000);
        check("pályaváltás: aki még nem választott, az új pályán kapja meg a választót", vote.Desk.Asks(10, vote.Now) && vote.People[10].Team == 1, vote.Text);
        // Tíz percnél tovább nem emlékszik.
        var away = Playing(16, 2);
        away.ChangeMap(id => id == 1 ? 11 * 60_000 : 5000);
        away.Run(11 * 60_000 + 5000);
        check("pályaváltás: 10 perc után már újra választ", away.Desk.Asks(1, away.Now), away.Text);
    }

    // --- A sor --------------------------------------------------------------------------------------------------------
    private static void Line(Action<string, bool, string> check)
    {
        var waiting = new (ulong, long)[] { (7, 300), (5, 100), (9, 200) };
        check("sor: a helye a várakozása szerint", EntryQueue.PlaceOf(5, waiting, 0) == (1, 3) && EntryQueue.PlaceOf(9, waiting, 0) == (2, 3) && EntryQueue.PlaceOf(7, waiting, 0) == (3, 3), "");
        check("sor: szabad arénánál, egyedül és kívülállónak nincs hely", EntryQueue.PlaceOf(5, waiting, 1) == null && EntryQueue.PlaceOf(5, waiting.Take(2).Skip(1), 0) == null
            && EntryQueue.PlaceOf(4, waiting, 0) == null, "");

        // Két aréna, kilenc ember: mindig vannak várakozók. Az egyikük tudása messze van a többiekétől.
        var worst = 0L;
        var least = int.MaxValue;
        var most = 0;
        var wrong = 0;
        var outsider = 0L;
        for (var seed = 1; seed <= 6; seed++)
        {
            var game = Playing(2, 9, seed, lastElo: 1600);
            game.Run(20 * 60_000);
            worst = Math.Max(worst, game.People.Values.Max(p => p.WaitedMax));
            outsider = Math.Max(outsider, game.People[9].WaitedMax);
            least = Math.Min(least, game.People.Values.Min(p => p.Duels));
            most = Math.Max(most, game.People.Values.Max(p => p.Duels));
            wrong += game.Wrong.Count;
        }
        check("sor: tele arénáknál senki nem ragad a sorban, az eltérő tudású sem (2 aréna, 9 ember, 6 × 20 perc)", wrong == 0 && worst <= 45_000 && least * 1.6 >= most,
            $"leghosszabb várakozás {worst / 1000.0:0.0} mp (az eltérő tudásúé {outsider / 1000.0:0.0}), fejenként {least}–{most} párbaj");

        // Felszabaduló hely: a sorban első kapja meg.
        var line = Playing(1, 6);
        line.Run(20 * 60_000);
        check("sor: a felszabaduló arénába mindig a legrégebben várakozó kerül (1 aréna, 6 ember, 20 perc)", line.Line.Starts > 80 && line.Line.WithHead == line.Line.Starts,
            $"{line.Line.WithHead}/{line.Line.Starts}");
    }

    // --- Sok játékos, véletlen események ------------------------------------------------------------------------------
    private static void Crowd(Action<string, bool, string> check)
    {
        var wrong = new List<string>();
        var duels = 0;
        var stuck = 0;
        var worst = 0L;
        for (var seed = 1; seed <= 8; seed++)
        {
            var game = new Game(seed % 2 == 0 ? 16 : 3, seed);
            for (ulong id = 1; id <= 14; id++) game.Add(id, 200 + game.Rng.Next(900));
            for (var step = 0; step < 1500; step++)
            {
                var p = game.People[(ulong)game.Rng.Next(1, 15)];
                if (p.Team == null) game.Connect(p.Id);
                else switch (game.Rng.Next(16))
                {
                    case 0 or 1 or 2 or 3 or 4: game.Play(p.Id); break;
                    case 5 or 6: game.Spec(p.Id); break;
                    case 7: game.Afk(p.Id); break;
                    case 8: game.JoinTeam(p.Id, game.Rng.Next(1, 4)); break;
                    case 9: game.SetTeam(p.Id, game.Rng.Next(0, 3)); break;
                    case 10: if (p.Team == 2) game.GoIdle(p.Id); break;
                    case 11 or 12: game.WakeUp(p.Id); break;
                    case 13: game.Disconnect(p.Id); break;
                    case 14: if (step % 10 == 0) game.RestartRound(); break;
                    case 15: if (step % 25 == 0) game.ChangeMap(_ => 2000 + game.Rng.Next(20_000)); break;
                }
                game.Run(TickMs * game.Rng.Next(1, 12));
            }
            // Mindenki játszani akar, és békén hagyjuk őket: mindenkinek mennie kell.
            foreach (var p in game.People.Values) if (p.Team == null) game.Connect(p.Id);
            game.Run(25_000);
            foreach (var p in game.People.Values)
            {
                p.Duels = 0;
                p.WaitedMax = 0;
                if (p.Idle) game.WakeUp(p.Id);
                game.Play(p.Id);
            }
            game.Run(90_000);
            stuck += game.People.Values.Count(p => p.Duels == 0);
            worst = Math.Max(worst, game.People.Values.Max(p => p.WaitedMax));
            duels += game.People.Values.Sum(p => p.Duels);
            // A csapatba tett néző egyetlen ütemig lehet ott, de a sorba akkor sem kerülhet.
            wrong.AddRange(game.Wrong);
        }
        check("sok játékos: 8 × 1500 véletlen esemény (belépés, váltás, !afk, admin, tétlenség, kilépés, kör, pályaváltás): néző sosem volt a sorban vagy párbajban",
            wrong.Count == 0, wrong.Count == 0 ? "" : $"{wrong.Count}: {wrong[0]}");
        check("sok játékos: utána mindenki, aki játszani akar, játszik", stuck == 0, $"{stuck} ragadt be; {duels} párbaj, a leghosszabb várakozás {worst / 1000.0:0.0} mp");
    }
}
