// A számos szavazás CounterStrikeSharp-tól független része (VoteNumbers.cs, MenuGuard.cs), hogy kamu menüvel is
// kipróbálható legyen (scripts/arena-core-test): a sorok számozása, a sor neve a szám és a színkódok nélkül, a chatbe írt
// szám felismerése, és egy sor kiválasztása a CS2MenuManager menüpéldányában (reflexióval: a könyvtár a pályaszavazóé).
using System.Collections;
using System.Reflection;
using System.Text.RegularExpressions;

namespace CS2HUN;

public static class VoteMenuRows
{
    private static readonly Regex ChatNumber = new(@"^[!/.]?(\d{1,2})$", RegexOptions.Compiled);
    // Sima „3. ” (színezés nélkül: a középső HTML-felirat hossza korlátos, a menü minden kockán újra elmegy).
    private static readonly Regex Prefix = new(@"^\d{1,2}\. ", RegexOptions.Compiled);
    private static readonly Regex Markup = new(@"\{[A-Za-z]+\}|<[^>]*>|[\x00-\x1F]", RegexOptions.Compiled);
    private static readonly Regex PlainNumber = new(@"^\d{1,2}\.\s+", RegexOptions.Compiled);

    // A chatbe írt „3”, „!3”, „/3” vagy „.3” száma; más szövegre null.
    public static int? ParseChat(string? text)
    {
        var match = ChatNumber.Match((text ?? "").Trim());
        return match.Success && int.TryParse(match.Groups[1].Value, out var number) && number > 0 ? number : null;
    }

    // A sor szövege a színkódok ({Grey}, HTML-címke, vezérlőkarakter) és a sorszám („3. ”) nélkül.
    public static string RowName(string? text) => PlainNumber.Replace(Markup.Replace(text ?? "", "").Trim(), "");

    // A sor felirata a sorszámmal (a korábbi sorszám helyett, ha már volt).
    public static string Numbered(string? text, int number) =>
        $"{number}. {Prefix.Replace(text ?? "", "")}";

    // Választható-e számmal a menüpéldány: WASD-menü, van kiválasztott sora és Choose() metódusa.
    public static bool Supports(object instance) =>
        instance.GetType().Name.StartsWith("WasdMenu", StringComparison.Ordinal)
        && ChoiceField(instance.GetType()) != null && ChooseMethod(instance.GetType()) != null;

    public static IList? Items(object instance)
    {
        var menu = instance.GetType().GetProperty("Menu")?.GetValue(instance);
        return menu?.GetType().GetProperty("ItemOptions")?.GetValue(menu) as IList;
    }

    // A sorok elé sorszám (1-től, a lista sorrendjében). Hamis, ha a sor felirata nem írható.
    public static bool NumberRows(IList rows)
    {
        var texts = rows.Cast<object>().Select(row => row.GetType().GetProperty("Text")).ToList();
        if (texts.Any(text => text == null || !text.CanWrite || text.PropertyType != typeof(string))) return false;
        for (var index = 0; index < rows.Count; index++)
        {
            texts[index]!.SetValue(rows[index], Numbered(texts[index]!.GetValue(rows[index]) as string, index + 1));
        }
        return true;
    }

    // A number. sor kiválasztása a menü saját útján (Choose: letiltott sor, hang, a szavazat, bezárás). Igaz, ha volt ilyen sor.
    public static bool Select(object instance, int number)
    {
        var items = Items(instance);
        var choice = ChoiceField(instance.GetType());
        var choose = ChooseMethod(instance.GetType());
        if (items == null || choice == null || choose == null || number < 1 || number > items.Count) return false;
        choice.SetValue(instance, number - 1);
        choose.Invoke(instance, null);
        return true;
    }

    private static FieldInfo? ChoiceField(Type? type)
    {
        for (; type != null; type = type.BaseType)
        {
            var field = type.GetField("CurrentChoiceIndex",
                BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly);
            if (field != null && field.FieldType == typeof(int)) return field;
        }
        return null;
    }

    private static MethodInfo? ChooseMethod(Type type) =>
        type.GetMethod("Choose", BindingFlags.Public | BindingFlags.Instance, Type.EmptyTypes);
}
