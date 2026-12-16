| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 11702 | 4914 | 0.42× |
| v8 | 64 | scanIndentRuns | swar | union-control | 3690 | 4919 | 1.32× |
| v8 | 1024 | scanIndentRuns | swar | plain | 11932 | 4900 | 0.42× |
| v8 | 1024 | scanIndentRuns | swar | union-control | 3698 | 4889 | 1.33× |
| jsc | 64 | scanIndentRuns | swar | plain | 11728 | 5056 | 0.43× |
| jsc | 64 | scanIndentRuns | swar | union-control | 3821 | 5012 | 1.31× |
| jsc | 1024 | scanIndentRuns | swar | plain | 11477 | 4951 | 0.43× |
| jsc | 1024 | scanIndentRuns | swar | union-control | 3873 | 5100 | 1.32× |
| wago | 64 | scanIndentRuns | swar | plain | 9397 | 4043 | 0.43× |
| wago | 64 | scanIndentRuns | swar | union-control | 2832 | 4043 | 1.42× |
| wago | 1024 | scanIndentRuns | swar | plain | 9488 | 4078 | 0.43× |
| wago | 1024 | scanIndentRuns | swar | union-control | 2851 | 4078 | 1.43× |
