import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Exercise each recognized lane width and channel stride, including the
// carry rotations needed when a pixel straddles the two packed words.
const out = "build/prefix-carry-shapes";
mkdirSync(out, { recursive: true });
const source = join(out, "shapes.ts");
const functions = [];
for (const [op, widths] of [["add", [1, 2, 4, 8]], ["xor", [1]]]) {
  for (const width of widths) {
    const combine = op === "xor" ? "v128.xor" : `i${width * 8}x${16 / width}.add`;
    for (let stride = width; stride <= 8; stride += width) {
      const mutable = (stride / width) % 2 === 1;
      const carry = Array.from({ length: 16 }, (_, i) => i < stride ? 16 - stride + i : 16);
      let value = mutable ? "x" : "x0";
      const prefix = [`${mutable ? "let" : "const"} ${value} = ${combine}(v128.load(src), i8x16.shuffle(previous, zero, ${carry}));`];
      for (let shift = stride; shift < 16; shift *= 2) {
        const mask = Array.from({ length: 16 }, (_, i) => i < shift ? 0 : 16 + i - shift);
        const next = mutable ? value : `x${shift}`;
        prefix.push(`${mutable ? "" : "const "}${next} = ${combine}(${value}, i8x16.shuffle(zero, ${value}, ${mask}));`);
        value = next;
      }
      functions.push(`export function ${op}${width}_${stride}(dst: usize, src: usize, blocks: u32): void {
        const zero = i8x16.splat(0);
        let previous = zero;
        while (blocks--) {
          ${prefix.join("\n")}
          previous = ${value};
          v128.store(dst, previous);
          src += 16;
          dst += 16;
        }
      }`);
    }
  }
}
writeFileSync(source, functions.join("\n"));

const modules = ["plain", "shift", "multiply", "independent"].map(mode => {
  const native = mode === "plain";
  const wasm = join(out, `${mode}.wasm`);
  const wat = join(out, `${mode}.wat`);
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", native ? "--enable" : "--disable", "simd",
    "-O3", "-o", wasm, "-t", wat, ...(native ? [] : ["--transform", "./transform"])], {
    env: { ...process.env, AS_SIMD_WORD_PREFIX_CARRY: mode }, stdio: "inherit",
  });
  if (!native) {
    const bodies = readFileSync(wat, "utf8").split(/^ \(func /m)
      .filter(body => /^\$.*\/shapes\/(?:add|xor)\d+_\d+\b/.test(body));
    assert.equal(bodies.length, functions.length);
    assert.ok(bodies.every(body => /\bi64\.load\b/.test(body) && !/\bcall\b/.test(body)), mode);
  }
  return wasm;
});
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", ...modules], { stdio: "inherit" });
console.log(`All ${functions.length} prefix shapes match native SIMD in each packed schedule.`);
