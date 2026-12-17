import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [root, mode, target = "arm64", experiment] = process.argv.slice(2);
const packedMixed = experiment === "1";
const compare32 = mode === "sparse-fields-trim32";
const candidates = mode === "sparse-fields-candidates";
const trimmed = mode === "sparse-fields-trimmed" || compare32;
const engine = trimmed || candidates || mode === "sparse-fields" ? undefined : mode;
const fields = [
  ["recordId", [0xffffffffn, 0n]],
  ["statusFlags", [0n, 0x0017000000000000n]],
  ["idAndType", [0xffffffffn, 0x00ff000000000000n]],
];
const shippingBodies = new Map();
const profiles = engine ? ["plain", "shipping", "selected"] :
  candidates ? ["plain", "shipping", "hand", "mixed8", "trim32"] :
    trimmed ? ["plain", "words8", "hand", "trim8", ...(compare32 ? ["trim32"] : [])] :
    ["plain", "narrow8", "words8", "mixed8"];
for (const profile of profiles) {
  const imports = { env: { abort() { throw new Error("AssemblyScript abort"); } } };
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(join(root, profile + ".wasm")), imports);
  const first = api.memory.grow(engine ? 4 : 1) * 65536 + 1;
  const second = first + (engine ? 65570 : 4098);
  const memory = new Uint8Array(api.memory.buffer);
  const functions = readFileSync(join(root, profile + ".wat"), "utf8").split(/^ \(func /m);
  for (const [name, masks] of fields) {
    const run = api[name];
    if (engine || profile !== "plain" && profile !== "hand" && profile !== "shipping") {
      const body = functions.find(text => text.split(" ", 1)[0].endsWith("/" + name));
      const loop = /^( +)loop [^\n]*-as-simd-native-record-count(-sparse)?\n([\s\S]*?)^\1end$/m;
      const useSparse = name === "statusFlags" || (target === "arm64") === (engine === "wago");
      const sparseLoop = engine && profile === "selected" && useSparse;
      const found = loop.exec(body);
      if (engine && !packedMixed) assert.equal(found?.[2] === "-sparse", Boolean(sparseLoop), `${profile}/${name}`);
      if (profile === "shipping") shippingBodies.set(name, body);
      if (profile === "selected" && !packedMixed && !useSparse) assert.equal(body, shippingBodies.get(name), name);
      const selectedSubwords = sparseLoop && engine === "wago" &&
        (target === "arm64" ? name === "idAndType" : name === "statusFlags");
      if (packedMixed && profile === "selected") {
        assert.ok(found && !found[2], name);
        const code = found[3];
        assert.equal(code.match(/\bv128\.load\b/g)?.length ?? 0, 8);
        assert.doesNotMatch(code, /\bi64\.load\b/);
        assert.equal(code.match(/\bi32\.load\b/g)?.length ?? 0, name === "statusFlags" ? 0 : 8);
        assert.equal(code.match(/\bi32\.load8_u\b/g)?.length ?? 0, name === "recordId" ? 0 : 8);
      } else if (!packedMixed && (profile === "trim8" || profile === "trim32" || selectedSubwords)) {
        assert.ok(found, name);
        const loopBody = found[3];
        assert.doesNotMatch(loopBody, /\b(?:v128|i64)\.load\b/);
        if (profile === "trim32" || selectedSubwords) assert.doesNotMatch(loopBody, /\bi64\./, name);
        assert.equal(loopBody.match(/\b(?:i32\.load|i64\.load32_[su])\b/g)?.length ?? 0,
          name === "statusFlags" ? 0 : 16);
        assert.equal(loopBody.match(/\bi(?:32|64)\.load8_[su]\b/g)?.length ?? 0,
          name === "recordId" ? 0 : 16);
      } else if (!packedMixed && (!engine || sparseLoop)) {
        assert.ok(found, `${profile}/${name}`);
        const gpRecords = profile === "words8" || sparseLoop && engine === "wago" ? 8 :
          profile === "mixed8" || sparseLoop ? 4 : 0;
        assert.equal(found[3].match(/\bi64\.load\b/g)?.length ?? 0, gpRecords * 2 * masks.filter(Boolean).length);
        assert.equal(found[3].match(/\bv128\.load\b/g)?.length ?? 0, (8 - gpRecords) * 2);
      }
    }
    if (engine) for (const count of [4095, 4096, 4097]) {
      const edge = memory.length - count * 16;
      const observedByte = name === "statusFlags" ? 14 : 0;
      const lastObservedByte = name === "idAndType" ? 14 : observedByte;
      memory[second + observedByte] = 1;
      memory[second + 16 * (count - 1) + lastObservedByte] = 1;
      assert.equal(run(0, first, second, count), count - 2);
      assert.equal(run(0, first, edge, count), count);
      assert.throws(() => run(0, first, edge + 1, count), WebAssembly.RuntimeError);
      memory[second + observedByte] = 0;
      memory[second + 16 * (count - 1) + lastObservedByte] = 0;
    }
    for (const count of [1, 7, 8, 9, 15, 16, 17]) {
      const edge = memory.length - count * 16;
      assert.equal(run(0, first, edge, count), count);
      for (const [a, b] of [[first, edge + 1], [edge + 1, first]])
        assert.throws(() => run(0, a, b, count), WebAssembly.RuntimeError);
      const positions = packedMixed && count === 8 ? Array.from({ length: count }, (_, position) => position) :
        [0, count - 1];
      for (const position of positions) {
        for (let bit = 0; bit < 128; ++bit) {
          const address = second + 16 * position + (bit >> 3);
          memory[address] = 1 << (bit & 7);
          const observed = Number((masks[bit >> 6] >> BigInt(bit & 63)) & 1n);
          assert.equal(run(0, first, second, count), count - observed,
            [profile, name, count, position, bit].join("/"));
          memory[address] = 0;
        }
      }
      assert.equal(run(0, first, first, count), count);
    }
  }
}
console.log("Sampled record schedules agree on every bit, including their tails, exact aliases, and memory boundaries.");
