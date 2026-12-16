| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | pcmMixedGate | auto | plain | 17310 | 2123 | 0.14× |
| v8 | 64 | lumaMixedGate | auto | plain | 13537 | 2486 | 0.20× |
| v8 | 64 | pcmMixedGate | auto | control | 146 | 2245 | 17.68× |
| v8 | 64 | lumaMixedGate | auto | control | 146 | 2347 | 18.75× |
| v8 | 1024 | pcmMixedGate | auto | plain | 17935 | 2382 | 0.14× |
| v8 | 1024 | lumaMixedGate | auto | plain | 13573 | 2624 | 0.20× |
| v8 | 1024 | pcmMixedGate | auto | control | 147 | 2444 | 17.41× |
| v8 | 1024 | lumaMixedGate | auto | control | 143 | 2613 | 18.79× |
| jsc | 64 | pcmMixedGate | auto | plain | 16270 | 3400 | 0.21× |
| jsc | 64 | lumaMixedGate | auto | plain | 13121 | 3465 | 0.26× |
| jsc | 64 | pcmMixedGate | auto | control | 159 | 3314 | 22.48× |
| jsc | 64 | lumaMixedGate | auto | control | 161 | 3350 | 21.17× |
| jsc | 1024 | pcmMixedGate | auto | plain | 15952 | 3419 | 0.21× |
| jsc | 1024 | lumaMixedGate | auto | plain | 13484 | 3476 | 0.26× |
| jsc | 1024 | pcmMixedGate | auto | control | 166 | 3297 | 20.06× |
| jsc | 1024 | lumaMixedGate | auto | control | 157 | 3362 | 19.64× |
| wago | 64 | pcmMixedGate | auto | plain | 7660 | 2225 | 0.29× |
| wago | 64 | lumaMixedGate | auto | plain | 7325 | 2442 | 0.34× |
| wago | 64 | pcmMixedGate | auto | control | 104 | 2225 | 24.07× |
| wago | 64 | lumaMixedGate | auto | control | 103 | 2442 | 26.42× |
| wago | 1024 | pcmMixedGate | auto | plain | 6887 | 2358 | 0.34× |
| wago | 1024 | lumaMixedGate | auto | plain | 6771 | 2593 | 0.38× |
| wago | 1024 | pcmMixedGate | auto | control | 108 | 2358 | 23.54× |
| wago | 1024 | lumaMixedGate | auto | control | 108 | 2593 | 26.09× |
