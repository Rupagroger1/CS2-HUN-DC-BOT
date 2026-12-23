// A győztes kezének pihenője (game-server/plugin/CS2HUN/Arena/HandRest.cs): kamu körök a szerver óráján, a másik oldalon a
// játékos gépének szabályával (a kéz csak legalább 0,1 mp láthatatlanság után indul tiszta lappal; docs/1v1-szerver.md, SSG 08).
using CS2HUN.Arena;

internal static class HandRestScenarios
{
    private const double Tick = 1000.0 / 64;

    // A szerver időzítői a képkockákra kerekítenek, a feladat az időpontja utáni első képkockán fut.
    private static double OnTick(double ms) => Math.Ceiling(ms / Tick - 1e-9) * Tick;

    public static void Run(Action<string, bool, string> check)
    {
        const float respawn = 1f;
        check("kézpihenő: legalább kétszerese a kliens határának, és legfeljebb negyed másodperc",
            HandRest.Seconds >= 2 * HandRest.ClientRestartSeconds && HandRest.Seconds <= 0.25f, $"{HandRest.Seconds}");
        check("kézpihenő: a körök nem lassulnak (a párosítás ennyivel hamarabb jön)",
            Math.Abs(HandRest.RequeueAfter(respawn) + HandRest.Seconds - respawn) < 0.001f, $"{HandRest.RequeueAfter(respawn)}");
        check("kézpihenő: azonnali új ellenfélnél (döntetlen, elmaradt párbaj) sincs negatív várakozás", HandRest.RequeueAfter(0f) == 0.05f, "");

        // 20 000 kör: a párbaj vége bármikor jöhet, a frissítések 0–80 ms-ot késnek (egymástól függetlenül, a sorrend marad).
        var random = new Random(8);
        double shortest = double.MaxValue, longestRound = 0;
        var rest = new HandRest();
        for (var i = 0; i < 20_000; i++)
        {
            var end = OnTick(10_000 + random.NextDouble() * 1000);
            // A párosítás a várakozók közé kerülés utáni képkockán (SchedulePairing), a helyére tevés a pihenő után, a következő elején.
            var paired = OnTick(end + HandRest.RequeueAfter(respawn) * 1000) + Tick;
            var placed = OnTick(paired + HandRest.Seconds * 1000) + Tick;
            rest.Emptied(1, (long)paired);
            rest.Placed(1, armed: false, (long)placed);
            var gone = paired + random.NextDouble() * 80;
            var here = Math.Max(gone, placed + random.NextDouble() * 80);
            shortest = Math.Min(shortest, here - gone);
            longestRound = Math.Max(longestRound, placed - end);
        }
        var limit = HandRest.ClientRestartSeconds * 1000;
        check("kézpihenő: 20 000 kör 0–80 ms-os késésekkel: a győztes keze a játékos gépén mindig tiszta lappal indul",
            shortest >= limit, $"legrövidebb {shortest:0} ms");
        check("kézpihenő: a párbaj vége és az új kör között továbbra is 1 mp (néhány képkocka eltéréssel)",
            longestRound <= respawn * 1000 + 5 * Tick, $"leghosszabb {longestRound:0} ms");
        check("kézpihenő: a számláló szerint mind pihent", rest is { Rested: 20_000, Missed: 0 } && rest.ShortestMs >= 250, $"{rest.Rested}/{rest.Missed}/{rest.ShortestMs}");

        // A percenkénti naplósor számai: a hiányzó, a túl rövid és a közben fegyvert kapó is „nem”.
        rest.ResetCounts();
        rest.Placed(2, armed: false, 5000);
        rest.Emptied(3, 5000);
        rest.Placed(3, armed: false, 5099);
        rest.Emptied(4, 5000);
        rest.Placed(4, armed: true, 5300);
        rest.Emptied(5, 5000);
        rest.Placed(5, armed: false, 5266);
        check("kézpihenő: ami nem volt meg, az látszik a naplóban", rest is { Rested: 1, Missed: 3, ShortestMs: 0 }, $"{rest.Rested}/{rest.Missed}/{rest.ShortestMs}");
        rest.ResetCounts();
        rest.Emptied(6, 6000);
        rest.Placed(6, armed: false, 6281);
        rest.Emptied(6, 7000);
        rest.Placed(6, armed: false, 7250);
        check("kézpihenő: a legrövidebb pihenő a naplóban", rest is { Rested: 2, Missed: 0, ShortestMs: 250 }, $"{rest.ShortestMs}");
        rest.Emptied(7, 8000);
        rest.Forget(7);
        rest.Placed(7, armed: false, 9000);
        check("kézpihenő: a kilépett játékos régi ideje nem számít a helyére lépőnek", rest.Missed == 1, $"{rest.Missed}");
    }
}
