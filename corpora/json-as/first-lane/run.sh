#!/bin/sh
set -eu
root=$(cd "${AS_SIMD_CLASSIC_DIR:-build/json-classic}" && pwd)
upstream="$root/upstream"
models="$root/models"
inputs="$upstream/assembly/__benches__/payloads"
out="$root/first-lane"
workloads="citm_catalog github_events poet twitter"
layouts="citm_catalog.min github_events.min poet.min twitter.min twitter.pretty"
setting=AS_SIMD_FIRST_LANE_WORDS
profiles="branch packed"
control=control
rebuild_native=0
events=${AS_SIMD_JSON_STRING_EVENTS_CORPUS:-0}
arch=${AS_SIMD_FIRST_LANE_ARCH:-arm64}
phases=all
phase_flags=--validate
phase_rows=3
if [ "$events" = 1 ] || [ "$events" = long ]; then
  out="$root/string-events"
  setting=AS_SIMD_JSON_STRING_EVENTS
  profiles="pair tail both"
  workloads="github_events poet twitter"
  layouts="github_events.min poet.min twitter.min twitter.pretty"
  rebuild_native=1
fi
if [ "$events" = escape ] || [ "$events" = escape-owned ]; then
  out="$root/string-escapes"
  setting=AS_SIMD_JSON_ESCAPES
  profiles="1"
  rebuild_native=1
  workloads="github_events gsoc-2018 poet twitter"
  layouts="github_events.min gsoc-2018.min poet.min twitter.min"
fi
if [ "$events" = escape-owned ]; then
  control=1
  profiles="owned"
