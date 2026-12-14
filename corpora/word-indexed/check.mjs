import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, engine, ordered] = process.argv.slice(2);
const modules = ["plain", "control", "auto", "default"].map(profile => ({ profile,
  wasm: new WebAssembly.Module(readFileSync(`${dir}/${profile}.wasm`)) }));
function instantiate({ wasm }) {
  const { exports: api } = new WebAssembly.Instance(wasm, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.__pin(api.__new(512, 1));
  const base = api.memory.grow(1) * 65536;
  return { api, base, bytes: new Uint8Array(api.memory.buffer) };
}

const names = ["pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias"];
for (const name of names) {
  const floating = name.startsWith("vector");
  for (const blocks of [0, 1, 15, 16, 17, 31, 64, 67]) {
    for (const [offset, boundary] of [[-3, "none"], [0, "none"], [1, "none"], [4097, "none"],
      [4097, "input"], [4097, "output"]]) {
      const expected = modules.map(module => {
        const { api, base, bytes } = instantiate(module);
        const input = boundary === "input" ? bytes.length - 481 : base + 513;
        const output = boundary === "output" ? bytes.length - 479 : boundary === "input" ? base + offset : input + offset;
        bytes.fill(0xa5, base);
        if (floating) {
          const view = new DataView(bytes.buffer);
          for (let i = 0; i < Math.min(blocks * 16, bytes.length - input) - 3; i += 4)
            view.setFloat32(input + i, (i - 80) * 0.125, true);
        } else {
          for (let i = 0; i < Math.min(blocks * 16, bytes.length - input); ++i)
            bytes[input + i] = (i * 139 + (i >> 4)) & 255;
        }
        let trapped = false;
        try { api[name](output, input, 0, blocks); }
        catch (error) { assert.ok(error instanceof WebAssembly.RuntimeError); trapped = true; }
        return [trapped, bytes.slice(base)];
      });
      for (let i = 1; i < expected.length; ++i)
        assert.deepEqual(expected[i], expected[0], `${modules[i].profile}/${name}/${blocks}/${offset}/${boundary}`);
    }
  }
  if (floating) for (const module of modules) {
    const { api, base, bytes } = instantiate(module);
    const input = base + 1, dst = base + 8195, view = new DataView(bytes.buffer);
    const patterns = [0x80000000, 0x7f800000, 0xff800000, 0x007fffff, 0x00000001, 0x80800000,
      0x7f800123, 0xffc08000, 0x3f7fffff];
    for (let i = 0; i < 272; ++i) view.setUint32(input + 4 * i, patterns[i % patterns.length], true);
    api[name](dst, input, 0, 68);
    for (let i = 0; i < 272; ++i) {
      const a = view.getFloat32(input + 4 * i, true), result = view.getFloat32(dst + 4 * i, true);
      if (Number.isNaN(a)) assert.equal(view.getUint32(dst + 4 * i, true) & 0x7fc00000, 0x7fc00000);
      else assert.equal(result, Math.fround(name === "vectorGain" ? a * 0.75 : a + 1.25));
    }
  }
}
if (engine) {
  function allocates(profile, name) {
    const text = readFileSync(`${dir}/${profile}.wat`, "utf8");
    const body = text.split(/^ \(func /m).find(part => part.startsWith(`$corpora/word-indexed/index/${name} `));
    assert.ok(body, `${profile}/${name} must have a compiled body`);
    return /call \$[^\s]*\/__new\b/.test(body);
  }
  for (const name of ["lumaBrightness", "thresholdImage", "vectorBias"]) {
    assert.ok(allocates("control", name), `control/${name} allocation`);
    assert.equal(allocates("auto", name), ordered !== "1", `auto/${name} allocation`);
    assert.equal(allocates("default", name), engine === "jsc" && name === "thresholdImage", `default/${name} allocation`);
  }
}
console.log("Indexed maps matched SIMD at unaligned spans, overlapping addresses, traps, and IEEE floating-point boundaries.");
