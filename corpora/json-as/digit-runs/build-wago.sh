#!/bin/sh
set -eu
root=${1:?runner build directory}
driver=${2:-corpora/stream-order/wago.go}
checkout=${WAGO_DIR:-../../Wago/wago}
revision=${3:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
mkdir -p "$root"
work=$(mktemp -d "$root/.wago-build.XXXXXXXX")
trap 'rm -r -- "$work"' EXIT
mkdir "$work/runner" "$work/wago-source"
git -C "$checkout" archive "$revision" | tar -xf - -C "$work/wago-source"
cp "$driver" "$work/runner/main.go"
go -C "$work/runner" mod init digit-runs-wago
go -C "$work/runner" mod edit -require github.com/wago-org/wago@v0.0.0 \
  -replace github.com/wago-org/wago=../wago-source
go -C "$work/runner" build -mod=mod -o ../wago .
mv -- "$work/wago" "$root/wago"
