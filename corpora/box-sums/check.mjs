import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const wide = process.argv[2] === "--wide";
const weighted = process.argv[2] === "--weighted";
const grouped = process.argv[2] === "--grouped" || process.argv[2] === "--portable-grouped";
const portable = process.argv[2] === "--portable" || process.argv[2] === "--portable-grouped";
const separable = (portable && !grouped) || process.argv[2] === "--separable";
if (separable) {
  const { factorBoxWeights } = await import("../../transform/lib/box-sums.js");
  const normalize = x => x << 16 >> 16;
  assert.deepEqual(factorBoxWeights([[-1, -1, 1, 1], [-2, -2, 2, 2]], normalize),
    { vertical: [1, 2], horizontal: [-1, -1, 1, 1] });
  assert.equal(factorBoxWeights([[1, 2, 1], [2, 4, -2]], normalize), undefined);
  assert.deepEqual(factorBoxWeights([[1, 30000], [2, -5536]], normalize),
    { vertical: [1, 2], horizontal: [1, 30000] });
}
const maps = grouped ? [
  { name: "laplacianHalfwords3x3", bytes: 2, stencil: [
    [[2, 1]], [[0, 1], [2, -4], [4, 1]], [[2, 1]], [],
  ] },
  { name: "ridgeHalfwords3x5", bytes: 2, stencil: [
    [[2, -1], [4, -2], [6, -1]], [[0, -1], [2, -2], [4, 14], [6, -2], [8, -1]],
    [[2, -1], [4, -2], [6, -1]], [],
  ] },
  { name: "embossHalfwords4x5", bytes: 2, stencil: [
    [[0, -1], [4, -1], [8, -1]], [[0, -1], [2, 1], [4, 3], [6, 1], [8, -1]],
    [[0, -1], [2, 1], [4, 3], [6, 1], [8, -1]], [[0, -1], [4, -1], [8, -1]],
  ] },
] : separable ? [
  { name: "smoothHalfwords4x5", taps: 5, bytes: 2, weights: [1, 3, 3, 1], horizontal: [1, 4, 6, 4, 1], bias: 64, shift: 7 },
  { name: "gradientHalfwords4x5", taps: 5, bytes: 2, weights: [1, 2, 2, 1], horizontal: [-1, -1, 0, 1, 1] },
  { name: "tentWords4x5", taps: 5, bytes: 4, weights: [1, 3, 3, 1], horizontal: [1, 2, 3, 2, 1] },
] : weighted ? [
  { name: "edgeHalfwords4x9", taps: 9, bytes: 2, weights: [1, 1, -1, -1] },
  { name: "weightedEdgeHalfwords4x9", taps: 9, bytes: 2, weights: [1, 2, -2, -1] },
  { name: "weightedEdgeWords4x5", taps: 5, bytes: 4, weights: [3, 1, -2, -2] },
] : wide ? [
  { name: "sumBytes4x17", taps: 17, bytes: 1 },
  { name: "sumHalfwords4x13", taps: 13, bytes: 2 },
  { name: "sumWords4x17", taps: 17, bytes: 4 },
] : [
  { name: "blur4x4", taps: 4, bytes: 2, bias: 8, shift: 4 },
  { name: "sumBytes4x5", taps: 5, bytes: 1 },
  { name: "sumHalfwords4x7", taps: 7, bytes: 2 },
  { name: "sumWords4x3", taps: 3, bytes: 4 },
];
const profiles = await Promise.all(process.argv.slice(wide || weighted || separable || grouped ? 3 : 2).map(async file => {
  const wasm = readFileSync(file);
  if (/\/(?:[124](?:-index)?|auto)\.wasm$/.test(file)) {
    const module = b.readBinary(wasm);
    for (const { name } of maps) {
      const { value } = b.getExportInfo(module.getExport(name));
      const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
      const called = portable ? [...body.matchAll(/\(call \$([^\s)]+)/g)].map(([, target]) =>
        b.emitText(b.getFunctionInfo(module.getFunction(target)).body)) : [];
      const required = portable ? "(i64.store" : "(i8x16.shuffle";
      const hasSchedule = [body, ...called].some(text => text.includes("(memory.size") && text.includes(required) &&
        (!portable || !grouped || text.includes("(i64.or") && text.includes("(i64.shr_u")));
      const expectSchedule = !grouped || portable || process.env.AS_SIMD_BOX_EXPECT_GROUPED !== "0";
      assert.equal(hasSchedule, expectSchedule,
        `${file}: ${name} should ${expectSchedule ? "use" : "skip"} the checked ${portable ? "packed word" : "vector"} sum loop`);
    }
    module.dispose();
  }
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, { env: { abort() { throw Error("abort"); } } });
  // The generic polyfill can allocate intermediate vectors. Leave heap
  // space ahead of the final page while keeping its far edge trappable.
  if (portable) {
    api.memory.grow(16);
    api.__pin(api.__new(1, 1));
  }
  const base = api.memory.grow(1) * 65536;
  return { api, base, file };
}));
assert.ok(profiles.length > 1);

