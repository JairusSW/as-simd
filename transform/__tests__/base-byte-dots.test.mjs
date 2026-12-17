import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const out = "build/base-byte-dot-tests";
mkdirSync(out, { recursive: true });
const fixture = "corpora/dot/base-streams.ts";
const names = ["scanSigned", "scanUnsigned", "scanMixed", "scanHalfDots"];

async function compile(engine) {
  const path = out + "/" + engine;
  const words = engine.startsWith("word-");
  const args = [
    fixture,
    "--config",
    "none",
    "--runtime",
    "stub",
    "--initialMemory",
    "2",
    "-O3",
    "-o",
    path + ".wasm",
    "-t",
    path + ".wat",
  ];
  if (!words) args.push("--enable", "simd");
  if (engine !== "plain") args.push("--transform", "./transform");
  execFileSync("node_modules/.bin/asc", args, {
    stdio: "inherit",
    env: {
      ...process.env,
      AS_SIMD_TARGET: "x64",
      AS_SIMD_ENGINE: engine,
      AS_SIMD_OPTIMIZE: "1",
      AS_SIMD_BASE_BYTE_DOTS: "1",
      AS_SIMD_WORD_DOT_STREAMS: words ? engine.slice(5) : "0",
    },
  });
  const wat = readFileSync(path + ".wat", "utf8");
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(path + ".wasm"));
  return { wat, api };
}

function body(wat, exportName) {
  const symbol = wat.match(
    new RegExp(`\\(export "${exportName}" \\(func (\\$[^)]+)\\)\\)`),
  )?.[1];
  assert.ok(symbol, exportName);
  const first = wat.indexOf(`\n (func ${symbol} `);
  assert.ok(first >= 0, symbol);
  const end = wat.indexOf("\n )", first);
  return wat.slice(first, end);
}

const plain = await compile("plain");
let seed = 83309;
const initial = Uint8Array.from(new Uint8Array(131072), () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return seed >>> 24;
});
for (const engine of [
  "v8",
  "jsc",
  "wago",
  "word-packed",
  "word-center",
  "word-scalar",
]) {
  const { wat, api } = await compile(engine);
  assert.doesNotMatch(wat, /\brelaxed_/);
  for (const name of names) {
    const optimized = body(wat, name);
    if (engine.startsWith("word-")) {
      assert.doesNotMatch(wat, /__new|^\s*(?:v128|i8x16|i16x8|i32x4|i64x2)\./m);
      assert.match(
        optimized,
        engine === "word-scalar" ? /i32\.mul/ : /i64\.mul/,
      );
    } else {
      assert.match(optimized, /i32x4\.dot_i16x8_s/, engine + " " + name);
      assert.doesNotMatch(optimized, /extadd_pairwise/, engine + " " + name);
      if (engine !== "jsc")
        assert.match(optimized, /i16x8\.shr_[su]/, engine + " " + name);
    }
    const expected = new Uint8Array(plain.api.memory.buffer);
    const observed = new Uint8Array(api.memory.buffer);
    // Include forward/backward aliases and a failure after one written block.
    for (const [dst, a, b, c, blocks] of [
      [128, 1024, 2048, 4096, 18],
      [257, 301, 501, 995, 8],
      [302, 301, 501, 995, 8],
      [499, 301, 501, 995, 8],
      [128, 131056, 16, 512, 2],
      [128, 16, 131056, 512, 2],
      [128, 16, 512, 131056, 2],
      [131056, 16, 512, 1024, 2],
      [0xfffffff8, 16, 512, 1024, 1],
      [128, 16, 512, 1024, 0],
    ]) {
      expected.set(initial);
      observed.set(initial);
      const run = (target) => {
        try {
          target[name](dst, a, b, c, blocks);
          return false;
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          return true;
        }
      };
      assert.equal(run(api), run(plain.api), engine + " " + name);
      assert.deepEqual(observed, expected, engine + " " + name);
    }
    for (const byte of [0x80, 0xff]) {
      observed.fill(byte);
      api[name](128, 1024, 2048, 4096, 1);
      const signedA = name !== "scanUnsigned";
      const signedB = name !== "scanUnsigned" && name !== "scanMixed";
      const product =
        (signedA ? byte - 256 : byte) * (signedB ? byte - 256 : byte);
      const view = new DataView(api.memory.buffer);
      const expected = (view.getInt32(4096, true) + 4 * product) | 0;
      for (let offset = 128; offset < 144; offset += 4)
        assert.equal(
          view.getInt32(offset, true),
          expected,
          engine + " " + name,
        );
    }
  }
}

console.log(
  "Ordinary byte-dot schedules preserved edge products, aliases and partial stores before traps.",
);
