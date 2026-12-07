"""Run the branch-only block canvas route on a dedicated Android emulator."""

import argparse
import json
from pathlib import Path
import queue
import re
import shlex
import statistics
import struct
import subprocess
import threading
import time
import uuid
from urllib.parse import urlencode


PACKAGE = "com.anonymous.strawberry"
CASES = (
    ["S1-idle", "S1-scroll"]
    + [f"S2-{n}-{motion}" for n in (2, 4, 8, 16, 32) for motion in ("idle", "scroll")]
    + ["S3", "S4"]
    + [f"S5-{rate}-{size}" for rate in (10, 20, 30) for size in (20, 40, "full")]
    + ["S6"]
)
SCREENSHOTS = {"S1-idle", "S2-16-scroll", "S3", "S4", "S5-10-40", "S6"}
VIDEO_PATH = "/data/local/tmp/block-canvas-spike.mp4"
MAGIC = b"#VV1NSC0PET1ME2#"


def percentile(values, fraction):
    ordered = sorted(values)
    if not ordered:
        return None
    return round(ordered[round((len(ordered) - 1) * fraction)], 2)


def distribution(values):
    if not values:
        return {"mean": None, "p95": None, "max": None}
    return {"mean": round(statistics.mean(values), 2), "p95": percentile(values, 0.95), "max": round(max(values), 2)}


def cadence(points, duration):
    gaps = [next_time - now for now, next_time in zip(points, points[1:])]
    last = duration - 1000
    starts = [*range(0, int(last) + 1, 250), last] if last >= 0 else []
    windows = [sum(start <= point < start + 1000 for point in points) for start in starts]
    return {"frames": len(points), "fps": round(len(points) * 1000 / duration, 1),
            "minFps": min(windows) if windows else None, "intervalMs": distribution(gaps)}


