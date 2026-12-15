// A párbaj utáni chatsor számai (DuelPointsText.cs, ELO 4, 2026-12-15): tizedesvessző, saját esély, megjegyzés.
using CS2HUN;

internal static class DuelPointsTextScenarios
{
    public static void Run(Action<string, bool, string> check)
    {
        var formatted = new[] { 7.6, 8, 0.4, 12.04, 1.25, 0, 11.6000000001 }.Select(DuelPointsText.Format).ToList();
        check("pont: tizedesvesszővel, a felesleges ,0 nélkül (7,6; 8; 0,4; 12; 1,3; 0; 11,6)",
            string.Join(" ", formatted) == "7,6 8 0,4 12 1,3 0 11,6", string.Join(" ", formatted));
        check("pont: hibás szám helyett 0", DuelPointsText.Format(double.NaN) == "0" && DuelPointsText.Format(double.PositiveInfinity) == "0", "");
        check("esély: a győztesé a kapott érték, a vesztesé a kiegészítője",
            DuelPointsText.OwnChancePercent(0.93, true) == 93 && DuelPointsText.OwnChancePercent(0.93, false) == 7
            && DuelPointsText.OwnChancePercent(0.5, false) == 50, "");
        check("esély: 1 és 99% között (0 és 100% nem), régebbi botnál (nincs) null",
            DuelPointsText.OwnChancePercent(1.0, true) == 99 && DuelPointsText.OwnChancePercent(1.0, false) == 1
            && DuelPointsText.OwnChancePercent(null, true) == null && DuelPointsText.OwnChancePercent(double.NaN, true) == null
            && DuelPointsText.OwnChancePercent(1.5, true) == null, "");
        check("megjegyzés: a darabok „ · ”-tal, az üresek kimaradnak",
            DuelPointsText.Note("esély 93%", null, " ", "ellenfeled még kalibrálódik") == " · esély 93% · ellenfeled még kalibrálódik"
            && DuelPointsText.Note() == "" && DuelPointsText.Note(null, "") == "", DuelPointsText.Note("esély 93%", null, "ellenfeled még kalibrálódik"));
    }
}
