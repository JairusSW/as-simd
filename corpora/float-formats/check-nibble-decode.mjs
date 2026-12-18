import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const dir = "build/nibble-decode-independent";
mkdirSync(dir, { recursive: true });
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
function build(profile, simd = false, extra = []) {
  const output = `${dir}/${profile}-${simd}-${extra.length}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    "corpora/float-formats/nibble-decode-live.ts", "--config", "none", simd ? "--enable" : "--disable", "simd",
    "-O3", "--transform", "./transform", ...extra, "-o", output,
  ], { env: { ...clean, AS_SIMD_COMPACT_DECODE_PAIRS: profile } });
  return readFileSync(output);
}

const plain = build("0");
const auto = build("fp4");
assert.notDeepEqual(auto, plain);
assert.deepEqual(build("fp4", true), build("0", true));
const shared = ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"];
assert.deepEqual(build("fp4", false, shared), build("0", false, shared));

function expand(code) {
  const shift = BigInt(code & 7) * 8n;
  const low = (0x4cba983276541200n >> shift) & 255n;
  const high = (0x433f453641404200n >> shift) & 255n;
  return Number((BigInt(code & 8) << 28n) | (high << 24n) | (low << 16n));
}
const lookup = Buffer.alloc(2048);
for (let byte = 0; byte < 256; ++byte) {
  lookup.writeUInt32LE(expand(byte), byte * 8);
  lookup.writeUInt32LE(expand(byte >>> 4), byte * 8 + 4);
}
async function load(bytes) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes);
  const base = api.memory.grow(1) * 65536;
  return { api, base, mem: new Uint8Array(api.memory.buffer) };
}

const variants = await Promise.all([plain, auto].map(load));
for (const count of [0, 1, 2, 255, 256, 257, 511, 512]) {
  for (const [dst, src] of [[1024, 9], [9, 10], [8, 8], [10, 8], [65528, 7], [19, 65528]]) {
    const states = variants.map(({ api, base, mem }) => {
      mem.set(Uint8Array.from({ length: 65536 }, (_, i) => (i * 37 + (i >>> 8)) & 255), base);
      let trapped = false;
      try {
        api.unpack(base + dst, base + src, count);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return [trapped, mem.slice(base)];
    });
    assert.deepEqual(states[1], states[0], `output ${dst}, input ${src}, count ${count}`);
  }
}

function allPairs(api, mem, dst, src, reversed = false) {
  const expected = Buffer.alloc(lookup.length);
  for (let index = 0; index < 256; ++index) {
    const byte = reversed ? 255 - index : index;
    mem[src + index] = byte;
    lookup.copy(expected, index * 8, byte * 8, byte * 8 + 8);
  }
  api.unpack(dst, src, 512);
  assert.deepEqual(Buffer.from(mem.subarray(dst, dst + 2048)), expected);
}
const { api, base, mem } = await load(auto);
const table = Buffer.from(mem.subarray(0, base)).indexOf(lookup);
assert.ok(table >= 0);
allPairs(api, mem, base + 1024, base);
mem[table + 67] ^= 255;
allPairs(api, mem, base + 1024, base);
// The destination can cover the table even when its contents were intact at entry.
mem.set(lookup, table);
allPairs(api, mem, table, base, true);
mem[table] ^= 255;
allPairs(api, mem, base + 1024, base);
console.log("Independent nibble decoding preserved all byte pairs, table mutations, overlap, and partial writes on traps.");
