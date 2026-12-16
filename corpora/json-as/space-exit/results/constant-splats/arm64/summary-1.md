| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | scanIndentRuns | swar | plain | 11733 | 3682 | 0.32× |
| v8 | 64 | scanIndentRuns | swar | swar-control | 109 | 3685 | 33.60× |
| v8 | 1024 | scanIndentRuns | swar | plain | 11629 | 3665 | 0.32× |
| v8 | 1024 | scanIndentRuns | swar | swar-control | 110 | 3739 | 34.17× |
| jsc | 64 | scanIndentRuns | swar | plain | 11794 | 3855 | 0.33× |
| jsc | 64 | scanIndentRuns | swar | swar-control | 131 | 3882 | 29.68× |
| jsc | 1024 | scanIndentRuns | swar | plain | 11707 | 3858 | 0.33× |
| jsc | 1024 | scanIndentRuns | swar | swar-control | 137 | 3829 | 27.86× |
| wago | 64 | scanIndentRuns | swar | plain | 9261 | 2787 | 0.30× |
| wago | 64 | scanIndentRuns | swar | swar-control | 91 | 2787 | 31.03× |
| wago | 1024 | scanIndentRuns | swar | plain | 9329 | 2790 | 0.30× |
| wago | 1024 | scanIndentRuns | swar | swar-control | 91 | 2790 | 30.77× |
