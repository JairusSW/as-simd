| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 11570 | 3708 | 0.32× |
| v8 | 64 | scanIndentRuns | swar | swar-control | 111 | 3797 | 33.98× |
| v8 | 1024 | scanIndentRuns | swar | plain | 11582 | 3682 | 0.32× |
| v8 | 1024 | scanIndentRuns | swar | swar-control | 110 | 3671 | 32.74× |
| jsc | 64 | scanIndentRuns | swar | plain | 11711 | 3861 | 0.33× |
| jsc | 64 | scanIndentRuns | swar | swar-control | 130 | 3875 | 29.21× |
| jsc | 1024 | scanIndentRuns | swar | plain | 11451 | 3740 | 0.33× |
| jsc | 1024 | scanIndentRuns | swar | swar-control | 136 | 3799 | 28.03× |
| wago | 64 | scanIndentRuns | swar | plain | 9142 | 2745 | 0.30× |
| wago | 64 | scanIndentRuns | swar | swar-control | 88 | 2745 | 31.29× |
| wago | 1024 | scanIndentRuns | swar | plain | 9273 | 2806 | 0.30× |
| wago | 1024 | scanIndentRuns | swar | swar-control | 91 | 2806 | 30.73× |
