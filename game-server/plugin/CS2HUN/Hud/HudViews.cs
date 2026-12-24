// Az új középső panelek (HUD) tartalma: mit ír ki egy párbaj kártyája, az eredmény, az ellenfélkeresés, a szünet, a
// ranglépés, a pálya végi mérleg, egy kihívás és az üdvözlő. Csak a szöveg és az osztályok; hogy mikor és meddig van kint, a
// HudPanels.cs dönti el. A szövegek a nyelvi fájlban vannak (lang/hu.json, „cs2hun.hud_…”).
//
// A kártya (card, rank) két félből áll, középen egy hatszöggel:
//   bal fél    a fegyver neve és képe, vagy az állapot szava („Győzelem”, „Szünet”);
//   hatszög    az ellenfél rangja, vagy az állapot jele;
//   jobb fél   az ellenfél neve, ELO-ja és az egymás elleni mérleg: az eredménynél is ugyanott marad.
// A bal fél színe mondja el, miről van szó: sötét = párbaj, várakozás; zöld = győzelem; piros = vereség vagy különleges
// szabály; arany = ranglépés.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Globalization;
using CS2HUN.Arena;

namespace CS2HUN.Hud;

// Egy szöveg a nyelvi fájlból, kitöltve.
internal delegate string HudText(string key, params object[] args);

// A párbaj kártyája. Tier: az ellenfél rangja (0–17; null: még nincs); Record: az egymás elleni mérleg (null: nincs adat);
// Streak: az ellenfél futó győzelmi sorozata.
internal sealed record HudDuel(string Icon, string Weapon, string? Special, string Opponent, int? Elo, int? Tier, bool Bot, bool Shadow, bool NewPlayer,
    (int Wins, int Losses)? Record, int Streak = 0);

// A játékos saját adatai (a várakozó panelhez és a menühöz). A győzelmek és vereségek száma szándékosan nincs benne: az a
// játékban nem látszik (a tulajdonos döntése, 2026-11-01), csak a weboldalon.
internal sealed record HudMe(int? Elo, int? Tier, int? Place);

// Hol tart a következő rangig: Step 0–20 (HudIds.RoadSteps), Next: a következő rang.
internal readonly record struct HudRoad(int Step, int Next)
{
    // thresholds: a rangok ELO-határai (SkillGroupElo: a Silver II-től a Global Elite-ig). A legfelső rangnál nincs tovább: null.
    public static HudRoad? Of(int elo, int? tier, IReadOnlyList<int> thresholds)
    {
        var now = tier ?? thresholds.Count(limit => elo >= limit);
        if (now < 0 || now >= thresholds.Count || now >= RankUpBanner.Names.Length - 1) return null;
        var from = now == 0 ? 0 : thresholds[now - 1];
        var length = Math.Max(1, thresholds[now] - from);
        return new HudRoad(Math.Clamp((elo - from) * HudIds.RoadSteps / length, 0, HudIds.RoadSteps), now + 1);
    }
}

internal static class HudViews
{
    // Ettől a hosszútól említjük az ellenfél sorozatát (a rövidebb megszokott).
    public const int NotableStreak = 3;

    public static string Number(int value) => value.ToString(CultureInfo.InvariantCulture);
    private static string Record((int Wins, int Losses) record) => $"{Number(record.Wins)}–{Number(record.Losses)}";
    private static string Join(params string?[] parts) => string.Join(" · ", parts.Where(p => !string.IsNullOrWhiteSpace(p)));

    // A jobb fél. record: az egymás elleni mérleg a szélén, ha volt már párbajuk.
    private static HudPart Right(this HudPart part, HudText text, string title, string sub, (int Wins, int Losses)? record = null)
    {
        var met = record is { } r && r.Wins + r.Losses > 0;
        part.Say("card_title", title).Say("card_sub", sub)
            .With(HudIds.Card, "no-sub", sub.Length == 0).With(HudIds.Card, "solo", title.Length == 0)
            .With(HudIds.Card, "record", met);
        if (met) part.Say("card_num", Record(record!.Value)).Say("card_unit", text("cs2hun.hud_record"));
        return part;
    }

