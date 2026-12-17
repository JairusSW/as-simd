#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/vector-equality
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
case "${1:-}" in
  --sparse-fields-selected|--sparse-fields-packed-mixed)
  engine=${2:?pass v8, jsc or wago}
  target=${3:-arm64}
  packed_mixed=0
  if [ "$1" = "--sparse-fields-packed-mixed" ]; then
    packed_mixed=1
    out="$out/packed-mixed"
  fi
  out="$out/sparse-fields-selected-$target-$engine"
  mkdir -p "$out"
  for profile in plain shipping selected; do
    set -- --transform ./transform
    export AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine"
    unset AS_SIMD_SPARSE_RECORD_COUNT AS_SIMD_NATIVE_RECORD_COUNT
    if [ "$profile" = plain ]; then set --; fi
    if [ "$packed_mixed" = 1 ]; then
      if [ "$profile" = selected ]; then export AS_SIMD_NATIVE_RECORD_COUNT=packed-mixed8; fi
    elif [ "$profile" = shipping ]; then
      export AS_SIMD_SPARSE_RECORD_COUNT=0
    fi
    node_modules/.bin/asc corpora/vector-equality/sparse-fields.ts --config none --enable simd -O3 \
      --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  done
  node corpora/vector-equality/check-sparse-fields.mjs "$out" "$engine" "$target" "$packed_mixed"
  exit
  ;;
  --sparse-fields|--sparse-fields-trimmed|--sparse-fields-trim32|--sparse-fields-candidates)
  target=${2:?pass target architecture}
  engine=${3:?pass v8, jsc or wago}
  suite=${1#--}
  out="$out/$suite-$target-$engine"
  mkdir -p "$out"
  profiles="plain narrow8 words8 mixed8"
  if [ "$suite" = sparse-fields-trimmed ]; then profiles="plain words8 hand trim8"; fi
  if [ "$suite" = sparse-fields-trim32 ]; then profiles="plain words8 hand trim8 trim32"; fi
  if [ "$suite" = sparse-fields-candidates ]; then profiles="plain shipping hand mixed8 trim32"; fi
  for profile in $profiles; do
    set -- --transform ./transform
    source=corpora/vector-equality/sparse-fields.ts
    unset AS_SIMD_NATIVE_RECORD_COUNT
    case "$profile" in
      plain) set -- ;;
      hand) set --; source=corpora/vector-equality/sparse-fields-hand.ts ;;
      shipping) ;;
      *) export AS_SIMD_NATIVE_RECORD_COUNT="$profile" ;;
    esac
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc "$source" --config none --enable simd -O3 \
        --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  done
  node corpora/vector-equality/check-sparse-fields.mjs "$out" "$suite"
  exit
  ;;
  --sampled-auto-mixed|--sampled-adaptive)
  target=${2:?pass target architecture}
  engine=${3:?pass v8, jsc or wago}
  suite=${1#--}
  controls="$out/sampled-mixed-$target-$engine"
  if [ "$suite" = sampled-adaptive ]; then controls="$out/sampled-auto-mixed-$target-$engine"; fi
  out="$out/$suite-$target-$engine"
  mkdir -p "$out"
  cp "$controls/plain.wasm" "$controls/native-auto.wasm" "$controls/swar-auto.wasm" "$out/"
  if [ "$suite" = sampled-adaptive ]; then
    cp "$controls/mixed8.wasm" "$out/"
    schedules="field-adaptive shuffle4 narrow8"
    reference=mixed8
  else
    cp "$controls/mixed4.wasm" "$out/"
    schedules="words8 mixed8"
    reference=mixed4
  fi
  for schedule in $schedules; do
    (
      if [ "$target" = x64 ]; then export AS_SIMD_CROSS_WIDTH_EQUALITY=1; fi
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_RECORD_COUNT="$schedule" \
        node_modules/.bin/asc corpora/vector-equality/sampled.ts --config none --enable simd -O3 \
          --use HAND=0 --exportRuntime --transform ./transform -o "$out/$schedule.wasm" -t "$out/$schedule.wat"
    )
    loops=4
    if [ "$schedule" = field-adaptive ]; then loops=8; fi
    test "$(rg -c '^ *loop .*as-simd-native-record-count' "$out/$schedule.wat")" -eq "$loops"
  done
  set -- "$out/plain.wasm" "$out/native-auto.wasm" "$out/swar-auto.wasm" "$out/$reference.wasm"
  for schedule in $schedules; do set -- "$@" "$out/$schedule.wasm"; done
  node corpora/check.mjs "$@"
  if [ "$suite" = sampled-adaptive ]; then
    node corpora/vector-equality/check-sampled-ranges.mjs "$out"
    if [ "$target" = arm64 ] || { [ "$target" = x64 ] && [ "$engine" = wago ]; }; then
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/vector-equality/sampled.ts \
        --config none --enable simd -O3 --use HAND=0 --exportRuntime --transform ./transform -o "$out/selected.wasm"
      selected=shuffle4
      if [ "$target" = arm64 ] && [ "$engine" = wago ]; then selected=field-adaptive; fi
      cmp "$out/$selected.wasm" "$out/selected.wasm"
    fi
  fi
  exit
  ;;
  --sampled-mixed)
  target=${2:?pass target architecture}
  engine=${3:?pass v8, jsc or wago}
  controls="$out/sampled-helpers-$target-$engine"
  out="$out/sampled-mixed-$target-$engine"
  mkdir -p "$out"
  cp "$controls/plain.wasm" "$controls/native-auto.wasm" "$out/"
  cp "$controls/auto.wasm" "$out/swar-auto.wasm"
  schedule=0
  for profile in vector4 gp4 mixed4; do
    node_modules/.bin/asc corpora/vector-equality/sampled-mixed.ts --config none --enable simd -O3 \
      --use SCHEDULE="$schedule" --exportRuntime -o "$out/$profile.wasm" -t "$out/$profile.wat"
    schedule=$((schedule + 1))
  done
  node corpora/check.mjs "$out/plain.wasm" "$out/native-auto.wasm" "$out/swar-auto.wasm" \
    "$out/vector4.wasm" "$out/gp4.wasm" "$out/mixed4.wasm"
  node --input-type=module - "$out" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
