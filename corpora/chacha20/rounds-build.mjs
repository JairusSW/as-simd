import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [arch, mode] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(mode === undefined || mode === "widths" || mode === "transpose");
const sweep = mode === "widths";
const transpose = mode === "transpose";
const out = sweep ? "build/chacha-widths" : transpose ? "build/chacha-transpose" : "build/chacha-rounds";
const fixture = "corpora/chacha20/index.ts";
const original = readFileSync(fixture, "utf8");
const rows = ["a", "b", "c", "d"];
const quarterRound = [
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
];
const rounds = (suffixes, back) => {
  const expressions = [
    ...quarterRound,
    `b@ = i32x4.shuffle(b@, b@, ${back ? "3,0,1,2" : "1,2,3,0"});`,
    "c@ = i32x4.shuffle(c@, c@, 2,3,0,1);",
    `d@ = i32x4.shuffle(d@, d@, ${back ? "1,2,3,0" : "3,0,1,2"});`,
  ];
  return expressions.flatMap(line => suffixes.map(suffix => "      " + line.replaceAll("@", suffix))).join("\n");
};
const paired = (suffixes, pairs = 1) => `    for (let round = 0; round < ${10 / pairs}; ++round) {
${Array.from({ length: pairs }, () => rounds(suffixes, false) + "\n" + rounds(suffixes, true)).join("\n")}
    }
`;
const start = original.indexOf("    for (let round");
const stores = original.indexOf("    v128.store(dst,", start);
assert.ok(start >= 0 && stores > start);
const hand = original.slice(0, start) + paired([""]) + original.slice(stores);

