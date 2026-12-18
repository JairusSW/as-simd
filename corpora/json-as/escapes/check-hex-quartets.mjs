import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";

const out = process.argv[2] ?? "build/hex-quartets/check";
mkdirSync(out, { recursive: true });
const entry = "corpora/json-as/escapes/hex-quartets.ts";
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));

function build(source, profile, output, fused) {
  const args = profile === "plain" ? [] : ["--transform", "./transform"];
  const result = spawnSync("node_modules/.bin/asc", [
    source, "--config", "none", profile === "portable" ? "--disable" : "--enable", "simd", "-O3", ...args, "-o", output,
  ], { env: { ...env, AS_SIMD_OPTIMIZE_DEBUG: "1" }, encoding: "utf8" });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  if (fused) assert.match(result.stderr, /fused adjacent hexadecimal lookups \(2\)/);
  else assert.doesNotMatch(result.stderr, /fused adjacent hexadecimal lookups/);
  return output;
}

async function load(file) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  return { api, base, view: new DataView(api.memory.buffer) };
}

const builds = ["plain", "default", "portable"].map(profile =>
  build(entry, profile, `${out}/${profile}.wasm`, profile !== "plain"));
assert.notDeepEqual(readFileSync(builds[0]), readFileSync(builds[1]));
const variants = await Promise.all(builds.map(load));

function check(units, expected) {
  for (const { api, base, view } of variants) {
    const src = base + 1, dst = base + 29;
    for (let i = 0; i < 4; ++i) view.setUint16(src + 2 * i, units[i], true);
    for (let i = 0; i < 4; ++i) view.setUint16(src + 8 + i * 2, 48, true);
    view.setUint32(dst, 0xdeadbeef, true);
    const invalid = expected === -1;
    assert.equal(api.validateHex4(dst, src, 0, 1), Number(invalid));
    assert.equal(api.decodeHex4(dst, src, 0, 1), invalid ? -1 : 1);
    assert.equal(view.getUint32(dst, true), invalid ? 0xdeadbeef : expected);
  }
}

for (let word = 0; word < 65536; ++word) {
  const str = word.toString(16).padStart(4, "0");
  check(Array.from(word & 1 ? str : str.toUpperCase(), c => c.charCodeAt(0)), word);
}
for (let lane = 0; lane < 4; ++lane) {
  const shift = (3 - lane) * 4;
  for (let unit = 0; unit < 65536; ++unit) {
    const chars = [48, 48, 48, 48];
    chars[lane] = unit;
    const nibble = /^[0-9a-f]$/i.test(String.fromCharCode(unit)) ? parseInt(String.fromCharCode(unit), 16) : -1;
    check(chars, nibble === -1 ? -1 : nibble << shift);
  }
}

for (let bytes = 0; bytes <= 16; ++bytes) {
  for (const { api, base, view } of variants) {
    const src = view.byteLength - bytes, dst = base + 3;
    for (let i = src; i < view.byteLength; ++i) view.setUint8(i, i & 1 ? 0 : 48);
    view.setUint32(dst, 0xdeadbeef, true);
    if (bytes < 16) assert.throws(() => api.validateHex4(dst, src, 0, 1), WebAssembly.RuntimeError);
    if (bytes < 16 && bytes % 2 === 0) {
      assert.throws(() => api.decodeHex4(dst, src, 0, 1), WebAssembly.RuntimeError);
      assert.equal(view.getUint32(dst, true), bytes < 8 ? 0xdeadbeef : 0xdead0000);
    }
  }
}

const effectful = `${out}/effectful.ts`;
const digitsModule = "./" + relative(resolve(out), resolve("corpora/json-as/escapes/hex-digit")).replaceAll("\\", "/");
writeFileSync(effectful, readFileSync(entry, "utf8")
  .replace('nibble as classify } from "./hex-digit"', `nibble } from ${JSON.stringify(digitsModule)}`) + `
let visits: u32 = 0;
function classify(code: u16): i32 {
  visits++;
  return nibble(code);
}
export function seen(): u32 { return visits; }
`);
const transformedEffects = build(effectful, "default", `${out}/default-effects.wasm`);
const { api, base, view } = await load(transformedEffects);
for (let i = 0; i < 16; i += 2) view.setUint16(base + i, 48, true);
assert.equal(api.validateHex4(base + 32, base, 0, 1), 0);
assert.equal(api.seen(), 8);

const seed = Buffer.alloc(65536);
let state = 1;
for (let i = 0; i < seed.length; i += 2) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  const nibble = state >>> 28;
  seed.writeUInt16LE(nibble < 10 ? 48 + nibble : (state & 1 ? 55 : 87) + nibble, i);
}
writeFileSync(`${out}/hex-utf16.bin`, seed);
console.log("Packed hexadecimal checks and decoding matched every quartet, invalid code unit, trap prefix, and effectful control.");
