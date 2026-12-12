export function sizes(suite) {
  return suite !== "manual" ? [255, 256, 257, 1024, 4096, 16384, 65536] : [1024, 4096, 16384, 65536];
}
export function profiles(suite) {
  if (suite === "pipeline") return ["auto-both", "open-serial", "open-interleave"];
  if (suite === "auto") return ["stock", "simd4", "words4", "scalar-words", "auto-stream", "auto-both"];
  return ["stock", "plain-simd", "control", "words", "scalar-words", "simd4", "words4"];
}
