"""Build the shared QuickJS C core for Node and the browser worker with Emscripten 5.0.1."""
import argparse
from pathlib import Path
import subprocess
import sys

app = Path(__file__).resolve().parents[1]
module = app / "modules/quickjs-engine"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--emcc", default="emcc")
args = parser.parse_args()
compiler = [sys.executable, args.emcc] if args.emcc.endswith(".py") else [args.emcc]
output = app / "public/engine/quickjs.mjs"
output.parent.mkdir(parents=True, exist_ok=True)
subprocess.run(compiler + [
    "-O2", "-flto", "-D_GNU_SOURCE", "-sMALLOC=dlmalloc", "-sMODULARIZE=1",
    "-sENVIRONMENT=web,worker,node", "-sFILESYSTEM=0", "-sEXPORT_ES6=1",
    "-sALLOW_MEMORY_GROWTH=1", "-sSTACK_SIZE=5MB", "-sINVOKE_RUN=0",
    "-sEXPORTED_RUNTIME_METHODS=cwrap,HEAPU8", "-sEXPORTED_FUNCTIONS=_room_create,_room_run,_room_destroy,_room_release_result,_malloc,_free",
    "--no-entry", str(module / "vendor/quickjs-amalgam.c"), str(module / "core/engine.c"),
    "-o", str(output)
], check=True)
