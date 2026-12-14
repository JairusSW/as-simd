#!/bin/sh
set -eu
root=${1:?runner build directory}
driver=${2:-corpora/stream-order/wago.go}
checkout=${WAGO_DIR:-../../Wago/wago}
revision=${3:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
mkdir -p "$root/runner" "$root/wago-source"
git -C "$checkout" archive "$revision" | tar -xf - -C "$root/wago-source"
cp "$driver" "$root/runner/main.go"
if [ ! -f "$root/runner/go.mod" ]; then
  go -C "$root/runner" mod init digit-runs-wago
fi
go -C "$root/runner" mod edit -require github.com/wago-org/wago@v0.0.0 \
  -replace github.com/wago-org/wago=../wago-source
go -C "$root/runner" build -mod=mod -o ../wago .
