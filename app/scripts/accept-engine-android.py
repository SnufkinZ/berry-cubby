"""Click through the gallery on a running, English-language Android test emulator."""
import argparse
import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--adb", default="adb")
parser.add_argument("--serial", required=True)
parser.add_argument("--dev-client-url", help="Reopen this development URL to verify the committed card after process death")
args = parser.parse_args()

def shell(*parts):
    return subprocess.check_output([args.adb, "-s", args.serial, "shell", *map(str, parts)], timeout=15).decode("utf-8")

def screen():
    path = "/data/local/tmp/room-engine-acceptance.xml"
    if "dumped to" not in shell("uiautomator", "dump", path):
        return []
    return list(ET.fromstring(shell("cat", path)).iter("node"))

def labels(n):
    return [n.get("text", ""), n.get("content-desc", "")]

def tap_node(node):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds", "")))
    shell("input", "tap", (x1+x2)//2, (y1+y2)//2)

def find(target, tap=False, direction=None):
    last = []
    for attempt in range(12):
        nodes = screen()
        last = [s for n in nodes for s in labels(n) if s]
        if target == "Rooms" and any("This is the developer menu" in s for s in last):
            close = next((n for n in nodes if "Close" in labels(n)), None)
            if close is not None:
                tap_node(close)
                continue
        for n in nodes:
            if any(s == target or target in s.split(", ") or target in s.split("\n") for s in labels(n)):
                if tap:
                    tap_node(n)
                return
        if nodes and direction and attempt > 0:
            dims = list(map(int, re.findall(r"\d+", nodes[0].get("bounds", ""))))
            width, height = dims[2], dims[3]
            start, end = (0.8, 0.42) if direction == "down" else (0.38, 0.78)
            shell("input", "swipe", width//2, int(height*start), width//2, int(height*end), 450)
        time.sleep(.15)
    raise AssertionError(f"{target!r} missing; visible labels: {last[:65]}")

def tap(target, direction=None):
    find(target, True, direction)

tap("Rooms", "down")
find("serendipity", direction="down")
tap("Test rollback", "down")
# The fault room comes back with its committed count, while the neighbor is live.
find("Test time limit")
for index, (front, back) in enumerate([
    ("serendipity", "finding something good by chance"), ("meticulous", "very careful about small details"),
    ("resilient", "able to recover quickly"), ("candid", "honest and direct"),
]):
    tap(front, "up")
    find(back)
    tap("Forgot" if index == 1 else "Got it")
find("Round done! 1 word comes back next round.")
tap("Next round")
tap("meticulous")
find("very careful about small details")
tap("Got it")
find("Round done! 0 words come back next round.")
tap("Next round")
find("serendipity")
tap("Test time limit", "down")
tap("serendipity", "up")
find("finding something good by chance")
tap("Test memory limit", "down")
# The initial rollback may be outside the 60-second failure window on a slow emulator.
for _ in range(2):
    words = [s for n in screen() for s in labels(n)]
    if "Retry" in words: break
    tap("Test rollback")
find("This room is paused.")
tap("Retry")
tap("Test stack limit", "down")
tap("finding something good by chance", "up")
find("serendipity")
seen = set()
for _ in range(16):
    nodes = screen()
    for n in nodes:
        for s in labels(n):
            assert "engine_crash" not in s, s
            seen.update(re.findall(r"faults · (engine_[a-z]+)", s))
    if {"engine_error","engine_timeout","engine_memory","engine_stack"} <= seen: break
    shell("input", "swipe", 520, 1730, 520, 620, 400)
assert {"engine_error","engine_timeout","engine_memory","engine_stack"} <= seen, seen
if args.dev_client_url:
    tap("serendipity", "up")
    tap("Got it")
    find("meticulous")
    shell("am", "force-stop", "com.anonymous.berrycubby")
    shell("am", "start", "-a", "android.intent.action.VIEW", "-d", args.dev_client_url, "com.anonymous.berrycubby")
    tap("Rooms", "down")
    find("meticulous", direction="down")
    tap("meticulous")
    find("very careful about small details")
print(json.dumps({"serial":args.serial, "cards":4, "forgotten":"meticulous", "practiced":True,
                  "restarted":True, "neighborFlipped":True, "faults":sorted(seen), "retry":True,
                  "coldStartVerified":bool(args.dev_client_url)}))
