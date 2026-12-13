import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "as-simd-word-average-"));
const cases = [
  { width: 8, signed: false, round: false },
  { width: 8, signed: true, round: false },
  { width: 16, signed: false, round: false },
  { width: 16, signed: true, round: false },
  { width: 8, signed: true, round: true, live: true },
];
function kernel({ width, signed, round, live }, index) {
  const lane = width === 8 ? "i8x16" : "i16x8";
  const wide = width === 8 ? "i16x8" : "i32x4";
  const sign = signed ? "s" : "u";
  const midpoint = sum => `${wide}.shr_${sign}(${round ? `${wide}.add(${sum}, ${wide}.splat(1))` : sum}, 1)`;
  return `
    export function midpoint${index}(dst: usize, a: usize, b: usize): i32 {
      const x = v128.load(a);
      const y = v128.load(b);
      const lo = ${wide}.add(${wide}.extend_low_${lane}_${sign}(x), ${wide}.extend_low_${lane}_${sign}(y));
      const hi = ${wide}.add(${wide}.extend_high_${lane}_${sign}(y), ${wide}.extend_high_${lane}_${sign}(x));
      v128.store(dst, ${lane}.narrow_${wide}_${sign}(${midpoint("lo")}, ${midpoint("hi")}));
      return ${live ? "v128.extract_lane<i16>(lo, 0)" : "0"};
    }`;
}
try {
  const input = join(dir, "fixture.ts");
  writeFileSync(input, cases.map(kernel).join("\n"));
  for (const [name, fold, simd, transform] of [
    ["native", "0", "--enable", []],
    ["control", "0", "--disable", ["--transform", "./transform"]],
    ["auto", "1", "--disable", ["--transform", "./transform"]],
  ]) {
    const output = join(dir, name + ".wasm");
    const text = join(dir, name + ".wat");
    execFileSync("node_modules/.bin/asc", [input, "--config", "none", simd, "simd",
      ...transform, "--exportRuntime", "-O3", "-o", output, "-t", text], {
      env: { ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
        AS_SIMD_OPTIMIZE: "1", AS_SIMD_WORD_ROUNDED_AVERAGE: fold },
    });
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(output), {
      env: { abort() { throw Error("AssemblyScript abort"); } },
    });
    const base = api.__pin(api.__new(48, 1));
    const wat = readFileSync(text, "utf8");
    for (const [index, { width, signed, round, live }] of cases.entries()) {
      const func = wat.match(new RegExp(`^ \\(func [^\\n]+/midpoint${index} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
      assert.ok(func, name + " midpoint" + index);
      if (name === "auto") {
        if (live) assert.match(func, /call .*__new|call .*narrow/, "live intermediate must survive");
        else assert.doesNotMatch(func, /call .*__new|call .*narrow/, "floor form should be folded");
      }
      const bytes = width / 8;
      const sign = 1 << (width - 1);
      const bounds = [0, 1, sign - 1, sign, sign + 1, 2 * sign - 1];
      for (const a of bounds) for (const b of bounds) {
        let view = new DataView(api.memory.buffer);
        const put = (offset, value) => width === 8 ? view.setUint8(offset, value) : view.setUint16(offset, value, true);
        const get = offset => width === 8
          ? signed ? view.getInt8(offset) : view.getUint8(offset)
          : signed ? view.getInt16(offset, true) : view.getUint16(offset, true);
        for (let i = 0; i < 16; i += bytes) {
          put(base + i, a + i);
          put(base + 16 + i, b + 3 * i);
        }
        const result = api["midpoint" + index](base + 32, base, base + 16);
        view = new DataView(api.memory.buffer);
        assert.equal(result, live ? get(base) + get(base + 16) : 0);
        for (let i = 0; i < 16; i += bytes)
          assert.equal(get(base + 32 + i), (get(base + i) + get(base + 16 + i) + Number(round)) >> 1);
      }
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("SIMD-free midpoint folding preserves floor rounding and live widened intermediates.");
