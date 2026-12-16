#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, measure, or report}
arch=${2:?arm64 or x64}
root=build/ordered-compact
input="$root/input.json"
relative=${AS_SIMD_ORDERED_RELATIVE:-0}

case "$action" in
  build)
    asc=node_modules/.bin/asc
    mkdir -p "$root"
    "$asc" corpora/handwritten/index.ts --config none --enable simd -O3 --exportRuntime -o "$root/hand.wasm"
    "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime -o "$root/plain.wasm"
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      cp "$root/plain.wasm" "$root/hand.wasm" "$dir"
      compile() {
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" corpora/applications/index.ts \
          --config none --enable simd -O3 --exportRuntime --transform ./transform "$@"
      }
      (
        unset AS_SIMD_GROUPED_STORES AS_SIMD_ORDERED_COMPACT
        compile -o "$dir/$engine.wasm"
      )
      (AS_SIMD_GROUPED_STORES=ordered4 AS_SIMD_ORDERED_COMPACT=0 compile -o "$dir/ordered.wasm")
      (AS_SIMD_GROUPED_STORES=ordered4 AS_SIMD_ORDERED_COMPACT=1 compile -o "$dir/compact.wasm" -t "$dir/compact.wat")
      if cmp -s "$dir/ordered.wasm" "$dir/compact.wasm"; then
        echo "The compact schedule did not change the $arch/$engine ordered build" >&2
        exit 1
      fi
      rg -q 'i32.const 268435455' "$dir/compact.wat"
      wasm-tools validate "$dir/compact.wasm"
      set -- "$dir/ordered.wasm" "$dir/compact.wasm"
      if [ "$relative" = 1 ]; then
        (AS_SIMD_GROUPED_STORES=ordered4 AS_SIMD_ORDERED_COMPACT=relative compile -o "$dir/relative.wasm")
        if cmp -s "$dir/compact.wasm" "$dir/relative.wasm"; then
          echo "The relative schedule did not change the $arch/$engine compact build" >&2
          exit 1
        fi
        wasm-tools validate "$dir/relative.wasm"
        set -- "$@" "$dir/relative.wasm"
      fi
      node corpora/check.mjs "$dir/plain.wasm" "$dir/$engine.wasm" "$@"
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$@"
      node corpora/buffer-addressing/check-ordered-wrap.mjs "$dir/plain.wasm" "$dir/$engine.wasm" "$@"
      node --input-type=module - "$dir" "$arch" "$engine" "$relative" <<'JS'
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [directory, arch, engine, relative] = process.argv.slice(2);
const command = (file, args) => execFileSync(file, args, { encoding: "utf8" }).trim();
const asc = command("node_modules/.bin/asc", ["--version"]);
const commit = command("git", ["rev-parse", "HEAD"]);
const profiles = ["plain", "hand", engine, "ordered", "compact"];
if (relative === "1") profiles.push("relative");
const sha256 = Object.fromEntries(profiles.map(profile => [
  profile, createHash("sha256").update(readFileSync(join(directory, profile + ".wasm"))).digest("hex"),
]));
writeFileSync(join(directory, "manifest.json"), JSON.stringify({ arch, commit, asc, sha256 }, null, 2) + "\n");
JS
    done
    ;;
  measure|report)
    export AS_SIMD_COHORT_ROUND_BYTES=8388608 AS_SIMD_COHORT_SWAR=0
    export AS_SIMD_COHORT_ALTERNATIVES=ordered,compact
    if [ "$relative" = 1 ]; then export AS_SIMD_COHORT_ALTERNATIVES=ordered,compact,relative; fi
    for phase in 0 1; do
      export AS_SIMD_BUFFER_PHASE="$phase"
      out="$root/results/$arch/phase-$phase"
      for engine in v8 jsc wago; do
        export AS_SIMD_COHORT_DIR="$root/$arch/$engine"
        if [ "$action" = measure ]; then
          sh corpora/cohort/measure.sh "$arch" "$input" "$out" "$engine" "${3:?Wago runner path}"
        else
          node corpora/cohort/report.mjs "$arch" "$input" "$out" "$engine"
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