fi
if [ "$events" = long ] || [ "$events" = exact ] || [ "$events" = closes ] || [ "$events" = tiles ] ||
  [ "$events" = escape-resume ] || [ "$events" = number-prefix ] || [ "$events" = owned-events ] || [ "$events" = clamped-events ]; then
  if [ "$events" = owned-events ] || [ "$events" = clamped-events ]; then
    out="$root/$events-$arch"
    profiles="owned-mask owned-nibbles"
    setting=AS_SIMD_JSON_STRING_EVENTS
    if [ "$events" = clamped-events ]; then
      profiles=1
      setting=AS_SIMD_CLAMPED_BYTE_SETS
    fi
    rebuild_native=1
    phases=parse
    phase_flags=--parse-only
    phase_rows=1
  elif [ "$events" = escape-resume ]; then
    out="$root/string-escape-resume"
    profiles=both
    setting=AS_SIMD_JSON_ESCAPE_RESUME
    rebuild_native=1
    phases=serialize
    phase_flags=--serialize-only
    phase_rows=1
  elif [ "$events" = closes ]; then
    out="$root/close-runs"
    profiles="run word"
    setting=AS_SIMD_JSON_CLOSE_RUNS
    rebuild_native=1
  elif [ "$events" = number-prefix ]; then
    out="$root/number-prefix"
    profiles="word peel"
    setting=AS_SIMD_JSON_NUMBER_PREFIX
    rebuild_native=1
  elif [ "$events" = long ]; then
    out="$root/string-events-long"
    profiles="long long-gp"
  elif [ "$events" = tiles ]; then
    out="$root/string-events-tiles"
    profiles="tiles tiles-gp"
    setting=AS_SIMD_JSON_STRING_EVENTS
    rebuild_native=1
  else
    out="$root/string-events-exact"
    profiles="exact"
    setting=AS_SIMD_JSON_STRING_EVENTS
    rebuild_native=1
  fi
  workloads=$(node -e 'for (const {name} of require(process.argv[1]).corpora) console.log(name)' \
    "$upstream/bench/simdjson/workloads.json")
  layouts=$(node -e 'for (const {name, layouts} of require(process.argv[1]).corpora)
    for (const layout of layouts) console.log(`${name}.${layout}`)' "$upstream/bench/simdjson/workloads.json")
fi
if [ "$events" = resume ]; then
  out="$root/string-events-resume"
  setting=AS_SIMD_JSON_STRING_EVENTS
  profiles=resume
  workloads="github_events gsoc-2018 poet twitter"
  layouts="github_events.min gsoc-2018.min poet.min twitter.min"
  rebuild_native=1
fi
out=${AS_SIMD_FIRST_LANE_OUT:-"$out"}
mkdir -p "$out"
build() {
  model=$1
  variant=$2
  mode=$3
  engine=$4
  path="$out/$model-$variant.wasm"
  debug=${AS_SIMD_OPTIMIZE_DEBUG:-0}
  if [ "$rebuild_native" = 1 ]; then debug=1; fi
  set -- --transform "$upstream/transform"
  if [ "$variant" != native ]; then set -- "$@" --transform ./transform; fi
  if ! env "$setting=$mode" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    AS_SIMD_OPTIMIZE_DEBUG="$debug" \
    JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 \
    node_modules/.bin/asc "$models/$model.ts" --config none --enable simd --exportRuntime \
      -O3 --enable bulk-memory --noAssert --uncheckedBehavior always "$@" -o "$path.tmp" \
      2> "$out/$model-$variant.build.log"; then
    cat "$out/$model-$variant.build.log" >&2
    return 1
  fi
  if [ "$rebuild_native" = 1 ] && [ "$mode" != control ] && [ "$events" != clamped-events ]; then
    grep -Eq "scheduled exact JSON cursor string events|grouped consecutive JSON closing tokens|(packed|batched owned) JSON cursor escape decoding|reused the packed JSON escape classification|packed the short JSON number prefix" "$out/$model-$variant.build.log"
  fi
  wasm-opt "$path.tmp" -o "$path" -O4 -tnh -iit -ifwl -s 0 --enable-simd \
    --enable-bulk-memory --enable-nontrapping-float-to-int --enable-tail-call \
    --enable-sign-ext --enable-mutable-globals
  rm "$path.tmp"
}
case "${1:-}" in
  compile)
    build "$2" "$3" "$4" "$5"
    ;;
  build)
    shift
    if [ "$#" = 0 ]; then set -- $workloads; fi
    {
      for model do
        if [ "$events" = resume ]; then
          :
        elif [ "$rebuild_native" = 1 ]; then
          printf '%s native control none\n' "$model"
        else
          cp "$models/$model-native.wasm" "$out/$model-native.wasm"
        fi
        for engine in v8 jsc wago; do
          for mode in ${AS_SIMD_FIRST_LANE_BUILD_MODES:-$control $profiles}; do
            printf '%s %s %s %s\n' "$model" "$engine-$mode" "$mode" "$engine"
          done
        done
      done
    } | xargs -n 4 -P "${AS_SIMD_FIRST_LANE_JOBS:-1}" sh "$0" compile
    ;;
  measure)
    results=${2:?results directory}
    wago=${3:?Wago runner}
    revision=${4:?Wago revision}
    mkdir -p "$results"
    snapshot() {
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))'
    }
    resume=${AS_SIMD_FIRST_LANE_RESUME:-0}
    if [ "$resume" = 1 ] && [ -s "$results/host-start.json" ]; then
      snapshot > "$results/host-resume.json"
    else
      snapshot > "$results/host-start.json"
    fi
    pairs="native:control"
    wago_profiles="native wago-$control"
    if [ "$events" = escape-owned ]; then pairs=""; fi
    if [ "$events" = escape-resume ]; then pairs=""; fi
    if [ "$events" = resume ]; then pairs=""; wago_profiles="wago-$control"; fi
    for mode in $profiles; do
      pairs="$pairs $control:$mode"
      if [ "$events" = 1 ] || [ "$events" = escape-owned ] || [ "$events" = escape-resume ] ||
        [ "$events" = owned-events ] || [ "$events" = clamped-events ]; then
        pairs="$pairs native:$mode"
      fi
      wago_profiles="$wago_profiles wago-$mode"
    done
    set -- $wago_profiles
    wago_rows=$(($# * phase_rows))
    for fixture in $layouts; do
      model=${fixture%.*}
      layout=${fixture##*.}
      input="$inputs/$fixture.json"
      for order in forward reverse; do
        for engine in v8 jsc; do
          case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
          for pair in $pairs; do
            before=${pair%:*}
            after=${pair#*:}
            left="$out/$model-$engine-$before.wasm"
            if [ "$before" = native ]; then left="$out/$model-native.wasm"; fi
            set -- "$left" "$out/$model-$engine-$after.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            receipt="$results/$fixture-$engine-$before-$after-$order.jsonl"
            if [ "$resume" = 1 ] && [ -f "$receipt" ] && [ "$(wc -l < "$receipt")" -eq "$phase_rows" ]; then continue; fi
            "$runtime" corpora/json-as/models.mjs "$@" "$input" \
              "--schema=$models/$model.schema.json" "$phase_flags" \
              > "$receipt"
            if [ "$(wc -l < "$receipt")" -ne "$phase_rows" ]; then
              printf 'Incomplete %s receipt: %s\n' "$phases" "$receipt" >&2
              exit 1
            fi
          done
        done
        file="$results/$fixture-wago-$order"
        if [ "$resume" = 1 ] && [ -f "$file.jsonl" ] &&
            [ "$(wc -l < "$file.jsonl")" -eq "$wago_rows" ]; then continue; fi
        if AS_SIMD_JSON_LAYOUT="$layout" AS_SIMD_JSON_PHASE="$phases" \
          "$wago" "$out" "$inputs" "$order" "$revision" "$model" \
            $wago_profiles > "$file.jsonl" 2> "$file.error"; then
          rm "$file.error"
        else
          rm "$file.jsonl"
        fi
      done
    done
    snapshot > "$results/host-end.json"
    ;;
  *) exit 2 ;;
esac
