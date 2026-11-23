"""Replay the vendored patch from a local quickjs-emscripten Git clone."""
import argparse
import hashlib
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("upstream", type=Path)
args = parser.parse_args()
vendor = Path(__file__).resolve().parents[1] / "modules/quickjs-engine/vendor"
revision = "df4efb9ef2cb25c417ecb57986da462d11b244ed"
files = ("quickjs-amalgam.c", "quickjs.h", "quickjs-libc.h", "VERSION")

with tempfile.TemporaryDirectory() as temp:
    tree = Path(temp)
    for name in files:
        blob = subprocess.check_output(["git", "-C", str(args.upstream), "show",
                                        f"{revision}:vendor/quickjs-ng/{name}"])
        (tree / name).write_bytes(blob)
    subprocess.run(["git", "init", "--quiet"], cwd=tree, check=True)
    subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--no-index", str(vendor / "patches/room-runtime.patch")],
                   cwd=tree, check=True)
    for name in files:
        data = (tree / name).read_bytes()
        if data != (vendor / name).read_bytes():
            raise SystemExit(f"Vendor mismatch: {name}")
        print(f"{hashlib.sha256(data).hexdigest()}  {name}")
