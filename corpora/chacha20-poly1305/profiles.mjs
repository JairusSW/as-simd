export function sizes(suite) {
  if (suite === "dispatch") return [64, 128, 255, 256, 257, 511, 512, 513, 4097, 65536];
  if (suite === "seal") return [255, 511, 512, 513, 767, 1024, 4097, 65535, 65536];
  if (suite === "tails") return [255, 256, 257, 511, 1023, 4097, 16385, 65535, 65536];
  return suite !== "manual" ? [255, 256, 257, 1024, 4096, 16384, 65536] : [1024, 4096, 16384, 65536];
}
export function profiles(suite) {
  if (suite === "dispatch") return ["auto-both", "aead-inner", "aead-guard", "aead-copy"];
  if (suite === "seal") return ["open-interleave-tail", "seal-serial", "seal-interleave"];
  if (suite === "tails") return ["auto-both", "open-interleave", "open-interleave-tail"];
  if (suite === "pipeline") return ["auto-both", "open-serial", "open-interleave"];
  if (suite === "auto") return ["stock", "simd4", "words4", "scalar-words", "auto-stream", "auto-both"];
  return ["stock", "plain-simd", "control", "words", "scalar-words", "simd4", "words4"];
}
