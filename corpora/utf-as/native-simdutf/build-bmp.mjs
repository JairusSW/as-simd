import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [arch, ...options] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const masks = options.includes("--masks");
const requested = options.filter(option => option !== "--masks");
const engines = requested.length ? requested : ["v8", "jsc", "wago"];
const utf = resolve(process.env.UTF_AS_DIR ?? "../utf-as");
const utfRevision = "ed2a0b277ac90850c644b6d5f99c4f6c139a0345";
assert.equal(execFileSync("git", ["-C", utf, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), utfRevision);
const root = resolve(process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf");
const hand = root + "/bmp-hand-source";
const manual = hand + "/node_modules/utf-as";
mkdirSync(root + "/node_modules", { recursive: true });
mkdirSync(manual, { recursive: true });
if (!existsSync(root + "/node_modules/utf-as")) symlinkSync(utf, root + "/node_modules/utf-as", "dir");
assert.equal(realpathSync(root + "/node_modules/utf-as"), realpathSync(utf));
const fixture = "corpora/utf-as/native-simdutf";
for (const dir of [root, hand]) copyFileSync(fixture + "/batch.ts", dir + "/batch.ts");
const archive = execFileSync("git", ["-C", utf, "archive", utfRevision, "assembly/utf", "package.json"]);
execFileSync("tar", ["-xf", "-", "-C", manual], { input: archive });
const path = manual + "/assembly/utf/utf8.ts";
const original = readFileSync(path, "utf8");
const generic = original.indexOf("    const t0 =");
const mask = original.indexOf("    const mask: u32 =", generic);
const branch = original.indexOf("    if (mask == 0)", mask);
const end = original.indexOf("    const mask0:", branch);
assert.ok(generic >= 0 && generic < mask && mask < branch && branch < end);
const body = readFileSync(fixture + "/bmp-hand.ts", "utf8");
writeFileSync(path, original.slice(0, generic) + original.slice(mask, branch) + body +
  original.slice(generic, mask) + original.slice(end));

const asc = resolve("node_modules/.bin/asc");
const transform = resolve("transform/lib/index.js");
const args = ["--config", "none", "-O3", "--enable", "simd", "--exportRuntime"];
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const build = (dir, profile, flags = {}) => execFileSync(asc, [
  "batch.ts", ...args, ...(profile === "stock" || dir === hand ? [] : ["--transform", transform]),
  "-o", root + "/" + profile + ".wasm",
], { cwd: dir, env: { ...env, ...flags }, stdio: "inherit" });
build(root, "stock");
build(hand, "bmp-hand");
if (masks) {
  const combined = `    const mask: u32 = <u32>i8x16.bitmask(
      v128.bitselect(oneByteMask, oneOrTwoMask, i16x8.splat(0x00ff)),
    );
`;
  writeFileSync(path, original.slice(0, mask) + combined + original.slice(branch));
  build(hand, "bmp-mask-hand");
}
for (const engine of engines) {
  assert.ok(["v8", "jsc", "wago"].includes(engine));
  for (const [name, mode] of [["control", "0"], ["auto", "1"]])
    build(root, `bmp-${name}-${engine}`, {
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF_ENCODE_BMP: mode, AS_SIMD_UTF_ENCODE_MASKS: "0",
    });
  assert.ok(!readFileSync(`${root}/bmp-control-${engine}.wasm`).equals(readFileSync(`${root}/bmp-auto-${engine}.wasm`)));
  if (!masks) continue;
  for (const [profile, bmp] of [["bmp-mask", "0"], ["bmp-mask-pack", "1"]]) {
    build(root, `${profile}-${engine}`, {
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF_ENCODE_BMP: bmp, AS_SIMD_SELECT_LANE_MASKS: "1",
    });
    const wasm = readFileSync(`${root}/${profile}-${engine}.wasm`);
    assert.ok(!wasm.equals(readFileSync(`${root}/bmp-${bmp === "1" ? "auto" : "control"}-${engine}.wasm`)));
  }
  build(root, `bmp-shipping-${engine}`, { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine });
  const picked = arch === "x64" ? "bmp-control" : engine === "v8" ? "bmp-mask-pack" : "bmp-mask";
  assert.deepEqual(readFileSync(`${root}/bmp-shipping-${engine}.wasm`), readFileSync(`${root}/${picked}-${engine}.wasm`),
    `${arch}/${engine} must select a measured module`);
}
