| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 9838 | 2881 | 0.30× |
| v8 | 64 | scanIndentRuns | swar | union-control | 2062 | 2851 | 1.40× |
| v8 | 1024 | scanIndentRuns | swar | plain | 9521 | 2914 | 0.30× |
| v8 | 1024 | scanIndentRuns | swar | union-control | 2090 | 2917 | 1.39× |
| jsc | 64 | scanIndentRuns | swar | plain | 15275 | 2798 | 0.18× |
| jsc | 64 | scanIndentRuns | swar | union-control | 2092 | 2824 | 1.35× |
| jsc | 1024 | scanIndentRuns | swar | plain | 15574 | 2856 | 0.18× |
| jsc | 1024 | scanIndentRuns | swar | union-control | 2068 | 2844 | 1.38× |
| wago | 64 | scanIndentRuns | swar | plain | 10224 | 2672 | 0.26× |
| wago | 64 | scanIndentRuns | swar | union-control | 1752 | 2672 | 1.53× |
| wago | 1024 | scanIndentRuns | swar | plain | 9937 | 2563 | 0.26× |
| wago | 1024 | scanIndentRuns | swar | union-control | 1696 | 2563 | 1.51× |
