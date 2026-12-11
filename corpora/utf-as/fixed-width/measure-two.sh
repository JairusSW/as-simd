#!/bin/sh
set -eu
arch=$1
payloads=$2
wiki=$3
out=$4
wago=$5
shift 5
if [ "$#" -eq 0 ]; then set -- plain two-hand two two-mixed two-window two-window-mixed; fi
mkdir -p "$out"
export UTF_FIXED_BASELINE=${UTF_FIXED_BASELINE:-two-control}
node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()));' > "$out/host.json"
sh corpora/utf-as/fixed-width/measure.sh "$arch" "$payloads" "$out" "$wago" "$@"
sh corpora/utf-as/fixed-width/wiki.sh "$arch" "$wiki" "$out" "$wago" "$@"
