#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

# Preserve the scalar lowering used by the historical comparison modules.
# The FLAC scripts build their own baseline and current profiles.
export AS_SIMD_WEIGHTED_BYTES=0 AS_SIMD_INLINE_WORDS=0 AS_SIMD_WORD_CONSTRUCTORS=0 AS_SIMD_WORD_REDUCTIONS=0 AS_SIMD_WORD_SHUFFLES=0 AS_SIMD_REUSE_BITWISE=0
export AS_SIMD_HORIZONTAL_SUM=0 AS_SIMD_LATE_LOOPS=0 AS_SIMD_GP_PACKING=0 AS_SIMD_WORD_PERMUTATIONS=0 AS_SIMD_ROTATE_CHAINS=0
export AS_SIMD_COMPACT_CURSOR=0 AS_SIMD_BATCH_COUNTS=0
export AS_SIMD_WORD_POPCOUNT=0 AS_SIMD_LANE_POPCOUNT=0 AS_SIMD_ROTATE_BYTES=0 AS_SIMD_PORTABLE_MIXED=0 AS_SIMD_JSC_MUL_PAIR=0 AS_SIMD_WORD_RECURRENCES=0 AS_SIMD_ARM_BITSELECT=0 AS_SIMD_MASKED_EXTREMA=0 AS_SIMD_LANE_MAGNITUDE=0 AS_SIMD_LANE_CLAMP=0 AS_SIMD_MANAGED_FIELDS=0 AS_SIMD_FLAG_COUNTS=0 AS_SIMD_LOOP_CONSTANTS=0 AS_SIMD_PACK_PREFIX=0 AS_SIMD_PERMUTATIONS=0
sh corpora/build.sh
node corpora/pipeline/build.mjs
node corpora/loop-constants/build.mjs
node corpora/loop-constants/individual.mjs build
node corpora/loop-constants/individual.mjs build-streams
sh corpora/alu-mix/build.sh
sh corpora/alu-mix/build-finalizers.sh
sh corpora/nibble-gates/build.sh
sh corpora/float-mix/build.sh
sh corpora/frame-blend/build.sh
sh corpora/frame-difference/build.sh
sh corpora/lane-clamp/build.sh
sh corpora/lane-magnitude/build.sh
sh corpora/bit-select/build.sh
sh corpora/byte-permutations/build.sh
sh corpora/record-copy/build.sh
sh corpora/managed-records/build.sh
sh corpora/saturating-mix/build.sh
sh corpora/q15/build.sh
sh corpora/erasure/build.sh
node corpora/stream-order/build.mjs
sh corpora/relative-pointers/build.sh
sh corpora/bulk-memory/build.sh
sh corpora/sign-counts/build.sh
AS_SIMD_FLAG_COUNTS=1 sh corpora/flag-counts/build.sh
sh corpora/branch-masks/build.sh
sh corpora/packed-records/build.sh
sh corpora/packed-records/build-chains.sh
sh corpora/json-as/build.sh
sh corpora/utf-as/build.sh
sh corpora/utf-as/build-installed.sh
sh corpora/utf-as/ascii-prefix/build.sh
sh corpora/bounded-lookup/build.sh
sh corpora/tagged-lookup/build.sh
node corpora/json-as/build-models.mjs canada citm_catalog twitter
AS_SIMD_MODEL_VARIANTS=current,current-x64 node corpora/json-as/build-models.mjs canada citm_catalog twitter
AS_SIMD_MODEL_VARIANTS=sample-x64 node corpora/json-as/build-models.mjs canada citm_catalog twitter
sh corpora/json-as/decimal-block/build.sh
sh corpora/json-as/collector-links/build.sh canada citm_catalog twitter
sh corpora/json-as/string-entry/build.sh
sh corpora/call-arity/build.sh
sh corpora/literal-pairs/build.sh
node corpora/short-copy/build.mjs
node corpora/short-copy/check.mjs
node corpora/loop-constants/individual.mjs build-current
node corpora/loop-constants/individual.mjs build-arm64
node corpora/loop-constants/individual.mjs build-jsc
node corpora/compact-backedge/individual.mjs build
node corpora/compact-backedge/individual.mjs build-jsc
sh corpora/xxhash64/build.sh
sh corpora/chacha20/build.sh
sh corpora/chacha20/swar-build.sh
sh corpora/word-popcount/build.sh
sh corpora/compact-backedge/build.sh
sh corpora/utf-length/packed/build.sh
sh corpora/endian/build.sh
sh corpora/vector-equality/build.sh
sh corpora/horizontal-sum/build.sh
sh corpora/horizontal-sum/association.sh
sh corpora/horizontal-sum/bitwise.sh
sh corpora/horizontal-sum/narrow-bits.sh
sh corpora/flac/build.sh
sh corpora/zlib/build.sh
sh corpora/zlib/fused.sh
sh corpora/flac/striped.sh
sh corpora/flac/scalar.sh
sh corpora/applications/packed.sh build
sh corpora/applications/sparse-blocks.sh build
sh corpora/applications/sparse-local.sh build
sh corpora/specialization/build.sh
sh corpora/specialization/utf.sh
node corpora/utf-as/word-packing/build.mjs
sh corpora/utf-as/decode-prefix/build.sh
mkdir -p build/corpora/mix-attribution
node corpora/alu-mix/attribution.mjs > build/corpora/mix-attribution/modules.jsonl
node corpora/alu-mix/build-arm.mjs
node corpora/verify-results.mjs
