import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const revisionOption = args.find(arg => arg.startsWith("--revision="));
const revision = revisionOption?.slice("--revision=".length);
const againstOption = args.find(arg => arg.startsWith("--against="));
const against = againstOption?.slice("--against=".length);
const captureOption = args.find(arg => arg.startsWith("--capture="));
const captureDirectory = captureOption?.slice("--capture=".length);
const matchingRuns = args.includes("--matching-runs");
const json = args.includes("--json");
assert.ok(revision === undefined || /^[0-9a-f]{7,40}$/.test(revision));
const [payload = "build/twitter.min.json", prebuilt] = args.filter(arg =>
  arg !== "--direct" && arg !== "--matching-runs" && arg !== "--json" &&
  arg !== revisionOption && arg !== againstOption && arg !== captureOption);
assert.ok(againstOption === undefined || (against && revision && !prebuilt),
  "--against requires --revision and a directory containing one build per architecture");
assert.ok(captureOption === undefined || (captureDirectory && !args.includes("--direct")),
  "--capture requires one deployment capture directory");
assert.ok(!matchingRuns || against && captureDirectory, "--matching-runs requires --against and --capture");
const archive = "corpora/cohort/results";
const engines = ["v8", "jsc", "wago"];
const latest = join(archive, "deployment", "ba17993d", "arm64");
const latestManifest = JSON.parse(readFileSync(join(latest, "manifest.json"), "utf8"));
const audited = join(archive, "deployment", "65051bd2");
const auditedArm = join(audited, "arm64");
const auditedX64 = join(audited, "x64");
const auditedArmManifest = JSON.parse(readFileSync(join(auditedArm, "manifest.json"), "utf8"));
const auditedX64Manifest = JSON.parse(readFileSync(join(auditedX64, "manifest.json"), "utf8"));
const auditSummary = (directory, engine) => records(readFileSync(join(directory, `${engine}-summary.jsonl`), "utf8"));
const cases = [
  ...[0, 1].flatMap(phase => engines.map(engine => {
    const folder = `phase-${phase}`;
    const directory = join(auditedArm, folder);
    return { arch: "arm64", phase, engine,
      receipts: engine === "jsc" ? join(latest, folder) : directory,
      expected: auditSummary(directory, engine), manifest: auditedArmManifest };
  })),
  ...engines.map(engine => ({
    arch: "arm64", phase: 0, engine, receipts: join(auditedArm, "swar"), manifest: auditedArmManifest,
  })),
  ...engines.map(engine => ({
    arch: "x64", engine, expected: auditSummary(auditedX64, engine), manifest: auditedX64Manifest,
    receipts: join(archive, "deployment", engine === "wago" ? "ryzen-wago-current" : "a4da7f94", "x64"),
  })),
  ...[0, 1].flatMap(phase => engines.map(engine => ({
    arch: "arm64", phase, engine, receipts: join(latest, `phase-${phase}`), manifest: latestManifest,
  }))),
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

function records(text) {
  return text.trim().split("\n").map(line => JSON.parse(line));
}
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const dependencies = resolve("node_modules");

function groupCaptures(cases) {
  const captures = new Map();
  for (const { arch, phase, engine, receipts, expected, manifest } of cases) {
    const saved = expected ?? records(readFileSync(join(receipts, `${engine}-summary.jsonl`), "utf8"));
    const { commit, roundBytes, swarRoundBytes, deployment, directSwar, swarOnly } = saved[0];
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
      assert.equal(record.directSwar, directSwar);
      assert.equal(record.swarOnly, swarOnly);
      assert.equal(record.summary.swar !== undefined, swar);
    }
    const profile = portable ? "portable" : "tuned";
    const key = directSwar && !captureDirectory ? join(commit, arch, profile) : join(commit, arch);
    if (!captures.has(key)) captures.set(key, []);
    captures.get(key).push({ arch, commit, phase, engine, receipts, saved, manifest,
      swar, roundBytes, swarRoundBytes, portable, directSwar, swarOnly });
  }
  return captures;
}