const marker = "  while (vectors >= 4) {";
assert.equal(hand.split(marker).length, 2);
function groupedHand(suffixes, pairs = 1, columnsAcrossBlocks = false) {
  const columns = [0, 1, 2, 3];
  const swapAxes = prefix => rows.flatMap(row => {
    const [first, second, third, fourth] = suffixes.map(suffix => row + suffix);
    const [loLeft, loRight, hiLeft, hiRight] = columns.map(i => prefix + row + i);
    return [
      `    const ${loLeft} = i32x4.shuffle(${first}, ${second}, 0, 4, 1, 5);`,
      `    const ${loRight} = i32x4.shuffle(${third}, ${fourth}, 0, 4, 1, 5);`,
      `    const ${hiLeft} = i32x4.shuffle(${first}, ${second}, 2, 6, 3, 7);`,
      `    const ${hiRight} = i32x4.shuffle(${third}, ${fourth}, 2, 6, 3, 7);`,
      `    ${first} = i32x4.shuffle(${loLeft}, ${loRight}, 0, 1, 4, 5);`,
      `    ${second} = i32x4.shuffle(${loLeft}, ${loRight}, 2, 3, 6, 7);`,
      `    ${third} = i32x4.shuffle(${hiLeft}, ${hiRight}, 0, 1, 4, 5);`,
      `    ${fourth} = i32x4.shuffle(${hiLeft}, ${hiRight}, 2, 3, 6, 7);`,
    ];
  });
  const execute = diagonal => quarterRound.flatMap(line => columns.map(column =>
    "      " + line.replace(/([abcd])@/g, (_, row) => row +
      suffixes[(column + (diagonal ? rows.indexOf(row) : 0)) % 4])));
  const across = ["    for (let round = 0; round < " + 10 / pairs + "; ++round) {",
    ...Array.from({ length: pairs }, () => [...execute(false), ...execute(true)]).flat(), "    }"];
  const preload = suffixes.flatMap((suffix, i) => rows.map((row, j) =>
    `    let ${row}${suffix} = v128.load(src, ${64 * i + 16 * j});`)).join("\n");
  const output = suffixes.flatMap((suffix, i) => rows.map((row, j) => {
    const offset = 64 * i + 16 * j;
    return `    v128.store(dst, i32x4.add(v128.load(src, ${offset}), ${row}${suffix}), ${offset});`;
  })).join("\n");
  const blocks = suffixes.length;
  const loop = `  const bytes = u64(vectors >> 2) * 64;
  const limit = u64(memory.size()) << 16;
  const srcEnd = u64(src) + bytes;
  const dstEnd = u64(dst) + bytes;
  if (srcEnd <= limit && dstEnd <= limit &&
      (src == dst || srcEnd <= dst || dstEnd <= src)) {
    while (vectors >= ${4 * blocks}) {
${preload}
${columnsAcrossBlocks ? [...swapAxes("read"), ...across, ...swapAxes("write")].join("\n") : paired(suffixes, pairs)}
${output}
      vectors -= ${4 * blocks};
      src += ${64 * blocks};
      dst += ${64 * blocks};
    }
  }
`;
  return hand.replace(marker, loop + marker);
}
const handSources = new Map([
  ["hand", hand], ["two", groupedHand(["L", "R"])], ["hand4", groupedHand(["A", "B", "C", "D"])],
  ["hand4x2", groupedHand(["A", "B", "C", "D"], 2)],
  ["hand-transpose", groupedHand(["A", "B", "C", "D"], 1, true)],
  ["hand-transpose2", groupedHand(["A", "B", "C", "D"], 2, true)],
]);
const widthProfiles = new Map([
  ["interleave", "1"], ["blocks3", "3"], ["blocks4", "4"], ["blocks2x2", "2x2"], ["blocks4x2", "4x2"],
  ["transpose", "transpose"], ["transpose2", "transpose2"],
]);
mkdirSync(`${out}/${arch}`, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${out}/${arch}/${engine}`;
  mkdirSync(dir, { recursive: true });
  const picked = engine === "jsc" ? "transpose" : "transpose2";
  const profiles = sweep ? ["plain", ...widthProfiles.keys(), "hand4", "hand4x2"] :
    transpose ? ["plain", "interleave", "preferred", "hand"] :
    ["plain", "control", "auto", "hand", "two", "interleave"];
  if (arch === "arm64") profiles.push("selected");
  for (const profile of profiles) {
    const handProfile = transpose && profile === "hand" ? "hand-" + picked : profile;
    const source = handSources.has(handProfile) ? `${out}/${arch}/${handProfile}.ts` : fixture;
    if (source !== fixture) writeFileSync(source, handSources.get(handProfile));
    execFileSync("node_modules/.bin/asc", [
      source, "--config", "none", "--enable", "simd", "--exportRuntime", "-O3", "--use", "HAND=0",
      ...(profile === "plain" ? [] : ["--transform", "./transform"]),
      "-o", `${dir}/${profile}.wasm`, "-t", `${dir}/${profile}.wat`,
    ], { stdio: "inherit", env: {
      ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
      ...(profile === "selected" ? {} : {
        AS_SIMD_ALTERNATING_ROUNDS: profile === "auto" ? "1" : "0",
        AS_SIMD_INTERLEAVE_ROUNDS: profile === "preferred" ? picked + "-tail" : widthProfiles.get(profile) ?? "0",
      }),
    } });
  }
  if (!sweep && !transpose) {
    const auto = readFileSync(dir + "/auto.wat", "utf8");
    const kernel = /^ \(func \$\S+\/chachaBlocks\s[^]*?^ \)$/m.exec(auto);
    assert.ok(kernel, "missing ChaCha20 function");
    assert.match(kernel[0], /loop .*paired-rounds/);
    assert.doesNotMatch(kernel[0], /^\s*i32\.and$/m);
  }
  for (const profile of profiles.filter(name => widthProfiles.has(name) || name === "preferred")) {
    const interleaved = readFileSync(`${dir}/${profile}.wat`, "utf8");
    assert.ok(/loop .*interleaved-blocks/.test(interleaved), `missing interleaved blocks in ${profile}`);
    const inner = profile === "preferred" ?
      /^( +)loop .*interleaved-rounds-wide\n([^]*?)^\1end$/m.exec(interleaved) :
      /^( +)loop .*interleaved-rounds\n([^]*?)^\1end$/m.exec(interleaved);
    assert.ok(inner, `missing interleaved rounds in ${profile}`);
    if (profile === "preferred") assert.ok(/loop .*interleaved-rounds$/m.test(interleaved), "missing two-block tail");
    if (profile.startsWith("transpose") || profile === "preferred") assert.doesNotMatch(inner[2],
      /i8x16\.shuffle (?:4 5 6 7 8 9 10 11|8 9 10 11 12 13 14 15|12 13 14 15 0 1 2 3)/);
  }
  if (arch === "arm64" && transpose)
    assert.deepEqual(readFileSync(dir + "/selected.wasm"), readFileSync(dir + "/preferred.wasm"));
  const modules = profiles.map(profile => `${dir}/${profile}.wasm`);
  for (const check of ["corpora/check.mjs", "corpora/chacha20/check.mjs", "corpora/chacha20/rounds-check.mjs"])
    execFileSync("node", [check, ...modules], { stdio: "inherit" });
}
