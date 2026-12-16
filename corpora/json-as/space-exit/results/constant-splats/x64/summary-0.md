| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 9857 | 2107 | 0.21× |
| v8 | 64 | scanIndentRuns | swar | swar-control | 39 | 2041 | 51.92× |
| v8 | 1024 | scanIndentRuns | swar | plain | 9912 | 2108 | 0.21× |
| v8 | 1024 | scanIndentRuns | swar | swar-control | 40 | 2057 | 52.04× |
| jsc | 64 | scanIndentRuns | swar | plain | 15262 | 2110 | 0.14× |
| jsc | 64 | scanIndentRuns | swar | swar-control | 46 | 2080 | 45.34× |
| jsc | 1024 | scanIndentRuns | swar | plain | 15345 | 2062 | 0.13× |
| jsc | 1024 | scanIndentRuns | swar | swar-control | 46 | 2063 | 44.92× |
| wago | 64 | scanIndentRuns | swar | plain | 9350 | 1590 | 0.17× |
| wago | 64 | scanIndentRuns | swar | swar-control | 30 | 1590 | 53.03× |
| wago | 1024 | scanIndentRuns | swar | plain | 9298 | 1705 | 0.18× |
| wago | 1024 | scanIndentRuns | swar | swar-control | 31 | 1705 | 55.81× |