for (const [profile, vectorLoads, wordLoads] of [["vector4", 8, 0], ["gp4", 0, 16], ["mixed4", 4, 8]]) {
  const wat = readFileSync(`${process.argv[2]}/${profile}.wat`, "utf8");
  for (const kernel of ["alpha", "depth", "timestamp", "codeUnitPage"]) {
    const body = wat.split(/^ \(func /m).find(text => text.split(" ", 1)[0].endsWith("/" + kernel));
    const group = /^( +)loop [^\n]+\n([\s\S]*?)^\1end$/m.exec(body)?.[2];
    assert.ok(group, `${profile}/${kernel}`);
    assert.deepEqual([group.match(/v128\.load/g)?.length ?? 0, group.match(/i64\.load/g)?.length ?? 0],
      [vectorLoads, wordLoads], `${profile}/${kernel}`);
  }
}
NODE
  exit
  ;;
  --sampled|--sampled-helpers)
  target=${2:?pass target architecture}
  engine=${3:?pass v8, jsc or wago}
  suite=${1#--}
  out="$out/$suite-$target-$engine"
  mkdir -p "$out"
  for profile in plain control auto native-auto hand; do
    simd=--disable; sampled=0; hand=0; nativeCount=0; wordBatch=0; wordHelpers=0
    set -- --transform ./transform
    case "$profile" in
      plain) simd=--enable; set -- ;;
      auto) sampled=1; wordBatch=8; wordHelpers=1 ;;
      native-auto)
        simd=--enable; sampled=1; nativeCount=narrow4
        ;;
      hand) hand=1; set -- ;;
    esac
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_FULL_MASKS=1 AS_SIMD_WHOLE_EQUALITY=1 \
      AS_SIMD_NATIVE_RECORD_COUNT="$nativeCount" AS_SIMD_WORD_EQUALITY_BATCH="$wordBatch" \
      AS_SIMD_WORD_EQUALITY_HELPERS="$wordHelpers" \
      AS_SIMD_CROSS_WIDTH_EQUALITY="$sampled" node_modules/.bin/asc corpora/vector-equality/sampled.ts \
      --config none "$simd" simd -O3 --use HAND="$hand" --exportRuntime "$@" \
      -o "$out/$profile.wasm" -t "$out/$profile.wat"
    if [ "$simd" = --disable ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"; fi
  done
  node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/native-auto.wasm" "$out/hand.wasm"
  if [ "$suite" = sampled-helpers ]; then
    node --input-type=module - "$out/auto.wat" <<'NODE'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const functions = readFileSync(process.argv[2], "utf8").split(/^ \(func /m);
for (const kernel of ["alpha", "depth", "timestamp", "codeUnitPage"]) {
  const body = functions.find(text => text.split(" ", 1)[0].endsWith("/" + kernel));
  assert.match(body, /loop .*as-simd-record-batch/);
  assert.doesNotMatch(body, /call .*__new|global\.set .*itcms\/total/);
}
NODE
  fi
  if [ "$target" = arm64 ]; then
    if [ "$suite" = sampled-helpers ]; then
      AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/vector-equality/sampled.ts \
        --config none --disable simd -O3 --use HAND=0 --exportRuntime --transform ./transform -o "$out/selected.wasm"
      cmp "$out/auto.wasm" "$out/selected.wasm"
    fi
  fi
  exit
  ;;
  --swar-full|--swar-helpers|--swar-batch[248]|--swar-batch16)
  # Keep the original two-input comparison sweeps reproducible.
  export AS_SIMD_WORD_MASKED_RECORDS=0
  target=${2:?pass target architecture}
  engine=${3:?pass v8, jsc or wago}
  profile_set=${1#--swar-}
  out="$out/$profile_set-$target-$engine"
  mkdir -p "$out"
  for profile in plain direct control auto hand; do
    simd=--disable; optimize=1; full=0; hand=0; helpers=0; batch=0
    set -- --transform ./transform
    case "$profile" in
      plain) simd=--enable; set -- ;;
      direct) optimize=0 ;;
      auto) full=1 ;;
      hand) hand=2 ;;
    esac
    if [ "$profile_set" = helpers ]; then
      case "$profile" in
        control) full=1 ;;
        auto) helpers=1 ;;
      esac
    fi
    case "$profile_set/$profile" in
      batch*/control) full=1; helpers=1 ;;
      batch*/auto) helpers=1; batch=${profile_set#batch} ;;
    esac
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_FULL_MASKS="$full" \
      AS_SIMD_WORD_EQUALITY_HELPERS="$helpers" AS_SIMD_WORD_EQUALITY_BATCH="$batch" \
      node_modules/.bin/asc corpora/vector-equality/index.ts --config none "$simd" simd -O3 --use HAND="$hand" \
      --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
    if [ "$profile" != plain ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"; fi
  done
  if [ "$profile_set/$target" = helpers/arm64 ]; then
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_EQUALITY_BATCH=0 \
      node_modules/.bin/asc corpora/vector-equality/index.ts --config none --disable simd -O3 --use HAND=0 \
      --exportRuntime --transform ./transform -o "$out/default.wasm"
    cmp "$out/auto.wasm" "$out/default.wasm"
  fi
  if [ "$profile_set/$target" = batch8/arm64 ]; then
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc corpora/vector-equality/index.ts --config none --disable simd -O3 --use HAND=0 \
      --exportRuntime --transform ./transform -o "$out/default.wasm"
    cmp "$out/auto.wasm" "$out/default.wasm"
  fi
  node corpora/check.mjs "$out/plain.wasm" "$out/direct.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/hand.wasm"
  exit
  ;;
esac
for mode in plain off on hand late combined gp mix vectors; do
  hand=0; on=0; late=0
  set -- --transform ./transform
  case $mode in plain) set -- ;; on) on=1 ;; hand) hand=1 ;; gp) hand=2; set -- ;; mix) hand=3; set -- ;; vectors) hand=4; set -- ;; late) late=1 ;; combined) late=1; on=1 ;; esac
  AS_SIMD_SCHEDULE_EQUALITY=0 AS_SIMD_LATE_LOOPS=$late AS_SIMD_WHOLE_EQUALITY=$on node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
