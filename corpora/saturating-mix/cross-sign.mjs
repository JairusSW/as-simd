import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reportStreams } from "../report-paired-streams.mjs";

const kernels = {
  mixUnsignedLevel:       [16, true, false, true, 1],
  subtractUnsignedFloor:  [16, true, false, true, -1],
  positivePcmDelta:        [16, true, true, false, -1],
  signedLumaDelta:         [8, false, false, true, -1],
  subtractCenteredLuma:   [8, false, true, true, -1],
  addLumaClipped:          [8, false, false, true, 1],
  clampLumaAboveFloor:    [8, true, false, false, -1],
  applyLumaOffset:        [8, false, true, false, 1],
  removeLumaOffset:       [8, false, true, false, -1],
  combineLumaResiduals:   [8, true, true, false, 1],
  mixOffsetPcm:           [16, false, true, false, 1],
  removePcmBias:          [16, false, true, false, -1],
  combinePcmResiduals:    [16, true, true, false, 1],
  pcmMix:                 [16, true, true, true, 1],
  pcmSubtractClipped:     [16, true, true, true, -1],
  overlayLuma:            [8, false, false, false, 1],
  subtractLuma:           [8, false, false, false, -1],
  mix16:                  [16, true, true, true, 1],
  difference16:           [16, true, true, true, -1],
  mix8:                   [8, true, true, true, 1],
  difference8:            [8, true, true, true, -1],
};
const [action, dir] = process.argv.slice(2);
const portable = action === "check-portable" || action === "report-portable";
const profiles = portable ? ["plain", "polyfill", "control", "narrow", "swar"] :
  ["plain", "control", "hand", "auto", "polyfill", "swar-control", "swar"];
const prefix = action === "report-portable" ? "modules/" : action === "report" ? "v8/" : "";
const plain = new WebAssembly.Module(readFileSync(`${dir}/${prefix}plain.wasm`));
const names = WebAssembly.Module.exports(plain).filter(entry => entry.kind === "function" &&
  !entry.name.startsWith("__")).map(entry => entry.name);
assert.ok(names.length && names.every(name => Object.hasOwn(kernels, name)));
if (action === "report-portable") {
  reportStreams(dir + "/results", {
    build: dir, kernels: names, profiles, baselines: ["plain", "control", "narrow"], candidates: ["swar"],
  });
  process.exit();
}
if (action === "report") {
  const [results = `${dir}/results`] = process.argv.slice(4);
  const options = { build: dir, kernels: names, profiles };
  reportStreams(results + "/native", { ...options, baselines: ["plain", "control", "hand"], candidates: ["auto"] });
  const first = JSON.parse(readFileSync(results + "/swar/v8-65536-polyfill-swar-forward.jsonl", "utf8").split("\n", 1)[0]);
  const bufferPhase = first.bufferPhases === undefined ? null : 0;
  console.log(bufferPhase === null ? "\nJavaScript SWAR, allocator-selected placement\n" : "\nJavaScript SWAR, phase zero\n");
  reportStreams(results + "/swar", {
    ...options, baselines: ["polyfill", "swar-control", "plain", "hand"], candidates: ["swar"], engines: ["v8", "jsc"], bufferPhase,
  });
  console.log("\nWago SWAR, phase zero\n");
  reportStreams(results + "/native", {
    ...options, baselines: ["polyfill", "swar-control", "plain", "hand"], candidates: ["swar"], engines: ["wago"],
  });
  process.exit();
}
assert.ok(action === "check" || action === "check-portable");

for (const profile of profiles) {
  const path = `${dir}/${profile}.wasm`;
  const api = portable && profile === "swar"
    ? await (await import("../allocation-counter.mjs")).allocationCounter(path)
    : (await WebAssembly.instantiate(readFileSync(path), {
      env: { abort() { throw new Error("AssemblyScript abort"); } },
    })).instance.exports;
  const length = 65536;
  const left = api.memory.grow(4) * 65536 + 1;
  const right = left + length + 5, dest = right + length + 3;
  const memory = new DataView(api.memory.buffer);
  for (const name of names) {
    const [bits, signedA, signedB, signedOut, direction] = kernels[name];
    const width = bits / 8, top = 1 << (bits - 1), full = top * 2 - 1;
    const readSigned = (value, signed) => signed && value >= top ? value - top * 2 : value;
    const edge = [0, 1, top - 2, top - 1, top, top + 1, full - 1, full];
    const write = width === 1 ? memory.setUint8.bind(memory) : memory.setUint16.bind(memory);
    const read = width === 1 ? memory.getUint8.bind(memory) : memory.getUint16.bind(memory);
    const expected = new Uint16Array(length / width);
    let state = 0xc0f28641;
    const random = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state & full;
    };
    for (let i = 0; i < expected.length; ++i) {
      const a = width === 1 ? i & 255 : i < 64 ? edge[i & 7] : random();
      const b = width === 1 ? i >>> 8 : i < 64 ? edge[i >>> 3] : random();
      write(left + i * width, a, true);
      write(right + i * width, b, true);
      const result = readSigned(a, signedA) + direction * readSigned(b, signedB);
      expected[i] = Math.max(signedOut ? -top : 0, Math.min(signedOut ? top - 1 : full, result)) & full;
    }
    const allocations = api.allocations?.value;
    api[name](dest, left, right, length / 16);
    assert.equal(api.allocations?.value, allocations, `${profile}/${name} allocated a vector`);
    for (let i = 0; i < expected.length; ++i)
      assert.equal(read(dest + i * width, true), expected[i], `${profile}/${name} lane ${i}`);
  }
}

const wasmBody = (profile, name) => {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const body = wat.split(/^ \(func /m).find(part => part.split(" ", 1)[0].endsWith("/" + name));
  assert.ok(body, `${profile}/${name}`);
  return body;
};
for (const name of names) {
  if (!portable) {
    assert.match(wasmBody("control", name), /\.extend_(?:high|low)_/);
    assert.doesNotMatch(wasmBody("auto", name), /\.extend_(?:high|low)_|\.narrow_/);
    assert.match(wasmBody("auto", name), /\.(?:add|sub)_sat_[su]/);
  }
  assert.doesNotMatch(wasmBody("swar", name), /\bcall [^\n]*(?:__new|V128Fallback)/);
}
assert.notDeepEqual(readFileSync(`${dir}/swar.wasm`), readFileSync(`${dir}/${portable ? "control" : "swar-control"}.wasm`));
console.log("Cross-sign saturation matched every byte pair and signed and unsigned halfword boundaries.");
