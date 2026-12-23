// Az új középső panelek (HUD) tartalma: mit ír ki egy párbaj kártyája, az eredmény, az ellenfélkeresés, a szünet, a
// ranglépés, a pálya végi mérleg, egy kihívás és az üdvözlő. Csak a szöveg és az osztályok; hogy mikor és meddig van kint, a
// HudPanels.cs dönti el. A szövegek a nyelvi fájlban vannak (lang/hu.json, „cs2hun.hud_…”).
//
// Egy sáv (card, rank) felépítése: bal oldalt színes csempe (ikon és felirat), középen cím és egy alsor, jobbra egy szám.
// A csempe színe mondja el, miről van szó: zöld = párbaj vagy győzelem, piros = különleges szabály vagy vereség,
// fehér = várakozás vagy szünet, sötét = ranglépés.
// A CounterStrikeSharp-tól független, hogy kamu adatokkal kipróbálható legyen (scripts/arena-core-test).
using System.Globalization;
using CS2HUN.Arena;

namespace CS2HUN.Hud;

// Egy szöveg a nyelvi fájlból, kitöltve.
internal delegate string HudText(string key, params object[] args);

// A párbaj kártyája. Record: az egymás elleni mérleg (null: nincs adat); Streak: az ellenfél futó győzelmi sorozata.
internal sealed record HudDuel(string Icon, string Weapon, string? Special, string Opponent, int? Elo, bool Bot, bool Shadow, bool NewPlayer,
    (int Wins, int Losses)? Record, int Streak = 0);

// A játékos saját adatai (a várakozó panelhez és a menühöz).
internal sealed record HudMe(int? Elo, int? Tier, int? Place, int Wins, int Losses);

internal static class HudViews
{
    // Ettől a hosszútól említjük az ellenfél sorozatát (a rövidebb megszokott).
    public const int NotableStreak = 3;

    private static string Number(int value) => value.ToString(CultureInfo.InvariantCulture);
    private static string Record((int Wins, int Losses) record) => $"{Number(record.Wins)}–{Number(record.Losses)}";
    private static string Join(params string?[] parts) => string.Join(" · ", parts.Where(p => !string.IsNullOrWhiteSpace(p)));

    private static HudPart Strip(string id, string icon, string tag, string title, string sub, string? tone = null, string? number = null, string? unit = null)
    {
        var part = new HudPart()
            .With($"{id}_icon", icon)
            .Say($"{id}_tag", tag).Say($"{id}_title", title).Say($"{id}_sub", sub)
            .With($"{id}_tile", "no-tag", tag.Length == 0)
            .With($"{id}_side", HudIds.Shown, number != null);
        if (tone != null) part.With($"{id}_tile", tone);
        if (number != null) part.Say($"{id}_num", number).Say($"{id}_unit", unit ?? "");
        return part;
    }

    // „AK-47 | Kovács Bence, 1042 ELO | 3–1 mérleg”; különleges körnél piros csempe a kör nevével.
    public static HudPart Duel(HudText text, HudDuel duel)
    {
        var met = duel.Record is { } record && record.Wins + record.Losses > 0;
        var sub = duel.Bot
            ? text(duel.Shadow ? "cs2hun.hud_shadow" : "cs2hun.hud_bot")
            : Join(
                duel.NewPlayer ? text("cs2hun.hud_new_player") : duel.Elo is int elo ? text("cs2hun.hud_elo", elo) : null,
                duel.Streak >= NotableStreak ? text("cs2hun.hud_opponent_streak", duel.Streak) : null,
                duel.Record != null && !met ? text("cs2hun.hud_first_meeting") : null);
        return Strip(HudIds.Card, duel.Icon, duel.Special ?? duel.Weapon, duel.Opponent, sub, duel.Special != null ? HudIds.Red : null,
            met ? Record(duel.Record!.Value) : null, text("cs2hun.hud_record"));
    }

    // A párbaj vége: rögtön, a pont (Elo) pár másodperc múlva jön. streak: a saját sorozat ezzel a győzelemmel együtt.
    public static HudPart Won(HudText text, string opponent, (int Wins, int Losses)? record, int streak, bool forfeit) =>
        Strip(HudIds.Card, "i-win", streak >= 2 ? text("cs2hun.hud_streak_tag", streak) : "", text("cs2hun.hud_won"),
            text(forfeit ? "cs2hun.hud_won_forfeit" : "cs2hun.hud_against", opponent), null,
            record is { } r && r.Wins + r.Losses > 0 ? Record(r) : null, text("cs2hun.hud_record"));

    public static HudPart Lost(HudText text, string opponent, (int Wins, int Losses)? record, bool forfeit) =>
        Strip(HudIds.Card, "i-loss", "", text("cs2hun.hud_lost"),
            text(forfeit ? "cs2hun.hud_lost_forfeit" : "cs2hun.hud_against", opponent), HudIds.Red,
            record is { } r && r.Wins + r.Losses > 0 ? Record(r) : null, text("cs2hun.hud_record"));

    // Letelt a párbaj ideje: eddig semmi nem mondta meg, miért jött új ellenfél.
    public static HudPart Draw(HudText text, int seconds) =>
        Strip(HudIds.Card, "i-draw", "", text("cs2hun.hud_draw"), text("cs2hun.hud_draw_sub", seconds), HudIds.White);

    // alone: már régebb óta nincs kivel játszania.
    public static HudPart Waiting(HudText text, HudMe? me, bool alone)
    {
        var own = me?.Elo is int elo
            ? Join(me.Tier is int tier ? RankUpBanner.NameOf(tier) : null, text("cs2hun.hud_elo", elo), me.Place is int place ? text("cs2hun.hud_place", place) : null)
            : text("cs2hun.hud_waiting_new");
        return Strip(HudIds.Card, "i-search", "", text("cs2hun.hud_waiting"), alone ? text("cs2hun.hud_waiting_alone") : own, HudIds.White)
            .With("card_icon", "breathe");
    }

    // idle: a rendszer tette szünetre (bármilyen mozdulatra visszajön); különben maga kérte (!afk).
    public static HudPart Paused(HudText text, bool idle) =>
        Strip(HudIds.Card, "i-pause", "", text("cs2hun.hud_paused"), text(idle ? "cs2hun.hud_paused_idle" : "cs2hun.hud_paused_afk"), HudIds.White);

    // Az előző párbaj pontja: „+12,4 | 880 ELO | fejlövés +1”.
    public static HudPart Points(HudText text, bool won, string points, int elo, string? note) =>
        new HudPart()
            .Say("elo_delta", (won ? "+" : "−") + points)
            .Say("elo_now", text("cs2hun.hud_elo", elo))
            .Say("elo_note", note)
            .With(HudIds.Elo, "minus", !won)
            .With("elo_note", HudIds.Shown, !string.IsNullOrWhiteSpace(note));

    public static HudPart RankUp(HudText text, int tier) =>
        Strip(HudIds.Rank, HudIds.RankIcon(tier), "", RankUpBanner.NameOf(tier), text("cs2hun.hud_rankup"), HudIds.Dark);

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

    public static HudPart Hello(HudText text, string name)
    {
        var part = new HudPart().Say("hello_title", text("cs2hun.hud_hello", name));
        for (var i = 1; i <= 3; i++) part.Say($"hello_n{i}", Number(i)).Say($"hello_t{i}", text($"cs2hun.hud_hello_{i}"));
        return part;
    }
}