function replay({ arch, commit, phase, engine, receipts, saved, manifest, swar, roundBytes,
  swarRoundBytes, portable, directSwar, swarOnly }, modules) {
  let buildCommit = commit;
  if (manifest || against) {
    const current = JSON.parse(readFileSync(join(modules, "manifest.json"), "utf8"));
    if (against) {
      assert.ok(manifest, "--against requires an archived build manifest");
      buildCommit = current.commit;
      assert.match(buildCommit, /^[0-9a-f]{40}$/);
      assert.equal(git("rev-parse", `${buildCommit}^{commit}`), buildCommit);
      if (matchingRuns) {
        assert.equal(current.arch, manifest.arch, "architecture");
        // Reuse follows the executable bytes. Rebuilding an archived
        // source revision still checks the original compiler separately.
        const native = portable ? "portable" : engine;
        const profiles = swarOnly ? [] : ["plain", "hand", native];
        if (swar || swarOnly) profiles.push("polyfill", `swar-${native}`);
        const unbuilt = [], changed = [];
        for (const profile of profiles) {
          assert.match(manifest.sha256[profile], /^[0-9a-f]{64}$/);
          if (current.sha256[profile] === undefined) {
            unbuilt.push(profile);
            continue;
          }
          const bytes = readFileSync(join(modules, `${profile}.wasm`));
          const digest = createHash("sha256").update(bytes).digest("hex");
          assert.equal(digest, current.sha256[profile], `${arch}/${profile}`);
          if (digest !== manifest.sha256[profile]) changed.push(profile);
        }
        if (changed.length || unbuilt.length) {
          if (json) {
            for (const { size } of saved) console.log(JSON.stringify({
              status: changed.length ? "changed" : "unbuilt", arch, engine, phase, size, commit, buildCommit,
              track: swarOnly ? "swar-only" : directSwar ? "direct-swar" : "native", changed, unbuilt,
            }));
            return;
          }
          const phaseLabel = phase === undefined ? "" : `, phase ${phase}`;
          const track = swarOnly ? "SWAR only" : directSwar ? "native and SWAR" : "native";
          const issues = [
            ...(changed.length ? [`${changed.join(", ")} changed`] : []),
            ...(unbuilt.length ? [`${unbuilt.join(", ")} unbuilt`] : []),
          ];
          console.log(`${arch}/${engine} ${track}${phaseLabel} needs matching timing (${issues.join(" and ")}).`);
          return;
        }
      } else {
        assert.deepEqual({ ...current, commit }, manifest);
      }
    } else {
      assert.deepEqual(current, manifest);
    }
  }
  const sizes = saved.map(record => String(record.size));
  const printed = execFileSync(process.execPath, ["corpora/cohort/report.mjs", arch, payload, receipts, engine, ...sizes], {
    env: {
      ...env, AS_SIMD_COHORT_DIR: modules, AS_SIMD_COHORT_SWAR: swar ? "1" : "0",
      ...(swarOnly ? { AS_SIMD_COHORT_SWAR_ONLY: "1" } : {}),
      ...(portable ? { AS_SIMD_COHORT_PORTABLE: "1" } : {}),
      ...(directSwar ? { AS_SIMD_COHORT_DIRECT_SWAR: "1" } : {}),
      ...(phase === undefined ? {} : { AS_SIMD_BUFFER_PHASE: String(phase) }),
      ...(roundBytes === undefined ? {} : { AS_SIMD_COHORT_ROUND_BYTES: String(roundBytes) }),
      ...(swarRoundBytes === undefined ? {} : { AS_SIMD_COHORT_SWAR_ROUND_BYTES: String(swarRoundBytes) }),
    },
    encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  });
  assert.deepEqual(records(printed), saved.map(record => ({ ...record, commit: buildCommit })),
    `${receipts}/${engine} archived summary`);
  for (const { size, summary, kernels } of saved) {
    if (json) {
      console.log(JSON.stringify({ status: "verified", arch, engine, phase, size, commit, buildCommit,
        track: swarOnly ? "swar-only" : directSwar ? "direct-swar" : "native", summary, kernels }));
      continue;
    }
    const layout = phase === undefined ? "" : `, phase ${phase}`;
    const swarRate = swar ? `, ${summary.swarVsPolyfill.toFixed(2)}× direct SIMD polyfill` : "";
    const swarNative = directSwar ? `, ${summary.swarVsPlain.toFixed(2)}× plain SIMD with optimized SWAR` : "";
    const profile = directSwar ? `/${portable ? "portable" : "tuned"}` : "";
    const verified = buildCommit === commit ? commit.slice(0, 8) : `${commit.slice(0, 8)} → ${buildCommit.slice(0, 8)}`;
    if (swarOnly) {
      console.log(`${verified} ${arch}/${engine}${layout}, ${size / 1024} KiB: ` +
        `${summary.swar.toFixed(0)} MiB/s with optimized SWAR${swarRate}`);
      continue;
    }
    console.log(`${verified} ${arch}/${engine}${profile}${layout}, ${size / 1024} KiB: ` +
      `${summary.vsPlain.toFixed(2)}× plain SIMD, ${summary.vsHand.toFixed(2)}× handwritten SIMD${swarRate}${swarNative}`);
  }
}

