import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";
import { wordPermutationCost } from "../../transform/lib/word-byte-routing.js";

const arch = process.argv[2] ?? "arm64";
assert.ok(arch === "arm64" || arch === "x64");
const asymmetric = process.argv[3] === "asymmetric";
assert.ok(process.argv[3] === undefined || asymmetric);
const root = `build/${asymmetric ? "word-asymmetric-sweep" : "word-cost-sweep"}/${arch}`;
mkdirSync(root, { recursive: true });

function* permutations(lanes, first = 0) {
  if (first === lanes.length) {
    yield [...lanes];
    return;
  }
  for (let i = first; i < lanes.length; i++) {
    [lanes[first], lanes[i]] = [lanes[i], lanes[first]];
    yield* permutations(lanes, first + 1);
    [lanes[first], lanes[i]] = [lanes[i], lanes[first]];
  }
}

function covered(lanes) {
  const first = lanes.slice(0, 4);
  if (new Set(first).size === 4 && first.every(source => source < 4) &&
      first.every((source, i) => lanes[i + 4] === source + 4)) return true;
  const moved = lanes.map((source, i) => source === i ? -1 : i).filter(i => i !== -1);
  return moved.length === 2 && lanes[moved[0]] === moved[1] && lanes[moved[1]] === moved[0];
}

const requested = new Map(asymmetric ? [
  [7, 4], [8, 4], [10, 4], [11, 4], [13, 4], [14, 4], [19, 4], [23, 4],
] : [
  [5, 7], [7, 12], [8, 12], [10, 16], [11, 16],
  [13, 8], [14, 8], [16, 8], [17, 8], [19, 8], [20, 8], [22, 8], [23, 8],
]);
const buckets = new Map([...requested].map(([cost]) => [cost, []]));
for (const lanes of permutations([0, 1, 2, 3, 4, 5, 6, 7])) {
  if (covered(lanes)) continue;
  const cost = wordPermutationCost(lanes);
  if (buckets.has(cost)) buckets.get(cost).push(lanes);
}
const chosen = [];
for (const [cost, count] of requested) {
  const bucket = buckets.get(cost).sort((a, b) => a.join("").localeCompare(b.join("")));
  assert.ok(bucket.length >= count, `${cost}: only ${bucket.length} maps available`);
  for (let i = 0; i < count; i++) {
    const lanes = bucket[Math.floor((i + 0.5) * bucket.length / count)];
    const second = asymmetric ? bucket[Math.floor((i + 1.5) * bucket.length / count) % bucket.length] : lanes;
    assert.ok(!asymmetric || second.join("") !== lanes.join(""));
    chosen.push({ name: `map${String(cost).padStart(2, "0")}_${String(i).padStart(2, "0")}`,
      cost, lanes, ...(asymmetric ? { second } : {}) });
  }
}
const source = chosen.flatMap(({ name, lanes, second }) => {
  const bytes = [...lanes, ...(second ?? lanes).map(lane => lane + 8)];
  return [`export function ${name}(dst: usize, src: usize, unused: usize, blocks: u32): void {`,
    "  while (blocks--) {", "    const x = v128.load(src);",
    `    v128.store(dst, i8x16.shuffle(x, x, ${bytes.join(", ")}));`,
    "    dst += 16;", "    src += 16;", "  }", "}", ""];
}).join("\n");
writeFileSync(`${root}/index.ts`, source);
writeFileSync(`${root}/maps.json`, JSON.stringify(chosen, null, 2) + "\n");

function bodies(file) {
  const module = binaryen.readBinary(readFileSync(file));
  try {
    return chosen.map(({ name }) => {
      const func = binaryen.getExportInfo(module.getExport(name)).value;
      return binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(func)).body);
    });
  } finally {
    module.dispose();
  }
}

for (const engine of ["v8", "jsc", "wago"]) {
  const dir = `${root}/${engine}`;
  mkdirSync(dir, { recursive: true });
  for (const profile of ["plain", "control", "trial", "auto"]) {
    const env = { ...process.env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine };
    if (profile === "control") env.AS_SIMD_WORD_PERMUTE_STREAM = "0";
    else if (profile === "trial") env.AS_SIMD_WORD_PERMUTE_STREAM = arch === "arm64" ? "4" : "4-serial";
    else delete env.AS_SIMD_WORD_PERMUTE_STREAM;
    const path = `${dir}/${profile}.wasm`;
    execFileSync("node_modules/.bin/asc", [`${root}/index.ts`, "--config", "none",
      profile === "plain" ? "--enable" : "--disable", "simd", "-O3", "--exportRuntime",
      ...(profile === "plain" ? [] : ["--transform", "./transform"]), "-o", path],
    { env, stdio: "inherit" });
    if (profile !== "plain") execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
  }
  const control = bodies(`${dir}/control.wasm`), auto = bodies(`${dir}/auto.wasm`), trial = bodies(`${dir}/trial.wasm`);
  const minimum = engine === "wago" && arch === "arm64" ? 13 : 7;
  for (let i = 0; i < chosen.length; i++) {
    if (chosen[i].cost >= minimum)
      assert.equal(auto[i], trial[i], `${engine}/${chosen[i].name}: unexpected default schedule`);
    assert.notEqual(trial[i], control[i], `${engine}/${chosen[i].name}: trial did not change the loop`);
  }
  execFileSync(process.execPath, ["corpora/check.mjs", ...["plain", "control", "trial", "auto"].map(p => `${dir}/${p}.wasm`)],
    { stdio: "inherit" });
  execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--kernels=" + chosen.map(x => x.name).join(","),
    `${dir}/plain.wasm`, `${dir}/trial.wasm`], { stdio: "inherit" });
  execFileSync(process.execPath, ["corpora/stream-order/traps.mjs", "--kernels=" +
    chosen.filter(x => x.cost >= minimum).map(x => x.name).join(","),
    `${dir}/plain.wasm`, `${dir}/auto.wasm`], { stdio: "inherit" });
}
