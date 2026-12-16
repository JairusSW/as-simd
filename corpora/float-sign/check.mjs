import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, ...profiles] = process.argv.slice(2);
const kernels = [
  ["energyPolarity32", 32, false], ["correlationPolarity32", 32, true], ["energyPolarity64", 64, false],
  ["separatePolarity32", 32, false, true],
];
for (const profile of profiles.length ? profiles : ["plain", "control", "hand", "simd", "gp", "mixed"]) {
  const wat = readFileSync(dir + "/" + profile + ".wat", "utf8");
  const wasm = readFileSync(dir + "/" + profile + ".wasm");
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const end = base + 65536;
  const data = new Uint8Array(api.memory.buffer);
  const view = new DataView(api.memory.buffer);

  for (const [name, bits, correlate, separate] of kernels) {
    const start = wat.search(new RegExp("\n \\(func \\$[^\\s]+/" + name + " \\("));
    assert.ok(start >= 0, name);
    const endOfFunction = wat.indexOf("\n (func", start + 1);
    const code = wat.slice(start, endOfFunction === -1 ? undefined : endOfFunction);
    const gp = profile.startsWith("gp");
    const auto = profile === "simd" || gp || profile === "mixed";
    const context = profile + "/" + name;
    assert.equal(code.includes("-as-simd-float-sign"), auto, context);
    assert.equal(code.includes("i64.load"), profile === "mixed" ||
      (gp && (profile !== "gp-extract" || Boolean(separate))), context);
    assert.equal(code.includes("i64.popcnt"), bits === 32 && profile === "gp-popcnt", context);
    if (auto) {
      const shift = bits === 32 ? "i32x4.shr_u" : "i64x2.shr_u";
      assert.equal(code.includes(shift), !gp, context);
    }
    const unit = bits / 8;
    const round = bits === 32 ? Math.fround : (x) => x;
    const get = (p) => view["getFloat" + bits](p, true);
    const set = (p, x) => view["setFloat" + bits](p, x, true);
    const fill = (p, samples, special = false) => {
      for (let i = 0; i < samples; i++) {
        const addr = p + i * unit;
        const choice = i % 11;
        if (special && choice === 0) {
          if (bits === 32) view.setUint32(addr, 0xffc00042, true);
          else view.setBigUint64(addr, 0xfff8000000000042n, true);
        }
        else if (special && choice === 1) set(addr, -Infinity);
        else if (special && choice === 2) set(addr, -0);
        else set(addr, (i % 11 - 5) * 2 ** (i % 29 - 14) / 3);
      }
    };
    const expected = (a, b, blocks) => {
      const sums = Array(16 / unit).fill(0);
      let count = 0;
      for (let i = 0; i < blocks * 16; i += unit) {
        const x = get(a + i), y = correlate ? get(b + i) : x;
        const lane = i % 16 / unit;
        sums[lane] = round(sums[lane] + round(x * y));
        count += data[(separate ? b : a) + i + unit - 1] >>> 7;
      }
      return { sums, count };
    };
    const check = (dst, a, b, blocks) => {
      const { sums, count } = expected(a, b, blocks);
      api[name](dst, a, b, blocks);
      for (let i = 0; i < sums.length; i++) assert.equal(get(dst + i * unit), sums[i], context + " lane " + i);
      assert.equal(view.getUint32(dst + 16, true), count, context + " signs");
    };
    const a = base + 1, b = a + 10002, dst = b + 10003;
    for (const blocks of [0, 1, 3, 4, 5, 7, 8, 9, 127, 128, 257]) {
      for (const special of [false, true]) {
        fill(a, blocks * 16 / unit, special);
        fill(b, blocks * 16 / unit, special);
        check(dst, a, b, blocks);
      }
      check(a + 3, a, a + 1, blocks); // The output can overlap either read-only plane.
    }
    // A regrouped sum can retain small terms that the source rounds away.
    const products = [2 ** 24, 1, -(2 ** 24), 1];
    for (let block = 0; block < 8; block++) {
      for (let lane = 0; lane < 16; lane += unit) {
        set(a + block * 16 + lane, correlate || block ? 1 : 2 ** (bits === 32 ? 12 : 27));
        set(b + block * 16 + lane, correlate ? products[block % 4] : -1);
      }
    }
    check(dst, a, b, 8);
    data.fill(0x77, dst, dst + 20);
    assert.throws(() => api[name](dst, end - 48, b, 10), WebAssembly.RuntimeError, context);
    assert.ok(data.slice(dst, dst + 20).every((byte) => byte === 0x77), context + " writes before input trap");
    if (correlate || separate)
      assert.throws(() => api[name](dst, a, end - 48, 10), WebAssembly.RuntimeError, context);
    fill(a, 80 / unit);
    fill(b, 80 / unit);
    const { sums } = expected(a, b, 5);
    assert.throws(() => api[name](end - 16, a, b, 5), WebAssembly.RuntimeError, context);
    sums.forEach((sum, i) => assert.equal(get(end - 16 + i * unit), sum, context + " store preceding trap"));
  }
}
