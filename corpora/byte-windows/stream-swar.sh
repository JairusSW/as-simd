#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root=build/word-window-stream
round_bytes=4194304
wago_round_bytes=$round_bytes
profiles="native control hand stream"
asc=node_modules/.bin/asc
indexed_portable=${AS_SIMD_INDEXED_PORTABLE_CAPTURE:-0}
case "$action" in
  *-pairs) root=build/word-window-pairs; profiles="$profiles pairs" ;;
  *-ordered) root=build/word-window-ordered; profiles="native control hand pairs ordered shift" ;;
  *-portable) root=build/word-window-portable; profiles="native control hand ordered shift loads" ;;
  *-cutoff) root=build/word-window-cutoff ;;
  *-indexed) root=build/word-window-indexed; wago_round_bytes=16777216 ;;
  *-indexed-tail) root=build/word-window-indexed-tail; wago_round_bytes=16777216; profiles="native stream ordered" ;;
esac
if [ "$indexed_portable" = 1 ]; then
  case "$action" in *-portable) root=build/word-window-indexed-portable ;; *) exit 2 ;; esac
fi

case "$action" in
  verify-portable)
    unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_WORD_WINDOWS AS_SIMD_WORD_WINDOW_PAIR_LOADS
    unset AS_SIMD_WORD_EXTREMA_BORROW AS_SIMD_WORD_INDEXED_WINDOWS AS_SIMD_WORD_INDEXED_WINDOW_TAIL
    suites="three live"
    if [ "$indexed_portable" = 1 ]; then suites=three; fi
    for suite in $suites; do
      src=index
      if [ "$suite" = live ]; then src=stream-swar-live; fi
      if [ "$indexed_portable" = 1 ]; then src=indexed-portable; fi
      dir="$root/$suite/$arch-v8"
      "$asc" "corpora/byte-windows/$src.ts" --config none --disable simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$dir/default.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/default.wasm"
      if [ "$suite" = three ]; then cmp "$dir/loads.wasm" "$dir/default.wasm"; fi
      for bounds in --bands --large; do
        node corpora/byte-windows/check-native.mjs "$bounds" "$dir/native.wasm" "$dir/default.wasm"
      done
    done
    if [ "$indexed_portable" = 1 ]; then
      src=corpora/byte-windows/indexed-portable-ranges.ts
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime -o "$root/range-native.wasm"
      "$asc" "$src" --config none --disable simd -O3 --exportRuntime --transform ./transform \
        -o "$root/range-auto.wasm" -t "$root/range-auto.wat"
      wasm-tools validate --features all,-simd,-relaxed-simd "$root/range-auto.wasm"
      awk '/^ \(func / { active = $2 ~ /indexed-portable-ranges\// ? $2 : "" }
           active && /__as_simd_wordsWindow[0-9]+/ { rewritten[active] = 1 }
           END { exit !(length(rewritten) == 3) }' "$root/range-auto.wat"
      for runtime in node "${AS_SIMD_BUN:-bun}"; do
        "$runtime" corpora/byte-windows/check-indexed-portable-ranges.mjs "$root/range-native.wasm" "$root/range-auto.wasm"
      done
    fi
    ;;
  build|build-pairs|build-ordered|build-portable|build-indexed|build-indexed-tail)
    suites="three wide live"
    lowering="control hand stream"
    if [ "$action" = build-pairs ]; then
      suites="three live"
      lowering="$lowering pairs"
    fi
    case "$action" in
      build-ordered) suites="three live"; lowering="control hand pairs ordered shift" ;;
      build-portable)
        suites="three live"
        if [ "$indexed_portable" = 1 ]; then suites=three; fi
        lowering="control hand ordered shift loads" ;;
      build-indexed) suites=wide ;;
      build-indexed-tail) suites=wide; lowering="stream ordered" ;;
    esac
    for suite in $suites; do
      case "$suite" in
        three) src=index; hand=hand ;;
        wide) src=wide; hand=wide-swar-hand ;;
        live) src=stream-swar-live ;;
      esac
      case "$action" in build-indexed*) src=wide-indexed ;; esac
      if [ "$indexed_portable" = 1 ]; then src=indexed-portable; fi
      for engine in v8 jsc wago; do
        dir="$root/$suite/$arch-$engine"
        mkdir -p "$dir"
        "$asc" "corpora/byte-windows/$src.ts" --config none --enable simd -O3 --use HAND=0 --exportRuntime \
          -o "$dir/native.wasm"
        for profile in $lowering; do
          input=$src
          schedule=0
          indexed=0
          ordered=0
          pair_loads=0
          borrow=${AS_SIMD_WORD_EXTREMA_BORROW-}
          case "$profile:$suite" in
            hand:live) continue ;;
            hand:*) input=$hand ;;
            stream:*) schedule=stream ;;
            pairs:*) schedule=pairs ;;
            ordered:*)
              if [ "$action" = build-ordered ] || [ "$action" = build-portable ]; then schedule=ordered-pairs; else schedule=stream; ordered=1; fi ;;
            shift:*) schedule=ordered-pairs; borrow=shift ;;
            loads:*) schedule=ordered-pairs; borrow=shift; pair_loads=1 ;;
          esac
          case "$action:$profile" in build-indexed*:stream|build-indexed-tail:ordered) indexed=1 ;; esac
          if [ "$indexed_portable" = 1 ] && [ "$schedule" = ordered-pairs ]; then
            indexed=1
            ordered=1
          fi
          set --
          if [ -n "$borrow" ]; then set -- "AS_SIMD_WORD_EXTREMA_BORROW=$borrow"; fi
          (
            if [ "$action" = build-portable ]; then
              unset AS_SIMD_TARGET AS_SIMD_ENGINE
            else
              export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
            fi
            env AS_SIMD_WORD_WINDOWS="$schedule" AS_SIMD_WORD_INDEXED_WINDOWS="$indexed" \
              AS_SIMD_WORD_INDEXED_WINDOW_TAIL="$ordered" AS_SIMD_WORD_WINDOW_PAIR_LOADS="$pair_loads" "$@" \
              "$asc" "corpora/byte-windows/$input.ts" --config none --disable simd -O3 --use HAND=0 \
                --exportRuntime --transform ./transform -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
          )
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        done
        if [ "$action" = build-ordered ]; then
          awk '/__as_simd_wordsWindow[0-9]+/ { stream = 1 } /i64.load offset=10/ { exact = 1 }
               END { exit !(stream && exact) }' "$dir/ordered.wat"
          for bounds in --bands --large; do
            node corpora/byte-windows/check-native.mjs "$bounds" "$dir/native.wasm" "$dir/control.wasm" \
              "$dir/pairs.wasm" "$dir/ordered.wasm" "$dir/shift.wasm"
          done
          continue
        fi
        if [ "$action" = build-portable ]; then
          for bounds in --bands --large; do
            node corpora/byte-windows/check-native.mjs "$bounds" "$dir/native.wasm" "$dir/control.wasm" \
              "$dir/ordered.wasm" "$dir/shift.wasm" "$dir/loads.wasm"
          done
          continue
        fi
        rg -q '__as_simd_wordsWindow[0-9]+' "$dir/stream.wat"
        if [ "$action" = build-indexed ]; then
          test "$(rg -o '__as_simd_wordsWindow[0-9]+' "$dir/stream.wat" | sort -u | wc -l)" -eq 3
          if [ "$arch" = arm64 ]; then
            env -u AS_SIMD_WORD_WINDOWS -u AS_SIMD_WORD_INDEXED_WINDOWS -u AS_SIMD_WORD_INDEXED_STREAMS \
              AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_INDEXED_WINDOW_TAIL=0 \
              "$asc" "corpora/byte-windows/$src.ts" --config none --disable simd -O3 --use HAND=0 \
                --exportRuntime --transform ./transform -o "$dir/default.wasm"
            cmp "$dir/stream.wasm" "$dir/default.wasm"
          fi
        fi
        if [ "$action" = build-indexed-tail ]; then
          if [ "$arch" = arm64 ]; then
            env -u AS_SIMD_WORD_WINDOWS -u AS_SIMD_WORD_INDEXED_WINDOWS -u AS_SIMD_WORD_INDEXED_STREAMS \
              -u AS_SIMD_WORD_INDEXED_WINDOW_TAIL AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              "$asc" "corpora/byte-windows/$src.ts" --config none --disable simd -O3 --use HAND=0 \
                --exportRuntime --transform ./transform -o "$dir/default.wasm"
            cmp "$dir/ordered.wasm" "$dir/default.wasm"
          fi
          for filter in minimum5 maximum7 signedMaximum7; do
            awk -v name="$filter" '/^ \(func / { active = index($2, "/wide-indexed/" name) > 0; found += active }
              active && /call \$[^ ]*\/(__new|loadInto|v128\.load)/ { bad = 1 }
              END { exit !(found == 1 && !bad) }' "$dir/ordered.wat"
          done
          node corpora/byte-windows/check-native.mjs --wide "$dir/native.wasm" "$dir/stream.wasm" "$dir/ordered.wasm"
          node corpora/byte-windows/check-native.mjs --wide --large "$dir/native.wasm" "$dir/stream.wasm" "$dir/ordered.wasm"
          continue
        fi
        set --
        if [ "$suite" != three ]; then set -- --wide; fi
        set -- "$@" "$dir/native.wasm" "$dir/control.wasm" "$dir/stream.wasm"
        if [ "$suite" != live ]; then set -- "$@" "$dir/hand.wasm"; fi
        if [ "$action" = build-pairs ]; then
          if cmp -s "$dir/stream.wasm" "$dir/pairs.wasm"; then
            echo "Expected the paired schedule to change $arch/$engine/$suite" >&2
            exit 1
          fi
          set -- "$@" "$dir/pairs.wasm"
        fi
        node corpora/byte-windows/check-native.mjs "$@"
      done
    done
    ;;
  verify-default)
    test "$arch" = arm64
    for suite in three wide; do
      src=wide
      if [ "$suite" = three ]; then src=index; fi
      for engine in v8 jsc wago; do
        dir="$root/$suite/$arch-$engine"
        reference=stream
        if [ "$suite" = three ] && [ "$engine" != wago ]; then
          reference=cutoff
          AS_SIMD_WORD_WINDOWS=large-pairs AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            "$asc" "corpora/byte-windows/$src.ts" --config none --disable simd -O3 --use HAND=0 --exportRuntime \
              --transform ./transform -o "$dir/$reference.wasm"
        fi
        env -u AS_SIMD_WORD_WINDOWS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" "corpora/byte-windows/$src.ts" --config none --disable simd -O3 --use HAND=0 --exportRuntime \
            --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/$reference.wasm" "$dir/default.wasm"
      done
    done
    ;;
  build-cutoff)
    test "$arch" = arm64
    for engine in v8 jsc; do
      dir="$root/$arch-$engine"
      mkdir -p "$dir"
      "$asc" corpora/byte-windows/index.ts --config none --enable simd -O3 --exportRuntime -o "$dir/native.wasm"
      for profile in previous cutoff; do
        schedule=previous
        if [ "$profile" = cutoff ]; then schedule=large-pairs; fi
        AS_SIMD_WORD_WINDOWS="$schedule" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" corpora/byte-windows/index.ts --config none --disable simd -O3 --exportRuntime \
          --transform ./transform -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
      done
      env -u AS_SIMD_WORD_WINDOWS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" corpora/byte-windows/index.ts --config none --disable simd -O3 --exportRuntime \
          --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/cutoff.wasm" "$dir/default.wasm"
      awk '/^ \(func / { window = /\/(maximum|minimum) \(param / }
           window && /i32.const 4096$/ { cutoffs++ }
           END { exit !(cutoffs == 2) }' "$dir/cutoff.wat"
      node corpora/byte-windows/check-native.mjs --large "$dir/native.wasm" "$dir/previous.wasm" "$dir/cutoff.wasm"
    done
    ;;
  measure-cutoff)
    input=${3:?payload}
    out="$root/results"
    mkdir -p "$out"
    for engine in v8 jsc; do
      case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
      dir="$root/$arch-$engine"
      for size in 4096 65520 65536 65552 1048576; do
        for order in forward reverse; do
          if [ "$order" = forward ]; then set -- previous cutoff; else set -- cutoff previous; fi
          "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" "$round_bytes" \
            > "$out/$arch-$engine-previous-to-cutoff-$order-$size.jsonl"
        done
      done
    done
    ;;
  check|measure|check-pairs|measure-pairs|check-ordered|measure-ordered|check-portable|measure-portable|check-indexed|measure-indexed|check-indexed-tail|measure-indexed-tail)
    input=${3:?payload}
    wago=${4:?Wago window runner}
    suites="three wide"
    trial=stream
    controls="native control hand"
    sizes="65536 1048576"
    case "$action" in
      *-pairs) suites=three; trial=pairs; controls="$controls stream" ;;
      *-ordered) suites=three; trial=ordered; controls="$controls pairs"; sizes="1024 65536 1048576" ;;
      *-portable) suites=three; trial="ordered shift loads"; sizes="1024 65536 1048576" ;;
      *-indexed) suites=wide ;;
      *-indexed-tail) suites=wide; trial=ordered; controls="native stream"; sizes="112 1008 1048576" ;;
    esac
    for suite in $suites; do
      out="$root/$suite/results"
      mkdir -p "$out"
      for engine in v8 jsc wago; do
        dir="$root/$suite/$arch-$engine"
        case "$engine" in v8) runtime=node ;; jsc) runtime=${AS_SIMD_BUN:-bun} ;; esac
        if [ "${action#check}" != "$action" ]; then
          if [ "$engine" = wago ]; then
            AS_SIMD_WINDOW_SUITE="$suite" "$wago" "$dir" "$input" check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 $profiles
          fi
          continue
        fi
        for size in $sizes; do
          for order in forward reverse; do
            if [ "$engine" = wago ]; then
              AS_SIMD_WINDOW_SUITE="$suite" AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$wago_round_bytes" \
                "$wago" "$dir" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 $profiles \
                > "$out/$arch-$engine-$order-$size.jsonl"
            else
              variants=$trial
              if [ "$action" = measure-ordered ]; then variants="$variants shift"; fi
              for variant in $variants; do
                for base in $controls; do
                  if [ "$order" = forward ]; then set -- "$base" "$variant"; else set -- "$variant" "$base"; fi
                  "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" "$round_bytes" \
                    > "$out/$arch-$engine-$base-to-$variant-$order-$size.jsonl"
                done
              done
            fi
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
