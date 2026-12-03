#!/bin/sh
# Run under the host benchmark lock.
set -eu
dir=$1
runner=$2
payload=$3
host=$4
case ${5:-simd} in
  simd) series=endian; bases="plain hand old rot"; candidate=auto ;;
  swar) series=wordperm; bases="swar hand auto"; candidate=wide ;;
  group) series=permwidth; bases="wide auto hand"; candidate=wide4 ;;
  final) series=permfinal; bases="swar auto hand"; candidate=last ;;
  application) series=appswizzle; bases="app-fixed"; candidate=app-selected ;;
  codegen) series=permcode; bases="auto"; candidate=swizzle ;;
  *) exit 2 ;;
esac
for engine in node bun; do
  for base in $bases; do
    for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" "$payload" 65536 134217728 > "$dir/$host-$series-$engine-$base-$order.jsonl"
    done
  done
done
