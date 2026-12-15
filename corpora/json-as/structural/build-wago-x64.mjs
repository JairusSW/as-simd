import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve("build/json-structural");
const out = resolve(process.argv[2] ?? root + "/wago-x64-schedules");
const entry = root + "/src/index.ts";
if (!readFileSync(entry, "utf8").includes("export function scanBytes(")) {
  throw Error("Prepare the lane-equality structural corpus before building the Wago comparison");
}
mkdirSync(out, { recursive: true });
const arch = "x64";
const engine = "wago";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
// These two control builds isolate the generic Binaryen preparation from
// as-simd's expression rewrites and source specialization.
const preparation = resolve(out, "preparation.mjs");
writeFileSync(preparation, `export default class Preparation {
  afterCompile(module) {
    module.runPasses(["inlining", "remove-unused-brs", "merge-blocks", "simplify-locals", "vacuum"]);
    if (process.env.JSON_SCAN_DIAGNOSTIC === "cleanup") {
      module.runPasses(["precompute", "optimize-instructions", "local-cse", "code-folding", "dce", "vacuum"]);
    }
  }
}\n`);
const sourceOnly = resolve(out, "source-only.mjs");
writeFileSync(sourceOnly, `import Transform from ${JSON.stringify(pathToFileURL(resolve("transform/lib/index.js")).href)};
export default class SourceOnly extends Transform { afterCompile() {} }\n`);

const profiles = {
  plain: {},
  neutral: { AS_SIMD_OPTIMIZE: "0" },
  expose: { JSON_SCAN_DIAGNOSTIC: "expose" },
  cleanup: { JSON_SCAN_DIAGNOSTIC: "cleanup" },
  control: {},
  "no-unroll": { AS_SIMD_UNROLL: "0" },
  "no-byte-set": { AS_SIMD_BYTE_SET: "0" },
  "no-narrow": { AS_SIMD_WRAPPING_NARROW: "0", AS_SIMD_NARROW_MASKS: "0" },
  "no-hoist": { AS_SIMD_LOOP_CONSTANTS: "0" },
  "no-scan-groups": { AS_SIMD_GROUP_SCANS: "0" },
  "no-shared-masks": { AS_SIMD_SHARED_MASKS: "0" },
  "no-group": { AS_SIMD_GROUP_SCANS: "0", AS_SIMD_SHARED_MASKS: "0" },
  sparse: { AS_SIMD_JSON_STRUCTURAL: "sparse" },
  "sparse-source": { AS_SIMD_JSON_STRUCTURAL: "sparse", JSON_SCAN_SOURCE_ONLY: "1" },
  classify: { AS_SIMD_JSON_STRUCTURAL: "classify" },
  late: { AS_SIMD_JSON_STRUCTURAL: "late" },
  "late-source": { AS_SIMD_JSON_STRUCTURAL: "late", JSON_SCAN_SOURCE_ONLY: "1" },
  half: { AS_SIMD_JSON_STRUCTURAL: "half" },
  lut: { AS_SIMD_JSON_STRUCTURAL: "lut" },
};
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const seen = new Map();
const modules = [];
for (const [name, override] of Object.entries(profiles)) {
  const output = resolve(out, name + ".wasm");
  const transforms = name === "plain" ? [] : override.JSON_SCAN_DIAGNOSTIC
    ? ["--transform", preparation] : ["--transform", override.JSON_SCAN_SOURCE_ONLY ? sourceOnly : "./transform"];
  const options = {
    ...env, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_OPTIMIZE_DEBUG: "1",
    JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0", ...override,
  };
  execFileSync("node_modules/.bin/asc", [entry, "--config", "none", "-O3", "--exportRuntime",
    "--enable", "simd", "--transform", root + "/upstream/transform", ...transforms, "-o", output],
  { env: options, stdio: "inherit" });
  const sha256 = hash(readFileSync(output));
  const sameAs = seen.get(sha256) ?? null;
  if (sameAs === null) seen.set(sha256, name);
  modules.push({ name, options: override, sha256, sameAs });
}
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
writeFileSync(out + "/modules.json", JSON.stringify({ arch, engine, revision, modules }, null, 2) + "\n");
console.log("Distinct Wago profiles " + [...seen.values()].join(" "));
