#!/usr/bin/env python3
"""Működik-e a CounterStrikeSharp a legfrissebb CS2-vel? (a „Game server (Cybrancee)” ütemezett futása és az update előtt)

A CS2 frissítései rendszeresen eltörik a pluginrendszert. A github.com/ianlucas/cs2-signatures minden CS2-frissítés után
megnézi, hogy a CounterStrikeSharp a játék kódjában megtalálja-e, amit keres. Ez a szkript csak olvas és figyelmeztet, a
szerverhez nem nyúl, és sosem állítja meg a futást (a kilépési kód mindig 0): a frissítésről a fő szkript dönt.

Használat: signature_check.py [helyi README.md a próbához]
"""
import os
import re
import sys
import urllib.request

URL = "https://raw.githubusercontent.com/ianlucas/cs2-signatures/main/README.md"
PROJECT = "CounterStrikeSharp"


def broken_on_linux(readme):
    """(állapotjel, a Linuxon hibás függvények) – ValueError, ha a táblázat szerkezete megváltozott."""
    row = re.search(rf"<tr><td>([^<]*)</td><td>[^<]*</td><td><a [^>]*>{PROJECT}</a>", readme)
    if not row:
        raise ValueError(f"nincs {PROJECT} sor a táblázatban")
    details = re.search(rf"<summary>{PROJECT} broken signatures</summary>(.*?)</details>", readme, re.S)
    rows = re.findall(r"<tr><td>([^<]*)</td><td>[^<]*</td><td>([^<]*)</td></tr>", details.group(1)) if details else []
    return row.group(1).strip(), [name for status, name in rows if not status.startswith("✅")]


def main():
    try:
        if len(sys.argv) > 1:
            with open(sys.argv[1], encoding="utf-8") as file:
                readme = file.read()
        else:
            with urllib.request.urlopen(URL, timeout=20) as response:
                readme = response.read().decode("utf-8")
        status, broken = broken_on_linux(readme)
    except (OSError, ValueError) as error:
        print(f"::warning::A CounterStrikeSharp és a CS2 egyezése most nem ellenőrizhető: {error}")
        return
    updated = re.search(r"Last updated:\*\*\s*(.+)", readme)
    when = f" (a lista frissült: {updated.group(1).strip()})" if updated else ""
    if status.startswith("✅") and not broken:
        line = f"✅ A CounterStrikeSharp együttműködik a legfrissebb CS2-vel{when}"
        print(line)
    else:
        line = (f"⚠️ A legfrissebb CS2 eltörte a CounterStrikeSharp egy részét{when}: {', '.join(broken) or status}. "
                "Egy CS2-frissítés után a pluginok egy része leállhat, amíg nem jön új CounterStrikeSharp.")
        print(f"::warning::{line}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as file:
            file.write(f"- {line}\n")


main()
