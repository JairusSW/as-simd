import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import binaryen from "assemblyscript/binaryen";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const archive = join(root, "corpora/utf-as/supplementary-proof/utf-as-ed2a0b27.tar.gz");
const temporary = mkdtempSync(join(tmpdir(), "as-simd-utf-runtime-"));
const asc = join(root, "node_modules/.bin/asc");
const entry = decoder => `import { utf8_to_utf16le, utf16le_to_utf8 } from "./assembly/utf/${decoder}";
export function decode(src: usize, len: i32, dst: usize): i32 { return utf8_to_utf16le(src, len, dst); }
export function encode(src: usize, len: i32, dst: usize): i32 { return utf16le_to_utf8(src, len, dst); }
`;

function build(name, renamed, optimized) {
  const directory = join(temporary, name);
  mkdirSync(directory);
  execFileSync("tar", ["-xzf", archive, "-C", directory]);
  mkdirSync(join(directory, "node_modules"));
  symlinkSync(root, join(directory, "node_modules/as-simd"), "dir");
  const decoder = renamed ? "decoder" : "utf8";
  if (renamed) {
    renameSync(join(directory, "assembly/utf/utf8.ts"), join(directory, "assembly/utf/decoder.ts"));
    const packed = join(directory, "assembly/utf/utf8_swar.ts");
    writeFileSync(packed, readFileSync(packed, "utf8").replace('from "./utf8"', 'from "./decoder"'));
  }
  writeFileSync(join(directory, "entry.ts"), entry(decoder));
  const args = ["entry.ts", "--config", "none", "-O3", "--enable", "simd", "--exportRuntime", "-o", "module.wasm"];
  if (optimized) args.push("--transform", "as-simd");
  const built = spawnSync(asc, args, { cwd: directory, env: {
    ...process.env, AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_OPTIMIZE_DEBUG: "1",
  }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(built.status, 0, built.stderr);
  if (optimized) assert.match(built.stderr, /scheduled UTF transcoding runs/);
  return readFileSync(join(directory, "module.wasm"));
}

function body(bytes, name) {
  const module = binaryen.readBinary(bytes);
  try {
    const target = binaryen.getExportInfo(module.getExport(name)).value;
    return binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(target)).body);
  } finally {
    module.dispose();
  }
}

const cases = [
  { bytes: new TextEncoder().encode("plain ASCII text with enough bytes to enter the vector loop"), src: 2048, dst: 8192 },
  { bytes: new TextEncoder().encode("éèöµ中日語😀🚀".repeat(8)), src: 2049, dst: 8193 },
  { bytes: Uint8Array.from([0x61, 0xf0, 0x90, 0x80, 0x80, 0xc0, 0x80]), src: 2048, dst: 8192 },
  { bytes: new TextEncoder().encode("A😀B".repeat(20)), src: 4096, dst: 4097 },
  { bytes: Uint8Array.from([0xf0, 0x90, 0x80, 0x80]), src: "end", dst: 8192 },
  { bytes: new TextEncoder().encode("boundary output".repeat(6)), src: 2048, dst: "end" },
];

async function run(module, sample) {
  const { instance } = await WebAssembly.instantiate(module,
    { env: { abort() { throw new Error("AssemblyScript abort"); } } });
  const { memory, decode } = instance.exports;
  const bytes = new Uint8Array(memory.buffer);
  const src = sample.src === "end" ? bytes.length - sample.bytes.length : sample.src;
  const dst = sample.dst === "end" ? bytes.length - 3 : sample.dst;
  bytes.set(sample.bytes, src);
  let result;
  try { result = { value: decode(src, sample.bytes.length, dst), trap: false }; }
  catch (error) { result = { trap: true, message: error.constructor.name }; }
  const output = bytes.slice(dst, dst + 256);
  return { result, output };
}

try {
  const original = build("original", false, true);
  const moved = build("moved", true, true);
  const plain = build("plain", false, false);
  assert.equal(body(original, "decode"), body(moved, "decode"));
  assert.notEqual(body(original, "decode"), body(plain, "decode"));
  for (const sample of cases) {
    const baseline = await run(plain, sample);
    if (sample.dst === "end") assert.equal(baseline.result.trap, true);
    assert.deepEqual(await run(original, sample), baseline);
    assert.deepEqual(await run(moved, sample), baseline);
  }
  console.log("Renamed UTF decoder preserved default outputs, overlap, and boundary traps.");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
