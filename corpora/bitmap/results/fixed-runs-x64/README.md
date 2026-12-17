# Initial fixed-point run measurements

`initial-samples.tar.gz` contains the raw paired benchmark receipts and
verified reports from the AMD Ryzen 9 5950X. The manifest records the
source revision and SHA-256 hashes of the fixture inputs and Wasm modules.

Each timed round had one call with a restored input buffer. These runs
used two warmup rounds and may reflect engine tiering. The fixture kernel
is named in the result path. Use its row when reading the report.

See the [corpus build and measurement steps](../../README.md#resuming-unary-maps-at-fixed-points).
