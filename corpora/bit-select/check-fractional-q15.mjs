import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [fixture, ...paths] = process.argv.slice(2);
const boost = process.env.AS_SIMD_Q15_CORPUS === "boost";
const size = 65536 * 2;
const payload = Buffer.alloc(size);
for (let lane = 0; lane < 65536; ++lane) payload.writeUInt16LE((lane * 1889 + 33569) & 65535, 2 * lane);
writeFileSync(fixture, payload);

function nearestEven(x) {
  const floor = Math.floor(x);
  const part = x - floor;
  return floor + Number(part > 0.5 || part === 0.5 && (floor & 1) !== 0);
}

// Check the rounding identities over every gain admitted by the bound
// shared by the three modes. Sample both sides of ties near the limits
// and around zero. The Wasm check below exhausts the input space.
for (let weight = 1; weight < 32768; ++weight) {
  const divisor = weight & -weight;
  const period = 32768 / divisor;
  if (32768 * (weight / divisor) + period / 2 > 2 ** 24) continue;
  for (const base of [-32768, -period, 0, 32768 - period]) {
    for (const delta of [-1, 0, 1]) {
      const input = base + period / 2 + delta;
      if (input < -32768 || input > 32767) continue;
      const sample = Math.fround(input * (weight / 32768));
      const q = (input * weight + 16384) >> 15;
      const tie = (input & (period - 1)) === period / 2;
      assert.equal(q, Math.floor(Math.fround(sample + 0.5)));
      assert.equal(q - Number(tie && (q & 1) !== 0), nearestEven(sample));
      assert.equal(q - Number(tie || q > 0), Math.trunc(Math.fround(sample - 0.5)) | 0);
    }
  }
}

const saturate = x => Math.max(-32768, Math.min(32767, x));
if (boost) {
  for (let weight = 1; weight < 32768; ++weight) {
    const divisor = weight & -weight;
    const period = 32768 / divisor;
    if (32768 * ((32768 + weight) / divisor) + period / 2 > 2 ** 24) continue;
    for (const whole of [-1, 1]) {
      const fraction = whole * weight;
      const gain = whole + fraction / 32768;
      for (const end of [-32768, 32767]) {
        for (const edge of [Math.floor(end / gain), end, -period / 2, period / 2]) {
          for (const delta of [-1, 0, 1]) {
            const x = edge + delta;
            if (x < -32768 || x > 32767) continue;
            const q = (x * fraction + 16384) >> 15;
            const tie = (x & (period - 1)) === period / 2;
            const sample = Math.fround(x * gain);
            assert.equal(saturate(whole * x + q), saturate(Math.floor(Math.fround(sample + 0.5))));
            assert.equal(saturate(whole * x + q - Number(tie && ((q ^ x) & 1) !== 0)), saturate(nearestEven(sample)));
            assert.equal(saturate(whole * x + q - Number(tie || whole * x > 0)),
              saturate(Math.trunc(Math.fround(sample - 0.5)) | 0));
          }
        }
      }
    }
  }
}
const kernels = boost ? [
  ["makeupGain", x => saturate(Math.floor(x * 1.625 + 0.5))],
  ["invertAndBoost", x => saturate(nearestEven(x * -1.875))],
  ["sensorBoost", x => saturate(Math.trunc(x * 1.75 - 0.5) | 0)],
  ["invertSensor", x => saturate(Math.trunc(x * -1.25 - 0.5) | 0)],
] : [
  ["softFader", x => Math.floor(x * 0.625 + 0.5)],
  ["nearestFader", x => nearestEven(x * 0.875)],
  ["sensorBias", x => Math.trunc(x * 0.75 - 0.5) | 0],
];

for (const path of paths) {
  const wasm = readFileSync(path);
  if (path.endsWith("/auto.wasm")) {
    const m = b.readBinary(wasm);
    for (const [name] of kernels) {
      const { value } = b.getExportInfo(m.getExport(name));
      const { body } = b.getFunctionInfo(m.getFunction(value));
      const text = b.emitText(body);
      assert.match(text, /i16x8.q15mulr_sat_s/, name);
      if (boost) assert.match(text, /i16x8.(add|sub)_sat_s/, name);
    }
    m.dispose();
  }
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(5) * 65536;
  const data = new DataView(api.memory.buffer, base);
  for (const phase of [0, 1]) {
    const a = phase, dst = phase + size + 16;
    new Uint8Array(api.memory.buffer, base + a, size).set(payload);
    for (const [name, expect] of kernels) {
      api[name](base + dst, base + a, 0, size / 16);
      for (let i = 0; i < size; i += 2) {
        const input = data.getInt16(a + i, true);
        assert.equal(data.getInt16(dst + i, true), expect(input), `${path}: ${name} sample ${input}`);
      }
    }
  }
}
console.log("Packed fractional gains matched all 65,536 signed PCM16 values at both alignments.");
