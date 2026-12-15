import assert from "node:assert/strict";
import { createCipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hostSnapshot } from "../host-snapshot.mjs";
import { operations, profiles, sizes } from "./profiles.mjs";

const [dir, mode, oracleFile, suite = "manual"] = process.argv.slice(2);
const lengths = sizes(suite);
const authOnly = suite.startsWith("auth");
const groupSuite = suite.startsWith("groups");
assert.ok(["check", "forward", "reverse", "oracle"].includes(mode));
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const data = (length, seed) => Buffer.from(Uint8Array.from({ length }, (_, i) => (i * 29 + (i >> 4) + seed) % 251));
function inputFor(size, aadLength = 32, seed = 13) {
  const message = data(size, seed), key = data(32, seed + 1), nonce = data(12, seed + 2);
  const aad = data(aadLength, seed + 3);
  return { message, key, nonce, aad };
}
function sealFixture({ message, key, nonce, aad }) {
  const cipher = createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad, { plaintextLength: message.length });
  const sealed = Buffer.concat([cipher.update(message), cipher.final()]);
  return { message, sealed, tag: cipher.getAuthTag(), key, nonce, aad };
}
function oracle(size, aadLength = 32, seed = 13) {
  return sealFixture(inputFor(size, aadLength, seed));
}

if (mode === "oracle") {
  for (const size of lengths) {
    if (authOnly) {
      const { message, key } = inputFor(size);
      console.log(JSON.stringify({ size, plain: sha256(message), tag: poly1305(key, message).toString("hex") }));
      continue;
    }
    const { message, sealed, tag } = oracle(size);
    console.log(JSON.stringify({ size, plain: sha256(message), seal: sha256(sealed),
      ciphertext: sealed.toString("base64"), tag: tag.toString("hex") }));
  }
  process.exit(0);
}

const variants = [];
const names = profiles(suite);
for (const profile of mode === "reverse" ? names.toReversed() : names) {
  const wasm = readFileSync(join(dir, profile + ".wasm"));
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const ptr = name => api[name + "Ptr"]();
  const put = (name, bytes) => new Uint8Array(api.memory.buffer).set(bytes, ptr(name));
  const get = (name, length) => Buffer.from(new Uint8Array(api.memory.buffer, ptr(name), length));
  variants.push({ profile, api, put, get, sha256: sha256(wasm) });
}

