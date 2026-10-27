#!/usr/bin/env python3
"""A CS2 szerver lekérdezése (Steam A2S_INFO, UDP) a game-server-cybrancee.sh szkripthez.

Használat: a2s_info.py <cím> <port> [várakozás másodpercben]

Siker esetén egy sort ír ki tabulátorokkal: pálya, játékosok, férőhely, botok, szervernév (kilépési kód 0).
Ha a szerver nem válaszol vagy a válasz nem értelmezhető, a hibát a standard hibakimenetre írja (kilépési kód 1).
A szerver a challenge-et kérő válasz (0x41) után a challenge-dzsel megismételt kérésre adja az adatokat.
"""
import socket
import sys

HEADER = b"\xff\xff\xff\xff"
REQUEST = HEADER + b"TSource Engine Query\x00"


def read_string(data, pos):
    end = data.index(b"\x00", pos)
    return data[pos:end].decode("utf-8", "replace"), end + 1


def query(host, port, timeout):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(timeout)
        sock.sendto(REQUEST, (host, port))
        data, _ = sock.recvfrom(65535)
        # Legfeljebb kétszer kérhet challenge-et (újraindítás után a régi challenge érvénytelen lehet).
        for _ in range(2):
            if len(data) >= 9 and data[:4] == HEADER and data[4] == 0x41:
                sock.sendto(REQUEST + data[5:9], (host, port))
                data, _ = sock.recvfrom(65535)
    if len(data) < 6 or data[:4] != HEADER or data[4] != 0x49:
        raise ValueError("váratlan válasz")
    pos = 6  # fejléc + típus + protokoll
    name, pos = read_string(data, pos)
    map_name, pos = read_string(data, pos)
    _folder, pos = read_string(data, pos)
    _game, pos = read_string(data, pos)
    pos += 2  # alkalmazás-azonosító
    players, max_players, bots = data[pos], data[pos + 1], data[pos + 2]
    # Tabulátor/sortörés ne kerüljön a kimenetbe, és üres mező se legyen: a bash „read” az egymás utáni tabulátorokat
    # egynek veszi, és elcsúsznak a mezők (pályaváltás közben a pálya neve egy pillanatig üres).
    clean = lambda text: " ".join(text.split()) or "?"
    return f"{clean(map_name)}\t{players}\t{max_players}\t{bots}\t{clean(name)}"


def main():
    if len(sys.argv) < 3:
        print("használat: a2s_info.py <cím> <port> [várakozás]", file=sys.stderr)
        return 2
    host, port = sys.argv[1], int(sys.argv[2])
    timeout = float(sys.argv[3]) if len(sys.argv) > 3 else 3.0
    try:
        print(query(host, port, timeout))
    except (OSError, ValueError, IndexError) as error:
        print(f"nincs válasz: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