let seed = 0x6b904db8;
const input = Uint8Array.from({ length: 65536 }, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed >>> 24;
});
for (const { name, taps = 0, bytes, bias = 0, shift = 0, weights = [1, 1, 1, 1], horizontal = Array(taps).fill(1), stencil } of maps) {
  const rowsTaps = stencil ?? weights.map(weight => horizontal.map((coefficient, tap) => [tap * bytes, weight * coefficient]));
  const halos = rowsTaps.map(row => row.at(-1)?.[0]);
  const lastRow = halos.findLastIndex(halo => halo !== undefined);
  const bits = bytes * 8;
  const modulus = 2 ** bits;
  for (const blocks of wide ? [0, 1, 4, 5, 6, 7, 63, 64, 65, 66, 67, 68, 69, 128, 129] :
    [0, 1, 4, 63, 64, 65, 67, 128, 129]) {
    const normal = [37, 4121, 8247, 12387];
    const cases = [17003, 36, 37, 38, 4136].map(dst => ({ dst, rows: normal }));
    cases.push({ dst: 17003, rows: normal.map(() => normal[0]) });
    if (grouped) {
      for (const row of normal) cases.push({ dst: row, rows: normal }, { dst: row + 1, rows: normal });
    }
    const boundaryRows = grouped ? halos.flatMap((halo, row) => halo === undefined ? [] : [row]) : [lastRow];
    for (const delta of [0, 1]) {
      for (const row of boundaryRows) {
        const rows = normal.slice();
        rows[row] = input.length - blocks * 16 - halos[row] + delta;
        cases.push({ dst: 17003, rows });
      }
      cases.push({ dst: input.length - blocks * 16 + delta, rows: normal });
    }
    for (const { dst, rows } of cases) {
      const expected = input.slice();
      const view = new DataView(expected.buffer);
      let trap = false;
      for (let i = 0; i < blocks; i++) {
        const pos = i * 16;
        if (rows.some((row, index) => halos[index] !== undefined && row + pos + 16 + halos[index] > expected.length) ||
            dst + pos + 16 > expected.length) {
          trap = true;
          break;
        }
        const result = [];
        for (let lane = 0; lane < 16; lane += bytes) {
          let sum = bias;
          for (const [index, row] of rows.entries())
            for (const [offset, coefficient] of rowsTaps[index])
              sum += coefficient * view["getUint" + bits](row + pos + lane + offset, true);
          result.push(((sum % modulus + modulus) % modulus) >>> shift);
        }
        for (const [lane, value] of result.entries()) view["setUint" + bits](dst + pos + lane * bytes, value, true);
      }
      for (const { api, base, file } of profiles) {
        if (portable) api.__collect();
        const memory = new Uint8Array(api.memory.buffer, base);
        memory.set(input);
        const description = `${file} ${name} ${blocks} vectors at ${dst} from ${rows}`;
        const run = () => api[name](base + dst, ...rows.map(row => base + row), blocks);
        if (trap) assert.throws(run, WebAssembly.RuntimeError, description); else run();
        assert.ok(Buffer.from(memory.buffer, memory.byteOffset, memory.byteLength).equals(expected), description);
      }
    }
  }
}

console.log("Box sums matched the scalar oracle for wrapping lanes, rounding, aliasing, tails, and writes before traps.");
