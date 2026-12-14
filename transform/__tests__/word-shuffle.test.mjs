import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/word-shuffle-tests";
mkdirSync(dir, { recursive: true });
const cases = [];
for (const ns of ["i8x16", "i16x8", "i32x4", "i64x2", "f32x4", "f64x2"]) {
  const count = Number(ns.split("x")[1]);
  for (const repeated of [false, true]) {
    for (const mask of [0, 1, count >> 1, count - 1]) {
      const lanes = Array.from(
        { length: count },
        (_, i) => (i ^ mask) + (i % 2) * count,
      );
      const type = ns.split("x")[0];
      const ops = [ns + ".shuffle", "v128.shuffle<" + type + ">"];
      if (type.startsWith("i"))
        ops.push("v128.shuffle<u" + type.slice(1) + ">");
      for (const op of ops)
        cases.push({ op, repeated, lanes, name: "shuffle" + cases.length });
    }
  }
}
for (let low = 0; low < 8; low++) {
  for (let high = 0; high < 8; high++) {
    const lanes = Array.from({ length: 16 }, (_, i) => i < 8
      ? 24 + ((i + low) & 7)
      : (i + high) & 7);
    cases.push({ op: "i8x16.shuffle", repeated: false, lanes, name: `rotate${low}_${high}` });
  }
}
const source = cases
  .map(
    ({ op, name, repeated, lanes }) =>
      `export function ${name}(p: usize, q: usize, dest: usize): void {
     const a = v128.load(p), b = v128.load(q);
     v128.store(dest, ${op}(a, ${repeated ? "a" : "b"}, ${lanes}));
   }`,
  )
  .join("\n");
const constructors = [8, 16, 32, 64]
  .map((width) => {
    const type = "i" + width,
      count = 128 / width;
    const lane = ["v", type + ".MIN_VALUE", "-1", type + ".MAX_VALUE"];
    return `export function construct${width}(p:usize, dst:usize, v:${type}):void {
    v128.store(dst,v128.xor(v128.load(p), ${type}x${count}(${Array.from({ length: count }, (_, i) => lane[i % 4]).join(",")})));
  }`;
  })
  .join("\n");
writeFileSync(
  dir + "/suite.ts",
  "const buffer = memory.data(96); export function space(): usize { return buffer; }\n" +
    source +
    constructors,
);
const standalone = source.replace(/v128\.store\(dest, (.+)\);/g,
  "const shuffled = $1; v128.store(dest, identity(shuffled));");
writeFileSync(dir + "/standalone.ts",
  "const buffer = memory.data(96); export function space(): usize { return buffer; }\n" +
  "function identity(value: v128): v128 { return value; }\n" + standalone + constructors);
for (const mode of ["scalar", "masked", "native", "standalone"]) {
  const native = mode === "native";
  const rotates = mode !== "masked";
  const flags = native
    ? ["--enable", "simd"]
    : ["--disable", "simd", "--transform", "./transform"];
  const output = dir + "/" + mode;
  execFileSync("node_modules/.bin/asc", [
    dir + (mode === "standalone" ? "/standalone.ts" : "/suite.ts"),
    "--config",
    "none",
    "--runtime",
    "stub",
    "-O3",
    ...flags,
    "-o",
    output + ".wasm",
    "-t",
    output + ".wat",
  ], { env: { ...process.env, AS_SIMD_WORD_SHUFFLE_VALUES: mode === "standalone" ? "1" : "0",
    AS_SIMD_WORD_SHUFFLE_ROTATES: rotates ? "1" : "0" } });
  if (!native) {
    const wat = readFileSync(output + ".wat", "utf8");
    const [, symbol] = wat.match(/\(export "rotate3_2" \(func (\S+?)\)\)/);
    const body = wat.split(`\n (func ${symbol} (`)[1].split("\n (")[0];
    assert.equal((body.match(/\bi64\.rotr\b/g) ?? []).length, rotates ? 2 : 0, mode);
  }
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(output + ".wasm"), {
    env: {
      abort() {
        throw Error("abort");
      },
    },
  });
  const offset = api.space();
  const data = () => new Uint8Array(api.memory.buffer);
  for (const width of [8, 16, 32, 64]) {
    const vals = [
      27n,
      -(1n << BigInt(width - 1)),
      -1n,
      (1n << BigInt(width - 1)) - 1n,
    ];
    const bytes = Uint8Array.from(
      { length: 16 },
      (_, i) =>
        Number(
          (vals[Math.floor(i / (width / 8)) % 4] >>
            BigInt((i % (width / 8)) * 8)) &
            255n,
        ) ^
        (i * 7),
    );
    data().set(
      Array.from({ length: 16 }, (_, i) => i * 7),
      offset + 1,
    );
    api["construct" + width](offset + 1, offset + 3, width === 64 ? 27n : 27);
    assert.deepEqual(data().slice(offset + 3, offset + 19), bytes);
  }
  for (const { name, repeated, lanes } of cases) {
    for (const dst of [3, 41, 64]) {
      const pattern = Uint8Array.from(
        { length: 96 },
        (_, i) => (i * 151 + 19) & 255,
      );
      data().set(pattern, offset);
      const width = 16 / lanes.length;
      const bytes = lanes.flatMap((lane) => {
        const p =
          (repeated || lane < lanes.length ? 1 : 39) +
          (lane % lanes.length) * width;
        return [...pattern.slice(p, p + width)];
      });
      api[name](offset + 1, offset + 39, offset + dst);
      pattern.set(bytes, dst);
      assert.deepEqual(data().slice(offset, offset + 96), pattern, name);
    }
  }
}
console.log(
  "Verified packed byte shuffles across six lane types, independent word rotations, and overlapping destinations.",
);
