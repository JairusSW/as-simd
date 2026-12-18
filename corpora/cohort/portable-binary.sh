#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/portable-binary-maps
source=corpora/cohort/portable-binary.ts
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="plain control word tile forward end"

compile() (
  profile=$1
  mode=word
  unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_WORD_CURSOR_MAPS AS_SIMD_WORD_CURSOR_LAYOUT
  set -- --disable simd --transform ./transform
  case "$profile" in
    plain) set -- --enable simd; mode=0 ;;
    control) mode=0 ;;
    tile) mode=tile ;;
    forward|end) export AS_SIMD_WORD_CURSOR_LAYOUT="$profile" ;;
  esac
  AS_SIMD_WORD_CURSOR_MAPS="$mode" node_modules/.bin/asc "$source" --config none --exportRuntime -O3 \
    "$@" -o "$out/modules/$profile.wasm"
  if [ "$profile" != plain ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/modules/$profile.wasm"
  fi
)

case "${1:?build, measure, verify, cohort-build, or cohort-measure}" in
  build)
    mkdir -p "$out/modules"
    cp "${2:?input fixture}" "$out/input.bin"
    set --
    for profile in $profiles; do
      compile "$profile"
      set -- "$@" "$out/modules/$profile.wasm"
    done
    for engine in v8 jsc wago; do
      if [ ! -L "$out/$engine" ]; then ln -s modules "$out/$engine"; fi
    done
    node corpora/check.mjs "$@"
    node corpora/stream-order/traps.mjs --prime-heap --large-groups "$@"
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/json-as/digit-runs/build-wago.sh \
      "$out/runner-amd64" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    AS_SIMD_WORD_CURSOR_SWEEP=portable AS_SIMD_COHORT_ROUND_BYTES=4194304 \
      AS_SIMD_PAIRED_BASELINES="plain control" \
      sh corpora/measure-paired-streams.sh "$out" word-cursor-layout "$revision" word tile forward end
    ;;
  verify)
    (
      unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_WORD_CURSOR_MAPS AS_SIMD_WORD_CURSOR_LAYOUT
      node_modules/.bin/asc "$source" --config none --disable simd --exportRuntime -O3 --transform ./transform \
        -o "$out/modules/selected.wasm"
    )
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/modules/selected.wasm"
    node --input-type=module - "$out/modules" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [root] = process.argv.slice(2);
const read = profile => b.readBinary(readFileSync(root + "/" + profile + ".wasm"));
const normal = (module, name) => {
  const { value } = b.getExportInfo(module.getExport(name));
  const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
  const ids = new Map();
  // Dropping an unused global or helper can renumber Wasm IDs.
  return body.replace(/\((global\.get|global\.set|call) (\$[^\s)]+)/g, (_, op, id) => {
    const key = (op === "call" ? "function" : "global") + id;
    if (!ids.has(key)) ids.set(key, ids.size);
    return "(" + op + " $" + ids.get(key);
  });
};
const selected = read("selected"), word = read("word"), control = read("control");
for (const name of ["bitmapDifference", "pcmResidual", "raidParity"]) {
  const body = normal(selected, name);
  assert.match(body, /\(memory\.size\b/, name);
  assert.doesNotMatch(body, /\(call\s/, name);
  assert.equal(body, normal(word, name), name);
}
for (const name of ["pcmMix", "lumaBlend"])
  assert.equal(normal(selected, name), normal(control, name), name);
for (const module of [selected, word, control]) module.dispose();
JS
    node corpora/check.mjs "$out/modules/plain.wasm" "$out/modules/selected.wasm"
    node corpora/stream-order/traps.mjs --prime-heap --large-groups \
      "$out/modules/plain.wasm" "$out/modules/selected.wasm"
    ;;
  cohort-build)
    arch=${2:?arm64 or x64}
    case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
    root="$out/cohort/$arch"
    mkdir -p "$root"
    for profile in plain hand portable control; do
      (
        input=corpora/applications/index.ts
        unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_WORD_CURSOR_MAPS AS_SIMD_WORD_CURSOR_LAYOUT
        set -- --disable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          hand) input=corpora/handwritten/index.ts; set -- --enable simd ;;
          control) export AS_SIMD_WORD_CURSOR_MAPS=0 ;;
        esac
        node_modules/.bin/asc "$input" --config none --exportRuntime -O3 "$@" -o "$root/$profile.wasm"
        if [ "$profile" = portable ] || [ "$profile" = control ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$root/$profile.wasm"
        fi
      )
    done
    node corpora/check.mjs "$root/plain.wasm" "$root/hand.wasm" "$root/portable.wasm" "$root/control.wasm"
    node --input-type=module - "$arch" "$root" <<'JS'
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const [arch, root] = process.argv.slice(2);
const sha256 = Object.fromEntries(["plain", "hand", "portable", "control"].map(profile =>
  [profile, createHash("sha256").update(readFileSync(root + "/" + profile + ".wasm")).digest("hex")]));
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const asc = execFileSync("node_modules/.bin/asc", ["--version"], { encoding: "utf8" }).trim();
writeFileSync(root + "/manifest.json", JSON.stringify({ arch, commit, asc, sha256 }, null, 2) + "\n");
JS
    ;;
  cohort-measure)
    arch=${2:?arm64 or x64}
    output=${3:?results directory}
    export AS_SIMD_COHORT_DIR="$out/cohort/$arch" AS_SIMD_COHORT_PORTABLE=1 AS_SIMD_COHORT_SWAR=0
    export AS_SIMD_COHORT_ALTERNATIVES=control AS_SIMD_COHORT_ROUND_BYTES=4194304
    for phase in 0 1; do
      export AS_SIMD_BUFFER_PHASE="$phase"
      for engine in v8 jsc wago; do
        sh corpora/cohort/measure.sh "$arch" "$out/input.bin" "$output/phase-$phase" "$engine" "$out/runner/wago"
        node corpora/cohort/report.mjs "$arch" "$out/input.bin" "$output/phase-$phase" "$engine" \
          > "$output/phase-$phase/$engine-summary.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
