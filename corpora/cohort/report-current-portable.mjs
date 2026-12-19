import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
assert.ok(root, "pass the extracted current-portable directory");
const qualification = JSON.parse(readFileSync(join(root, "qualification.json")));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const input = join(root, "input.bin");
assert.equal(hash(readFileSync(input)), qualification.inputSha256);
for (const arch of ["arm64", "x64"]) for (const [profile, expected] of Object.entries(qualification.moduleSha256[arch]))
  assert.equal(hash(readFileSync(join(root, arch, `${profile}.wasm`))), expected, `${arch}/${profile}`);
for (const profile of ["plain", "hand", "portable"])
  assert.equal(qualification.moduleSha256.arm64[profile], qualification.moduleSha256.x64[profile], profile);

for (const arch of ["arm64", "x64"]) for (const engine of ["v8", "jsc", "wago"]) {
  const env = { ...process.env, AS_SIMD_COHORT_DIR: join(root, arch), AS_SIMD_COHORT_PORTABLE: "1",
    AS_SIMD_COHORT_SWAR: "0", AS_SIMD_COHORT_ROUND_BYTES: String(qualification.roundBytes) };
  delete env.AS_SIMD_COHORT_SWAR_ROUND_BYTES;
  delete env.AS_SIMD_COHORT_ALTERNATIVES;
  delete env.AS_SIMD_COHORT_DIRECT_SWAR;
  delete env.AS_SIMD_COHORT_SWAR_ONLY;
  delete env.AS_SIMD_BUFFER_PHASE;
  delete env.AS_SIMD_OUTPUT_SKEW;
  const output = execFileSync(process.execPath,
    ["corpora/cohort/report.mjs", arch, input, join(root, `results-${arch}`, engine), engine, "65536", "1048576"],
    { env, encoding: "utf8" });
  const rows = output.trim().split("\n").map(JSON.parse);
  assert.deepEqual(rows.map(row => row.size), [65536, 1048576]);
  for (const row of rows) {
    const { vsPlain, vsHand, at150 } = row.summary;
    const belowStock = row.kernels.filter(kernel => kernel.vsPlain < 1)
      .toSorted((a, b) => a.vsPlain - b.vsPlain).map(({ name, vsPlain }) => ({ name, vsPlain }));
    console.log(JSON.stringify({ arch, engine, size: row.size, vsPlain, vsHand, at150, belowStock }));
  }
}
