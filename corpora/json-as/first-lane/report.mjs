import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const [receipts, revision, selection] = process.argv.slice(2);
assert.ok(receipts && revision);
const root = process.env.AS_SIMD_CLASSIC_DIR ?? "build/json-classic";
const digest = path => createHash("sha256").update(readFileSync(path)).digest("hex");
const orders = ["forward", "reverse"];
const eventMode = process.env.AS_SIMD_JSON_STRING_EVENTS_CORPUS;
const ownedMode = eventMode === "escape-owned";
const escapeMode = eventMode === "escape" || ownedMode;
const escapeResume = eventMode === "escape-resume";
const closes = eventMode === "closes";
const exact = eventMode === "exact";
const resume = eventMode === "resume";
const tiles = eventMode === "tiles";
const numberPrefix = eventMode === "number-prefix";
const ownedEvents = eventMode === "owned-events";
const clampedEvents = eventMode === "clamped-events";
const parseEvents = ownedEvents || clampedEvents;
const arch = process.env.AS_SIMD_FIRST_LANE_ARCH ?? "arm64";
assert.ok(selection === undefined || (exact && selection === "--matched-only"), selection);
const fullClassic = eventMode === "long" || exact || closes || tiles || escapeResume || numberPrefix || parseEvents;
const alternateCodegen = fullClassic || eventMode === "1" || resume || escapeMode;
const control = ownedMode ? "1" : "control";
const profiles = ownedEvents ? ["owned-mask", "owned-nibbles"] :
  ownedMode ? ["owned"] : escapeMode || clampedEvents ? ["1"] : eventMode === "long" ? ["long", "long-gp"] :
  exact ? ["exact"] : resume ? ["resume"] : tiles ? ["tiles", "tiles-gp"] :
  closes ? ["run", "word"] : escapeResume ? ["both"] : numberPrefix ? ["word", "peel"] :
  eventMode === "1" ? ["pair", "tail", "both"] : ["branch", "packed"];
const pairs = resume ? [[control, "resume"]] : selection === "--matched-only" ? [[control, "exact"]] :
  ownedMode ? [[control, "owned"], ["native", "owned"]] : escapeResume ? [[control, "both"], ["native", "both"]] :
  [["native", control], ...profiles.flatMap(profile =>
  eventMode === "1" || parseEvents ? [["control", profile], ["native", profile]] : [["control", profile]])];
const fixtures = fullClassic ? JSON.parse(readFileSync(join(root, "upstream/bench/simdjson/workloads.json"), "utf8"))
  .corpora.flatMap(({ name, layouts }) => layouts.map(layout => `${name}.${layout}`)) :
  escapeMode || resume ? ["github_events.min", "gsoc-2018.min", "poet.min", "twitter.min"] :
  eventMode === "1" ? ["github_events.min", "poet.min", "twitter.min", "twitter.pretty"] :
  ["citm_catalog.min", "github_events.min", "poet.min", "twitter.min", "twitter.pretty"];
const modules = parseEvents ? `${eventMode}-${arch}` : escapeMode ? "string-escapes" : eventMode === "long" ? "string-events-long" :
  exact ? "string-events-exact" : resume ? "string-events-resume" : tiles ? "string-events-tiles" :
  closes ? "close-runs" : escapeResume ? "string-escape-resume" : numberPrefix ? "number-prefix" :
  eventMode === "1" ? "string-events" : "first-lane";
const moduleDir = process.env.AS_SIMD_FIRST_LANE_OUT ?? join(root, modules);
const phases = parseEvents ? ["parse"] : escapeResume ? ["serialize"] : ["parse", "serialize", "validate"];
const records = name => readFileSync(join(receipts, name + ".jsonl"), "utf8").trim().split("\n").map(JSON.parse);
function median(values) {
  assert.equal(values.length, 9);
  assert.ok(values.every(value => Number.isFinite(value) && value > 0));
  return values.toSorted((a, b) => a - b)[4];
}
function rate(a, b) {
  return Math.sqrt(a * b);
}
for (const fixture of fixtures) {
  const model = fixture.split(".")[0];
  const payload = join(root, "upstream/assembly/__benches__/payloads", fixture + ".json");
  const inputSha256 = digest(payload);
  const size = readFileSync(payload).length;
  const wasm = name => digest(join(moduleDir, `${model}-${name}.wasm`));
  for (const engine of ["v8", "jsc"]) {
    for (const [before, after] of pairs) {
      const names = [before === "native" ? before : `${engine}-${before}`, `${engine}-${after}`];
      const hashes = names.map(wasm);
      const runs = orders.map(order => records(`${fixture}-${engine}-${before}-${after}-${order}`));
      for (const rows of runs) assert.deepEqual(rows.map(row => row.phase), phases);
      for (const [phaseIndex, phase] of phases.entries()) {
        const pairedRatios = [];
        const speeds = runs.map((rows, order) => {
          const row = rows[phaseIndex];
          assert.equal(row.arch, arch);
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.equal(row.inputSha256, inputSha256);
          assert.deepEqual(row.moduleSha256, order ? hashes.toReversed() : hashes);
          assert.equal(row.median, median(row.samples.map(([a, b]) => a / b)));
          pairedRatios.push(order ? 1 / row.median : row.median);
          return [order, 1 - order].map(i => size * row.calls * 1000 / (1048576 * median(row.samples.map(pair => pair[i]))));
        });
        const [baselineMiBps, candidateMiBps] = [0, 1].map(i => rate(speeds[0][i], speeds[1][i]));
        console.log(JSON.stringify({ fixture, engine, phase, before, after, baselineMiBps, candidateMiBps,
          pairedRatio: rate(...pairedRatios), pairedRatios,
          ...((escapeResume || parseEvents) && { sameModule: hashes[0] === hashes[1] }) }));
      }
    }
  }
  const files = orders.map(order => `${fixture}-wago-${order}`);
  if (files.some(file => existsSync(join(receipts, file + ".error")))) {
    console.error(`Wago did not complete both orders for ${fixture}. See the archived errors.`);
    if (escapeResume || clampedEvents) process.exitCode = 1;
    continue;
  }
  const runs = files.map(records);
  const wagoProfiles = [...(resume ? [] : ["native"]), `wago-${control}`, ...profiles.map(profile => `wago-${profile}`)];
  assert.ok(runs.every(rows => rows.length === wagoProfiles.length * phases.length));
  for (const profile of wagoProfiles) {
    for (const phase of phases) {
      const moduleSha256 = wasm(profile);
      const speeds = runs.map((rows, i) => {
        const row = rows.find(item => item.profile === profile && item.phase === phase);
        assert.equal(row.order, orders[i]);
        assert.equal(row.model, model);
        assert.equal(row.engine, "Wago");
        assert.equal(row.arch, arch === "x64" ? "amd64" : arch);
        assert.equal(row.revision, revision);
        if (alternateCodegen) assert.deepEqual(row.codegen, {
          railIRDisabled: true, arm64X8PinDisabled: true,
        });
        assert.equal(row.inputSha256, inputSha256);
        assert.equal(row.moduleSha256, moduleSha256);
        assert.equal(row.medianNS, median(row.samplesNS));
        if (escapeResume) assert.equal(row.length, size);
        return size * row.calls * 1e9 / (1048576 * row.medianNS);
      });
      console.log(JSON.stringify({ fixture, engine: "wago", phase, profile, mibps: rate(...speeds),
        ...((escapeResume || parseEvents) && { orderMiBps: speeds, sameModuleAsControl: moduleSha256 === wasm(`wago-${control}`) }) }));
    }
  }
}
