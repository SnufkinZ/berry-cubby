"""Run on a dedicated test emulator with the debug APK and Metro already running."""
import argparse
import re
import subprocess
import time
from xml.etree import ElementTree

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--adb", default="adb")
parser.add_argument("--serial", required=True)
parser.add_argument("--port", type=int, default=8081)
parser.add_argument("--flashcards-only", action="store_true")
parser.add_argument("--bulk-ui", action="store_true", help="Check the Today UI on a test database of 501 open tasks titled Fixture <batch>-<row>")
args = parser.parse_args()
if not args.serial.startswith("emulator-"):
    parser.error("This backup/restore acceptance requires a test emulator")
app = "com.anonymous.strawberry"
url = f"exp+berrycubby://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A{args.port}"


def shell(*parts):
    return subprocess.check_output([args.adb, "-s", args.serial, "shell", *parts],
                                   timeout=90, encoding="utf-8").strip()


def launch():
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d", url, app)


def touch(node):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds", "")))
    shell("input", "tap", str((x1+x2)//2), str((y1+y2)//2))


def find(label, tap=False, scroll=False):
    deadline = time.monotonic() + 65
    last = []
    while time.monotonic() < deadline:
        path = "/data/local/tmp/data-layer-acceptance.xml"
        if "dumped to" not in shell("uiautomator", "dump", path):
            continue
        nodes = list(ElementTree.fromstring(shell("cat", path)).iter("node"))
        _, top, _, bottom = map(int, re.findall(r"\d+", nodes[0].get("bounds", "")))
        last = [v for n in nodes for v in (n.get("text"), n.get("content-desc")) if v]
        if "Open React Native dev menu" in last or any("developer menu" in v.lower() for v in last):
            close = next((n for n in nodes if n.get("content-desc") == "Close" or n.get("text") == "Close"), None)
            if close is not None:
                touch(close)
                continue
        for n in nodes:
            labels = [n.get("text", ""), n.get("content-desc", ""), n.get("class", "")]
            match = next((v for v in labels if
                          (label.fullmatch(v) if isinstance(label, re.Pattern) else label == v or label in v.split(", "))), None)
            if match is not None:
                # UIAutomator also lists content behind the floating dock. Bring
                # the control above that overlay before an actual coordinate tap.
                if tap and scroll:
                    _, y1, _, y2 = map(int, re.findall(r"\d+", n.get("bounds", "")))
                    if (y1+y2)//2 > top + (bottom-top)*4//5:
                        break
                if tap:
                    touch(n)
                return match
        if scroll and nodes:
            x1, y1, x2, y2 = map(int, re.findall(r"\d+", nodes[0].get("bounds", "")))
            x, height = str((x1+x2)//2), y2-y1
            shell("input", "swipe", x, str(y1+height*3//4), x, str(y1+height//3), "350")
        time.sleep(.25)
    raise AssertionError(f"Missing {label!r}, visible: {last[:50]}")


def click(label):
    find(label, True)


def backup_test():
    # Unique title lets repeated runs use the same isolated emulator.
    title = f"BackupTask{int(time.time())}"
    launch()
    click("Add a task")
    click("android.widget.EditText")
    shell("input", "text", title)
    shell("input", "keyevent", "4")
    click("Save")
    click(title)
    click("Done")
    click("Back to the list")
    find(title)
    shell("am", "force-stop", app)
    launch()
    click(title)
    find("Done")
    click("Back to the list")
    click("Momo's room")
    # Capture a nondefault room checkpoint alongside the saved task.
    old_count = int(re.search(r"\d+", find(re.compile(r"Watered \d+ times?")))[0])
    def watered(n):
        return f"Watered {n} time" + ("" if n == 1 else "s")
    click(watered(old_count))
    find(watered(old_count + 1))
    # Leave normally. Android excludes packages marked stopped by am force-stop.
    shell("input", "keyevent", "KEYCODE_HOME")
    prior = shell("bmgr", "list", "transports")
    active = next(line.split("*", 1)[1].strip() for line in prior.splitlines() if "*" in line)
    was_enabled = "currently enabled" in shell("bmgr", "enabled")
    transport = "com.android.localtransport/.LocalTransport"
    try:
        shell("bmgr", "enable", "true")
        shell("bmgr", "transport", transport)
        # A fresh emulator has no package-manager metadata in its local transport yet.
        metadata = shell("bmgr", "backupnow", "--non-incremental", "@pm@")
        assert re.search(r"@pm@.*Success", metadata), metadata
        result = shell("bmgr", "backupnow", "--non-incremental", app)
        print("\n".join(line for line in result.splitlines() if "progress:" not in line), flush=True)
        assert re.search(re.escape(app) + r".*Success", result, re.I), result
        sets = shell("bmgr", "list", "sets")
        token = re.search(r"^\s*([0-9a-fA-F]+)\s+:", sets, re.M)
        assert token, sets
        launch()
        click("Momo's room")
        click(watered(old_count + 1))
        find(watered(old_count + 2))
        shell("input", "keyevent", "KEYCODE_HOME")
        restored = shell("bmgr", "restore", token[1], app)
        print(restored, flush=True)
        assert re.search(r"restoreFinished:\s*0", restored), restored
        launch()
        find(title)
        click("Momo's room")
        find(watered(old_count + 1))
        print("Android process restart and OS backup/restore preserved task and restored checkpoint")
    finally:
        shell("bmgr", "transport", active)
        if not was_enabled:
            shell("bmgr", "enable", "false")


def gallery():
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d", "exp+berrycubby:///dev", app)
    find("Rooms", tap=True, scroll=True)


if args.bulk_ui:
    shell("am", "force-stop", app)
    launch()
    find("501 things left today. One at a time.")
    for _ in range(25):
        find("Next tasks", tap=True, scroll=True)
    find("Fixture 0-1", tap=True, scroll=True)
    find("Back to the list")
    print("Today opened with 501 tasks and navigated to the oldest record on Android")
    raise SystemExit()
if not args.flashcards_only:
    backup_test()
shell("am", "force-stop", app)
launch()
find("Add a task")
gallery()
front = find(re.compile("serendipity|meticulous|resilient|candid"), tap=True, scroll=True)
meaning = {"serendipity": "finding something good by chance", "meticulous": "very careful about small details",
           "resilient": "able to recover quickly", "candid": "honest and direct"}[front]
find(meaning)
shell("am", "force-stop", app)
launch()
find("Add a task")
gallery()
find(meaning, tap=True, scroll=True)
find(front)
print("The flashcard room also resumed its committed card after process death")

