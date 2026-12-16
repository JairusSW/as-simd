| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 9697 | 2863 | 0.30× |
| v8 | 64 | scanIndentRuns | swar | union-control | 2086 | 2901 | 1.40× |
| v8 | 1024 | scanIndentRuns | swar | plain | 10161 | 2992 | 0.30× |
| v8 | 1024 | scanIndentRuns | swar | union-control | 2133 | 3001 | 1.40× |
| jsc | 64 | scanIndentRuns | swar | plain | 15566 | 2905 | 0.19× |
| jsc | 64 | scanIndentRuns | swar | union-control | 2094 | 2822 | 1.35× |
| jsc | 1024 | scanIndentRuns | swar | plain | 15506 | 2917 | 0.19× |
| jsc | 1024 | scanIndentRuns | swar | union-control | 2090 | 2877 | 1.37× |
| wago | 64 | scanIndentRuns | swar | plain | 9960 | 2683 | 0.26× |
| wago | 64 | scanIndentRuns | swar | union-control | 1713 | 2683 | 1.55× |
| wago | 1024 | scanIndentRuns | swar | plain | 11314 | 2790 | 0.25× |
| wago | 1024 | scanIndentRuns | swar | union-control | 1854 | 2790 | 1.51× |
