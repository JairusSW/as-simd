| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | pcmMixedGate | auto | plain | 19390 | 5430 | 0.28× |
| v8 | 64 | lumaMixedGate | auto | plain | 14944 | 5378 | 0.36× |
| v8 | 64 | pcmMixedGate | auto | control | 2946 | 5413 | 1.83× |
| v8 | 64 | lumaMixedGate | auto | control | 2954 | 5399 | 1.83× |
| v8 | 1024 | pcmMixedGate | auto | plain | 20138 | 4237 | 0.21× |
| v8 | 1024 | lumaMixedGate | auto | plain | 15209 | 4156 | 0.28× |
| v8 | 1024 | pcmMixedGate | auto | control | 2103 | 4228 | 2.01× |
| v8 | 1024 | lumaMixedGate | auto | control | 2329 | 4283 | 1.84× |
| jsc | 64 | pcmMixedGate | auto | plain | 16857 | 7283 | 0.42× |
| jsc | 64 | lumaMixedGate | auto | plain | 13036 | 7279 | 0.56× |
| jsc | 64 | pcmMixedGate | auto | control | 3291 | 7290 | 2.21× |
| jsc | 64 | lumaMixedGate | auto | control | 3644 | 7288 | 2.00× |
| jsc | 1024 | pcmMixedGate | auto | plain | 16897 | 7335 | 0.43× |
| jsc | 1024 | lumaMixedGate | auto | plain | 14778 | 7381 | 0.50× |
| jsc | 1024 | pcmMixedGate | auto | control | 3349 | 7423 | 2.22× |
| jsc | 1024 | lumaMixedGate | auto | control | 3722 | 7417 | 1.99× |
| wago | 64 | pcmMixedGate | auto | plain | 9603 | 5241 | 0.55× |
| wago | 64 | lumaMixedGate | auto | plain | 8017 | 4773 | 0.59× |
| wago | 64 | pcmMixedGate | auto | control | 2451 | 5241 | 2.13× |
| wago | 64 | lumaMixedGate | auto | control | 2577 | 4773 | 1.84× |
| wago | 1024 | pcmMixedGate | auto | plain | 9074 | 4891 | 0.54× |
| wago | 1024 | lumaMixedGate | auto | plain | 7678 | 4491 | 0.58× |
| wago | 1024 | pcmMixedGate | auto | control | 2346 | 4891 | 2.09× |
| wago | 1024 | lumaMixedGate | auto | control | 2587 | 4491 | 1.75× |
