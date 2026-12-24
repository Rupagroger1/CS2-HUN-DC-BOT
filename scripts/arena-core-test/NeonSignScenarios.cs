// A neon CS2HUN.HU tábla (Arena/BrandModel.cs) CounterStrikeSharp-tól független részei: a Workshop-csomag (VPK)
// tartalomjegyzékének olvasása kamu VPK-val (Arena/AddonVpk.cs), és a modell szöge a falon (SignPlacement.ModelAngles).
using System.Text;
using CS2HUN.Arena;

internal static class NeonSignScenarios
{
    // Kamu VPK: fejléc (v1: 12, v2: 28 bájt) + tartalomjegyzék (kiterjesztés → mappa → fájl), utána kamu adat.
    private static byte[] Vpk(int version, params (string Ext, string Dir, string Name, int Preload)[] files)
    {
        var tree = new MemoryStream();
        void Text(string s)
        {
            var bytes = Encoding.UTF8.GetBytes(s);
            tree.Write(bytes, 0, bytes.Length);
            tree.WriteByte(0);
        }
        foreach (var ext in files.GroupBy(f => f.Ext))
        {
            Text(ext.Key);
            foreach (var dir in ext.GroupBy(f => f.Dir))
            {
                Text(dir.Key);
                foreach (var file in dir)
                {
                    Text(file.Name);
                    var entry = new byte[18];
                    BitConverter.GetBytes(0xDEADBEEFu).CopyTo(entry, 0);           // CRC
                    BitConverter.GetBytes((ushort)file.Preload).CopyTo(entry, 4);  // előtöltött bájtok
                    BitConverter.GetBytes((ushort)0x7FFF).CopyTo(entry, 6);        // archívum: ez a fájl
                    BitConverter.GetBytes(0u).CopyTo(entry, 8);
                    BitConverter.GetBytes(100u).CopyTo(entry, 12);
                    BitConverter.GetBytes((ushort)0xFFFF).CopyTo(entry, 16);       // lezáró
                    tree.Write(entry, 0, entry.Length);
                    // Az előtöltött bájtok között nulla is van (nem keverheti össze a nevek olvasását).
                    for (var i = 0; i < file.Preload; i++) tree.WriteByte((byte)(i % 3 == 0 ? 0 : 'x'));
                }
                tree.WriteByte(0);
            }
            tree.WriteByte(0);
        }
        tree.WriteByte(0);
        var output = new MemoryStream();
        void U32(uint v) => output.Write(BitConverter.GetBytes(v), 0, 4);
        U32(0x55AA1234);
        U32((uint)version);
        U32((uint)tree.Length);
        if (version == 2)
        {
            U32(1234); U32(0); U32(48); U32(0);
        }
        tree.WriteTo(output);
        // Kamu fájladat a jegyzék után (a jegyzéken kívül nem olvashat).
        output.Write(Encoding.ASCII.GetBytes("vmdl_c\0models/cs2hun\0fake\0"));
        return output.ToArray();
    }

