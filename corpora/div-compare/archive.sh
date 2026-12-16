#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
build="build/div-compare/$arch"
results=corpora/div-compare/results
mkdir -p "$results"
replay=$(mktemp -d)
trap 'python3 -c "import shutil, sys; shutil.rmtree(sys.argv[1])" "$replay"' EXIT
for phase in 0 1; do
  node corpora/div-compare/report.mjs "$build/phase-$phase" "$build" "$phase" > "$replay/$arch-phase-$phase.md"
done
(
  cd "$build"
  shasum -a 256 input.bin
  for engine in v8 jsc wago; do
    for profile in plain control hand auto; do
      shasum -a 256 "$engine/$profile.wasm"
    done
  done
) > "$replay/$arch-input-and-modules.sha256"
(cd "$build" && COPYFILE_DISABLE=1 tar --no-xattrs -cf "$replay/samples.tar" phase-0 phase-1)
gzip -n -c "$replay/samples.tar" > "$replay/$arch-samples.tar.gz"
tar -xzf "$replay/$arch-samples.tar.gz" -C "$replay"
for phase in 0 1; do
  node corpora/div-compare/report.mjs "$replay/phase-$phase" "$build" "$phase" | cmp - "$replay/$arch-phase-$phase.md"
done
cp "$replay/$arch-"* "$results/"
(cd "$results" && shasum -a 256 ./*-samples.tar.gz > archives.sha256)