class Device:
    def __init__(self, adb, serial):
        self.command = [adb, "-s", serial]
        self.process = subprocess.Popen(self.command + ["logcat", "-v", "monotonic", "-v", "usec", "-s", "ReactNativeJS:I"],
                                        stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
        self.events = queue.Queue()
        self.reader = threading.Thread(target=self.read_events, daemon=True)
        self.reader.start()

    def close(self):
        self.process.terminate()
        self.process.wait(timeout=5)

    def read_events(self):
        for line in self.process.stdout:
            marker = re.search(r"\bBlockSpike (\{.*\})", line)
            stamp = re.search(r"\b\d+\.\d{3,6}\b", line.split("ReactNativeJS", 1)[0])
            if marker and stamp:
                try:
                    event = json.loads(marker[1])
                except json.JSONDecodeError:
                    continue
                event["monotonicMs"] = float(stamp[0]) * 1000
                self.events.put(event)

    def adb(self, *args):
        return subprocess.check_output(self.command + list(args), timeout=20)

    def shell(self, command):
        return self.adb("shell", command).decode("utf-8", "replace")

    def wait_for(self, token, expected, timeout=12):
        deadline = time.monotonic() + timeout
        updates = []
        while time.monotonic() < deadline:
            try:
                event = self.events.get(timeout=max(0, deadline - time.monotonic()))
            except queue.Empty:
                break
            if event.get("token") != token:
                continue
            if event["event"] == "error":
                raise RuntimeError(event["failure"])
            if event["event"] == "updates":
                updates.extend(event["updates"])
            if event["event"] == expected:
                if expected == "done":
                    event["updates"] = updates
                return event
        raise TimeoutError(f"{token}: no {expected} event")

    def launch(self, test, renderer, seconds, token):
        query = urlencode(dict(test=test, renderer=renderer, seconds=seconds, token=token))
        uri = shlex.quote(f"exp+strawberry://block-canvas-spike?{query}")
        output = self.shell(f"am start -a android.intent.action.VIEW -d {uri} {PACKAGE}")
        if "Error" in output:
            raise RuntimeError(output)

    def cpu_ticks(self):
        output = self.shell(f'''pid=$(pidof {PACKAGE}); t=$(ps -T -p "$pid" -o TID,COMM | grep 'Room engine' | head -1 | awk '{{print $1}}')
if [ -n "$t" ]; then cat /proc/"$pid"/task/"$t"/stat; fi''')
        fields = output.split(") ", 1)
        if len(fields) == 2:
            stat = fields[1].split()
            return int(stat[11]) + int(stat[12])
        return None


def render_frames(dumps, start, end):
    rows = {}
    for dump in dumps:
        for panel in dump.split("---PROFILEDATA---"):
            header, *lines = panel.strip().splitlines() or [""]
            headers = header.rstrip(",").split(",")
            if "IntendedVsync" not in headers:
                continue
            for line in lines:
                values = line.rstrip(",").split(",")
                if len(values) != len(headers) or not values[0].isdigit():
                    continue
                frame = dict(zip(headers, map(int, values)))
                intended = frame["IntendedVsync"] / 1e6
                if frame["Flags"] == 0 and start <= intended < end:
                    rows[frame["IntendedVsync"]] = frame

    ui_ms, total_ms, points = [], [], []
    for intended, frame in sorted(rows.items()):
        points.append(intended / 1e6 - start)
        sync = frame["SyncQueued"]
        handled = frame["HandleInputStart"]
        completed = frame["FrameCompleted"]
        if handled <= sync and 0 < sync - handled < 10**9:
            ui_ms.append((sync - handled) / 1e6)
        if 0 < completed - intended < 10**9:
            total_ms.append((completed - intended) / 1e6)
    return {**cadence(points, end - start), "uiThreadMs": distribution(ui_ms), "totalMs": distribution(total_ms), "raw": list(rows.values())}


def photo(device, output, test, renderer):
    destination = output / "screens" / f"{test}-{renderer}.png"
    destination.parent.mkdir(exist_ok=True)
    content = device.adb("exec-out", "screencap", "-p")
    if not content.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("Invalid PNG from screencap")
    destination.write_bytes(content)


def latency(ffmpeg, video, screen, density, test, done):
    data = video.read_bytes()
    offset = data.find(MAGIC)
    if offset < 0:
        raise ValueError("Screen recording has no Winscope timestamps")
    version, real_offset, count = struct.unpack_from("<IqI", data, offset + len(MAGIC))
    if version != 2:
        raise ValueError(f"Unsupported Winscope metadata version {version}")
    timestamps = struct.unpack_from(f"<{count}Q", data, offset + len(MAGIC) + 16)
    timestamps = [(value + real_offset) / 1e6 for value in timestamps]

    width, height = 360, 800
    sx, sy = width / screen[0], height / screen[1]
    raw = subprocess.check_output([ffmpeg, "-v", "error", "-i", str(video), "-map", "0:v:0", "-vf", "setpts=N/TB",
                                   "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-"], timeout=25)
    frame_size = width * height
    if len(raw) != count * frame_size:
        raise ValueError(f"Decoded video frame count {len(raw) // frame_size} differs from metadata {count}")

    # At the screen edge the bottom of the dark HUD touches the pale canvas
    # margin. Locate that boundary in the captured frames to include system insets.
    tops = []
    for index, stamp in enumerate(timestamps):
        if not done["realStart"] + 100 <= stamp <= done["realEnd"]:
            continue
        edge = raw[index * frame_size + 2:(index + 1) * frame_size:width]
        for y in range(round(44 * density * sy), height // 6):
            if max(edge[y - 20:y - 3]) < 70 and min(edge[y + 2:y + 7]) > 120:
                tops.append(y)
                break
        if len(tops) >= 12:
            break
    if not tops:
        raise ValueError("Canvas HUD boundary not found in the recording")

    canvas_top = statistics.median(tops) + 1
    cell_px = int(3 * density + 0.5)
    left = (screen[0] - 130 * cell_px) / 2
    x, y = (0, 0) if test.endswith("-full") else (24, 66)
    samples = [round((left + (x + bit * 2 + 1) * cell_px) * sx) for bit in range(10)]
    y = round(canvas_top + (y + 1.5) * cell_px * sy)
    updates = done["updates"]
    emitted = {value["seq"]: value["emitted"] for value in updates}
    observed = {}
    for index, seen in enumerate(timestamps):
        values = [raw[index * frame_size + y * width + x] for x in samples]
        if any(55 < gray < 205 for gray in values):
            continue
        sequence = sum((value >= 205) << bit for bit, value in enumerate(values))
        if sequence in emitted and seen >= emitted[sequence]:
            observed.setdefault(sequence, round(seen - emitted[sequence], 2))
    return {"capturedFrames": count, "canvasTopVideoPx": canvas_top, "visible": len(observed), "emitted": len(updates),
            "ms": distribution(list(observed.values())), "rawMs": observed}


def run_case(device, args, screen, density, clock_hz, test, renderer):
    token = f"{test}-{renderer}-{uuid.uuid4().hex[:6]}"
    record = None
    gesture = None
    if args.latency:
        record = subprocess.Popen(device.command + ["shell", "screenrecord", "--size", "360x800", "--time-limit",
                                                   str(round(args.seconds + 4)), VIDEO_PATH], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        device.launch(test, renderer, args.seconds, token)
        start = device.wait_for(token, "start")
        if test == "S6":
            x1, y1, x2, y2 = (round(value * density) for value in (65, 195, 250, 305))
            gesture = subprocess.Popen(device.command + ["shell", "input", "swipe", str(x1), str(y1), str(x2), str(y2), "800"],
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cpu_start = device.cpu_ticks() if test.startswith("S5") and not args.latency else None
        dumps = []
        if not args.latency:
            time.sleep(args.seconds / 2)
            dumps.append(device.shell(f"dumpsys gfxinfo {PACKAGE} framestats"))
        done = device.wait_for(token, "done")
        if args.latency:
            _, errors = record.communicate(timeout=14)
            if record.returncode:
                raise RuntimeError(errors.decode("utf-8", "replace"))
            video = args.output / f"{test}-{renderer}.mp4"
            device.adb("pull", VIDEO_PATH, str(video))
            return {"test": test, "renderer": renderer, "done": done,
                    "latency": latency(args.ffmpeg, video, screen, density, test, done)}

        cpu_end = device.cpu_ticks() if cpu_start is not None else None
        dumps.append(device.shell(f"dumpsys gfxinfo {PACKAGE} framestats"))
        memory = device.shell(f"dumpsys meminfo -s {PACKAGE}")
        pss = re.search(r"TOTAL PSS:\s*([\d,]+)", memory)
        duration = done["realEnd"] - start["realStart"]
        engine = round(100000 * (cpu_end - cpu_start) / (clock_hz * duration), 2) if cpu_end is not None else None
        if test in SCREENSHOTS:
            photo(device, args.output, test, renderer)
        return {"test": test, "renderer": renderer, "start": start, "done": done,
                "js": cadence(done["raf"], duration), "ui": render_frames(dumps, start["monotonicMs"], start["monotonicMs"] + duration),
                "pssMiB": round(int(pss[1].replace(",", "")) / 1024, 2) if pss else None, "engineCpuPercentOneCore": engine}
    finally:
        if gesture:
            gesture.wait(timeout=3)
        if record and record.poll() is None:
            record.terminate()
            record.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    parser.add_argument("--serial", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--seconds", type=float, default=3)
    parser.add_argument("--test", action="append", choices=CASES)
    parser.add_argument("--renderer", choices=("native", "skia"))
    parser.add_argument("--latency", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.seconds <= 3.5:
        parser.error("Use 1–3.5 seconds to preserve the gfxinfo ring buffer")

    device = Device(args.adb, args.serial)
    args.output.mkdir(parents=True, exist_ok=True)
    try:
        size = re.findall(r"(\d+)x(\d+)", device.shell("wm size"))[-1]
        screen = tuple(map(int, size))
        density = int(re.findall(r"density: (\d+)", device.shell("wm density"))[-1]) / 160
        clock_hz_text = device.shell("getconf CLK_TCK").strip()
        clock_hz = int(clock_hz_text) if clock_hz_text.isdigit() else 100
        selected = args.test or CASES
        if args.latency:
            selected = [test for test in selected if test.startswith("S5")]
        with (args.output / "runs.jsonl").open("a", encoding="utf-8") as log:
            for index, test in enumerate(selected):
                renderers = [args.renderer] if args.renderer else (["skia", "native"] if index % 2 == 0 else ["native", "skia"])
                for renderer in renderers:
                    try:
                        run = run_case(device, args, screen, density, clock_hz, test, renderer)
                        print(test, renderer, run.get("js", {}).get("fps"), run.get("ui", {}).get("fps"), run.get("pssMiB"),
                              run.get("engineCpuPercentOneCore"), run.get("latency", {}).get("ms"), flush=True)
                    except (ValueError, RuntimeError, TimeoutError, subprocess.SubprocessError) as error:
                        run = {"test": test, "renderer": renderer, "error": str(error)}
                        print(test, renderer, "ERROR", error, flush=True)
                    log.write(json.dumps(run) + "\n")
                    log.flush()
    finally:
        device.close()


if __name__ == "__main__":
    main()
