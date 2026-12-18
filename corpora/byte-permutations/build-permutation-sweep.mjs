import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const arch = process.argv[2] ?? "arm64";
assert.ok(arch === "arm64" || arch === "x64");
const mode = process.argv[3] ?? "pixel";
assert.ok(mode === "pixel" || mode === "word-swaps");
const root = `build/${mode}-permutations/${arch}`;
mkdirSync(root, { recursive: true });
const source = `${root}/index.ts`;
const kernels = [];
const lines = [];

function* permutations(lanes, first = 0) {
  if (first === lanes.length) {
    yield [...lanes];
    return;
  }
  for (let i = first; i < lanes.length; i++) {
    [lanes[first], lanes[i]] = [lanes[i], lanes[first]];
    yield* permutations(lanes, first + 1);
    [lanes[first], lanes[i]] = [lanes[i], lanes[first]];
  }
}

const maps = mode === "pixel"
  ? [...permutations([0, 1, 2, 3])].map(channels => ({
      name: `perm${channels.join("")}`,
      lanes: Array.from({ length: 4 }, (_, pixel) => channels.map(channel => pixel * 4 + channel)).flat(),
    }))
  : Array.from({ length: 8 }, (_, a) => Array.from({ length: 7 - a }, (_, offset) => {
      const b = a + offset + 1;
      const word = Array.from({ length: 8 }, (_, i) => i === a ? b : i === b ? a : i);
      return { name: `swap${a}${b}`, lanes: [...word, ...word.map(i => i + 8)] };
    })).flat();
for (const { name, lanes } of maps) {
  kernels.push(name);
  lines.push(`export function ${name}(dst: usize, src: usize, unused: usize, blocks: u32): void {`,
    "  while (blocks--) {",
    "    const x = v128.load(src);",
    `    v128.store(dst, i8x16.shuffle(x, x, ${lanes.join(", ")}));`,
    "    dst += 16;",
    "    src += 16;",
    "  }",
    "}", "");
}
assert.equal(kernels.length, mode === "pixel" ? 24 : 28);
writeFileSync(source, lines.join("\n"));
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${root}/${engine}`;
  mkdirSync(dir, { recursive: true });
  for (const profile of ["plain", "control", "auto"]) {
    const env = { ...process.env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    if (profile === "control") env.AS_SIMD_WORD_PERMUTE_STREAM = "0";
    else delete env.AS_SIMD_WORD_PERMUTE_STREAM;
    execFileSync("node_modules/.bin/asc", [source, "--config", "none",
      profile === "plain" ? "--enable" : "--disable", "simd", "-O3", "--exportRuntime",
      ...(profile === "plain" ? [] : ["--transform", "./transform"]),
      "-o", `${dir}/${profile}.wasm`], { env, stdio: "inherit" });
  }
  execFileSync(process.execPath, ["corpora/check.mjs", ...["plain", "control", "auto"].map(p => `${dir}/${p}.wasm`)],
    { stdio: "inherit" });
  execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--kernels=" + kernels.join(","),
    ...["plain", "control", "auto"].map(p => `${dir}/${p}.wasm`)], { stdio: "inherit" });
  execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", `${dir}/auto.wasm`]);
}
