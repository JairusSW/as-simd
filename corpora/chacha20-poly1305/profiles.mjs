export function sizes(suite) {
  if (suite === "tails") return [255, 256, 257, 511, 1023, 4097, 16385, 65535, 65536];
  return suite !== "manual" ? [255, 256, 257, 1024, 4096, 16384, 65536] : [1024, 4096, 16384, 65536];
}
export function profiles(suite) {
  if (suite === "tails") return ["auto-both", "open-interleave", "open-interleave-tail"];
  if (suite === "pipeline") return ["auto-both", "open-serial", "open-interleave"];
  if (suite === "auto") return ["stock", "simd4", "words4", "scalar-words", "auto-stream", "auto-both"];
  return ["stock", "plain-simd", "control", "words", "scalar-words", "simd4", "words4"];
}