    // A bal fél egy állapot szavával, a hatszögben a jelével.
    private static HudPart State(string tone, string sign, string word, string more = "") =>
        new HudPart().With(HudIds.Card, "state").With(HudIds.Card, tone).With("card_hex", sign).Say("card_word", word).Say("card_more", more);

    // „AK-47 | az ellenfél rangja | Kovács Bence, 1042 ELO, 3–1”; különleges körnél piros bal fél a kör nevével.
    public static HudPart Duel(HudText text, HudDuel duel)
    {
        var met = duel.Record is { } record && record.Wins + record.Losses > 0;
        var sub = duel.Bot
            ? text(duel.Shadow ? "cs2hun.hud_shadow" : "cs2hun.hud_bot")
            : Join(
                duel.NewPlayer ? text("cs2hun.hud_new_player") : duel.Elo is int elo ? text("cs2hun.hud_elo", elo) : null,
                duel.Streak >= NotableStreak ? text("cs2hun.hud_opponent_streak", duel.Streak) : null,
                duel.Record != null && !met ? text("cs2hun.hud_first_meeting") : null);
        return new HudPart()
            .Say("card_tag", duel.Special ?? duel.Weapon).With("card_gun", duel.Icon).With(HudIds.Card, "special", duel.Special != null)
            .With("card_hex", duel.Bot ? HudIds.BotRank : HudIds.RankIcon(duel.NewPlayer ? null : duel.Tier))
            .Right(text, duel.Opponent, sub, duel.Record);
    }

    // A párbaj vége: rögtön, a pont (Elo) pár másodperc múlva jön. streak: a saját sorozat ezzel a győzelemmel együtt.
    public static HudPart Won(HudText text, string opponent, (int Wins, int Losses)? record, int streak, bool forfeit) =>
        State(HudIds.Win, "i-win", text("cs2hun.hud_won"), streak >= 2 ? text("cs2hun.hud_streak_tag", streak) : "")
            .Right(text, opponent, forfeit ? text("cs2hun.hud_won_forfeit") : "", record);

    public static HudPart Lost(HudText text, string opponent, (int Wins, int Losses)? record, bool forfeit) =>
        State(HudIds.Loss, "i-loss", text("cs2hun.hud_lost")).Right(text, opponent, forfeit ? text("cs2hun.hud_lost_forfeit") : "", record);

    // Letelt a párbaj ideje: eddig semmi nem mondta meg, miért jött új ellenfél.
    public static HudPart Draw(HudText text, int seconds) =>
        State(HudIds.Quiet, "i-draw", text("cs2hun.hud_draw")).Right(text, "", text("cs2hun.hud_draw_sub", seconds));

    // alone: már régebb óta nincs kivel játszania. line: minden aréna foglalt, és ő ennyiedik a sorban (EntryQueue).
    public static HudPart Waiting(HudText text, HudMe? me, bool alone, (int Place, int Waiting)? line = null)
    {
        // A csomag „i-search” jele a visszavont célkeresztes logó (2026-12-24), ezért itt a kardok vannak.
        var part = State(HudIds.Quiet, "i-duel", text("cs2hun.hud_waiting")).With("card_hex", "breathe");
        if (line is { } queue) return part.Right(text, text("cs2hun.hud_queue", queue.Place), text("cs2hun.hud_queue_sub", queue.Waiting));
        if (alone) return part.Right(text, text("cs2hun.hud_waiting_alone"), text("cs2hun.hud_waiting_alone_sub"));
        if (me?.Elo is not int elo) return part.Right(text, "", text("cs2hun.hud_waiting_new"));
        return part.Right(text, me.Tier is int tier ? RankUpBanner.NameOf(tier) : "",
            Join(text("cs2hun.hud_elo", elo), me.Place is int place ? text("cs2hun.hud_place", place) : null));
    }

