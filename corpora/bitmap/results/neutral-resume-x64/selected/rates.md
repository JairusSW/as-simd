## first-input / dense / 1048576 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 24460 | 26167 | 1.06× |
| v8 | 1024 | pcmMix | selected | plain | 25951 | 27018 | 1.08× |
| v8 | 1024 | pcmResidual | selected | plain | 26183 | 27003 | 1.02× |
| v8 | 1024 | bitmapUnion | selected | plain | 24950 | 27588 | 1.11× |
| v8 | 1024 | bitmapDifference | selected | control | 25341 | 24881 | 1.01× |
| v8 | 1024 | pcmMix | selected | control | 26070 | 24628 | 0.99× |
| v8 | 1024 | pcmResidual | selected | control | 26471 | 26570 | 1.01× |
| v8 | 1024 | bitmapUnion | selected | control | 24951 | 24635 | 1.01× |


## first-input / dense / 1048576 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 23259 | 25348 | 1.08× |
| v8 | 1024 | pcmMix | selected | plain | 23606 | 25628 | 1.08× |
| v8 | 1024 | pcmResidual | selected | plain | 23457 | 24975 | 1.07× |
| v8 | 1024 | bitmapUnion | selected | plain | 23394 | 24890 | 1.09× |
| v8 | 1024 | bitmapDifference | selected | control | 24624 | 24665 | 1.01× |
| v8 | 1024 | pcmMix | selected | control | 25662 | 24787 | 0.97× |
| v8 | 1024 | pcmResidual | selected | control | 25619 | 25473 | 0.99× |
| v8 | 1024 | bitmapUnion | selected | control | 24403 | 24446 | 0.99× |


## first-input / dense / 65536 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 34032 | 36552 | 1.08× |
| v8 | 64 | pcmMix | selected | plain | 34268 | 37927 | 1.11× |
| v8 | 64 | pcmResidual | selected | plain | 34334 | 37839 | 1.11× |
| v8 | 64 | bitmapUnion | selected | plain | 28435 | 34038 | 1.17× |
| v8 | 64 | bitmapDifference | selected | control | 35021 | 34825 | 0.99× |
| v8 | 64 | pcmMix | selected | control | 37624 | 37455 | 0.99× |
| v8 | 64 | pcmResidual | selected | control | 38223 | 36822 | 0.99× |
| v8 | 64 | bitmapUnion | selected | control | 29547 | 29533 | 0.99× |


## first-input / dense / 65536 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 26448 | 29511 | 1.12× |
| v8 | 64 | pcmMix | selected | plain | 26469 | 29412 | 1.11× |
| v8 | 64 | pcmResidual | selected | plain | 26510 | 29487 | 1.11× |
| v8 | 64 | bitmapUnion | selected | plain | 26936 | 29867 | 1.11× |
| v8 | 64 | bitmapDifference | selected | control | 30589 | 29784 | 0.98× |
| v8 | 64 | pcmMix | selected | control | 30460 | 29775 | 0.98× |
| v8 | 64 | pcmResidual | selected | control | 30395 | 29822 | 0.98× |
| v8 | 64 | bitmapUnion | selected | control | 30203 | 29812 | 0.99× |


## first-input / late / 1048576 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 25587 | 45943 | 1.77× |
| v8 | 1024 | pcmMix | selected | plain | 25144 | 45784 | 1.85× |
| v8 | 1024 | pcmResidual | selected | plain | 26508 | 46531 | 1.76× |
| v8 | 1024 | bitmapUnion | selected | plain | 23950 | 43824 | 1.78× |
| v8 | 1024 | bitmapDifference | selected | control | 27851 | 48291 | 1.73× |
| v8 | 1024 | pcmMix | selected | control | 26748 | 43820 | 1.65× |
| v8 | 1024 | pcmResidual | selected | control | 27028 | 44703 | 1.67× |
| v8 | 1024 | bitmapUnion | selected | control | 24014 | 43080 | 1.76× |


