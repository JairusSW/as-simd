import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Exercise each recognized lane width and channel stride, including the
// carry rotations needed when a pixel straddles the two packed words.
const out = "build/prefix-carry-shapes";
mkdirSync(out, { recursive: true });
const source = join(out, "shapes.ts");
const shapes = [["add", 1], ["add", 2], ["add", 4], ["add", 8], ["xor", 1]].flatMap(([op, width]) =>
  Array.from({ length: 8 / width }, (_, i) => ({ op, width, stride: (i + 1) * width })));
const loops = [
  ["while (blocks--)", ""],
  ["for (let i: u32 = 0; i < blocks; ++i)", ""],
  ["do", "while (blocks-- > 1);"],
  ["while (((src - origin) >>> 4) < blocks)", ""],
];

function writeShapes(carryLast) {
  const functions = shapes.map(({ op, width, stride }, i) => {
    const combine = op === "xor" ? "v128.xor" : `i${width * 8}x${16 / width}.add`;
    const mutable = (stride / width) % 2 === 1;
    const carry = Array.from({ length: 16 }, (_, i) => i < stride ? 16 - stride + i : 16);
    const repeat = Array.from({ length: 16 }, (_, i) => 16 - stride + i % stride);
    let value = mutable ? "x" : "x0";
    const load = "v128.load(src)";
    const first = carryLast ? load : `${combine}(${load}, i8x16.shuffle(previous, zero, ${carry}))`;
    const prefix = [`${mutable ? "let" : "const"} ${value} = ${first};`];
    for (let shift = stride; shift < 16; shift *= 2) {
      const mask = Array.from({ length: 16 }, (_, i) => i < shift ? 0 : 16 + i - shift);
      const next = mutable ? value : `x${shift}`;
      prefix.push(`${mutable ? "" : "const "}${next} = ${combine}(${value}, i8x16.shuffle(zero, ${value}, ${mask}));`);
      value = next;
    }
    const save = carryLast ? `${combine}(i8x16.shuffle(previous, previous, ${repeat}), ${value})` : value;
    const [start, finish] = loops[i % loops.length];
    return `export function ${op}${width}_${stride}(dst: usize, src: usize, blocks: u32): u32 {
      const zero = i8x16.splat(0);
      let previous = zero;
      const origin = src;
      ${start} {
        ${prefix.join("\n")}
        previous = ${save};
        v128.store(dst, previous);
        src += 16;
        dst += 16;
      } ${finish}
      return blocks;
    }`;
  });
  writeFileSync(source, functions.join("\n"));
}

function build(mode, suffix = "") {
  const native = mode === "plain" || mode === "mixed" || mode === "vector";
  const wasm = join(out, `${mode}${suffix}.wasm`);
  const wat = join(out, `${mode}${suffix}.wat`);
  execFileSync("node_modules/.bin/asc", [source, "--config", "none", native ? "--enable" : "--disable", "simd",
    "-O3", "-o", wasm, "-t", wat, ...(mode === "plain" ? [] : ["--transform", "./transform"])], {
    env: { ...process.env, AS_SIMD_WORD_PREFIX_CARRY: mode, AS_SIMD_PREFIX_CARRY: mode }, stdio: "inherit",
  });
  if (!native) {
    const bodies = readFileSync(wat, "utf8").split(/^ \(func /m)
      .filter(body => /^\$.*\/shapes\/(?:add|xor)\d+_\d+\b/.test(body));
    assert.equal(bodies.length, shapes.length);
    assert.ok(bodies.every(body => /\bi64\.load\b/.test(body) && !/\bcall\b/.test(body)), mode);
  }
  if (mode === "mixed" || mode === "vector") {
    const bodies = readFileSync(wat, "utf8").split(/^ \(func /m)
      .filter(body => /^\$.*\/shapes\/(?:add|xor)\d+_\d+\b/.test(body));
    assert.equal(bodies.filter(body => /\bi(?:8x16|16x8|32x4|64x2)\.extract_lane/.test(body)).length,
      mode === "mixed" ? shapes.filter(({ stride }) => 16 % stride === 0).length : 0);
  }
  return wasm;
}

const modes = ["shift", "multiply", "independent"];
writeShapes(false);
const modules = [build("plain"), ...modes.map(mode => build(mode))];
modules.push(build("mixed"), build("vector"));
writeShapes(true);
for (const [i, mode] of modes.entries()) {
  const late = build(mode, "-carry-last");
  assert.ok(readFileSync(late).equals(readFileSync(modules[i + 1])), `${mode} depends on carry placement`);
}
modules.push(build("mixed", "-carry-last"), build("vector", "-carry-last"));
execFileSync(process.execPath, ["corpora/byte-windows/check-native.mjs", ...modules], { stdio: "inherit" });
console.log(`Both carry placements match native SIMD for all ${shapes.length} shapes in each packed schedule.`);
