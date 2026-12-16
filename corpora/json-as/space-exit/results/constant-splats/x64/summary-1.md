| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 9386 | 2087 | 0.22× |
| v8 | 64 | scanIndentRuns | swar | swar-control | 40 | 2084 | 52.11× |
| v8 | 1024 | scanIndentRuns | swar | plain | 9672 | 2098 | 0.22× |
| v8 | 1024 | scanIndentRuns | swar | swar-control | 40 | 2084 | 52.34× |
| jsc | 64 | scanIndentRuns | swar | plain | 15444 | 2127 | 0.14× |
| jsc | 64 | scanIndentRuns | swar | swar-control | 46 | 2087 | 45.23× |
| jsc | 1024 | scanIndentRuns | swar | plain | 15605 | 2114 | 0.14× |
| jsc | 1024 | scanIndentRuns | swar | swar-control | 65 | 2103 | 34.93× |
| wago | 64 | scanIndentRuns | swar | plain | 8902 | 1604 | 0.18× |
| wago | 64 | scanIndentRuns | swar | swar-control | 30 | 1604 | 53.35× |
| wago | 1024 | scanIndentRuns | swar | plain | 9530 | 1750 | 0.19× |
| wago | 1024 | scanIndentRuns | swar | swar-control | 44 | 1750 | 43.08× |
