import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bmpIsolatedTail, bmpStoreCapture, bmpStoreFile } from "./bmp-store-profiles.mjs";

const [arch, ...options] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
const swarBmpHeading = options.includes("--swar-bmp-heading");
const swarBmpEntry = swarBmpHeading || options.includes("--swar-bmp-entry");
const swarBmp = swarBmpEntry || options.includes("--swar-bmp");
const tunedBmpEntry = swarBmpEntry && options.includes("--tuned-wago");
assert.ok(!tunedBmpEntry || arch === "arm64");
const groups = options.includes("--bmp-groups");
const stores = bmpStoreCapture(options, true);
const entryProbe = stores?.entry;
const storesProbe = stores?.probe;
const storesPublic = options.includes("--bmp-public");
assert.ok(!storesPublic || stores);
const fields = options.includes("--fields");
const probes = options.includes("--probes");
const lengths = options.includes("--lengths");
const highMasks = options.includes("--high-masks");
const two = options.includes("--two");
const compact = options.includes("--two-compact");
const prefix = options.includes("--two-prefix");
const padding = options.includes("--two-padding");
const wide = options.includes("--two-wide");
const inline = options.includes("--two-inline");
const publicEntry = options.includes("--two-public");
const short = two || compact || prefix || padding || wide || inline || publicEntry;
const masks = groups || options.includes("--masks");
const requested = options.filter(option => !["--masks", "--bmp-groups", "--bmp-stores", "--bmp-probe", "--bmp-entry-probe", "--bmp-tail-probe", "--bmp-isolated-tail", "--bmp-public", "--fields", "--probes", "--lengths", "--high-masks", "--two", "--two-compact", "--two-prefix", "--two-padding", "--two-wide", "--two-inline", "--two-public", "--swar-bmp", "--swar-bmp-entry", "--swar-bmp-heading", "--tuned-wago"].includes(option));
const engines = requested.length ? requested : ["v8", "jsc", "wago"];
const utf = resolve(process.env.UTF_AS_DIR ?? "../utf-as");
const utfRevision = "ed2a0b277ac90850c644b6d5f99c4f6c139a0345";
assert.equal(execFileSync("git", ["-C", utf, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), utfRevision);
const root = resolve(process.env.UTF_WASM_DIR ?? "build/utf-as-v-simdutf");
const hand = root + "/bmp-hand-source";
mkdirSync(root + "/node_modules", { recursive: true });
if (!existsSync(root + "/node_modules/utf-as")) symlinkSync(utf, root + "/node_modules/utf-as", "dir");
assert.equal(realpathSync(root + "/node_modules/utf-as"), realpathSync(utf));
const fixture = "corpora/utf-as/native-simdutf";
copyFileSync(fixture + "/batch.ts", root + "/batch.ts");
const entry = storesPublic ? "bmp-public-entry.ts" : publicEntry ? "full-mask-entry.ts" : "batch.ts";
if (entry !== "batch.ts") copyFileSync(fixture + "/" + entry, root + "/" + entry);

const asc = resolve("node_modules/.bin/asc");
const transform = resolve("transform/lib/index.js");
const args = ["--config", "none", "-O3", "--enable", "simd", "--exportRuntime"];
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
if (swarBmp) {
  copyFileSync(fixture + "/batch-swar.ts", root + "/batch-swar.ts");
  const profiles = [["stock", "batch.ts", "0"], ["scalar-control", "batch-swar.ts", "0"],
    ["scalar-packed", "batch-swar.ts", "1"], ["scalar-bmp", "batch-swar.ts", "bmp"]];
  if (tunedBmpEntry) profiles.splice(2, 2, ["scalar-bmp-entry", "batch-swar.ts", swarBmpHeading ? "bmp-entry" : undefined]);
  else if (swarBmpEntry) profiles.push(["scalar-bmp-entry", "batch-swar.ts", "bmp-entry"]);
  if (swarBmpHeading) profiles.push(["scalar-bmp-heading", "batch-swar.ts", "bmp-heading"]);
  for (const [name, entry, mode] of profiles) {
    const stock = name === "stock";
    execFileSync(asc, [entry, "--config", "none", "-O3", stock ? "--enable" : "--disable", "simd", "--exportRuntime",
      ...(stock ? [] : ["--transform", transform]), "-o", root + "/" + name + ".wasm"], {
      cwd: root, env: {
        ...env,
        ...(tunedBmpEntry && { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: "wago" }),
        ...(mode !== undefined && { AS_SIMD_UTF_SWAR_TRANSCODE: mode }),
      }, stdio: "inherit",
    });
  }
  assert.equal(new Set(profiles.map(([name]) => readFileSync(root + "/" + name + ".wasm").toString("base64"))).size,
    profiles.length);
  process.exit(0);
}
const build = (dir, profile, flags = {}, entry = "batch.ts") => execFileSync(asc, [
  entry, ...args, ...(profile === "stock" || dir === hand ? [] : ["--transform", transform]),
  "-o", root + "/" + profile + ".wasm",
], { cwd: dir, env: {
  ...env,
  ...(!probes && !short && !highMasks && !stores && !lengths && { AS_SIMD_UTF_ENCODE_PROBES: "0" }),
  ...(!fields && !probes && !short && !highMasks && !stores && !lengths && { AS_SIMD_LANE_FIELDS: "0" }),
  ...(!highMasks && !stores && !lengths && { AS_SIMD_VECTOR_HIGH_MASK: "0" }),
  ...(!stores && !lengths && { AS_SIMD_UTF_BMP_STORES: "overlap" }),
  ...flags,
}, stdio: "inherit" });
build(root, "stock", {}, entry);
if (lengths) {
  const modes = ["0", "popcount", "packed"];
  for (const engine of engines) {
    const flags = { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    for (const mode of modes) build(root, `encode-lengths-${mode}-${engine}`, {
      ...flags, AS_SIMD_UTF_ENCODE_LENGTHS: mode,
    });
    assert.equal(new Set(modes.map(mode =>
      readFileSync(`${root}/encode-lengths-${mode}-${engine}.wasm`).toString("base64"))).size, modes.length);
  }
  process.exit(0);
}
if (stores) {
  const profiles = stores.profiles;
  for (const engine of engines) {
    assert.ok(["v8", "jsc", "wago"].includes(engine));
    const flags = { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    build(root, `bmp-store-control-${engine}`, { ...flags, AS_SIMD_UTF_BMP_STORES: "overlap" }, entry);
    for (const [, width, mode] of profiles) build(root, bmpStoreFile(width, mode, engine), {
      ...flags, AS_SIMD_UTF_ENCODE_BMP: width, AS_SIMD_UTF_BMP_STORES: mode,
    }, entry);
    const modules = profiles.map(([, width, mode]) =>
      readFileSync(`${root}/${bmpStoreFile(width, mode, engine)}.wasm`).toString("base64"));
    assert.equal(new Set(modules).size, entryProbe && !storesPublic ? 1 : modules.length, engine);
    build(root, `bmp-store-selected-${engine}`, flags, entry);
    const publicWago = arch === "arm64" && engine === "wago" && storesPublic;
    const [, publicWidth, publicMode] = bmpIsolatedTail;
    if (publicWago && !profiles.includes(bmpIsolatedTail)) build(root, bmpStoreFile(publicWidth, publicMode, engine), {
      ...flags, AS_SIMD_UTF_ENCODE_BMP: publicWidth, AS_SIMD_UTF_BMP_STORES: publicMode,
    }, entry);
    const selected = publicWago ? bmpStoreFile(publicWidth, publicMode, engine) :
      arch !== "arm64" || engine === "wago" ? `bmp-store-control-${engine}` :
      engine === "v8" ? bmpStoreFile("quad", "cold-tile", engine) : bmpStoreFile("pair", "cold-overlap", engine);
    if (storesProbe && !storesPublic && engine === "wago" && arch === "arm64") {
      for (const [, width, mode] of profiles.filter(([, , mode]) => mode.startsWith("public-")))
        assert.deepEqual(readFileSync(`${root}/${bmpStoreFile(width, mode, engine)}.wasm`),
          readFileSync(`${root}/bmp-store-control-${engine}.wasm`), `${mode} preserves the direct Wago encoder`);
    }
    if (storesProbe && arch === "arm64" && (engine === "v8" || (entryProbe && engine === "jsc"))) continue;
    assert.deepEqual(readFileSync(`${root}/bmp-store-selected-${engine}.wasm`), readFileSync(`${root}/${selected}.wasm`),
      `${arch}/${engine} deployed BMP stores`);
  }
  process.exit(0);
}
if (highMasks) {
  for (const engine of engines) {
    assert.ok(["v8", "jsc", "wago"].includes(engine));
    for (const mode of ["control", "compare", "shift"]) build(root, `encode-high-${mode}-${engine}`, {
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_VECTOR_HIGH_MASK: mode === "control" ? "0" : mode,
    });
    const digests = ["control", "compare", "shift"].map(mode =>
      readFileSync(`${root}/encode-high-${mode}-${engine}.wasm`).toString("base64"));
    assert.equal(new Set(digests).size, digests.length, engine);
    build(root, `encode-high-default-${engine}`, { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine });
    const selected = arch === "arm64" && engine === "jsc" ? 1 : 0;
    assert.equal(readFileSync(`${root}/encode-high-default-${engine}.wasm`).toString("base64"), digests[selected], engine);
  }
  process.exit(0);
}
if (short) {
  writeFileSync(root + "/two-check.ts", `export { encodeBatch } from "./${entry.slice(0, -3)}";
import { PACK_123_PTR } from "utf-as/assembly/utf/tables";
export function packingRow(): usize { return PACK_123_PTR + (0xaa << 5); }
${publicEntry ? `
import { UTF8 } from "utf-as/assembly/utf/utf8";
export function encodeMode(src: usize, units: i32, dst: usize, terminated: bool, mode: i32): usize {
  return UTF8.encodeUnsafe(src, units, dst, terminated, <UTF8.ErrorMode>mode);
}
` : ""}
`);
  for (const engine of engines) {
    assert.ok(["v8", "jsc", "wago"].includes(engine));
    const modes = publicEntry ? ["control", "prefix-wide", "prefix-mixed-wide", "public"] :
      inline ? ["control", "prefix-wide", "prefix-mixed-wide", "inline", "inline-word"] :
      wide ? ["control", "prefix-deferred", "prefix-wide", "prefix-mixed-deferred", "prefix-mixed-wide"] :
      padding ? ["control", "prefix", "prefix-deferred", "prefix-mixed", "prefix-mixed-deferred"] :
      two ? ["control", "fields", "entry", "resume", "compact", "prefix", "prefix-mixed"] :
      prefix ? ["control", "entry", "prefix", "prefix-mixed"] : ["compact"];
    for (const mode of modes) {
      const dispatchMode = mode.startsWith("inline") || mode === "public";
      const flags = {
        AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
        AS_SIMD_UTF_ENCODE_TWO_BYTES: mode === "control" ? "0" : dispatchMode ? engine === "wago" ? "prefix" : "prefix-mixed" :
          mode.replace(/-(deferred|wide)$/, ""),
        ...((dispatchMode || /-(deferred|wide)$/.test(mode)) && { AS_SIMD_UTF_DEFER_PADDING: "1" }),
        ...((dispatchMode || mode.endsWith("-wide")) && { AS_SIMD_UTF_TWO_BYTE_WIDTH: "32" }),
        ...(dispatchMode && { AS_SIMD_UTF_TWO_BYTE_DISPATCH: mode }),
      };
      build(root, `encode-two-${mode}-${engine}`, flags, entry);
      build(root, `encode-two-check-${mode}-${engine}`, flags, "two-check.ts");
    }
    const wasms = modes.map(mode =>
      readFileSync(`${root}/encode-two-${mode}-${engine}.wasm`).toString("base64"));
    assert.equal(new Set(wasms).size, wasms.length, engine);
    if (publicEntry) {
      const flags = { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
      build(root, `encode-two-default-${engine}`, flags, entry);
      build(root, `encode-two-check-default-${engine}`, flags, "two-check.ts");
      const selected = arch === "arm64" && engine !== "jsc" ? "public" : "control";
      assert.deepEqual(readFileSync(`${root}/encode-two-default-${engine}.wasm`),
        readFileSync(`${root}/encode-two-${selected}-${engine}.wasm`), `${arch}/${engine} measured default`);
    }
  }
  process.exit(0);
}
const manual = hand + "/node_modules/utf-as";
mkdirSync(manual, { recursive: true });
copyFileSync(fixture + "/batch.ts", hand + "/batch.ts");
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
if (probes) {
  for (const engine of engines) {
    assert.ok(["v8", "jsc", "wago"].includes(engine));
    const profiles = [["control", "0"], ["lazy", "lazy"], ["reuse", "reuse"]];
    for (const [name, setting] of profiles) build(root, `encode-probes-${name}-${engine}`, {
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF_ENCODE_PROBES: setting,
    });
    assert.equal(new Set(profiles.map(([name]) =>
      readFileSync(`${root}/encode-probes-${name}-${engine}.wasm`).toString("base64"))).size, profiles.length);
    build(root, `encode-probes-default-${engine}`, { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine });
    const chosen = arch === "arm64" && engine !== "v8" ? "lazy" : "control";
    assert.deepEqual(readFileSync(`${root}/encode-probes-default-${engine}.wasm`),
      readFileSync(`${root}/encode-probes-${chosen}-${engine}.wasm`), `${arch}/${engine} measured default`);
  }
  process.exit(0);
}
if (fields) {
  const start = original.indexOf("    const s0 = v128.shr<u16>(inv, 4);");
  const stop = original.indexOf("    const s3 =", start);
  assert.ok(generic < start && start < stop && stop < mask);
  writeFileSync(path, original.slice(0, start) + readFileSync(fixture + "/fields-hand.ts", "utf8") + original.slice(stop));
  build(hand, "bmp-fields-hand");
} else {
  build(hand, "bmp-hand");
}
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
  if (fields) {
    for (const [name, mode] of [["control", "0"], ["auto", "1"]]) {
      build(root, `bmp-fields-${name}-${engine}`, {
        AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_LANE_FIELDS: mode,
      });
    }
    assert.ok(!readFileSync(`${root}/bmp-fields-control-${engine}.wasm`).equals(
      readFileSync(`${root}/bmp-fields-auto-${engine}.wasm`)), `${engine} generated fields`);
    build(root, `bmp-fields-default-${engine}`, { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine });
    const selected = arch === "arm64" ? "auto" : "control";
    assert.deepEqual(readFileSync(`${root}/bmp-fields-default-${engine}.wasm`),
      readFileSync(`${root}/bmp-fields-${selected}-${engine}.wasm`), `${arch}/${engine} default fields`);
    continue;
  }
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
  const previousBmp = arch === "arm64" && engine === "v8" ? "1" : "0";
  build(root, `bmp-shipping-${engine}`, {
    AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF_ENCODE_BMP: previousBmp,
  });
  if (groups) {
    for (const width of ["pair", "quad"]) {
      build(root, `bmp-${width}-${engine}`, {
        AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF_ENCODE_BMP: width,
      });
      assert.ok(!readFileSync(`${root}/bmp-${width}-${engine}.wasm`).equals(readFileSync(`${root}/bmp-shipping-${engine}.wasm`)));
    }
    if (engine === "v8") {
      build(root, "bmp-quad-entry-v8", {
        AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_UTF_ENCODE_BMP: "quad",
        AS_SIMD_UTF_ENCODE_SUPPLEMENTARY: "entry",
      });
    }
    build(root, `bmp-deployed-${engine}`, { AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine });
    const selected = arch === "arm64" && engine === "wago" ? "bmp-pair" : "bmp-shipping";
    assert.deepEqual(readFileSync(`${root}/bmp-deployed-${engine}.wasm`),
      readFileSync(`${root}/${selected}-${engine}.wasm`), `${arch}/${engine} default`);
  }
  const picked = arch === "x64" ? "bmp-control" : engine === "v8" ? "bmp-mask-pack" : "bmp-mask";
  assert.deepEqual(readFileSync(`${root}/bmp-shipping-${engine}.wasm`), readFileSync(`${root}/${picked}-${engine}.wasm`),
    `${arch}/${engine} previous default must select a measured module`);
}
