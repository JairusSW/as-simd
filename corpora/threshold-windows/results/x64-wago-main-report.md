| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| wago | 64 | brightEdges | auto | plain | 13228 | 5673 | 0.43× |
| wago | 64 | shadowMask | auto | plain | 10799 | 3942 | 0.35× |
| wago | 64 | signedSignal | auto | plain | 12115 | 4410 | 0.36× |
| wago | 64 | lowResidual | auto | plain | 11719 | 3697 | 0.32× |
| wago | 64 | brightEdges | auto | polyfill | 26 | 5673 | 217.31× |
| wago | 64 | shadowMask | auto | polyfill | 17 | 3942 | 237.87× |
| wago | 64 | signedSignal | auto | polyfill | 20 | 4410 | 216.22× |
| wago | 64 | lowResidual | auto | polyfill | 17 | 3697 | 219.73× |
| wago | 64 | brightEdges | auto | control | 27 | 5673 | 212.10× |
| wago | 64 | shadowMask | auto | control | 17 | 3942 | 233.81× |
| wago | 64 | signedSignal | auto | control | 21 | 4410 | 214.25× |
| wago | 64 | lowResidual | auto | control | 17 | 3697 | 217.86× |
| wago | 1024 | brightEdges | auto | plain | 10208 | 5528 | 0.53× |
| wago | 1024 | shadowMask | auto | plain | 9341 | 3901 | 0.42× |
| wago | 1024 | signedSignal | auto | plain | 9976 | 4342 | 0.44× |
| wago | 1024 | lowResidual | auto | plain | 9524 | 3748 | 0.40× |
| wago | 1024 | brightEdges | auto | polyfill | 26 | 5528 | 208.87× |
| wago | 1024 | shadowMask | auto | polyfill | 17 | 3901 | 235.97× |
| wago | 1024 | signedSignal | auto | polyfill | 21 | 4342 | 211.46× |
| wago | 1024 | lowResidual | auto | polyfill | 17 | 3748 | 221.34× |
| wago | 1024 | brightEdges | auto | control | 27 | 5528 | 204.91× |
| wago | 1024 | shadowMask | auto | control | 17 | 3901 | 233.54× |
| wago | 1024 | signedSignal | auto | control | 21 | 4342 | 210.79× |
| wago | 1024 | lowResidual | auto | control | 17 | 3748 | 219.60× |