## first-input / late / 1048576 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 23004 | 43671 | 1.93× |
| v8 | 1024 | pcmMix | selected | plain | 23445 | 44849 | 1.91× |
| v8 | 1024 | pcmResidual | selected | plain | 23497 | 43474 | 1.91× |
| v8 | 1024 | bitmapUnion | selected | plain | 22130 | 41929 | 1.92× |
| v8 | 1024 | bitmapDifference | selected | control | 25512 | 44498 | 1.76× |
| v8 | 1024 | pcmMix | selected | control | 25421 | 45115 | 1.75× |
| v8 | 1024 | pcmResidual | selected | control | 24172 | 42561 | 1.87× |
| v8 | 1024 | bitmapUnion | selected | control | 24071 | 42403 | 1.76× |


## first-input / late / 65536 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 28605 | 56482 | 1.88× |
| v8 | 64 | pcmMix | selected | plain | 31257 | 56160 | 1.86× |
| v8 | 64 | pcmResidual | selected | plain | 33766 | 60712 | 1.83× |
| v8 | 64 | bitmapUnion | selected | plain | 24765 | 53128 | 2.09× |
| v8 | 64 | bitmapDifference | selected | control | 29759 | 54304 | 1.61× |
| v8 | 64 | pcmMix | selected | control | 36122 | 53945 | 1.51× |
| v8 | 64 | pcmResidual | selected | control | 36638 | 58514 | 1.56× |
| v8 | 64 | bitmapUnion | selected | control | 27014 | 50402 | 1.71× |


## first-input / late / 65536 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 26494 | 47348 | 1.80× |
| v8 | 64 | pcmMix | selected | plain | 26821 | 47745 | 1.79× |
| v8 | 64 | pcmResidual | selected | plain | 26786 | 47969 | 1.79× |
| v8 | 64 | bitmapUnion | selected | plain | 22792 | 47682 | 2.05× |
| v8 | 64 | bitmapDifference | selected | control | 30555 | 48305 | 1.59× |
| v8 | 64 | pcmMix | selected | control | 30332 | 48481 | 1.59× |
| v8 | 64 | pcmResidual | selected | control | 30278 | 48244 | 1.60× |
| v8 | 64 | bitmapUnion | selected | control | 28845 | 48777 | 1.68× |


## separate / dense / 1048576 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 21844 | 21065 | 0.98× |
| v8 | 1024 | pcmMix | selected | plain | 20878 | 20995 | 0.98× |
| v8 | 1024 | pcmResidual | selected | plain | 20925 | 21142 | 1.02× |
| v8 | 1024 | bitmapUnion | selected | plain | 21419 | 22099 | 1.00× |
| v8 | 1024 | bitmapDifference | selected | control | 21175 | 21557 | 1.01× |
| v8 | 1024 | pcmMix | selected | control | 20941 | 21305 | 1.02× |
| v8 | 1024 | pcmResidual | selected | control | 22474 | 22666 | 1.00× |
| v8 | 1024 | bitmapUnion | selected | control | 21571 | 21472 | 1.01× |


## separate / dense / 1048576 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 21619 | 21369 | 1.00× |
| v8 | 1024 | pcmMix | selected | plain | 21019 | 20909 | 0.99× |
| v8 | 1024 | pcmResidual | selected | plain | 21627 | 21933 | 1.01× |
| v8 | 1024 | bitmapUnion | selected | plain | 20849 | 21327 | 1.01× |
| v8 | 1024 | bitmapDifference | selected | control | 21038 | 20824 | 0.99× |
| v8 | 1024 | pcmMix | selected | control | 22305 | 21901 | 0.99× |
| v8 | 1024 | pcmResidual | selected | control | 24086 | 24874 | 1.02× |
| v8 | 1024 | bitmapUnion | selected | control | 21248 | 21071 | 0.99× |


## separate / dense / 65536 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 30619 | 33565 | 1.11× |
| v8 | 64 | pcmMix | selected | plain | 31008 | 35672 | 1.14× |
| v8 | 64 | pcmResidual | selected | plain | 31295 | 34867 | 1.12× |
| v8 | 64 | bitmapUnion | selected | plain | 24460 | 28839 | 1.15× |
| v8 | 64 | bitmapDifference | selected | control | 33852 | 33036 | 1.00× |
| v8 | 64 | pcmMix | selected | control | 35275 | 34885 | 0.99× |
| v8 | 64 | pcmResidual | selected | control | 35840 | 34809 | 1.00× |
| v8 | 64 | bitmapUnion | selected | control | 31985 | 31299 | 0.99× |


