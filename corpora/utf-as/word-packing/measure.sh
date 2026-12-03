#!/bin/sh
set -eu
dir=$1
runner=$2
host=$3
case ${4:-source} in
  source) series=packutf; bases="plain pair"; candidate=auto ;;
  installed) series=libwordutf; bases="installed-0 pair native"; candidate=installed-1 ;;
  swar) series=libwordutf; bases="installed-swar"; candidate=installed-1 ;;
  payloads) : "${UTF_BENCH_PAYLOADS:?expected json-as payload directory}"; series=docwordutf; bases="installed-swar native"; candidate=installed-1 ;;
  simd) : "${UTF_BENCH_PAYLOADS:?expected json-as payload directory}"; series=docsimdutf; bases="native"; candidate=simd-auto ;;
  *) exit 2 ;;
esac
for engine in node bun; do
  for base in $bases; do
    for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" > "$dir/$host-$series-$engine-$base-$order.jsonl"
    done
  done
done
