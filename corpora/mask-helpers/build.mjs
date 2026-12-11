import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const arch = process.argv[2] ?? process.arch;
assert.ok(arch === "x64" || arch === "arm64");
const root = "build/mask-helpers";
const out = root + "/" + arch;
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
for (const profile of ["plain", "control", "auto", "default", "range", "hand",
  "simd-control", "simd-range", "simd-default", "scratch-control", "scratch"]) {
  const source = profile === "hand" ? "hand" : "index";
  const simd = profile === "plain" || profile.startsWith("simd-");
  const useTransform = profile !== "plain" && profile !== "hand";
  const ranges = profile === "range" || profile.startsWith("scratch");
  execFileSync("node_modules/.bin/asc", [
    "corpora/mask-helpers/" + source + ".ts", "--config", "none", "-O3", "--exportRuntime",
    simd ? "--enable" : "--disable", "simd",
    ...(useTransform ? ["--transform", "./transform"] : []),
    "-o", out + "/" + profile + ".wasm",
  ], { env: { ...env, AS_SIMD_TARGET: arch,
    ...(profile === "default" ? {} : { AS_SIMD_WORD_RANGES: ranges ? "1" : "0" }),
    ...(profile === "simd-default" ? {} : { AS_SIMD_VECTOR_RANGES: profile === "simd-range" ? "1" : "0" }),
    AS_SIMD_WORD_SCRATCH: profile === "scratch" ? "private" : profile === "scratch-control" ? "expose" : "0",
    ...(profile === "scratch-control" ? { AS_SIMD_INLINE_WORDS: "1" } : {}),
    ...(profile === "default" ? {} : { AS_SIMD_WORD_MASK_HELPERS: profile === "auto" || ranges ? "1" : "0" }),
  } });
}
assert.deepEqual(readFileSync(out + "/range.wasm"), readFileSync(out + "/default.wasm"));
const simdDefault = arch === "x64" ? "simd-range" : "simd-control";
assert.deepEqual(readFileSync(out + "/" + simdDefault + ".wasm"), readFileSync(out + "/simd-default.wasm"));
for (const [profile, gpBlocks] of [["pcm-simd", 0], ["pcm-mix1", 1], ["pcm-mix2", 2], ["pcm-gp", 4]]) {
  execFileSync("node_modules/.bin/asc", [
    "corpora/mask-helpers/pcm-schedules.ts", "--config", "none", "-O3", "--exportRuntime",
    "--enable", "simd", "--use", "PCM_GP_BLOCKS=" + gpBlocks, "-o", out + "/" + profile + ".wasm",
  ], { env });
}
const waveform = Buffer.alloc(65536);
for (let sample = 0; sample < waveform.length / 2; sample++) {
  const amplitude = (sample >> 8) & 1 ? 16000 : 500;
  waveform.writeInt16LE(Math.round(amplitude * Math.sin(sample * 0.13)), sample * 2);
}
writeFileSync(root + "/pcm16.bin", waveform);