## separate / dense / 65536 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 22509 | 25956 | 1.15× |
| v8 | 64 | pcmMix | selected | plain | 22528 | 29395 | 1.30× |
| v8 | 64 | pcmResidual | selected | plain | 22756 | 29361 | 1.29× |
| v8 | 64 | bitmapUnion | selected | plain | 23212 | 26005 | 1.12× |
| v8 | 64 | bitmapDifference | selected | control | 25937 | 26098 | 1.00× |
| v8 | 64 | pcmMix | selected | control | 29250 | 29689 | 1.01× |
| v8 | 64 | pcmResidual | selected | control | 29270 | 29447 | 1.00× |
| v8 | 64 | bitmapUnion | selected | control | 25966 | 26109 | 1.01× |


## separate / late / 1048576 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 21344 | 21306 | 1.02× |
| v8 | 1024 | pcmMix | selected | plain | 21943 | 22321 | 1.01× |
| v8 | 1024 | pcmResidual | selected | plain | 22856 | 22657 | 1.01× |
| v8 | 1024 | bitmapUnion | selected | plain | 21231 | 21380 | 1.02× |
| v8 | 1024 | bitmapDifference | selected | control | 21322 | 21097 | 1.00× |
| v8 | 1024 | pcmMix | selected | control | 22599 | 21937 | 0.99× |
| v8 | 1024 | pcmResidual | selected | control | 23636 | 23960 | 0.99× |
| v8 | 1024 | bitmapUnion | selected | control | 21123 | 21324 | 1.00× |


## separate / late / 1048576 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 1024 | bitmapDifference | selected | plain | 21476 | 21567 | 1.01× |
| v8 | 1024 | pcmMix | selected | plain | 21728 | 21913 | 1.04× |
| v8 | 1024 | pcmResidual | selected | plain | 22956 | 26278 | 1.15× |
| v8 | 1024 | bitmapUnion | selected | plain | 21270 | 21169 | 1.00× |
| v8 | 1024 | bitmapDifference | selected | control | 22134 | 21908 | 0.99× |
| v8 | 1024 | pcmMix | selected | control | 21677 | 21864 | 1.00× |
| v8 | 1024 | pcmResidual | selected | control | 22539 | 22625 | 0.98× |
| v8 | 1024 | bitmapUnion | selected | control | 21262 | 20949 | 1.00× |


## separate / late / 65536 / phase-0

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 33781 | 38461 | 1.16× |
| v8 | 64 | pcmMix | selected | plain | 35343 | 40658 | 1.15× |
| v8 | 64 | pcmResidual | selected | plain | 35289 | 40833 | 1.15× |
| v8 | 64 | bitmapUnion | selected | plain | 29617 | 32924 | 1.12× |
| v8 | 64 | bitmapDifference | selected | control | 36310 | 34373 | 0.94× |
| v8 | 64 | pcmMix | selected | control | 40723 | 38116 | 0.96× |
| v8 | 64 | pcmResidual | selected | control | 41391 | 38711 | 0.95× |
| v8 | 64 | bitmapUnion | selected | control | 32570 | 31212 | 0.97× |


## separate / late / 65536 / phase-1

| Engine | KiB | Kernel | Schedule | Baseline | Baseline MiB/s | Candidate MiB/s | Speedup |
|---|---:|---|---|---|---:|---:|---:|
| v8 | 64 | bitmapDifference | selected | plain | 25400 | 29364 | 1.16× |
| v8 | 64 | pcmMix | selected | plain | 25449 | 32642 | 1.30× |
| v8 | 64 | pcmResidual | selected | plain | 25381 | 32283 | 1.28× |
| v8 | 64 | bitmapUnion | selected | plain | 25463 | 29068 | 1.15× |
| v8 | 64 | bitmapDifference | selected | control | 29374 | 29746 | 1.01× |
| v8 | 64 | pcmMix | selected | control | 32484 | 33277 | 1.03× |
| v8 | 64 | pcmResidual | selected | control | 31252 | 33018 | 1.04× |
| v8 | 64 | bitmapUnion | selected | control | 27470 | 27404 | 1.01× |
