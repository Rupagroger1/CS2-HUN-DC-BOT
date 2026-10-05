# Hero-grafikák előállítása (egyszer futtatandó, fejlesztői gépen)

A főoldal belépő animációja a hivatalos CS2 kulcsgrafikából (2000x1125) készült rétegekre épül:

1. `logo_remove.py` – a „Counter-Strike 2” felirat eltávolítása a képről (egyenletes narancs hátteret inpaintel).
2. `seg.py` – a két sötét sziluett maszkja (küszöbölés + lyukkitöltés) → `mask0.png`.
3. `layers.py` – a maszkból két réteg (CT, T) 2x felbontásban, a CT szemüvegének kékre festésével, a rétegek mesterséges
   széleinek lágy elhalványításával, valamint a karakterek nélküli háttér (`plate.webp`) és a `layout.json`.
   Kimenet: `website/public/img/hero/`.
4. `skyline.py` – a budapesti éjszakai sziluett (`website/public/img/budapest.svg`), teljesen vektoros.
5. `sr.py` – (kísérlet) tanult nagyítás (EDSR, opencv-contrib `dnn_superres`) kisebb felbontású kivágatokhoz.

A szkriptekben a bemeneti/kimeneti útvonalak a fejlesztői gép szerintiek: futtatás előtt igazítsd őket. Szükséges: python,
numpy, opencv-contrib-python. A kulcsgrafika és annak szerzői joga a Valve Corporationé.
