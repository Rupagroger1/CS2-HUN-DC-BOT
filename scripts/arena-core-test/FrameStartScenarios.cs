// A képkocka elejére váró párbajkezdések sora (game-server/plugin/CS2HUN/Arena/FrameStartQueue.cs), kamu párbajokkal.
using CS2HUN.Arena;

internal static class FrameStartScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        var queue = new FrameStartQueue<string>();
        var log = new List<string>();
        void Safely(string owner, Action work)
        {
            try { work(); }
            catch (Exception error) { log.Add($"{owner}!{error.Message}"); }
        }
        string Text() => string.Join(",", log);

        queue.Run(Safely);
        check("képkocka eleje: üres sorral nem csinál semmit", log.Count == 0 && !queue.Running && !queue.Overdue(1_000_000, 200), Text());

        // Sorban futnak, egyszer; futás közben a Running igaz (a fegyver rögtön mehet, nem vár még egy képkockát).
        var running = new List<bool>();
        queue.Add("a", () => { log.Add("a"); running.Add(queue.Running); }, 1000);
        queue.Add("b", () => { log.Add("b"); running.Add(queue.Running); }, 1008);
        check("képkocka eleje: a várakozók addig nem futnak", log.Count == 0 && queue.Count == 2 && !queue.Running, Text());
        queue.Run(Safely);
        queue.Run(Safely);
        check("képkocka eleje: sorban, mindegyik egyszer", Text() == "a,b" && running.All(r => r) && queue.Count == 0 && !queue.Running, Text());

        // Ami futás közben kerül be, a következő képkockára marad (nem akad végtelen körbe).
        log.Clear();
        queue.Add("c", () => { log.Add("c"); queue.Add("d", () => log.Add("d"), 2016); }, 2000);
        queue.Run(Safely);
        var first = Text();
        queue.Run(Safely);
        check("képkocka eleje: a közben bekerülő a következő képkockán jön", first == "c" && Text() == "c,d", $"{first} | {Text()}");

        // Egy hibás kezdés a többit nem állítja meg, és a sor utána is használható.
        log.Clear();
        queue.Add("e", () => throw new InvalidOperationException("hiba"), 3000);
        queue.Add("f", () => log.Add("f"), 3000);
        queue.Run(Safely);
        check("képkocka eleje: egy hiba a többit nem állítja meg", Text() == "e!hiba,f" && !queue.Running, Text());
        try { queue.Add("g", () => throw new InvalidOperationException("hiba"), 3100); queue.Run((_, work) => work()); }
        catch (InvalidOperationException) { }
        check("képkocka eleje: védetlen hiba után sem ragad be", !queue.Running && queue.Count == 0, "");

        // Ha a képkocka eleje nem jön meg, a legrégebbi várakozó számít.
        queue.Add("h", () => { }, 5000);
        queue.Add("i", () => { }, 5150);
        check("képkocka eleje: a késés a legrégebbi várakozótól számít", !queue.Overdue(5200, 200) && queue.Overdue(5201, 200), "");
        queue.Clear();
        check("képkocka eleje: pályaváltáskor kiürül", queue.Count == 0 && !queue.Overdue(9999, 200), "");
    }
}
