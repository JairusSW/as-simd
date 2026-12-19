# Renamed UTF decoder proof

`utf-as-ed2a0b27.tar.gz` contains `assembly/utf` and `LICENSE` from the
MIT-licensed utf-as commit `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`.
SHA-256: `a614727699d17a2e18bb09cfabf98ce1bdbc6d5b51aaa5d85cb2c8a86383eba2`.
The archive makes this check independent of a neighboring utf-as checkout.

The default supplementary UTF specialization recognizes the exact parsed
decoder and follows its `./common` and `./tables` imports to verify those
dependencies. `check.mjs` proves that relocating the decoder still matches,
while missing or modified dependencies do not. `check-runtime.mjs` builds the
original, renamed, and plain SIMD decoders for the ARM64 V8 default profile.
It checks that the tuned decoder bodies agree, that tuning changes the plain
body, and that results, output bytes, overlap, and a boundary trap agree.

From the repository root:

```sh
npm ci --ignore-scripts --no-audit --no-fund
atock -t build -- npm run build:transform
atock -t test -- node corpora/utf-as/supplementary-proof/check.mjs
atock -t test -- node corpora/utf-as/supplementary-proof/check-runtime.mjs
```