root=$PWD
pkg=${UTF_AS_DIR:-$root/../utf-as}
mkdir -p "$out/node_modules"
ln -sfn "$pkg" "$out/node_modules/utf-as"
ln -sfn "$root" "$out/node_modules/as-simd"
cp corpora/vector-equality/installed.ts "$out/installed.ts"
for mode in plain off on late combined; do
  on=0; late=0; set -- --transform as-simd
  case $mode in plain) set -- ;; on) on=1 ;; late) late=1 ;; combined) late=1; on=1 ;; esac
  (cd "$out"; AS_SIMD_SCHEDULE_EQUALITY=0 AS_SIMD_LATE_LOOPS=$late AS_SIMD_WHOLE_EQUALITY=$on "$root/node_modules/.bin/asc" installed.ts --config none --enable simd --exportRuntime -O3 "$@" -o "utf-$mode.wasm" -t "utf-$mode.wat")
done
node corpora/vector-equality/utf.mjs "$out/utf-plain.wasm" "$out/utf-off.wasm" "$out/utf-on.wasm" "$out/utf-late.wasm" "$out/utf-combined.wasm" --verify
node corpora/vector-equality/check.mjs
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/x64.wasm" -t "$out/x64.wat"
cmp "$out/x64.wasm" "$out/combined.wasm"
node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/portable-default.wasm"
cmp "$out/portable-default.wasm" "$out/combined.wasm"
for mode in plain x64; do
  set --
  if [ "$mode" = x64 ]; then set -- --transform ./transform; fi
  AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/vector-equality/live.ts --config none --enable simd -O3 "$@" -o "$out/live-$mode.wasm"
done
node corpora/vector-equality/live.mjs
