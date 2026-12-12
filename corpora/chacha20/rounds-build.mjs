import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [arch] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const out = "build/chacha-rounds";
const fixture = "corpora/chacha20/index.ts";
const original = readFileSync(fixture, "utf8");
const rows = ["a", "b", "c", "d"];
const rounds = (suffixes, back) => {
  const expressions = [
    "a@ = i32x4.add(a@, b@);",
    "d@ = rot16(v128.xor(d@, a@));",
    "c@ = i32x4.add(c@, d@);",
    "b@ = v128.xor(b@, c@);",
    "b@ = v128.or(i32x4.shl(b@, 12), i32x4.shr_u(b@, 20));",
    "a@ = i32x4.add(a@, b@);",
    "d@ = rot8(v128.xor(d@, a@));",
    "c@ = i32x4.add(c@, d@);",
    "b@ = v128.xor(b@, c@);",
    "b@ = v128.or(i32x4.shl(b@, 7), i32x4.shr_u(b@, 25));",
    `b@ = i32x4.shuffle(b@, b@, ${back ? "3,0,1,2" : "1,2,3,0"});`,
    "c@ = i32x4.shuffle(c@, c@, 2,3,0,1);",
    `d@ = i32x4.shuffle(d@, d@, ${back ? "1,2,3,0" : "3,0,1,2"});`,
  ];
  return expressions.flatMap(line => suffixes.map(suffix => "      " + line.replaceAll("@", suffix))).join("\n");
};
const paired = suffixes => `    for (let round = 0; round < 10; ++round) {
${rounds(suffixes, false)}
${rounds(suffixes, true)}
    }
`;
const start = original.indexOf("    for (let round");
const stores = original.indexOf("    v128.store(dst,", start);
assert.ok(start >= 0 && stores > start);
const hand = original.slice(0, start) + paired([""]) + original.slice(stores);

const preload = ["L", "R"].flatMap((suffix, i) => rows.map((row, j) =>
  `    let ${row}${suffix} = v128.load(src, ${64 * i + 16 * j});`)).join("\n");
const output = ["L", "R"].flatMap((suffix, i) => rows.map((row, j) => {
  const offset = 64 * i + 16 * j;
  return `    v128.store(dst, i32x4.add(v128.load(src, ${offset}), ${row}${suffix}), ${offset});`;
})).join("\n");
const loop = `  const bytes = u64(vectors >> 2) * 64;
  const limit = u64(memory.size()) << 16;
  const srcEnd = u64(src) + bytes;
  const dstEnd = u64(dst) + bytes;
  if (srcEnd <= limit && dstEnd <= limit &&
      (src == dst || srcEnd <= dst || dstEnd <= src)) {
    while (vectors >= 8) {
${preload}
${paired(["L", "R"])}
${output}
      vectors -= 8;
      src += 128;
      dst += 128;
    }
  }
`;
const marker = "  while (vectors >= 4) {";
assert.equal(hand.split(marker).length, 2);
const two = hand.replace(marker, loop + marker);
mkdirSync(`${out}/${arch}`, { recursive: true });
writeFileSync(`${out}/${arch}/hand.ts`, hand);
writeFileSync(`${out}/${arch}/two.ts`, two);
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${out}/${arch}/${engine}`;
  mkdirSync(dir, { recursive: true });
  const profiles = ["plain", "control", "auto", "hand", "two", "interleave"];
  if (arch === "arm64") profiles.push("selected");
  for (const profile of profiles) {
    const source = profile === "hand" || profile === "two" ? `${out}/${arch}/${profile}.ts` : fixture;
    execFileSync("node_modules/.bin/asc", [
      source, "--config", "none", "--enable", "simd", "--exportRuntime", "-O3", "--use", "HAND=0",
      ...(profile === "plain" ? [] : ["--transform", "./transform"]),
      "-o", `${dir}/${profile}.wasm`, "-t", `${dir}/${profile}.wat`,
    ], { stdio: "inherit", env: {
      ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
      ...(profile === "selected" ? {} : {
        AS_SIMD_ALTERNATING_ROUNDS: profile === "auto" ? "1" : "0",
        AS_SIMD_INTERLEAVE_ROUNDS: profile === "interleave" ? "1" : "0",
      }),
    } });
  }
  const auto = readFileSync(dir + "/auto.wat", "utf8");
  const kernel = /^ \(func \$\S+\/chachaBlocks\s[^]*?^ \)$/m.exec(auto);
  assert.ok(kernel, "missing ChaCha20 function");
  assert.match(kernel[0], /loop .*paired-rounds/);
  assert.doesNotMatch(kernel[0], /^\s*i32\.and$/m);
  const interleaved = readFileSync(dir + "/interleave.wat", "utf8");
  assert.match(interleaved, /loop .*interleaved-blocks/);
  assert.match(interleaved, /loop .*interleaved-rounds/);
  if (arch === "arm64")
    assert.deepEqual(readFileSync(dir + "/selected.wasm"), readFileSync(dir + "/interleave.wasm"));
  const modules = profiles.map(profile => `${dir}/${profile}.wasm`);
  for (const check of ["corpora/check.mjs", "corpora/chacha20/check.mjs", "corpora/chacha20/rounds-check.mjs"])
    execFileSync("node", [check, ...modules], { stdio: "inherit" });
}
