#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

sh corpora/build.sh
node corpora/pipeline/build.mjs
node corpora/loop-constants/build.mjs
sh corpora/alu-mix/build.sh
sh corpora/float-mix/build.sh
sh corpora/erasure/build.sh
node corpora/stream-order/build.mjs
sh corpora/bulk-memory/build.sh
sh corpora/sign-counts/build.sh
sh corpora/branch-masks/build.sh
sh corpora/packed-records/build.sh
sh corpora/json-as/build.sh
sh corpora/utf-as/build.sh
sh corpora/utf-as/build-installed.sh
sh corpora/bounded-lookup/build.sh
sh corpora/tagged-lookup/build.sh
node corpora/json-as/build-models.mjs canada citm_catalog twitter
node corpora/short-copy/build.mjs
node corpora/short-copy/check.mjs
node corpora/verify-results.mjs
