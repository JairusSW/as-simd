#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-adler-word-group}
export AS_SIMD_ADLER_NARROW_REDUCTIONS=0
case "$suite" in
  adler-word-group) profiles="plain control auto deferred hand mix-control mixed" ;;
  adler-word-batch) profiles="plain control auto hand" ;;
  adler-word-wide) profiles="plain native hand control auto" ;;
  adler-bulk-copy) profiles="plain native previous control auto paired" ;;
  adler-indexed-copy) profiles="plain native control auto paired bulk" ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do
    hand=0
    schedule=0
    gp=0
    fuse=0
    indexed=0
    forward=1
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) hand=3; set -- --enable simd ;;
      auto) schedule=16 ;;
      deferred) schedule=defer16 ;;
      hand) hand=4 ;;
      mix-control) set -- --enable simd --transform ./transform ;;
      mixed) gp=1; set -- --enable simd --transform ./transform ;;
    esac
    if [ "$suite" = adler-word-batch ]; then
      case "$profile" in
        control) schedule=defer16; if [ "$engine" = jsc ]; then schedule=16; fi ;;
        auto) schedule=defer64 ;;
      esac
    fi
    if [ "$suite" = adler-bulk-copy ]; then
      schedule=defer64
      case "$profile" in
        auto) fuse=1; set -- "$@" --use AS_SIMD_ADLER_BULK_COPY=1 ;;
        paired) fuse=paired; set -- "$@" --use AS_SIMD_ADLER_BULK_COPY=1 ;;
        control) set -- "$@" --use AS_SIMD_ADLER_BULK_COPY=1 ;;
      esac
    fi
    if [ "$suite" = adler-indexed-copy ]; then
      schedule=defer64
      forward=0
      case "$profile" in
        auto) indexed=1 ;;
        paired) indexed=1; fuse=paired ;;
        bulk)
          if [ "$engine" != wago ]; then fuse=1; fi
          set -- "$@" --use AS_SIMD_ADLER_BULK_COPY=1 ;;
      esac
    fi
    if [ "$suite" = adler-word-wide ]; then
      case "$profile" in
        control|auto)
          schedule=defer64; indexed=1; forward=0
          if [ "$profile" = auto ]; then schedule=defer128; fi
          if [ "$engine" = wago ]; then fuse=paired; fi ;;
      esac
    fi
    for entry in word-group encode; do
      file=$entry
      if [ "$entry" = word-group ]; then file=app; fi
      if [ "$profile" = native ]; then
        (
          if [ "$suite" = adler-word-wide ]; then unset AS_SIMD_ADLER_NARROW_REDUCTIONS; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/zlib/$entry.ts" \
          --config none -O3 --use HAND=0 --exportRuntime --enable simd --transform ./transform -o "$out/$file-$profile.wasm"
        )
        continue
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ADLER_WORD_GROUP="$schedule" \
        AS_SIMD_ADLER_SCHEDULE=mix4 AS_SIMD_ADLER_SCAN_GROUPS=1 AS_SIMD_ADLER_GP_PAIR_WEIGHTS="$gp" \
        AS_SIMD_FORWARD_WORD_BULK="$forward" AS_SIMD_BULK_COPY_CHECKSUM="$fuse" AS_SIMD_INDEXED_COPY_CHECKSUM="$indexed" \
        node_modules/.bin/asc "corpora/zlib/$entry.ts" \
          --config none -O3 --use "HAND=$hand" --exportRuntime "$@" -o "$out/$file-$profile.wasm"
    done
    case "$profile" in
      plain|native|mix-control|mixed) ;;
      *) wasm-tools validate --features all,-simd,-relaxed-simd "$out/app-$profile.wasm" ;;
    esac
  done
  if [ "$suite" = adler-word-wide ]; then
    for file in app encode; do
      if cmp -s "$out/$file-auto.wasm" "$out/$file-control.wasm"; then exit 1; fi
      wasm-tools print "$out/$file-auto.wasm" > "$out/$file-auto.wat"
      rg -q 'i64\.store offset=120' "$out/$file-auto.wat"
    done
    node corpora/zlib/check.mjs "$out" $profiles
    node corpora/zlib/check-adler-scan.mjs "$out" $profiles
    node corpora/zlib/check-fused.mjs auto control "$out"
    if [ "$arch" = arm64 ]; then (
      unset AS_SIMD_ADLER_WORD_GROUP AS_SIMD_FORWARD_WORD_BULK AS_SIMD_BULK_COPY_CHECKSUM AS_SIMD_INDEXED_COPY_CHECKSUM
      selected=control
      if [ "$engine" = wago ]; then selected=auto; fi
      for entry in word-group encode; do
        file=$entry
        if [ "$entry" = word-group ]; then file=app; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/zlib/$entry.ts" \
          --config none -O3 --use HAND=0 --exportRuntime --disable simd --transform ./transform -o "$out/$file-default.wasm"
        cmp "$out/$file-default.wasm" "$out/$file-$selected.wasm"
      done
    ) fi
    continue
  fi
  if [ "$suite" = adler-indexed-copy ]; then
    for file in app encode; do
      wasm-tools print "$out/$file-auto.wasm" > "$out/$file-auto.wat"
      rg -q 'i64.store offset=56' "$out/$file-auto.wat"
    done
    node corpora/zlib/check.mjs "$out" $profiles
    node corpora/zlib/check-adler-scan.mjs "$out" $profiles
    node corpora/zlib/check-fused.mjs auto control "$out"
    node corpora/zlib/check-fused.mjs paired control "$out"
    if [ "$arch" = arm64 ]; then
      (
        unset AS_SIMD_ADLER_WORD_GROUP AS_SIMD_FORWARD_WORD_BULK AS_SIMD_BULK_COPY_CHECKSUM AS_SIMD_INDEXED_COPY_CHECKSUM
        selected=auto
        if [ "$engine" = wago ]; then selected=paired; export AS_SIMD_ADLER_WORD_GROUP=defer64; fi
        for entry in word-group encode; do
          file=$entry
          if [ "$entry" = word-group ]; then file=app; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/zlib/$entry.ts" \
            --config none -O3 --use HAND=0 --exportRuntime --disable simd --transform ./transform -o "$out/$file-default.wasm"
          cmp "$out/$file-default.wasm" "$out/$file-$selected.wasm"
        done
      )
    fi
    continue
  fi
  if [ "$suite" = adler-bulk-copy ]; then
    for file in app encode; do
      if cmp -s "$out/$file-control.wasm" "$out/$file-auto.wasm" ||
          cmp -s "$out/$file-auto.wasm" "$out/$file-paired.wasm"; then
        echo "Expected fused bulk copy in $arch/$engine/$file" >&2
        exit 1
      fi
    done
    node corpora/zlib/check.mjs "$out" $profiles
    node corpora/zlib/check-adler-scan.mjs "$out" $profiles
    node corpora/zlib/check-fused.mjs auto control "$out"
    node corpora/zlib/check-fused.mjs paired control "$out"
    if [ "$arch" = arm64 ]; then
      (
        unset AS_SIMD_ADLER_WORD_GROUP AS_SIMD_BULK_COPY_CHECKSUM
        selected=auto
        if [ "$engine" = wago ]; then selected=control; export AS_SIMD_ADLER_WORD_GROUP=defer64; fi
        for entry in word-group encode; do
          file=$entry
          if [ "$entry" = word-group ]; then file=app; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc "corpora/zlib/$entry.ts" --config none -O3 --use HAND=0 \
              --use AS_SIMD_ADLER_BULK_COPY=1 --exportRuntime --disable simd --transform ./transform \
              -o "$out/$file-default.wasm"
          cmp "$out/$file-default.wasm" "$out/$file-$selected.wasm"
        done
      )
    fi
    continue
  fi
  if [ "$suite" = adler-word-batch ]; then
    if cmp -s "$out/app-control.wasm" "$out/app-auto.wasm"; then
      echo "Expected distinct Adler batches for $arch/$engine" >&2
      exit 1
    fi
    node corpora/zlib/check.mjs "$out" $profiles
    node corpora/zlib/check-adler-scan.mjs "$out" $profiles
    node corpora/zlib/check-fused.mjs auto control "$out"
    if [ "$arch" = arm64 ]; then
      (
        unset AS_SIMD_ADLER_WORD_GROUP AS_SIMD_ADLER_GP_PAIR_WEIGHTS AS_SIMD_ADLER_SCAN_GROUPS AS_SIMD_ADLER_SCHEDULE
        if [ "$engine" = wago ]; then export AS_SIMD_ADLER_WORD_GROUP=defer64; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FORWARD_WORD_BULK=1 \
          node_modules/.bin/asc corpora/zlib/word-group.ts --config none -O3 --use HAND=0 \
            --exportRuntime --disable simd --transform ./transform -o "$out/app-default.wasm"
        cmp "$out/app-default.wasm" "$out/app-auto.wasm"
      )
    fi
    continue
  fi
  if cmp -s "$out/app-control.wasm" "$out/app-auto.wasm" ||
     cmp -s "$out/app-control.wasm" "$out/app-deferred.wasm" ||
     cmp -s "$out/app-auto.wasm" "$out/app-deferred.wasm" ||
     cmp -s "$out/app-mix-control.wasm" "$out/app-mixed.wasm"; then
    echo "Expected distinct word groups for $arch/$engine" >&2
    exit 1
  fi
  node corpora/zlib/check.mjs "$out" plain control auto deferred hand mix-control mixed
  node corpora/zlib/check-adler-scan.mjs "$out" plain control auto deferred hand mix-control mixed
  for profile in auto deferred; do
    node corpora/zlib/check-fused.mjs "$profile" control "$out"
  done
  node corpora/zlib/check-fused.mjs mixed mix-control "$out"
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_ADLER_WORD_GROUP AS_SIMD_ADLER_GP_PAIR_WEIGHTS AS_SIMD_ADLER_SCAN_GROUPS AS_SIMD_ADLER_SCHEDULE
      selected=deferred
      schedule=defer16
      if [ "$engine" = jsc ]; then selected=auto; schedule=16; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FORWARD_WORD_BULK=1 \
        AS_SIMD_ADLER_WORD_GROUP="$schedule" \
        node_modules/.bin/asc corpora/zlib/word-group.ts --config none -O3 --use HAND=0 \
          --exportRuntime --disable simd --transform ./transform -o "$out/app-default.wasm"
      cmp "$out/app-default.wasm" "$out/app-$selected.wasm"
      if [ "$engine" = v8 ]; then
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/zlib/word-group.ts --config none -O3 --use HAND=0 \
            --exportRuntime --enable simd --transform ./transform -o "$out/app-default-mixed.wasm"
        cmp "$out/app-default-mixed.wasm" "$out/app-mixed.wasm"
      fi
    )
  fi
done
