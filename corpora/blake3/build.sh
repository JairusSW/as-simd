#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/blake3
source=${1:-../blake-as}
suite=${2:-all}
case "$suite" in
  all) profiles="plain-simd upstream-swar polyfill optimized-simd optimized-swar";;
  reuse) profiles="plain-simd upstream-swar optimized-simd assignments reuse-results";;
  locals) profiles="plain-simd upstream-swar optimized-simd assignments reuse-results word-locals";;
  scopes) profiles="plain-simd upstream-swar optimized-simd assignments reuse-results word-locals word-locals-inline word-locals-scoped";;
  scratch) profiles="plain-simd upstream-swar optimized-simd word-locals-scoped word-locals-scratch-expose word-locals-scratch-1";;
  arithmetic) profiles="plain-simd upstream-swar optimized-simd word-locals-scratch-1 word-add32-fused word-add32-lanes word-add32-carry word-rotate32";;
  combined) profiles="plain-simd upstream-swar optimized-simd word-locals-scratch-1 word-add32-lanes word-add32-carry word-rotate32 word-lanes-rotate word-carry-rotate";;
  offsets) profiles="plain-simd upstream-swar optimized-simd word-lanes-rotate word-carry-rotate word-lanes-offsets word-carry-offsets";;
  privacy) profiles="plain-simd upstream-swar optimized-simd word-private-base word-private-expose word-private-inline word-private-expose-masks word-private-masks";;
  *) echo "Usage: $0 [blake-as checkout] [all|reuse|locals|scopes|scratch|arithmetic|combined|offsets|privacy]" >&2; exit 2;;
esac
revision=8fe38da6d569e0366fe2de6a6b43bff4a56d49b9
mkdir -p "$out/upstream"
git -C "$source" archive "$revision" assembly/blake3 | tar -xf - -C "$out/upstream" --strip-components 2
cp corpora/blake3/entry.ts "$out/"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for profile in $profiles; do
  swar=0
  optimize=1
  words=0
  reuse=0
  locals=0
  scopes=0
  inline=
  scratch=
  add32=
  rotate32=
  offsets=0
  case "$profile" in
    plain-simd) set -- --enable simd;;
    upstream-swar) swar=1; set -- --disable simd;;
    polyfill) optimize=0; set -- --disable simd --transform ./transform --exportRuntime;;
    optimized-simd) set -- --enable simd --transform ./transform;;
    optimized-swar) set -- --disable simd --transform ./transform --exportRuntime;;
    assignments|reuse-results|word-locals*|word-add32-*|word-rotate32|word-*-rotate|word-*-offsets|word-private-*)
      words=1
      if [ "$profile" != assignments ]; then reuse=1; fi
      case "$profile" in
        word-locals*) locals=1;;
      esac
      case "$profile" in
        word-locals-scoped) scopes=1;;
        word-locals-inline) inline=1;;
        word-locals-scratch-*) scopes=1; scratch=${profile##*-};;
        word-add32-*) locals=1; scopes=1; scratch=1; add32=${profile##*-};;
        word-rotate32) locals=1; scopes=1; scratch=1; rotate32=scalar;;
        word-private-*)
          locals=1; scopes=1; add32=lanes; rotate32=scalar; offsets=1
          case "$profile" in
            word-private-base) scratch=1;;
            word-private-expose) scratch=expose; inline=1;;
            word-private-inline) scratch=private; inline=1;;
            word-private-expose-masks) scratch=expose; inline=masks;;
            word-private-masks) scratch=private; inline=masks;;
          esac;;
        word-*-rotate|word-*-offsets)
          locals=1; scopes=1; scratch=1; rotate32=scalar
          add32=${profile#word-}
          add32=${add32%-*}
          case "$profile" in word-*-offsets) offsets=1;; esac;;
      esac
      set -- --disable simd --transform ./transform --exportRuntime;;
  esac
  AS_SIMD_OPTIMIZE=$optimize AS_SIMD_TARGET=x64 \
    AS_SIMD_WORD_SHUFFLE_VALUES=$words AS_SIMD_WORD_VALUES=$words \
    AS_SIMD_WORD_ASSIGNMENTS=$words AS_SIMD_WORD_REUSE_RESULTS=$reuse AS_SIMD_WORD_LOCALS=$locals \
    AS_SIMD_WORD_LOCAL_SCOPES=$scopes AS_SIMD_INLINE_WORDS=$inline AS_SIMD_WORD_SCRATCH=$scratch \
    AS_SIMD_WORD_ADD32=$add32 AS_SIMD_WORD_ROTATE32=$rotate32 \
    AS_SIMD_WORD_IMMEDIATE_OFFSETS=$offsets \
    node_modules/.bin/asc "$out/entry.ts" --config none --enable bulk-memory -O3 \
    --use "USE_SWAR=$swar" "$@" -o "$out/$profile.wasm"
done
case "$suite" in
  all) node corpora/blake3/run.mjs "$out" check-polyfill;;
  reuse|locals|scopes|scratch|arithmetic|combined|offsets|privacy) node corpora/blake3/run.mjs "$out" check "$suite";;
esac
