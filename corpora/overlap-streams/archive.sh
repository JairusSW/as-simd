#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
build="build/overlap-streams/$arch"
results="corpora/overlap-streams/results"
mkdir -p "$results"
replay=$(mktemp -d)
trap 'python3 -c "import shutil, sys; shutil.rmtree(sys.argv[1])" "$replay"' EXIT
(
  cd "$build"
  COPYFILE_DISABLE=1 tar --no-xattrs -cf - \
    end8pipe/disjoint end8pipe/overlap-0 end8pipe/overlap-1 \
    pairs8m/disjoint pairs8m/overlap-0 pairs8m/overlap-1
) | gzip -n -c > "$replay/$arch-samples.tar.gz"
tar -xzf "$replay/$arch-samples.tar.gz" -C "$replay"
for schedule in end8pipe pairs8m; do
  for layout in disjoint overlap-0 overlap-1; do
    set -- 0
    case "$layout" in overlap-*) set -- "${layout#overlap-}" 256 ;; esac
    name="$arch-$schedule-$layout.md"
    node corpora/overlap-streams/report.mjs "$build/$schedule/$layout" "$build/$schedule" "$@" > "$replay/$name"
    node corpora/overlap-streams/report.mjs "$replay/$schedule/$layout" "$build/$schedule" "$@" | cmp - "$replay/$name"
  done
done
(
  cd "$build"
  shasum -a 256 */input.bin */*/*.wasm
) > "$replay/$arch-input-and-modules.sha256"
cp "$replay/$arch-"* "$results/"
(cd "$results" && shasum -a 256 ./*-samples.tar.gz > archives.sha256)
