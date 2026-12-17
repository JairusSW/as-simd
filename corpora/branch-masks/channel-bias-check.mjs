import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const [root, fixture, suite] = process.argv.slice(2);
const profiles = ["plain", "native-control", "native", "hand"];
const sat8 = value => Math.max(0, Math.min(255, value));
const sat16 = value => Math.max(-32768, Math.min(32767, value));
const threshold = fixture === "channel-threshold";
const cases = threshold ? [
  ["highlights", Uint8Array, (x, i) => sat8(sat8(x + [24, 16, 8, 0][i]) + [12, 11, 3, 0][i]) >
    [200, 180, 128, 255][i] ? 255 : 0],
  ["maskedColor", Uint8Array, (x, i) => Math.min([20, 216, 235, 255][i],
    sat8(sat8(x + [48, 40, 24, 0][i]) - [8, 8, 16, 0][i])) > [12, 210, 240, 30][i] ? 255 : 0],
  ["quietStereo", Int16Array, (x, i) => sat16(sat16(x + [4000, -7000][i]) + [2000, -3000][i]) <=
    [12000, -12000][i] ? -1 : 0],
  ["headroom", Int16Array, (x, i) => Math.min([28000, 24000][i],
    sat16(sat16(x + [7000, 1000][i]) + [5000, 3000][i])) <= [30000, 20000][i] ? -1 : 0],
] : [
  ["tint", Uint8Array, (x, i) => sat8(sat8(x + [24, 16, 8, 0][i]) + [12, 11, 3, 0][i])],
  ["colorKnee", Uint8Array, (x, i) => Math.min([20, 216, 235, 255][i],
    sat8(sat8(x + [48, 40, 24, 0][i]) - [8, 8, 16, 0][i]))],
  ["stereoOffset", Int16Array, (x, i) => sat16(sat16(x + [4000, -7000][i]) + [2000, -3000][i])],
  ["stereoLimiter", Int16Array, (x, i) => Math.min([28000, 24000][i],
    sat16(sat16(x + [7000, 1000][i]) + [5000, 3000][i]))],
];
const wasm = profile => readFileSync(join(root, `${profile}.wasm`));
const body = (module, name) => {
  const info = b.getExportInfo(module.getExport(name));
  return b.emitText(b.getFunctionInfo(module.getFunction(info.value)).body);
};
const previous = b.readBinary(wasm("native-control"));
const current = b.readBinary(wasm("native"));
for (const [name] of cases) {
  if (suite === "channel-bias-default") continue;
  assert.notEqual(body(previous, name), body(current, name), `Missing per-channel fold in ${name}`);
  if (threshold || name === "colorKnee" || name === "stereoLimiter")
    assert.doesNotMatch(body(current, name), /\.(?:add|sub)_sat/, `Unfolded bias in ${name}`);
}
previous.dispose();
current.dispose();

for (const profile of profiles) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm(profile), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  for (const [name, Word, oracle] of cases) {
    const bytes = Word.BYTES_PER_ELEMENT;
    const channels = bytes === 1 ? 4 : 2;
    const values = 2 ** (8 * bytes);
    const span = channels * values * bytes;
    const base = api.memory.grow(Math.ceil(span * 2 / 65536)) * 65536;
    const input = new Word(api.memory.buffer, base, channels * values);
    const output = new Word(api.memory.buffer, base + span, channels * values);
    for (let i = 0; i < values; i++) for (let channel = 0; channel < channels; channel++) {
      input[i * channels + channel] = i + channel * 193;
    }
    api[name](base + span, base, 0, span / 16);
    for (let i = 0; i < input.length; i++)
      assert.equal(output[i], oracle(input[i], i % channels), `${profile} ${name} lane ${i}`);
  }
}
console.log("Every per-channel byte and halfword input agrees with the scalar clipping oracle.");
