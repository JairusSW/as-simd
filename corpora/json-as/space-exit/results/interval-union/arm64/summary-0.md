| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 11845 | 4900 | 0.42× |
| v8 | 64 | scanIndentRuns | swar | union-control | 3649 | 4865 | 1.33× |
| v8 | 1024 | scanIndentRuns | swar | plain | 11614 | 4717 | 0.42× |
| v8 | 1024 | scanIndentRuns | swar | union-control | 3679 | 4884 | 1.33× |
| jsc | 64 | scanIndentRuns | swar | plain | 11536 | 4987 | 0.43× |
| jsc | 64 | scanIndentRuns | swar | union-control | 3814 | 4991 | 1.31× |
| jsc | 1024 | scanIndentRuns | swar | plain | 11506 | 4947 | 0.43× |
| jsc | 1024 | scanIndentRuns | swar | union-control | 3839 | 5031 | 1.31× |
| wago | 64 | scanIndentRuns | swar | plain | 9080 | 3951 | 0.43× |
| wago | 64 | scanIndentRuns | swar | union-control | 2791 | 3951 | 1.42× |
| wago | 1024 | scanIndentRuns | swar | plain | 9611 | 3940 | 0.41× |
| wago | 1024 | scanIndentRuns | swar | union-control | 2768 | 3940 | 1.42× |
