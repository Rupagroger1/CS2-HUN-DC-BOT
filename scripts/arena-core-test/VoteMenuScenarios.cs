// A számos pályaszavazás próbája kamu menüvel (VoteMenuRows.cs). A kamu típusok a CS2MenuManager 1.0.43 felépítését
// követik (visszafejtve): BaseMenuInstance.CurrentChoiceIndex belső mező, WasdMenuInstance.Choose() nyilvános, a menü
// sorai ItemOption-ök (Text írható, a választás a sorhoz kötött lambda – a RockTheVote a pálya nevét a lambdában tartja).
using System.Collections;
using CS2HUN;

namespace FakeMenus
{
    internal sealed class ItemOption(string text, Action<ItemOption> onSelect, bool disabled = false)
    {
        public string Text { get; set; } = text;
        public bool Disabled { get; } = disabled;
        public Action<ItemOption> OnSelect { get; } = onSelect;
    }

    internal sealed class FakeMenu
    {
        public List<ItemOption> ItemOptions { get; } = new();
    }

    internal abstract class BaseMenuInstance(FakeMenu menu)
    {
        internal int CurrentChoiceIndex;
        public FakeMenu Menu => menu;
        public bool Closed { get; protected set; }
    }

    internal sealed class WasdMenuInstance(FakeMenu menu) : BaseMenuInstance(menu)
    {
        public void Choose()
        {
            if (CurrentChoiceIndex < 0 || CurrentChoiceIndex >= Menu.ItemOptions.Count) return;
            var row = Menu.ItemOptions[CurrentChoiceIndex];
            if (row.Disabled) return;
            row.OnSelect(row);
            Closed = true;
        }
    }

    internal sealed class ChatMenuInstance(FakeMenu menu) : BaseMenuInstance(menu);
}

internal static class VoteMenuScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        check("chat: „3”, „!3”, „/3”, „.3”, „ !12 ” szám",
            VoteMenuRows.ParseChat("3") == 3 && VoteMenuRows.ParseChat("!3") == 3 && VoteMenuRows.ParseChat("/3") == 3
            && VoteMenuRows.ParseChat(".3") == 3 && VoteMenuRows.ParseChat(" !12 ") == 12, "");
        check("chat: „!0”, „123”, „!3 gg”, „3!”, üres, „rtv” nem szám",
            VoteMenuRows.ParseChat("!0") == null && VoteMenuRows.ParseChat("123") == null && VoteMenuRows.ParseChat("!3 gg") == null
            && VoteMenuRows.ParseChat("3!") == null && VoteMenuRows.ParseChat("") == null && VoteMenuRows.ParseChat(null) == null
            && VoteMenuRows.ParseChat("rtv") == null, "");

        // A RockTheVote menüje: a sorrendezés után (MenuGuard.cs) a pályák, a végén a hosszabbítás.
        var voted = new List<string>();
        var maps = new[] { "am_redline_winter", "aim_map", "1v1_arena_mirage", "am_banana", "am_ramps", "am_water", "am_basement" };
        var menu = new FakeMenus.FakeMenu();
        foreach (var map in maps.Append("{Grey}Hosszabbítás"))
        {
            var chosen = map;
            menu.ItemOptions.Add(new FakeMenus.ItemOption(chosen, _ => voted.Add(chosen)));
        }
        var wasd = new FakeMenus.WasdMenuInstance(menu);
        check("WASD-menü: számmal választható", VoteMenuRows.Supports(wasd), "");
        check("más menütípus (chat-menü, maga számoz): nem", !VoteMenuRows.Supports(new FakeMenus.ChatMenuInstance(menu)), "");
        check("a sorok listája a menüből", ReferenceEquals(VoteMenuRows.Items(wasd), menu.ItemOptions), "");

        check("számozás: minden sor", VoteMenuRows.NumberRows((IList)menu.ItemOptions), "");
        check("1. sor: „<szám> am_redline_winter”",
            menu.ItemOptions[0].Text == "1. am_redline_winter", menu.ItemOptions[0].Text);
        check("a 8. sor (hosszabbítás) a színkódjával: „8.”",
            menu.ItemOptions[7].Text == "8. {Grey}Hosszabbítás", menu.ItemOptions[7].Text);
        check("a sor neve a szám és a színkód nélkül (a rendezés így is megtalálja)",
            VoteMenuRows.RowName(menu.ItemOptions[2].Text) == "1v1_arena_mirage"
            && VoteMenuRows.RowName(menu.ItemOptions[7].Text) == "Hosszabbítás", VoteMenuRows.RowName(menu.ItemOptions[2].Text));
        check("számmal kezdődő pályanév épen marad", VoteMenuRows.RowName("1v1_arena_mirage") == "1v1_arena_mirage", "");

        // Újraszámozás (pl. a menü újra megnyílik ugyanazokkal a sorokkal): nem lesz „1. 1.”.
        VoteMenuRows.NumberRows((IList)menu.ItemOptions);
        check("kétszeri számozás: egy szám marad",
            menu.ItemOptions[0].Text == "1. am_redline_winter", menu.ItemOptions[0].Text);

        check("a 0. és a 9. (nincs ilyen) sor: nem választ", !VoteMenuRows.Select(wasd, 0) && !VoteMenuRows.Select(wasd, 9) && voted.Count == 0
            && !wasd.Closed, string.Join(",", voted));
        check("!3: a 3. pályára megy a szavazat, a menü bezárul",
            VoteMenuRows.Select(wasd, 3) && voted.SequenceEqual(new[] { "1v1_arena_mirage" }) && wasd.Closed, string.Join(",", voted));

        // A 2. lapon lévő sor (5 soros lapok): a szám az egész listában érvényes.
        var second = new FakeMenus.WasdMenuInstance(menu);
        voted.Clear();
        check("!7 (a 2. lapon): am_basement", VoteMenuRows.Select(second, 7) && voted.SequenceEqual(new[] { "am_basement" }), string.Join(",", voted));
        var extend = new FakeMenus.WasdMenuInstance(menu);
        voted.Clear();
        check("!8: hosszabbítás", VoteMenuRows.Select(extend, 8) && voted.Count == 1 && voted[0].EndsWith("Hosszabbítás"), string.Join(",", voted));

        var lockedMenu = new FakeMenus.FakeMenu();
        lockedMenu.ItemOptions.Add(new FakeMenus.ItemOption("am_a", _ => voted.Add("am_a"), disabled: true));
        lockedMenu.ItemOptions.Add(new FakeMenus.ItemOption("am_b", _ => voted.Add("am_b")));
        var locked = new FakeMenus.WasdMenuInstance(lockedMenu);
        voted.Clear();
        VoteMenuRows.Select(locked, 1);
        check("letiltott sor: a menü saját szabálya szerint nem választ", voted.Count == 0 && !locked.Closed, string.Join(",", voted));
    }
}
