| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | seededIndex | auto | control | 9666 | 9227 | 0.94× |
| v8 | 64 | combineFingerprints | auto | control | 9604 | 9224 | 0.96× |
| v8 | 64 | offsetFingerprint | auto | control | 9828 | 9396 | 0.96× |
| v8 | 1024 | seededIndex | auto | control | 10303 | 9645 | 0.94× |
| v8 | 1024 | combineFingerprints | auto | control | 9819 | 9495 | 0.96× |
| v8 | 1024 | offsetFingerprint | auto | control | 10046 | 9712 | 0.97× |
| jsc | 64 | seededIndex | auto | control | 4632 | 6109 | 1.32× |
| jsc | 64 | combineFingerprints | auto | control | 4594 | 5985 | 1.31× |
| jsc | 64 | offsetFingerprint | auto | control | 4652 | 6164 | 1.33× |
| jsc | 1024 | seededIndex | auto | control | 4584 | 6124 | 1.32× |
| jsc | 1024 | combineFingerprints | auto | control | 4688 | 6211 | 1.33× |
| jsc | 1024 | offsetFingerprint | auto | control | 4696 | 6211 | 1.32× |
| wago | 64 | seededIndex | auto | control | 8058 | 7877 | 0.99× |
| wago | 64 | combineFingerprints | auto | control | 7768 | 7694 | 0.99× |
| wago | 64 | offsetFingerprint | auto | control | 8300 | 7914 | 0.95× |
| wago | 1024 | seededIndex | auto | control | 7607 | 7497 | 0.99× |
| wago | 1024 | combineFingerprints | auto | control | 7420 | 7313 | 1.00× |
| wago | 1024 | offsetFingerprint | auto | control | 7887 | 7499 | 0.95× |
