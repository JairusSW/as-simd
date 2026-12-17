#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
corpus=${2:-div-compare}
case "$corpus" in div-compare|affine-compare|float-range|round-compare|dynamic-round-compare|int-float-compare|int-float-pairs|extended-narrow-masks|captured-shifts|repaired-compare|packed-limits|float-limits|float-pairs|native-float-pairs|lane-intervals|packed-saturation-unsigned|word-cursor-maps) ;; *) exit 2 ;; esac
build="build/$corpus/$arch"
results="corpora/$corpus/results"
profiles="plain control hand auto"
case "$corpus" in
  captured-shifts|repaired-compare|packed-limits|float-limits|float-pairs)
    profiles="plain control auto"
    results="corpora/extended-narrow-masks/results/$corpus"
    ;;
  native-float-pairs) results="corpora/extended-narrow-masks/results/$corpus" ;;
  packed-saturation-unsigned)
    profiles="plain control word pair"
    results="corpora/saturating-mix/packed/stream-results/unsigned"
    ;;
  word-cursor-maps)
    profiles="plain hand control word tile"
    results="corpora/cohort/results/word-cursor-maps"
    ;;
esac
if [ "$corpus" = extended-narrow-masks ] && [ "${AS_SIMD_MASK_SWAR_CAPTURE:-0}" = 1 ]; then
  build="$build/swar"
  results="$results/swar"
fi
if [ "$corpus" = dynamic-round-compare ] && [ "${AS_SIMD_DYNAMIC_ROUND_SWAR:-0}" = 1 ]; then
  build="$build/swar"
  results="$results/swar"
fi
mkdir -p "$results"
replay=$(mktemp -d)
trap 'python3 -c "import shutil, sys; shutil.rmtree(sys.argv[1])" "$replay"' EXIT
for phase in 0 1; do
  node corpora/div-compare/report.mjs "$build/phase-$phase" "$build" "$phase" "$corpus" > "$replay/$arch-phase-$phase.md"
done
(
  cd "$build"
  shasum -a 256 input.bin
  for engine in v8 jsc wago; do
    for profile in $profiles; do
      shasum -a 256 "$engine/$profile.wasm"
    done
  done
) > "$replay/$arch-input-and-modules.sha256"
(cd "$build" && COPYFILE_DISABLE=1 tar --no-xattrs -cf "$replay/samples.tar" phase-0 phase-1)
gzip -n -c "$replay/samples.tar" > "$replay/$arch-samples.tar.gz"
tar -xzf "$replay/$arch-samples.tar.gz" -C "$replay"
for phase in 0 1; do
  node corpora/div-compare/report.mjs "$replay/phase-$phase" "$build" "$phase" "$corpus" | cmp - "$replay/$arch-phase-$phase.md"
done
cp "$replay/$arch-"* "$results/"
(cd "$results" && shasum -a 256 ./*-samples.tar.gz > archives.sha256)
