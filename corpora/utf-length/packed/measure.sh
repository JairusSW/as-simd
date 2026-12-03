#!/bin/sh
# Run under the host timing lock. Each pair writes both process orders.
set -eu
dir=$1
runner=$2
host=$3
suite=$4
pair() {
  series=$1
  a=$2
  b=$3
  for order in forward reverse; do
    set -- "$dir/$a.wasm" "$dir/$b.wasm"
    if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
    "$engine" "$runner" "$@" --from-utf8 > "$dir/$host-$series-$order.jsonl"
  done
}
for engine in node bun; do
  case "$suite" in
    plain)
      for base in plain compare4; do pair "utfbatch-$engine-$base" "$base" portable; done ;;
    hand)
      for mode in compare lookup compare4 lookup4; do pair "packedlength-$engine-$mode" x64 "$mode"; done ;;
    x64)
      for base in x64 compare4 plain; do pair "batchcount-$engine-$base" "$base" auto; done ;;
    arm64)
      for base in portable-off compare4; do pair "batchcount-$engine-$base" "$base" portable; done ;;
    widths)
      for mode in width2 width8; do pair "countwidth-$engine-$mode" auto "$mode"; done
      pair "countwidth-$engine-portable" portable-off portable ;;
    payloads)
      : "${UTF_LENGTH_PAYLOADS:?set UTF_LENGTH_PAYLOADS to the json-as payload directory}"
      pair "utfpayload-$engine" plain portable ;;
    *) echo 'suite must be plain, hand, x64, arm64, widths or payloads' >&2; exit 2 ;;
  esac
done
