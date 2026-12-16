| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | pcmMixedGate | auto | plain | 17227 | 4147 | 0.28× |
| v8 | 64 | lumaMixedGate | auto | plain | 13047 | 3872 | 0.34× |
| v8 | 64 | pcmMixedGate | auto | control | 2722 | 5385 | 1.85× |
| v8 | 64 | lumaMixedGate | auto | control | 2322 | 4116 | 1.82× |
| v8 | 1024 | pcmMixedGate | auto | plain | 17468 | 4541 | 0.28× |
| v8 | 1024 | lumaMixedGate | auto | plain | 13239 | 4562 | 0.34× |
| v8 | 1024 | pcmMixedGate | auto | control | 1944 | 3654 | 1.91× |
| v8 | 1024 | lumaMixedGate | auto | control | 2167 | 3741 | 1.73× |
| jsc | 64 | pcmMixedGate | auto | plain | 11666 | 5776 | 0.45× |
| jsc | 64 | lumaMixedGate | auto | plain | 8867 | 4564 | 0.53× |
| jsc | 64 | pcmMixedGate | auto | control | 2896 | 5506 | 1.97× |
| jsc | 64 | lumaMixedGate | auto | control | 2879 | 4969 | 1.81× |
| jsc | 1024 | pcmMixedGate | auto | plain | 15157 | 6246 | 0.42× |
| jsc | 1024 | lumaMixedGate | auto | plain | 11946 | 6384 | 0.53× |
| jsc | 1024 | pcmMixedGate | auto | control | 3211 | 6355 | 1.97× |
| jsc | 1024 | lumaMixedGate | auto | control | 3332 | 6259 | 1.90× |
| wago | 64 | pcmMixedGate | auto | plain | 6395 | 4432 | 0.63× |
| wago | 64 | lumaMixedGate | auto | plain | 5714 | 3693 | 0.59× |
| wago | 64 | pcmMixedGate | auto | control | 1761 | 4432 | 2.19× |
| wago | 64 | lumaMixedGate | auto | control | 1962 | 3693 | 1.96× |
| wago | 1024 | pcmMixedGate | auto | plain | 7380 | 4569 | 0.62× |
| wago | 1024 | lumaMixedGate | auto | plain | 7070 | 4312 | 0.61× |
| wago | 1024 | pcmMixedGate | auto | control | 2230 | 4569 | 2.05× |
| wago | 1024 | lumaMixedGate | auto | control | 2485 | 4312 | 1.74× |
