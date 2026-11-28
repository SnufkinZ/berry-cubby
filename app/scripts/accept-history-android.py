"""Exercise history on a dedicated emulator with the debug APK and development Metro server."""
import argparse
import re
import sqlite3
import subprocess
import tempfile
import time
from pathlib import Path
from xml.etree import ElementTree as ET

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--adb", default="adb")
parser.add_argument("--serial", required=True)
parser.add_argument("--port", type=int, default=8187)
args = parser.parse_args()
if not args.serial.startswith("emulator-"):
    parser.error("This acceptance run needs a dedicated emulator")
app = "com.anonymous.strawberry"
base = f"exp+berrycubby://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A{args.port}"


def shell(*argv):
    return subprocess.check_output([args.adb, "-s", args.serial, "shell", *argv], encoding="utf-8", timeout=60).strip()


def launch(url):
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d", url, app)


def tap(node):
    a, b, c, d = map(int, re.findall(r"\d+", node.get("bounds")))
    shell("input", "tap", str((a+c)//2), str((b+d)//2))


def find(pattern, click=False, scroll=0, timeout=90):
    deadline = time.monotonic() + timeout
    labels = []
    previous = None
    direction = scroll
    nudged = False
    while time.monotonic() < deadline:
        path = "/data/local/tmp/room-history-check.xml"
        if "dumped to" not in shell("uiautomator", "dump", path):
            continue
        nodes = list(ET.fromstring(shell("cat", path)).iter("node"))
        labels = [v for n in nodes for v in (n.get("text"), n.get("content-desc")) if v]
        if "Display brightness" in labels or "Power menu" in labels:
            shell("cmd", "statusbar", "collapse")
            continue
        if any("developer menu" in v.lower() for v in labels):
            dismiss = next((n for n in nodes if n.get("text") == "Continue" or n.get("content-desc") == "Close"), None)
            if dismiss is not None:
                tap(dismiss)
                continue
        app_nodes = [n for n in nodes if n.get("package") == app]
        if not app_nodes:
            continue
        x1,y1,x2,y2 = map(int,re.findall(r"\d+",app_nodes[0].get("bounds")))
        x = str((x1+x2)//2)
        top, bottom = str(y1+(y2-y1)*2//5), str(y1+(y2-y1)*7//10)
        moved = False
        for n in sorted(app_nodes, key=lambda node: click and node.get("clickable") != "true"):
            for v in (n.get("text",""), n.get("content-desc",""), n.get("class","")):
                if re.fullmatch(pattern, v):
                    if click:
                        _,a,_,b = map(int,re.findall(r"\d+",n.get("bounds")))
                        center = (a+b)//2
                        if scroll and not nudged and (center < y1+(y2-y1)//6 or center > y1+(y2-y1)*9//10):
                            near_top = center < (y1+y2)//2
                            shell("input","swipe",x,top if near_top else bottom,x,bottom if near_top else top,"400")
                            nudged = moved = True
                            break
                        tap(n)
                        print(f"Tapped {v}", flush=True)
                    return v
            if moved:
                break
        if moved:
            continue
        if scroll and nodes:
            # A swipe can skip a compact control between two viewport dumps.
            # At an edge scan back in smaller increments.
            marker = tuple((n.get("bounds"),n.get("text"),n.get("content-desc")) for n in nodes)
            if marker == previous:
                direction = -direction
            previous = marker
            shell("input","swipe",x,bottom if direction>0 else top,x,top if direction>0 else bottom,"450")
    raise AssertionError(f"Missing {pattern!r}. Visible: {labels[-30:]}")


def gallery():
    launch("exp+berrycubby:///dev")
    find("Room history", click=True)
    find("Head .*")


launch(base)
find("Add a task")
gallery()
find("Run device checks", click=True, scroll=1)
result = find(r".*CHECKS (?:COMPLETE|FAILED).*", scroll=1, timeout=150)
assert result.endswith("CHECKS COMPLETE"), result
for n in (1,2,3,4,5,6,8,10,11,12):
    assert re.search(rf"PASS {n}(?!\d)",result), result
print(result, flush=True)
find("Test typing on Today", click=True, scroll=-1)
find("android.widget.EditText", click=True)
title = f"History{int(time.time())}"
shell("input","text",title)
shell("input","keyevent","4")
find(r"Reloaded v\d+")
find(title)
find("Save",click=True)
launch("exp+berrycubby:///room/today")
find(title)
print("PASS 7 · draft survived reload and the saved task is visible",flush=True)
gallery()
find("Apply sample",click=True,scroll=1)
version = re.match(r"Head (\d+)",find(r"Head \d+ · Undo .*",scroll=-1))[1]
edited = find(r"Document SHA-256 [0-9a-f]{64}",scroll=1)
find("Save layout",click=True,scroll=-1)
find(re.escape(f"Restore calm (v{version})"),scroll=1)
find("Undo",click=True,scroll=-1)
find(r"Head \d+ · Undo \d+ · Redo \d+",scroll=-1)
find(r"Restore calm \(v\d+\)",scroll=1)
fingerprint = find(r"SHA-256 [0-9a-f]{64}",scroll=1)
undone = find(r"Document SHA-256 [0-9a-f]{64}",scroll=-1)
assert edited != undone
shell("am","force-stop",app)
# Read a stable copy after process death. The emulator image need not ship a sqlite3 executable.
with tempfile.TemporaryDirectory() as directory:
    for suffix in ("", "-wal"):
        filename = "rooms.db" + suffix
        copied = subprocess.run([args.adb,"-s",args.serial,"exec-out","run-as",app,"cat","files/SQLite/"+filename],capture_output=True)
        if copied.returncode == 0:
            (Path(directory) / filename).write_bytes(copied.stdout)
        elif not suffix:
            copied.check_returncode()
    with sqlite3.connect(Path(directory) / "rooms.db") as connection:
        count = connection.execute("SELECT count(*) FROM records WHERE type='task' AND json_extract(fields,'$.title')=?", (title,)).fetchone()[0]
        assert count == 1, (title, count)
    connection.close()
print("PASS 7 · SQLite contains exactly one submitted task",flush=True)
launch(base)
find(title)
gallery()
find(re.escape(fingerprint),scroll=1)
find("Redo",click=True,scroll=-1)
find(re.escape(edited),scroll=1)
find("Undo",click=True,scroll=-1)
find(re.escape(undone),scroll=1)
print("PASS 9 · process restart preserved room, timeline, stacks and layouts · "+fingerprint,flush=True)
