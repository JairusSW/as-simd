| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | pcmMixedGate | auto | plain | 19174 | 2111 | 0.11× |
| v8 | 64 | lumaMixedGate | auto | plain | 12399 | 1841 | 0.16× |
| v8 | 64 | pcmMixedGate | auto | control | 97 | 2099 | 20.70× |
| v8 | 64 | lumaMixedGate | auto | control | 100 | 2273 | 22.60× |
| v8 | 1024 | pcmMixedGate | auto | plain | 20171 | 2135 | 0.11× |
| v8 | 1024 | lumaMixedGate | auto | plain | 15622 | 2356 | 0.15× |
| v8 | 1024 | pcmMixedGate | auto | control | 149 | 2566 | 17.59× |
| v8 | 1024 | lumaMixedGate | auto | control | 146 | 2632 | 18.63× |
| jsc | 64 | pcmMixedGate | auto | plain | 15704 | 3287 | 0.21× |
| jsc | 64 | lumaMixedGate | auto | plain | 13052 | 3626 | 0.28× |
| jsc | 64 | pcmMixedGate | auto | control | 111 | 3282 | 29.39× |
| jsc | 64 | lumaMixedGate | auto | control | 116 | 3660 | 31.49× |
| jsc | 1024 | pcmMixedGate | auto | plain | 18583 | 3427 | 0.18× |
| jsc | 1024 | lumaMixedGate | auto | plain | 13649 | 3774 | 0.28× |
| jsc | 1024 | pcmMixedGate | auto | control | 166 | 3306 | 18.95× |
| jsc | 1024 | lumaMixedGate | auto | control | 166 | 3667 | 23.65× |
| wago | 64 | pcmMixedGate | auto | plain | 8634 | 2183 | 0.25× |
| wago | 64 | lumaMixedGate | auto | plain | 7607 | 2449 | 0.32× |
| wago | 64 | pcmMixedGate | auto | control | 70 | 2183 | 31.58× |
| wago | 64 | lumaMixedGate | auto | control | 70 | 2449 | 35.17× |
| wago | 1024 | pcmMixedGate | auto | plain | 7721 | 2387 | 0.31× |
| wago | 1024 | lumaMixedGate | auto | plain | 6948 | 2604 | 0.38× |
| wago | 1024 | pcmMixedGate | auto | control | 100 | 2387 | 24.61× |
| wago | 1024 | lumaMixedGate | auto | control | 108 | 2604 | 26.37× |
