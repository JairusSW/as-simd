import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

export function reportDocumentPairs({
  arch, inputDir, results, modes, baselineProfile, kernel, modulePath, jsName,
  bufferPhase,
  jsEngines = ["v8", "jsc"],
  fixture = name => ({ file: name + ".utf16le", kernel, work: bytes => bytes.length }),
}) {
  const hash = bytes => createHash("sha256").update(bytes).digest("hex");
  const median = samples => {
    assert.equal(samples.length, 9);
    assert.ok(samples.every(value => Number.isFinite(value) && value > 0));
    return samples.toSorted((a, b) => a - b)[4];
  };
  function read(file) {
    const path = join(results, file + ".jsonl");
    const payload = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(path + ".gz"));
    return payload.toString().trim().split("\n").map(JSON.parse);
  }
  const cases = readdirSync(results).flatMap(name => {
    const match = /^wago-([a-z_]+)-forward\.jsonl(?:\.gz)?$/.exec(name);
    return match ? [match[1]] : [];
  });
  assert.ok(cases.length);
  for (const input of cases) {
    const config = fixture(input);
    const bytes = readFileSync(join(inputDir, config.file));
    const inputSha256 = hash(bytes);
    const size = bytes.length;
    const work = config.work(bytes);
    const calls = Math.max(1, Math.floor(16777216 / work));
    const rate = (unit, x, y) => work * calls * unit / (1048576 * Math.sqrt(x * y));
    function emit(engine, profile, baseline, value) {
      console.log(JSON.stringify({ arch, input, size, engine, profile, baseline, rate: value }));
    }
    const [forward, reverse] = ["forward", "reverse"].map(order => read("wago-" + input + "-" + order));
    const moduleHash = (profile, engine) => hash(readFileSync(modulePath(engine, profile)));
    for (const rows of [forward, reverse]) {
      assert.equal(rows.length, modes.length);
      assert.deepEqual(rows.map(row => row.name).sort(), modes.toSorted());
    }
    const wago = Object.fromEntries(modes.map(profile => {
      const samples = [forward, reverse].map((rows, i) => {
        const row = rows.find(row => row.name === profile);
        assert.equal(row.order, i ? "reverse" : "forward");
        assert.equal(row.arch, arch === "x64" ? "amd64" : "arm64");
        assert.equal(row.wagoRevision, "227dfd64ddb3760ae8547eb69a27da38c6cd8676");
        assert.equal(row.kernel, config.kernel);
        assert.equal(row.size, size);
        assert.equal(row.calls, calls);
        assert.equal(row.inputSha256, inputSha256);
        if (bufferPhase !== undefined) assert.equal(row.bufferPhase, bufferPhase);
        assert.equal(row.sha256, moduleHash(profile, "wago"));
        assert.equal(row.medianNS, median(row.samplesNS));
        return row.medianNS;
      });
      return [profile, rate(1e9, ...samples)];
    }));
    for (const [profile, value] of Object.entries(wago)) emit("wago", profile, wago[baselineProfile], value);
    for (const engine of jsEngines) {
      for (const profile of modes.filter(mode => mode !== baselineProfile)) {
        const names = [moduleHash(baselineProfile, engine), moduleHash(profile, engine)];
        const pair = ["forward", "reverse"].map((order, i) => {
          const rows = read(jsName(engine, profile, input, order));
          assert.equal(rows.length, 1);
          const [row] = rows;
          assert.equal(row.arch, arch);
          assert.equal(row.engine, engine === "v8" ? "V8" : "JavaScriptCore");
          assert.deepEqual(row.moduleSha256, i ? names.toReversed() : names);
          assert.equal(row.inputSha256, inputSha256);
          if (bufferPhase !== undefined) assert.equal(row.bufferPhase, bufferPhase);
          assert.equal(row.size, size);
          assert.equal(row.calls, calls);
          return row.samples;
        });
        const [baseline, value] = [0, 1].map(i =>
          rate(1000, median(pair[0].map(row => row[i])), median(pair[1].map(row => row[1 - i]))));
        emit(engine, profile, baseline, value);
      }
    }
  }
}
