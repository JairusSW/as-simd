#!/bin/sh
set -eu
dir=$1; scripts=$2; host=$3
candidate=${4:-auto}; series=flac; bases="plain off hand direct"
case "$candidate" in auto) ;; inlined) series=flac-inlined; bases="reused plain parallel";; reused) series=flac-reused; bases="packed plain parallel";; packed) series=flac-packed; bases="permute plain parallel";; permute) series=flac-permute; bases="swar plain";; swar) series=flac-swar; bases="fallback plain";; parallel) series=flac-parallel; bases="plain rule striped-0 striped-1 slice-8";; striped-1) series=flac-striped; bases="striped-0 striped-2 rule slice-8";; rule) series=flac-rule; bases="plain auto fold slice-8";; slice-4|slice-8|fold) series=flac-$candidate; bases="plain auto";; *) exit 2;; esac
for engine in node bun; do
  for base in $bases; do
    for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$scripts/run.mjs" "$@" "$scripts/tone.wav" > "$dir/$host-$series-$engine-$base-$order.jsonl"
    done
  done
done
