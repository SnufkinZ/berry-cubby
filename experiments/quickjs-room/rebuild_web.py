"""Rebuild the web trial's ES module and WASM from a patched v0.32.0 checkout."""

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Patched quickjs-emscripten checkout")
    parser.add_argument("output", type=Path, help="Directory for engine.mjs and engine.wasm")
    parser.add_argument("--emcc", default="emcc", help="Emscripten 5.0.1 compiler or emcc.py")
    args = parser.parse_args()
    source, output = args.source.resolve(), args.output.resolve()
    compiler = [sys.executable, args.emcc] if args.emcc.endswith(".py") else [args.emcc]
    patch = Path(__file__).resolve().with_name("emscripten-usable-size.patch")
    subprocess.run(["git", "apply", "--reverse", "--check", str(patch)], cwd=source, check=True)

    # Use the C functions wrapped by the pinned synchronous release's generated FFI.
    ffi = source / "packages/variant-quickjs-ng-wasmfile-release-sync/src/ffi.ts"
    symbols = re.findall(r'\.cwrap\(\s*"(QTS_\w+)"', ffi.read_text(encoding="utf-8"))
    if "QTS_NewRuntime" not in symbols:
        parser.error("The synchronous FFI did not declare QTS_NewRuntime")
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        exports = Path(tmp) / "exports.json"
        exports.write_text(json.dumps(["_" + s for s in symbols] + ["_malloc", "_free"]))
        flags = [
            "-Oz", "-flto", "-DQTS_USE_QUICKJS_NG", "-DQJS_BUILD_LIBC", "-D_GNU_SOURCE",
            "-sMALLOC=dlmalloc", "-sMODULARIZE=1", "-sEXPORT_NAME=QuickJSRaw", "-sINVOKE_RUN=0",
            "-sIMPORTED_MEMORY=1", "-sALLOW_MEMORY_GROWTH=1", "-sALLOW_TABLE_GROWTH=1",
            "-sSTACK_SIZE=5MB", "-sSUPPORT_ERRNO=0", "-sFILESYSTEM=0", "-sEXPORT_ES6=1",
            "-sENVIRONMENT=web,worker", "--no-entry", "-sAUTO_NATIVE_LIBRARIES=0",
            "-sAUTO_JS_LIBRARIES=0", "-lccall.js", "-sEXPORTED_FUNCTIONS=@" + str(exports),
            "-sEXPORTED_RUNTIME_METHODS=@exportedRuntimeMethods.json",
            "--pre-js", "templates/pre-extension.js", "--pre-js", "templates/pre-wasmMemory.js",
        ]
        subprocess.run(compiler + flags + [
            "vendor/quickjs-ng/quickjs-amalgam.c", "c/interface.c", "-o", str(output / "engine.mjs")
        ], cwd=source, check=True)


if __name__ == "__main__":
    main()