    // idle: a rendszer tette szünetre (bármelyik gombra visszajön); különben maga kérte (!afk).
    public static HudPart Paused(HudText text, bool idle) =>
        State(HudIds.Quiet, "i-pause", text("cs2hun.hud_paused")).Right(text, "", text(idle ? "cs2hun.hud_paused_idle" : "cs2hun.hud_paused_afk"));

    // Néző lett: rövid ideig megmondja, hogyan jöhet vissza. A régebbi csomagban nincs szem jel: ott a célkereszt látszik.
    public static HudPart Watching(HudText text) =>
        State(HudIds.Quiet, "i-watch", text("cs2hun.hud_watching")).Right(text, "", text("cs2hun.hud_watching_sub"));

    public static HudPart WatchNext(HudText text) =>
        Note("i-watch", text("cs2hun.hud_watch_next"), text("cs2hun.hud_watch_next_sub"));

    // Régóta semmit nem csinál a párbajában: még egy mozdulat, és nem kerül szünetre (Arena/DuelWatch.cs).
    public static HudPart StillThere(HudText text) =>
        State(HudIds.Quiet, "i-pause", text("cs2hun.hud_idle_warn")).Right(text, "", text("cs2hun.hud_idle_warn_sub"));

    public static string Delta(bool won, string points) => (won ? "+" : "−") + points;

    // Az előző párbaj pontja: „fejlövés +1 | +12,4 | 880 ELO | út a következő rangig”.
    public static HudPart Points(HudText text, bool won, string points, int elo, string? note, IReadOnlyList<int> thresholds)
    {
        var part = new HudPart().Say("elo_delta", Delta(won, points)).Say("elo_now", text("cs2hun.hud_elo", elo)).Say("elo_note", note).With(HudIds.Elo, "minus", !won);
        return HudRoad.Of(elo, null, thresholds) is { } road
            ? part.With("elo_fill", $"p-{road.Step}", road.Step > 0).With("elo_next", HudIds.RankIcon(road.Next))
            : part.With(HudIds.Elo, "top");
    }

    // delta, elo: az a párbaj, amelyikkel feljebb lépett (a pontja ilyenkor itt látszik, külön panel nélkül).
    public static HudPart RankUp(HudText text, int tier, string? delta = null, int? elo = null) =>
        new HudPart().Say("rank_word", text("cs2hun.hud_rankup")).With("rank_hex", HudIds.RankIcon(tier)).Say("rank_title", RankUpBanner.NameOf(tier))
            .Say("rank_sub", elo is int now ? text("cs2hun.hud_rankup_sub", now, delta ?? "") : "").With(HudIds.Rank, "no-sub", elo == null);

    public static HudPart Tally(HudText text, int wins, int losses, double points, int bestStreak)
    {
        var minus = points < 0;
        return new HudPart()
            .Say("tally_title", text("cs2hun.hud_tally"))
            .Say("tally_win", Number(wins)).Say("tally_win_l", text("cs2hun.hud_wins"))
            .Say("tally_loss", Number(losses)).Say("tally_loss_l", text("cs2hun.hud_losses"))
            .Say("tally_elo", (minus ? "−" : "+") + DuelPointsText.Format(Math.Abs(points))).Say("tally_elo_l", "ELO")
            .Say("tally_streak", Number(bestStreak)).Say("tally_streak_l", text("cs2hun.hud_best_streak"))
            .With("tally_elo", minus ? "minus" : "plus");
    }

    public static HudPart Note(string icon, string title, string sub) =>
        new HudPart().Say("note_title", title).Say("note_sub", sub).With("note_icon", icon);

    // key: nála működik az I billentyű (Menu/MenuKey.cs).
    public static HudPart Hello(HudText text, string name, bool key)
    {
        var part = new HudPart().Say("hello_title", text("cs2hun.hud_hello", name));
        for (var i = 1; i <= 3; i++) part.Say($"hello_t{i}", text($"cs2hun.hud_hello_{i}", key ? text("cs2hun.hud_menu_key") : "!menu"));
        return part;
    }
}