function little(bytes) {
  let number = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) number = (number << 8n) | BigInt(bytes[i]);
  return number;
}
function poly1305(key, message) {
  const r = little(key.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const p = (1n << 130n) - 5n;
  let h = 0n;
  for (let i = 0; i < message.length; i += 16) {
    const bytes = message.subarray(i, i + 16);
    h = ((h + little(bytes) + (1n << BigInt(bytes.length * 8))) * r) % p;
  }
  const tag = h + little(key.subarray(16));
  return Buffer.from(Array.from({ length: 16 }, (_, i) => Number((tag >> BigInt(i * 8)) & 255n)));
}

function setup(v, test) {
  v.put("key", test.key);
  v.put("nonce", test.nonce);
  v.put("aad", test.aad);
}
function compare(v, test, operation, segmented = false) {
  setup(v, test);
  const sealing = operation === "seal";
  const input = sealing ? test.message : test.sealed;
  const output = sealing ? test.sealed : test.message;
  const total = input.length;
  let position = 0;
  do {
    const count = segmented ? Math.min(total - position, 64 + (position % 512)) : total;
    v.put("input", input.subarray(position, position + count));
    v.api[operation + "Update"](position === 0, position + count === total, count, total, test.aad.length);
    assert.deepEqual(v.get("output", count), output.subarray(position, position + count),
      `${v.profile} ${operation} ${total} at ${position}`);
    position += count;
  } while (position < total);
  assert.deepEqual(v.get("mac", 16), test.tag, `${v.profile} ${operation} tag ${total}`);
}

if (mode === "check") {
  for (const v of variants) {
    const edges = [0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 511, 512, 513, 1023, 65535];
    for (const n of [...edges, ...lengths]) {
      for (const aad of [0, 1, 16, 31, 32]) {
        const test = oracle(n, aad, 13 + n % 211);
        compare(v, test, "seal");
        compare(v, test, "open");
      }
    }
    for (const n of [65, 511, 513, 65536, 65543]) {
      const test = oracle(n, 32, 37);
      compare(v, test, "seal", true);
      compare(v, test, "open", true);
    }
    for (const length of [...edges, 255, 256, 1000, 65536, 65537]) {
      for (const key of [data(32, length % 127), Buffer.alloc(32, 255), Buffer.alloc(32)]) {
        const message = key[0] === 255 ? Buffer.alloc(length, 255) : data(length, 79);
        v.put("polyKey", key);
        v.api.poly1305Init();
        for (let at = 0; at < length;) {
          const span = Math.min(length - at, (at % 2048) + 29);
          v.put("polyInput", message.subarray(at, at + span));
          v.api.poly1305Update(span);
          at += span;
        }
        v.api.poly1305Digest();
        assert.deepEqual(v.get("mac", 16), poly1305(key, message), `${v.profile} Poly1305 ${length}`);
      }
    }
  }
  for (const length of [0, 127, 128, 129, 191, 192, 193, 255, 256, 257, 319, 320, 321, 512, 513]) {
    for (const counter of [0, 0x7fffffff, 0xfffffffa, 0xfffffffb, 0xfffffffc, 0xfffffffd, 0xfffffffe, 0xffffffff]) {
      const results = variants.map(v => {
        const value = data(16, 17);
        value.writeUInt32LE(counter);
        v.put("streamCounter", value);
        v.put("streamInput", data(length, 23));
        v.put("streamKey", data(32, 27));
        v.put("output", Buffer.alloc(length, 0xaa));
        let status = "ok";
        try {
          v.api.chacha20StreamXORUpdate(length);
        } catch (error) {
          assert.match(error.message, /AssemblyScript abort/);
          status = "overflow";
        }
        return [status, v.get("output", length), v.get("streamCounter", 16)];
      });
      for (const result of results.slice(1))
        assert.deepEqual(result, results[0], `counter ${counter} at ${length} bytes`);
    }
  }
  const bothOperations = suite === "dispatch" || groupSuite;
  const aeadOperations = bothOperations ? ["open", "seal"] : [suite === "seal" ? "seal" : "open"];
  if (groupSuite) {
    // Use ciphertext with every packed message limb at its maximum or
    // zero. OpenSSL provides the keystream and an independent tag.
    for (const length of [512, 513, 16385]) for (const byte of [0, 255]) {
      const fixture = inputFor(length, 32, 73);
      fixture.message.fill(0);
      const stream = sealFixture(fixture).sealed;
      fixture.message = Buffer.from(stream.map(value => value ^ byte));
      const test = sealFixture(fixture);
      assert.deepEqual(test.sealed, Buffer.alloc(length, byte));
      for (const v of variants) for (const operation of aeadOperations) compare(v, test, operation);
    }
  }
  if (bothOperations || ["pipeline", "tails", "seal"].includes(suite)) for (const operation of aeadOperations) {
    const test = oracle(1537, 17);
    const states = variants.map(v => {
      setup(v, test);
      let offset = 0;
      const spans = suite !== "pipeline" ? [256, 768, 513] : [256, 768, 512, 1];
      return spans.map(length => {
        const [input, output] = operation === "seal" ? [test.message, test.sealed] : [test.sealed, test.message];
        v.put("input", input.subarray(offset, offset + length));
        v.api[operation + "Update"](offset === 0, offset + length === input.length,
          length, input.length, test.aad.length);
        assert.deepEqual(v.get("output", length), output.subarray(offset, offset + length));
        offset += length;
        return [v.get("streamInput", 768), v.get("polyInput", 768), v.get("streamCounter", 16)];
      });
    });
    for (const state of states.slice(1)) assert.deepEqual(state, states[0]);
    for (const v of variants) assert.deepEqual(v.get("mac", 16), test.tag);
  }
  if (bothOperations || ["tails", "seal"].includes(suite)) for (const operation of aeadOperations) {
    for (let residue = 0; residue < 256; residue++) {
      const test = oracle(512 + residue, residue % 33, residue);
      for (const v of variants) {
        compare(v, test, operation);
        compare(v, test, operation, true);
      }
    }
    for (const size of [1, 64, 255, 256, 257, 319, 511, 512, 513, 768, 769]) {
      const increments = Math.ceil(size / 64);
      for (const start of [0xffffffff - increments, 0x100000000 - increments]) {
        const states = variants.map(v => {
          setup(v, inputFor(size));
          v.api[operation + "Update"](true, false, 0, size, 32);
          const counter = v.get("streamCounter", 16);
          counter.writeUInt32LE(start);
          v.put("streamCounter", counter);
          v.put("input", data(size, 59));
          v.put("output", Buffer.alloc(size, 0xaa));
          let status = "ok";
          try {
            v.api[operation + "Update"](false, true, size, size, 32);
          } catch (error) {
            assert.match(error.message, /AssemblyScript abort/);
            status = "overflow";
          }
          const observed = [status, v.get("output", size), v.get("mac", 16), v.get("streamCounter", 16),
            v.get("streamInput", size), v.get("polyInput", size)];
          // A trapped call skips the digest that clears the accumulator.
          if (status === "overflow") v.api.poly1305Digest();
          return observed;
        });
        assert.equal(states[0][0], start + increments > 0xffffffff ? "overflow" : "ok");
        for (const state of states.slice(1)) assert.deepEqual(state, states[0]);
      }
    }
  }
  console.log("ChaCha20-Poly1305 matched OpenSSL, including segmented messages. Poly1305 matched the independent BigInt oracle.");
  process.exit(0);
}

const provenance = { ...hostSnapshot(), order: mode, arch: process.arch };
const fixtures = new Map(readFileSync(oracleFile, "utf8").trim().split("\n").map(line => {
  const row = JSON.parse(line);
  return [row.size, row];
}));
for (const size of lengths) {
  const row = fixtures.get(size);
  const test = { ...inputFor(size), tag: Buffer.from(row.tag, "hex"),
    sealed: authOnly ? undefined : Buffer.from(row.ciphertext, "base64") };
  assert.equal(sha256(test.message), row.plain);
  if (test.sealed) assert.equal(sha256(test.sealed), row.seal);
  for (const operation of operations(suite)) {
    for (const v of variants) {
      if (operation === "auth") {
        v.put("polyKey", test.key);
        v.put("polyInput", test.message);
        v.api.poly1305Init();
        v.api.poly1305Update(size);
        v.api.poly1305Digest();
        assert.deepEqual(v.get("mac", 16), test.tag);
      } else {
        compare(v, test, operation);
        v.put("input", operation === "seal" ? test.message : test.sealed);
      }
    }
    const calls = Math.ceil(2097152 / size);
    const samples = variants.map(() => []);
    for (let round = 0; round < 11; round++) {
      for (let i = 0; i < variants.length; i++) {
        const index = (i + round) % variants.length;
        const api = variants[index].api;
        const start = performance.now();
        if (operation === "auth") {
          const { poly1305Init, poly1305Update, poly1305Digest } = api;
          for (let call = 0; call < calls; call++) {
            poly1305Init();
            poly1305Update(size);
            poly1305Digest();
          }
        } else {
          const fn = api[operation + "Update"];
          for (let call = 0; call < calls; call++) fn(1, 1, size, size, 32);
        }
        if (round >= 2) samples[index].push(performance.now() - start);
      }
    }
    variants.forEach(({ profile, sha256 }, i) => {
      const median = samples[i].toSorted((a, b) => a - b)[4];
      console.log(JSON.stringify({ ...provenance, profile, sha256, operation, size, calls, samples: samples[i], median }));
    });
  }
}
