| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | seededIndex | auto | control | 9194 | 16189 | 1.77× |
| v8 | 64 | combineFingerprints | auto | control | 8366 | 15057 | 1.80× |
| v8 | 64 | offsetFingerprint | auto | control | 9209 | 16256 | 1.77× |
| v8 | 1024 | seededIndex | auto | control | 9440 | 16738 | 1.78× |
| v8 | 1024 | combineFingerprints | auto | control | 8664 | 15823 | 1.82× |
| v8 | 1024 | offsetFingerprint | auto | control | 9469 | 16936 | 1.78× |
| jsc | 64 | seededIndex | auto | control | 10918 | 15980 | 1.47× |
| jsc | 64 | combineFingerprints | auto | control | 10508 | 15397 | 1.45× |
| jsc | 64 | offsetFingerprint | auto | control | 10814 | 15996 | 1.46× |
| jsc | 1024 | seededIndex | auto | control | 11034 | 16425 | 1.49× |
| jsc | 1024 | combineFingerprints | auto | control | 10674 | 15752 | 1.48× |
| jsc | 1024 | offsetFingerprint | auto | control | 11312 | 16487 | 1.46× |
| wago | 64 | seededIndex | auto | control | 9365 | 12968 | 1.39× |
| wago | 64 | combineFingerprints | auto | control | 8975 | 12814 | 1.43× |
| wago | 64 | offsetFingerprint | auto | control | 9398 | 13273 | 1.39× |
| wago | 1024 | seededIndex | auto | control | 9928 | 14318 | 1.44× |
| wago | 1024 | combineFingerprints | auto | control | 9427 | 13808 | 1.44× |
| wago | 1024 | offsetFingerprint | auto | control | 10036 | 14175 | 1.43× |
