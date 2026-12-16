import { createHash } from "node:crypto";
import { hostSnapshot } from "../host-snapshot.mjs";
import path from "node:path";
import { execFile } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
const [baseline, candidate, payload, ...options] = process.argv.slice(2);
const bytes = readFileSync(payload);
const text = bytes.toString("utf8");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const moduleSha256 = [];
const encoded = Buffer.from(text, "utf16le");
// Invoke the pinned oracle on the same JSON, using stdin so large model
// projections do not require a second copy on disk.
const checkModel = `
import json, runpy, sys
oracle = runpy.run_path(sys.argv[1])
with open(sys.argv[2], encoding="utf-8") as source_file:
    source = json.load(source_file)
with open(sys.argv[3], encoding="utf-8") as schema_file:
    schema = json.load(schema_file)
classes = {item["name"]: item["fields"] for item in schema["classes"]}
output = json.loads(sys.stdin.buffer.read())
oracle["compare"](oracle["expected"](source, schema["root"], classes), output)
`;
const variants = [];
let reference;
for (const file of [baseline, candidate]) {
  const wasm = readFileSync(file);
  moduleSha256.push(hash(wasm));
  const {
    instance: { exports: e },
  } = await WebAssembly.instantiate(wasm, {
    env: {
      abort() {
        throw Error("AssemblyScript abort in " + file);
      },
    },
  });
  const input = e.__pin(e.__new(encoded.length, 2));
  new Uint8Array(e.memory.buffer, input, encoded.length).set(encoded);
  const model = e.__pin(e.parse(input));
  if (options.includes("--validate")) assert.equal(e.validate(input), 1, file);
  const output = e.serialize(model);
  const len = new DataView(e.memory.buffer).getUint32(output - 4, true);
  const actual = Buffer.from(e.memory.buffer, output, len).toString("utf16le");
  if (reference === undefined) {
    const schema =
      options.find((arg) => arg.startsWith("--schema="))?.slice(9) ??
      baseline.replace(/-native\.wasm$/, ".schema.json");
    // Pump the projection through the asynchronous pipe so the parent keeps
    // writing while Python drains stdin, including for the largest models.
    await new Promise((resolve, reject) => {
      const oracle = execFile("python3", ["-c", checkModel, path.join(path.dirname(schema), "check-model.py"), payload, schema],
        error => error ? reject(error) : resolve());
      oracle.stdin.on("error", reject);
      oracle.stdin.end(actual);
    });
    reference = actual;
  } else assert.equal(actual, reference);
  const retained = new Uint32Array(8);
  let slot = 0;
  function retain(ptr) {
    if (retained[slot]) e.__unpin(retained[slot]);
    retained[slot] = e.__pin(ptr);
    slot = (slot + 1) & 7;
  }
  variants.push({
    parse() {
      retain(e.parse(input));
    },
    serialize() {
      retain(e.serialize(model));
    },
    roundtrip() {
      const value = e.__pin(e.parse(input));
      retain(e.serialize(value));
      e.__unpin(value);
    },
    validate() {
      if (e.validate(input) !== 1) throw Error("Rejected an input during validation");
    },
  });
}
if (options.includes("--verify")) {
  console.log(
    "Both typed model round trips agree with the input and serialize identically.",
  );
} else {
  const host = hostSnapshot();
  const calls = Math.max(2, Math.min(32, Math.ceil(4194304 / encoded.length)));
  const phases = options.includes("--roundtrip") ? ["roundtrip"] :
    options.includes("--parse-only") ? ["parse"] :
    options.includes("--serialize-only") ? ["serialize"] : ["parse", "serialize"];
  if (options.includes("--validate")) phases.push("validate");
  for (const phase of phases) {
    const samples = [];
    for (let r = -2; r < 9; r++) {
      const times = [];
      for (const i of r % 2 ? [1, 0] : [0, 1]) {
        const start = performance.now();
        for (let k = 0; k < calls; k++) variants[i][phase]();
        times[i] = performance.now() - start;
      }
      if (r >= 0) samples.push(times);
    }
    console.log(
      JSON.stringify({
        payload,
        phase,
        arch: process.arch,
        ...host,
        inputSha256: hash(bytes),
        moduleSha256,
        calls,
        median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4],
        samples,
      }),
    );
  }
}
