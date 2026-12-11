import assert from "node:assert/strict";
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hostSnapshot } from "../../host-snapshot.mjs";
import { fixtures } from "./inputs.mjs";

class AssemblyScriptAbort extends Error {}

const [dir, inputDir, order, ...profiles] = process.argv.slice(2);
assert.ok(["forward", "reverse", "check"].includes(order));
assert.ok(profiles.length > 0);
if (order === "reverse") profiles.reverse();
const hash = (value) => createHash("sha256").update(value).digest("hex");
const inputs = fixtures(inputDir);
const capacity = Math.max(...inputs.map(([, input]) => input.length));
const variants = [];
const managedInput = process.env.AS_SIMD_UTF8_MANAGED_INPUT === "1";
for (const profile of profiles) {
  const module = readFileSync(join(dir, profile + ".wasm"));
  const { instance: { exports: api } } = await WebAssembly.instantiate(module, {
    env: { abort() { throw new AssemblyScriptAbort("AssemblyScript abort"); } },
  });
  const ptr = managedInput
    ? api.__pin(api.__new(capacity + 16, 1)) + 3
    : api.memory.grow(Math.ceil((capacity + 16) / 65536)) * 65536 + 3;
  variants.push({ profile, api, ptr, moduleSha256: hash(module) });
}

if (order === "check") {
  const letters = Uint8Array.of(0x41, 0x7f, 0xc2, 0x81, 0xe0, 0xa1, 0x82, 0xf0, 0x92, 0xbb, 0x8d, 0xed, 0xa0, 0xff);
  for (const { profile, api, ptr } of variants) {
    let memory = new Uint8Array(api.memory.buffer);
    const check = (len) => {
      const expected = isUtf8(memory.subarray(ptr, ptr + len));
      const valid = !!api.validateUtf8(ptr, len);
      // The original fallback can grow memory while it boxes a tail vector.
      if (memory.buffer !== api.memory.buffer) memory = new Uint8Array(api.memory.buffer);
      assert.equal(valid, expected, profile);
    };
    for (let len = 0; len <= 519; len++) {
      memory.fill(65, ptr, ptr + len);
      check(len);
      for (const at of [0, 14, 15, 16, 61, 62, 63, 64, 125, 126, 127, 128, 253, 254, 255, 256, len - 1]) {
        if (at < 0 || at >= len) continue;
        for (const sequence of [[0xed, 0xa0, 0x80], [0xc2, 0xa2], [0xe2, 0x82, 0xac], [0xf0, 0x9f, 0x8e, 0xb5], [0xff]]) {
          memory.set(sequence.slice(0, len - at), ptr + at);
          check(len);
          memory.fill(65, ptr + at, Math.min(ptr + len, ptr + at + sequence.length));
        }
      }
    }
    let state = 37;
    for (let sample = 0; sample < 1024; sample++) {
      for (let byte = 0; byte < 1024; byte++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        memory[ptr + byte] = letters[(state >>> 16) % letters.length];
      }
      check(512 + (state >>> 23));
    }
    for (const at of [64, 127, 128, 129, 255, 256, 383, 384, 385, 639, 640, 1023, 1024]) {
      for (const middle of [[0xf0, 0x9f, 0x8e, 0xb5], [0xed, 0xa0, 0x80], [0xc2, 0x81]]) {
        memory.fill(65, ptr, ptr + 4096);
        memory.set(middle, ptr + at);
        memory.set(middle, ptr + at + 2048);
        check(4096);
      }
    }
    for (const at of [7, 8, 15, 16, 31, 32, 63, 64, 127, 128]) {
      for (const lead of [0xe0, 0xed, 0xf0, 0xf4]) {
        memory.fill(65, ptr, ptr + 192);
        memory.set(lead < 0xf0 ? [lead, 0, 0x80] : [lead, 0, 0x80, 0x80], ptr + at);
        for (let next = 0; next <= 255; next++) {
          memory[ptr + at + 1] = next;
          check(192);
        }
      }
    }
    for (const bytes of [64, 96, 128, 256, 320, 383, 384, 385, 640, 641, 1024]) {
      assert.throws(() => api.validateUtf8(api.memory.buffer.byteLength - bytes + 1, bytes),
        error => error instanceof WebAssembly.RuntimeError || error instanceof AssemblyScriptAbort, profile);
    }
  }
  console.log("All validators matched Node on boundary sequences, random inputs and trapping spans.");
  process.exit(0);
}

const roundBytes = Number(process.env.AS_SIMD_UTF8_ROUND_BYTES ?? 33554432);
assert.ok(Number.isSafeInteger(roundBytes) && roundBytes > 0 && roundBytes <= 1073741824);
const provenance = { ...hostSnapshot(), arch: process.arch, order };
for (const [name, input] of inputs) {
  const checks = variants.map(({ api, ptr }) => {
    new Uint8Array(api.memory.buffer).set(input, ptr);
    const test = () => api.validateUtf8(ptr, input.length);
    assert.equal(!!test(), isUtf8(input), name);
    return test;
  });
  const calls = Math.ceil(roundBytes / input.length);
  const samples = variants.map(() => []);
  for (let round = 0; round < 11; round++) {
    for (let i = 0; i < variants.length; i++) {
      const j = (i + round) % variants.length;
      const start = performance.now();
      for (let n = 0; n < calls; n++) checks[j]();
      if (round >= 2) samples[j].push(performance.now() - start);
    }
  }
  for (const [i, { profile, moduleSha256 }] of variants.entries()) {
    const median = [...samples[i]].sort((a, b) => a - b)[4];
    console.log(JSON.stringify({ ...provenance, name, profile, moduleSha256,
      inputSha256: hash(input), length: input.length, calls, samples: samples[i], median }));
  }
}
