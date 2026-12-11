import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const arch = process.argv[2] ?? process.arch;
assert.ok(arch === "x64" || arch === "arm64");
const root = "build/mask-helpers";
const out = root + "/" + arch;
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
for (const profile of ["plain", "control", "auto", "default", "hand"]) {
  const source = profile === "hand" ? "hand" : "index";
  const flags = profile === "plain" ? ["--enable", "simd"] :
    profile === "hand" ? ["--disable", "simd"] : ["--disable", "simd", "--transform", "./transform"];
  execFileSync("node_modules/.bin/asc", [
    "corpora/mask-helpers/" + source + ".ts", "--config", "none", "-O3", "--exportRuntime",
    ...flags, "-o", out + "/" + profile + ".wasm",
  ], { env: { ...env, AS_SIMD_TARGET: arch,
    ...(profile === "default" ? {} : { AS_SIMD_WORD_MASK_HELPERS: profile === "auto" ? "1" : "0" }),
  } });
}
assert.deepEqual(readFileSync(out + "/auto.wasm"), readFileSync(out + "/default.wasm"));
const waveform = Buffer.alloc(65536);
for (let sample = 0; sample < waveform.length / 2; sample++) {
  const amplitude = (sample >> 8) & 1 ? 16000 : 500;
  waveform.writeInt16LE(Math.round(amplitude * Math.sin(sample * 0.13)), sample * 2);
}
writeFileSync(root + "/pcm16.bin", waveform);
