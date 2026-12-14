import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [payload = "build/twitter.min.json", prebuilt] = process.argv.slice(2);
const archive = "corpora/cohort/results";
const engines = ["v8", "jsc", "wago"];
const cases = [
  ...[0, 1].flatMap(phase => engines.map(engine => ({
    arch: "arm64", phase, engine, receipts: join(archive, "shipping", "arm64", `phase-${phase}`),
  }))),
  ...["v8", "jsc"].map(engine => ({
    arch: "arm64", phase: 0, engine, receipts: join(archive, "equal-input-default", "arm64"),
  })),
  ...engines.map(engine => ({
    arch: "arm64", phase: 0, engine, receipts: join(archive, "extrema-borrow", "arm64"),
  })),
  ...engines.map(engine => ({
    arch: "arm64", phase: 0, engine, receipts: join(archive, "settled-maps", "arm64", "phase-0"),
  })),
  ...engines.map(engine => ({
    arch: "arm64", phase: 1, engine, receipts: join(archive, "settled-maps", "arm64", "phase-1"),
  })),
  ...engines.map(engine => ({
    arch: "arm64", phase: 0, engine, receipts: join(archive, "qualification", "c8e5f6a8", "arm64"),
  })),
  ...engines.map(engine => ({
    arch: "arm64", phase: 0, engine, receipts: join(archive, "default", "arm64"),
  })),
  ...engines.map(engine => ({
    arch: "x64", engine,
    receipts: join(archive, "deployment", engine === "wago" ? "ryzen-wago-current" : "a4da7f94", "x64"),
  })),
];

const records = text => text.trim().split("\n").map(line => JSON.parse(line));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const captures = new Map();
const dependencies = resolve("node_modules");

for (const { arch, phase, engine, receipts } of cases) {
  const saved = records(readFileSync(join(receipts, `${engine}-summary.jsonl`), "utf8"));
  const { commit, roundBytes, swarRoundBytes, deployment } = saved[0];
  const portable = deployment === "portable";
  const swar = saved[0].summary.swar !== undefined;
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.equal(git("rev-parse", `${commit}^{commit}`), commit);
  for (const record of saved) {
    assert.equal(record.commit, commit);
    assert.equal(record.arch, arch);
    assert.equal(record.engine, engine);
    assert.equal(record.bufferPhase, phase);
    assert.equal(record.roundBytes, roundBytes);
    assert.equal(record.swarRoundBytes, swarRoundBytes);
    assert.equal(record.deployment, deployment);
    assert.equal(record.summary.swar !== undefined, swar);
  }
  const key = join(commit, arch);
  if (!captures.has(key)) captures.set(key, []);
  captures.get(key).push({ arch, commit, phase, engine, receipts, saved, swar, roundBytes, swarRoundBytes, portable });
}

function replay({ arch, commit, phase, engine, receipts, saved, swar, roundBytes, swarRoundBytes, portable }, modules) {
  const sizes = saved.map(record => String(record.size));
  const printed = execFileSync(process.execPath, ["corpora/cohort/report.mjs", arch, payload, receipts, engine, ...sizes], {
    env: {
      ...env, AS_SIMD_COHORT_DIR: modules, AS_SIMD_COHORT_SWAR: swar ? "1" : "0",
      ...(portable ? { AS_SIMD_COHORT_PORTABLE: "1" } : {}),
      ...(phase === undefined ? {} : { AS_SIMD_BUFFER_PHASE: String(phase) }),
      ...(roundBytes === undefined ? {} : { AS_SIMD_COHORT_ROUND_BYTES: String(roundBytes) }),
      ...(swarRoundBytes === undefined ? {} : { AS_SIMD_COHORT_SWAR_ROUND_BYTES: String(swarRoundBytes) }),
    },
    encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  assert.deepEqual(records(printed), saved, `${receipts}/${engine} archived summary`);
  for (const { size, summary } of saved) {
    const layout = phase === undefined ? "" : `, phase ${phase}`;
    const swarRate = swar ? `, ${summary.swarVsPolyfill.toFixed(2)}× direct SIMD polyfill` : "";
    console.log(`${commit.slice(0, 8)} ${arch}/${engine}${layout}, ${size / 1024} KiB: ` +
      `${summary.vsPlain.toFixed(2)}× plain SIMD, ${summary.vsHand.toFixed(2)}× handwritten SIMD${swarRate}`);
  }
}

if (!prebuilt) {
  const version = execFileSync(join(dependencies, ".bin", "asc"), ["--version"], { encoding: "utf8" }).trim();
  assert.equal(version, "Version 0.28.20", "use AssemblyScript 0.28.20 to reproduce the archived modules");
}
for (const [key, runs] of captures) {
  if (prebuilt) {
    for (const run of runs) replay(run, resolve(prebuilt, key));
    continue;
  }
  const temporary = mkdtempSync(join(tmpdir(), "as-simd-cohort-"));
  const source = join(temporary, "source");
  const modules = join(temporary, "modules");
  const { commit, arch } = runs[0];
  let checkedOut = false;
  try {
    git("worktree", "add", "--quiet", "--detach", source, commit);
    checkedOut = true;
    const packages = join(source, "node_modules");
    mkdirSync(packages);
    for (const name of readdirSync(dependencies)) {
      if (name !== "as-simd") symlinkSync(join(dependencies, name), join(packages, name));
    }
    symlinkSync("..", join(packages, "as-simd"));
    const swar = runs.some(run => run.swar);
    const portable = runs[0].portable;
    assert.ok(runs.every(run => run.portable === portable));
    execFileSync(process.execPath, ["corpora/cohort/build.mjs", arch], {
      cwd: source, env: {
        ...env, AS_SIMD_COHORT_DIR: modules, AS_SIMD_COHORT_SWAR: swar ? "1" : "0",
        ...(portable ? { AS_SIMD_COHORT_PORTABLE: "1" } : {}),
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    for (const run of runs) replay(run, modules);
  } finally {
    if (checkedOut) git("worktree", "remove", "--force", source);
    rmSync(temporary, { recursive: true, force: true });
  }
}
