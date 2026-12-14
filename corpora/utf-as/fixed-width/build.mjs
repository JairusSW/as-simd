import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const utf = resolve(process.env.UTF_AS_DIR || "../utf-as");
const [arch = "x64", engine = "v8", ...selected] = process.argv.slice(2);
const dir = resolve("build/utf-fixed-width");
const profileDir = dir + "/" + arch + "-" + engine;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
mkdirSync(dir + "/node_modules", { recursive: true });
mkdirSync(profileDir, { recursive: true });
for (const [name, path] of [["utf-as", utf], ["as-simd", root]]) {
  try {
    symlinkSync(path, dir + "/node_modules/" + name, "dir");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

const prefix = readFileSync("corpora/utf-as/installed.ts", "utf8");
writeFileSync(dir + "/installed.ts", prefix);
const source = readFileSync(utf + "/assembly/utf/utf8.ts", "utf8")
  .replace(/from "\.\//g, 'from "utf-as/assembly/utf/');
const before = "    while (pos < maxStart) {";
const gate = "    // Cheap F5+ gate";
assert.equal(source.split(before).length, 2);
assert.equal(source.split(gate).length, 2);

const v = (a, b, pos) => {
  const bytes = Array.from({ length: 4 }, (_, lane) => [2, 1, 0, 0].map(byte => pos + lane * 3 + byte)).flat();
  return `i8x16.shuffle(${a}, ${b}, ${bytes.join(", ")})`;
};
const fixed3 = (reload) => Array.from({ length: 5 }, (_, i) => {
  const start = i * 12, slot = start >>> 4;
  const bytes = reload ? `v128.load(basePtr, ${start})` : null;
  return `      const tri${i} = fixedThree(${bytes ? v(bytes, bytes, 0).replace(bytes + ", " + bytes, bytes + ", b0")
    : v("b" + slot, "b" + Math.min(3, slot + 1), start % 16)});`;
}).join("\n");
const helpers = `
@inline function fixedThree(lanes: v128): v128 {
  return v128.or(v128.and(lanes, i32x4.splat(0x7f)), v128.or(
    v128.and(i32x4.shr_u(lanes, 2), i32x4.splat(0xfc0)),
    v128.and(i32x4.shr_u(lanes, 4), i32x4.splat(0xf000)),
  ));
}
@inline function fixedTwo(lanes: v128): v128 {
  const shuffled = v128.shuffle<u8>(lanes, lanes, 1,0,3,2,5,4,7,6,9,8,11,10,13,12,15,14);
  return v128.or(v128.and(shuffled, i16x8.splat(0x7f)),
    i16x8.shr_u(v128.and(shuffled, i16x8.splat(0x1f00)), 2));
}
`;
const fits = (bytes) => `<u64>out + ${bytes} <= (<u64>memory.size() << 16) &&
        (<u64>basePtr + 64 <= out || <u64>out + ${bytes} <= basePtr)`;
const three = (condition, reload = false) => `
    if (${condition} && ${fits(40)}) {
${fixed3(reload)}
      v128.store(out, i16x8.narrow_i32x4_u(tri0, tri1));
      v128.store(out, i16x8.narrow_i32x4_u(tri2, tri3), 16);
      v128.store64_lane(out, i16x8.narrow_i32x4_u(tri4, tri4), 0, 32);
      pos += 60;
      out += 40;
      continue;
    }
`;
const two = `
    if (continuationMask == 0xaaaaaaaaaaaaaaaa && ${fits(48)}) {
      v128.store(out, fixedTwo(b0));
      v128.store(out, fixedTwo(b1), 16);
      v128.store(out, fixedTwo(b2), 32);
      pos += 48;
      out += 48;
      endOfCpMask >>= 48;
    }
`;
const pattern = "continuationMask == 0x6db6db6db6db6db6";
const earlyTest = ["b0", "b1", "b2", "b3"].map((name, block) => {
  const mask = Array.from({ length: 16 }, (_, i) => (i + 16 * block) % 3 === 0 ? 0xf0 : 0xc0);
  const match = mask.map(byte => byte === 0xf0 ? 0xe0 : 0x80);
  return `v128.xor(v128.and(${name}, u8x16(${mask.join(", ")})), u8x16(${match.join(", ")}))`;
});
const tagged = `!v128.any_true(v128.or(v128.or(${earlyTest[0]}, ${earlyTest[1]}), v128.or(${earlyTest[2]}, ${earlyTest[3]})))`;
const head = "(((<u32>i32x4.extract_lane(b0, 0) ^ 0xe08080e0) & 0xf0c0c0f0) == 0)";
const ascii = (longOnly) => `
    if ((endOfCpMask & 0xffffffffffff) == 0xffffffffffff && ${fits(104)}) {
      store_ascii_as_utf16le(b0, out);
      store_ascii_as_utf16le(b1, out + 32);
      store_ascii_as_utf16le(b2, out + 64);
      v128.store64_lane(out, i16x8.extend_low_i8x16_u(b3), 0, 96);
      pos += 48;
      out += 96;
      endOfCpMask >>= 48;
    }${longOnly ? "" : ` else if ((endOfCpMask & 0xffffff) == 0xffffff && ${fits(56)}) {
      store_ascii_as_utf16le(b0, out);
      v128.store(out, i16x8.extend_low_i8x16_u(b1), 32);
      v128.store64_lane(out, i16x8.extend_high_i8x16_u(b1), 0, 48);
      pos += 24;
      out += 48;
      endOfCpMask >>= 24;
    }`}
`;
const variants = new Map([
  ["three", source.replace(before, three(pattern) + before)],
  ["reload", source.replace(before, three(pattern, true) + before)],
  ["three-two", source.replace(before, three(pattern) + two + before)],
  ["two-hand", source.replace(before, two + before)],
  ["early-three", source.replace(gate, three(head + " && " + tagged) + gate)],
  ["ascii-long", source.replace(before, ascii(true) + before)],
  ["ascii-head", source.replace(before, ascii(false) + before)],
]);
function compile(entry, profile, transform, fixed = "0", supplementary = "0", continuation = "0", decodeDispatch = "0", narrowPack) {
  const args = [entry, "--config", "none", "--enable", "simd", "--exportRuntime", "-O3",
    ...(transform ? ["--transform", "as-simd"] : []), "-o", profileDir + "/" + profile + ".wasm"];
  execFileSync(root + "/node_modules/.bin/asc", args, { cwd: dir, stdio: "inherit", env: {
    ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
    ...(supplementary === "default" ? {} : { AS_SIMD_UTF_SUPPLEMENTARY: supplementary }),
    ...(fixed === "default" ? {} : { AS_SIMD_UTF_FIXED_WIDTH: fixed }),
    AS_SIMD_UTF_DECODE_DISPATCH: decodeDispatch,
    ...(continuation === "default" ? {} : { AS_SIMD_UTF_CONTINUATION: continuation }),
    ...(narrowPack === undefined ? {} : { AS_SIMD_NARROW_PACK: narrowPack }),
  } });
}
if (!selected.length || selected.includes("plain")) compile("installed.ts", "plain", false);
if (!selected.length || selected.includes("control")) compile("installed.ts", "control", true);
for (const [name, candidate] of variants) {
  if (selected.length && !selected.includes(name)) continue;
  writeFileSync(dir + "/" + name + ".ts", candidate + helpers);
  writeFileSync(dir + "/" + name + "-entry.ts",
    `export { utf16le_to_utf8, utf8_to_utf16le } from "./${name}";\n`);
  compile(name + "-entry.ts", name, true);
}

const fixed = engine === "wago" ? "reuse" : "reload";
if (!selected.length || selected.includes("auto")) compile("installed.ts", "auto", true, fixed);
if (!selected.length || selected.includes("combined")) compile("installed.ts", "combined", true, fixed, "fused");
const twoProfiles = ["two", "two-mixed", "two-window", "two-window-mixed", "two-window-probe"];
const twoSupplementary = arch === "arm64" && engine !== "wago" ? "hybrid-dot" : "0";
if (selected.includes("two-control")) compile("installed.ts", "two-control", true, "0", twoSupplementary);
for (const profile of twoProfiles) {
  if (selected.includes(profile)) compile("installed.ts", profile, true, profile, twoSupplementary);
}
if (selected.includes("two-test")) {
  writeFileSync(dir + "/two-observe.ts", prefix +
    'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n');
  for (const profile of ["0", ...twoProfiles]) compile("two-observe.ts", "observe-" + profile, true, profile, twoSupplementary);
  execFileSync(process.execPath, [root + "/corpora/utf-as/fixed-width/check-two.mjs", profileDir], { stdio: "inherit" });
}
const maskProfiles = ["mask-control", "mask-words", "mask-mixed", "mask-loads",
  "mask-mixed-loads", "mask-gate", "mask-load-gate", "mask-adaptive",
  "mask-pairwise", "mask-pairwise-mixed", "mask-pairwise-dot", "mask-pairwise-adaptive", "mask-pairwise-gated"];
for (const profile of maskProfiles) {
  if (!selected.includes(profile)) continue;
  const mode = profile === "mask-control" ? "0" : profile.slice(5);
  compile("installed.ts", profile, true, "0", twoSupplementary, mode);
}
for (const mode of ["default", "pairwise", "pairwise-mixed", "pairwise-dot", "pairwise-adaptive"]) {
  const profile = "cont-" + mode;
  if (selected.includes(profile)) compile("installed.ts", profile, true, "0", "default", mode);
}
const decodePairProfiles = ["pair-plan", "pair-loads", "pair-pack"];
for (const profile of decodePairProfiles) {
  if (selected.includes(profile)) compile("installed.ts", profile, true, "0", "default", "default", profile.slice(5));
}
const decodeTableProfiles = ["table-compact", "table-shared"];
for (const profile of decodeTableProfiles) {
  if (selected.includes(profile)) compile("installed.ts", profile, true, "0", "default", "default", profile);
}
const asciiProfiles = ["ascii-control", "ascii-pairs", "ascii-runs", "ascii-fused"];
for (const profile of asciiProfiles) {
  if (selected.includes(profile))
    compile("installed.ts", profile, true, "default", "default", "default", profile === "ascii-control" ? "0" : profile);
}
if (selected.includes("ascii-test")) {
  writeFileSync(dir + "/ascii-observe.ts", prefix +
    'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n');
  for (const profile of asciiProfiles)
    compile("ascii-observe.ts", "observe-" + profile, true, "default", "default", "default",
      profile === "ascii-control" ? "0" : profile);
  execFileSync(process.execPath, [root + "/corpora/utf-as/fixed-width/check-two.mjs", profileDir, ...asciiProfiles],
    { stdio: "inherit" });
}
const tripleModes = ["0", "reuse", "three-halves", "three-mixed", "three-runs", "three-early", "three-prefix"];
const tripleNames = ["triplet-control", "triplet-reuse", "triplet-halves", "triplet-mixed", "triplet-runs", "triplet-early", "triplet-prefix"];
for (const [i, name] of tripleNames.entries()) {
  if (selected.includes(name)) compile("installed.ts", name, true, tripleModes[i], "default", "default");
}
if (selected.includes("triplet-default")) {
  compile("installed.ts", "triplet-default", true, "default", "default", "default");
  const measured = arch === "arm64" && engine === "wago" ? "triplet-prefix" : "triplet-control";
  assert.deepEqual(readFileSync(profileDir + "/triplet-default.wasm"),
    readFileSync(profileDir + "/" + measured + ".wasm"));
}
if (selected.includes("triplet-test")) {
  writeFileSync(dir + "/triplet-observe.ts", prefix +
    'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n');
  for (const [i, name] of tripleNames.entries()) {
    compile("triplet-observe.ts", "observe-" + name, true, tripleModes[i], "default", "default");
  }
  execFileSync(process.execPath, [root + "/corpora/utf-as/fixed-width/check-two.mjs", profileDir, ...tripleNames],
    { stdio: "inherit" });
}
const narrowProfiles = [["narrow-control", "0"], ["narrow-shuffle", "shuffle"], ["narrow-swizzle", "swizzle"]];
for (const [profile, mode] of narrowProfiles) {
  if (selected.includes(profile)) compile("installed.ts", profile, true, "0", "default", "default", "0", mode);
}
if (selected.includes("narrow-test")) {
  writeFileSync(dir + "/narrow-observe.ts", prefix +
    'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n');
  for (const [profile, mode] of narrowProfiles)
    compile("narrow-observe.ts", "observe-" + profile, true, "0", "default", "default", "0", mode);
  execFileSync(process.execPath, [root + "/corpora/utf-as/fixed-width/check-two.mjs", profileDir,
    ...narrowProfiles.map(([name]) => name)], { stdio: "inherit" });
}
if (selected.includes("pair-test")) {
  writeFileSync(dir + "/pair-observe.ts", prefix +
    'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n');
  compile("pair-observe.ts", "observe-pair-control", true, "0", "default", "default");
  for (const profile of decodePairProfiles)
    compile("pair-observe.ts", "observe-" + profile, true, "0", "default", "default", profile.slice(5));
  for (const profile of decodeTableProfiles)
    compile("pair-observe.ts", "observe-" + profile, true, "0", "default", "default", profile);
  execFileSync(process.execPath, [root + "/corpora/utf-as/fixed-width/check-two.mjs", profileDir,
    "pair-control", ...decodePairProfiles, ...decodeTableProfiles], { stdio: "inherit" });
}
if (selected.includes("mask-default")) {
  compile("installed.ts", "mask-default", true, "0", twoSupplementary, "default");
  const expected = arch === "arm64" && engine === "jsc" ? "mask-adaptive" : "mask-control";
  assert.deepEqual(readFileSync(profileDir + "/mask-default.wasm"), readFileSync(profileDir + "/" + expected + ".wasm"));
}
if (selected.includes("mask-test")) {
  writeFileSync(dir + "/mask-observe.ts", prefix +
    'export { UTF8_BIG_INDEX_PTR, SHUF_UTF8_PTR } from "utf-as/assembly/utf/tables";\n');
  for (const profile of maskProfiles) {
    const mode = profile === "mask-control" ? "0" : profile.slice(5);
    compile("mask-observe.ts", "observe-" + profile, true, "0", twoSupplementary, mode);
  }
  compile("mask-observe.ts", "observe-mask-combined", true, "two-window", twoSupplementary, "load-gate");
  compile("mask-observe.ts", "observe-mask-pairwise-combined", true, "two-window", twoSupplementary, "pairwise-adaptive");
  execFileSync(process.execPath, [root + "/corpora/utf-as/fixed-width/check-two.mjs", profileDir,
    ...maskProfiles, "mask-combined", "mask-pairwise-combined"],
    { stdio: "inherit" });
}
if (!selected.length) {
  assert.notDeepEqual(readFileSync(profileDir + "/control.wasm"), readFileSync(profileDir + "/auto.wasm"));
  execFileSync(process.execPath, [root + "/corpora/utf-as/fixed-width/check.mjs", profileDir], {stdio: "inherit"});
}
