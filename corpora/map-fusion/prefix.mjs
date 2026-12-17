import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reportStreams } from "../report-paired-streams.mjs";

const [action, dir] = process.argv.slice(2);
const chains = process.env.AS_SIMD_MAP_PREFIX_CHAIN === "1";
const kernels = chains ? ["prefixLumaChain", "prefixPcmChain"] : ["prefixLuma", "prefixPcm", "prefixGainBias"];
const layouts = process.env.AS_SIMD_MAP_PREFIX_LAYOUTS === "1";
const suffix = process.env.AS_SIMD_MAP_PREFIX_LAYOUTS === "suffix";
const baselines = suffix ? ["plain", "hand", "hand-suffix", "staged"]
  : layouts ? ["plain", "hand", "control", "grouped"] : ["plain", "hand", "control"];
const candidates = suffix ? ["suffix"] : layouts ? ["indexed", "staged", "staged-carry"] : ["ordered", "grouped"];
const profiles = [...baselines, ...candidates];
if (action === "report") {
  const [results = dir + "/results", tail = "17", phase = "0", ...lengths] = process.argv.slice(4);
  const sizes = lengths.length ? lengths.map(Number) : [65536, 1048576];
  const bufferPhase = Number(phase);
  assert.ok(Number.isInteger(bufferPhase) && bufferPhase >= 0 && bufferPhase < 64);
  reportStreams(results, {
    build: dir, kernels, profiles, bufferPhase, sizes, mapPrefixTail: Number(tail),
    baselines, candidates,
  });
  process.exit();
}
assert.equal(action, "check");
const variants = [];
const size = 262144;
const initial = Uint8Array.from({ length: size }, (_, i) => (i * 29 + (i >>> 3) + (i >>> 13)) & 127);
for (const profile of profiles) {
  const path = `${dir}/${profile}`;
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path + ".wasm"), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(size / 65536) * 65536;
  variants.push({ api, base, profile });
  const text = readFileSync(path + ".wat", "utf8").split(/^ \(func /m);
  for (const kernel of kernels) {
    const body = text.find(part => part.split(" ", 1)[0].endsWith("/" + kernel));
    assert.ok(body, `${profile}/${kernel}`);
    const grouped = profile === "grouped" || profile === "staged" ||
      ((layouts || suffix) && candidates.includes(profile));
    if (grouped) assert.match(body, /loop [^\n]*-as-simd-fused-prefix-group4/);
    else if (profile === "ordered") {
      assert.match(body, /loop [^\n]*-as-simd-fused-prefix\n/);
      assert.doesNotMatch(body, /-as-simd-fused-prefix-group4/);
    } else assert.doesNotMatch(body, /-as-simd-fused-prefix/);
    if (chains && (profile === "ordered" || grouped)) {
      const tails = [...body.matchAll(/loop [^\n]*-as-simd-prefix-tail$/gm)];
      assert.equal(tails.length, kernel === "prefixLumaChain" ? 3 : 4, `${profile}/${kernel}`);
    }
    if (profile === "suffix" && kernel === "prefixPcmChain") {
      assert.match(body, /loop [^\n]*-as-simd-fused-prefix-suffix-4$/m);
    } else {
      assert.doesNotMatch(body, /loop [^\n]*-as-simd-fused-prefix-suffix-/);
    }
  }
}

let total = 0, traps = 0;
function compare(kernel, [dst, src, aux], blocks, shorter, compareHand = false) {
  let expected;
  for (const { api, base, profile } of variants) {
    if ((profile === "hand" || profile === "hand-suffix") && !compareHand) continue;
    const memory = new Uint8Array(api.memory.buffer, base, size);
    memory.set(initial);
    let result, trapped = false;
    try {
      result = api[kernel](base + dst, base + src, base + aux, blocks, shorter);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError, error);
      trapped = true;
    }
    if (profile === "plain") {
      if (trapped) traps++;
      expected = { result, trapped, memory: Buffer.from(memory) };
    } else {
      const label = [kernel, profile, dst, src, aux, blocks, shorter].join("/");
      assert.equal(trapped, expected.trapped, label);
      assert.equal(result, expected.result, label);
      assert.equal(Buffer.compare(memory, expected.memory), 0, label);
    }
  }
  total++;
}
for (const kernel of kernels) {
  for (const blocks of [0, 1, 7, 8, 9, 16, 31, 32, 257, 4095, 4096, 4097]) {
    const widths = [0, Math.max(0, blocks - 1), blocks, blocks + 2];
    if (chains) widths.push(blocks >>> 1, blocks + (blocks >>> 4));
    if (chains && blocks <= 257) widths.push(blocks * 2);
    if (suffix && kernel === "prefixPcmChain" && blocks >= 16) {
      widths.push(blocks - 3, blocks - 4, blocks - 5, blocks - 7);
    }
    for (const shorter of new Set(widths)) {
      compare(kernel, [1, 70003, 140007], blocks, shorter, true);
      for (const layout of [[1, 16, 140007], [16, 1, 140007], [1, 1, 140007],
        [1, 70003, 1], [1, 70003, 18], [18, 70003, 1], [1, 70003, 16 * shorter + 1]]) {
        compare(kernel, layout, blocks, shorter);
      }
    }
  }
  for (const blocks of [8, 9, 31, 257, 4097]) {
    for (const shorter of [blocks - 1, blocks + 2]) {
      const longest = Math.max(blocks, shorter);
      const extents = [longest, longest, longest];
      if (kernel === "prefixLumaChain") {
        extents[1] = blocks;
        extents[2] = (blocks >>> 1) + (shorter >>> 1);
      } else if (kernel === "prefixPcmChain") {
        extents[1] = shorter;
        extents[2] = Math.max(shorter, (shorter >>> 1) + (blocks >>> 2));
      } else if (kernel === "prefixPcm") {
        extents[2] = Math.min(blocks, shorter);
      }
      for (const position of [0, 1, 2]) {
        for (const skew of [-1, 0, 1, 15]) {
          const layout = [1, 70003, 140007];
          layout[position] = size - 16 * extents[position] + skew;
          compare(kernel, layout, blocks, shorter);
        }
      }
    }
  }
  compare(kernel, [1, 70003, 140007], 0xffffffff, 8);
  compare(kernel, [1, 70003, 140007], 8, 0xffffffff);
}
assert.ok(traps > 0);
console.log(`Unequal-bound map schedules agreed on ${total} cases, including ${traps} traps and preceding writes.`);