    public static void Run(Action<string, bool, string> check)
    {
        void Check(string name, bool ok, string detail = "") => check(name, ok, detail);
        var files = new[]
        {
            ("vxml_c", "panorama/layout/hud", "hud_vote", 40),
            ("vmat_c", "materials/cs2hun", "neon_sign", 0),
            ("vtex_c", "materials/cs2hun", "neon_sign_png_7b1c9f0e", 12),
            ("vmdl_c", "models/cs2hun", "neon_sign", 300),
            ("vsvg_c", "panorama/images/tournaments/teams", "cs2hun", 0),
            ("txt", " ", "addoninfo", 5),
        };
        var v2 = Vpk(2, files);
        var v1 = Vpk(1, files);
        Check("neon tábla: a VPK jegyzékének mérete a fejlécből (v1: 12, v2: 28 bájt + a jegyzék)",
            AddonVpk.HeaderAndTreeSize(v2) == v2.Length - 26 && AddonVpk.HeaderAndTreeSize(v1) == v1.Length - 26
            && AddonVpk.HeaderAndTreeSize(v2[..28]) == v2.Length - 26,
            $"{AddonVpk.HeaderAndTreeSize(v2)} / {v2.Length}");
        Check("neon tábla: a csomagban megtalálja a modellt, az anyagot, a csapatlogót és a gyökérben lévő fájlt (v1, v2)",
            new[] { v1, v2 }.All(vpk => AddonVpk.Contains(vpk, "models/cs2hun/neon_sign.vmdl_c")
                && AddonVpk.Contains(vpk, "materials/cs2hun/neon_sign.vmat_c")
                && AddonVpk.Contains(vpk, "panorama/images/tournaments/teams/cs2hun.vsvg_c")
                && AddonVpk.Contains(vpk, "addoninfo.txt")));
        Check("neon tábla: a kis- és nagybetű, a fordított perjel és a kezdő perjel nem számít",
            AddonVpk.Contains(v2, "Models/CS2HUN/Neon_Sign.VMDL_C") && AddonVpk.Contains(v2, "models\\cs2hun\\neon_sign.vmdl_c")
            && AddonVpk.Contains(v2, "/models/cs2hun/neon_sign.vmdl_c"));
        Check("neon tábla: ami nincs a csomagban, azt nem találja (más név, más mappa, más kiterjesztés, a forrásfájl)",
            !AddonVpk.Contains(v2, "models/cs2hun/neon_sign2.vmdl_c") && !AddonVpk.Contains(v2, "models/neon_sign.vmdl_c")
            && !AddonVpk.Contains(v2, "models/cs2hun/neon_sign.vmat_c") && !AddonVpk.Contains(v2, "models/cs2hun/neon_sign.vmdl")
            && !AddonVpk.Contains(v2, "neon_sign") && !AddonVpk.Contains(v2, "fake.vmdl_c"));
        var old = Vpk(2, ("vxml_c", "panorama/layout/hud", "hud_vote", 40), ("vcss_c", "panorama/styles/hud", "hud_vote", 0));
        Check("neon tábla: a régi csomagban (csak szavazómenü) nincs modell → a régi felirat marad",
            !AddonVpk.Contains(old, "models/cs2hun/neon_sign.vmdl_c") && AddonVpk.Contains(old, "panorama/layout/hud/hud_vote.vxml_c"));
        Check("csomag: a bekapcsolt azonosító a MultiAddonManager beállításából (a megjegyzés és az időkorlát sora nem az)",
            string.Join("+", AddonVpk.MountedIds("// mm_extra_addons: a csomag\r\nmm_extra_addons\t\t\"3862295620\"\r\nmm_client_extra_addons\t\"\"\nmm_extra_addons_timeout\t10\n")) == "3862295620"
            && string.Join("+", AddonVpk.MountedIds("mm_extra_addons \"111111, 222222\"")) == "111111+222222"
            && AddonVpk.MountedIds("mm_extra_addons \"\"\nmm_extra_addons_timeout 10").Count == 0 && AddonVpk.MountedIds("").Count == 0);
        var broken = new byte[64];
        var cut = v2[..120];
        var badVersion = (byte[])v2.Clone();
        badVersion[4] = 7;
        Check("neon tábla: nem VPK, csonka vagy ismeretlen verziójú fájlon nem akad el, és nem talál semmit",
            AddonVpk.HeaderAndTreeSize(broken) == 0 && !AddonVpk.Contains(broken, "models/cs2hun/neon_sign.vmdl_c")
            && !AddonVpk.Contains(cut, "models/cs2hun/neon_sign.vmdl_c") && AddonVpk.Contains(cut, "panorama/layout/hud/hud_vote.vxml_c")
            && AddonVpk.HeaderAndTreeSize(badVersion) == 0 && !AddonVpk.Contains(badVersion, "models/cs2hun/neon_sign.vmdl_c")
            && AddonVpk.HeaderAndTreeSize(new byte[5]) == 0);

        // A modell szöge: a modell lapja +X felé néz, a betűk +Y irányban futnak → a játékban helyi X = Normal, Y = Right,
        // Z = Up (a felirat síkja). Ferde (dőlő) falon is.
        var random = new Random(11);
        var plainOk = true;
        var turnOk = true;
        var compiledOk = true;
        var detail = "";
        for (var k = 0; k < 200; k++)
        {
            var normal = new V3((float)random.NextDouble() * 2 - 1, (float)random.NextDouble() * 2 - 1, ((float)random.NextDouble() * 2 - 1) * 0.35f).Normalized();
            var guess = new V3(0, 0, 1);
            var up = (guess - normal * guess.Dot(normal)).Normalized();
            var right = up.Cross(normal);
            var sign = new SignPlacement(0, "x+", new V3(10, 20, 30), right, up, normal, 3, 1f);
            var (p, y, r) = sign.ModelAngles();
            var (f, l, u) = BrandGeometry.VectorsFor(p, y, r);
            if ((f - normal).Length > 1e-3f || (l - right).Length > 1e-3f || (u - up).Length > 1e-3f)
            {
                plainOk = false;
                detail = $"{normal} {right} {up} → {f} {l} {u}";
            }
            // Utólagos igazítás: yaw 90 → a lap a Right felé néz; pitch 180 → fejjel lefelé, hátulról (a fordított kép
            // javítása); yaw 180 → hátulról.
            var (p1, y1, r1) = sign.ModelAngles(0f, 90f, 0f);
            var (f1, l1, u1) = BrandGeometry.VectorsFor(p1, y1, r1);
            var (p2, y2, r2) = sign.ModelAngles(180f, 0f, 0f);
            var (f2, l2, u2) = BrandGeometry.VectorsFor(p2, y2, r2);
            var (p3, y3, r3) = sign.ModelAngles(0f, 180f, 0f);
            var (f3, l3, u3) = BrandGeometry.VectorsFor(p3, y3, r3);
            if ((f1 - right).Length > 1e-3f || (l1 + normal).Length > 1e-3f || (u1 - up).Length > 1e-3f
                || (f2 + normal).Length > 1e-3f || (l2 - right).Length > 1e-3f || (u2 + up).Length > 1e-3f
                || (f3 + normal).Length > 1e-3f || (l3 + right).Length > 1e-3f || (u3 - up).Length > 1e-3f)
            {
                turnOk = false;
                detail = $"igazítás: {normal} {right} {up}";
            }
            // A ModelDoc az SMD-t +90°-kal elforgatva fordítja be (2026-12-10, a játékban: a tábla merőlegesen állt ki a
            // falból, a felirat eleje kint, a vége a falban): a lefordított lap a helyi +Y felé néz, a betűk -X felé
            // futnak. Az arena.json BrandModelRotation [0, -90, 0] ezt fordítja vissza: +Y → Normal, -X → Right.
            var (p4, y4, r4) = sign.ModelAngles(0f, -90f, 0f);
            var (f4, l4, u4) = BrandGeometry.VectorsFor(p4, y4, r4);
            if ((l4 - normal).Length > 1e-3f || (f4 + right).Length > 1e-3f || (u4 - up).Length > 1e-3f)
            {
                compiledOk = false;
                detail = $"befordított modell: {normal} {right} {up} → {f4} {l4} {u4}";
            }
        }
        Check("neon tábla: a modell a fal felé néz (helyi X = a fal normálja, Y = a betűk iránya, Z = fel), ferde falon is", plainOk, detail);
        Check("neon tábla: az utólagos igazítás (pitch, yaw, roll) a tábla saját tengelyei körül forgat", turnOk, detail);
        Check("neon tábla: a befordított modell (lap +Y, betűk -X) a [0, -90, 0] igazítással a falra simul, olvasható irányban",
            compiledOk, detail);
        var wall = new SignPlacement(0, "x+", new V3(0, 0, 0), new V3(0, -1, 0), new V3(0, 0, 1), new V3(-1, 0, 0), 3, 1f);
        var (wp, wy, wr) = wall.ModelAngles();
        Check("neon tábla: az x+ falon (néző -x felől, a fal normálja -x) a szög 0, 180, 0",
            MathF.Abs(wp) < 0.01f && MathF.Abs(MathF.Abs(wy) - 180f) < 0.01f && MathF.Abs(wr) < 0.01f, $"{wp} {wy} {wr}");
    }
}