let installedCompiler;
function verify([key, runs]) {
  if (against) {
    for (const run of runs) replay(run, resolve(against, run.arch));
    return;
  }
  if (prebuilt) {
    for (const run of runs) replay(run, resolve(prebuilt, key));
    return;
  }
  const { commit, arch } = runs[0];
  const compilers = new Set(runs.flatMap(run => run.manifest?.asc ? [run.manifest.asc] : []));
  assert.ok(compilers.size <= 1, `conflicting compiler versions for ${key}`);
  const compiler = [...compilers][0] ?? "Version 0.28.20";
  installedCompiler ??= execFileSync(join(dependencies, ".bin", "asc"), ["--version"], { encoding: "utf8" }).trim();
  assert.equal(installedCompiler, compiler, `use AssemblyScript ${compiler.replace(/^Version /, "")} to rebuild ${commit.slice(0, 8)}/${arch}`);
  const temporary = mkdtempSync(join(tmpdir(), "as-simd-cohort-"));
  const source = join(temporary, "source");
  const modules = join(temporary, "modules");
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
    const swar = runs.some(run => run.swar || run.manifest?.sha256.polyfill !== undefined);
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

function verifyCaptures(cases) {
  const captures = [...groupCaptures(cases)].filter(([, runs]) =>
    revision === undefined || runs[0].commit.startsWith(revision));
  assert.ok(captures.length, `No saved cohort captures for ${revision}`);
  for (const capture of captures) verify(capture);
}

if (captureDirectory) {
  const summary = records(readFileSync(join(captureDirectory, "summary.jsonl"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(captureDirectory, "manifest.json"), "utf8"));
  const groups = new Map();
  for (const record of summary) {
    const { arch, engine, bufferPhase: phase, directSwar, size } = record;
    assert.equal(arch, manifest.arch);
    assert.equal(record.commit, manifest.commit);
    assert.ok(engines.includes(engine));
    assert.ok(Number.isInteger(phase) && phase >= 0 && phase < 64);
    const directory = directSwar ? "swar" : `phase-${phase}`;
    const key = join(directory, engine);
    if (!groups.has(key)) groups.set(key, { arch, engine, phase, directory, expected: [] });
    const { expected } = groups.get(key);
    assert.ok(!expected.some(prior => prior.size === size), `duplicate sample for ${key}/${size}`);
    expected.push(record);
  }
  const temporary = mkdtempSync(join(tmpdir(), "as-simd-deployment-replay-"));
  try {
    execFileSync("tar", ["-xzf", join(captureDirectory, "samples.tar.gz"), "-C", temporary]);
    verifyCaptures([...groups.values()].map(({ directory, ...capture }) => ({
      ...capture, manifest, receipts: join(temporary, directory),
    })));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
} else if (args.includes("--direct")) {
  const directory = join(archive, "direct-swar-cd5c773b", "arm64");
  const saved = records(readFileSync(join(directory, "summary.jsonl"), "utf8"));
  assert.equal(saved.length, 12);
  const temporary = mkdtempSync(join(tmpdir(), "as-simd-direct-swar-"));
  try {
    execFileSync("tar", ["-xzf", join(directory, "samples.tar.gz"), "-C", temporary]);
    const direct = ["portable", "tuned"].flatMap(profile => {
      const manifestName = profile === "portable" ? "default-manifest.json" : "tuned-manifest.json";
      const manifest = JSON.parse(readFileSync(join(directory, manifestName), "utf8"));
      return engines.map(engine => {
        const expected = saved.filter(record => (record.deployment ?? "tuned") === profile && record.engine === engine);
        assert.deepEqual(expected.map(record => record.size), [65536, 1048576]);
        assert.ok(expected.every(record => record.directSwar && record.commit === manifest.commit));
        return { arch: "arm64", phase: 0, engine, expected, manifest, receipts: join(temporary, profile) };
      });
    });
    verifyCaptures(direct);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
} else {
  verifyCaptures(cases);
}
