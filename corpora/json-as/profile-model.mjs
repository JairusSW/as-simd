import { Session } from "node:inspector/promises";
import { createHash } from "node:crypto";
import { hostSnapshot } from "../host-snapshot.mjs";
import { readFileSync } from "node:fs";

const [moduleFile, payload, phase, watFile, count] = process.argv.slice(2);
if (!["parse", "serialize"].includes(phase)) {
  throw Error(
    "Pass a model module, a JSON payload and either parse or serialize.",
  );
}
const iterations = Number(count ?? 4000);
if (!Number.isSafeInteger(iterations) || iterations < 1)
  throw Error("Invalid iteration count");
const inputBytes = readFileSync(payload);
const wasm = readFileSync(moduleFile);
const encoded = Buffer.from(inputBytes.toString("utf8"), "utf16le");
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(wasm, {
  env: {
    abort() {
      throw Error("AssemblyScript abort");
    },
  },
});
const input = api.__pin(api.__new(encoded.length, 2));
new Uint8Array(api.memory.buffer, input, encoded.length).set(encoded);
const model = api.__pin(api.parse(input));
const retained = new Uint32Array(8);
function run(i) {
  const slot = i % retained.length;
  if (retained[slot]) api.__unpin(retained[slot]);
  retained[slot] = api.__pin(
    phase === "parse" ? api.parse(input) : api.serialize(model),
  );
}

if (watFile) {
  const wat = readFileSync(watFile, "utf8");
  const names = [
    ...wat.matchAll(/^ \(import .*?\(func \$([^ ()\n]+)/gm),
    ...wat.matchAll(/^ \(func \$([^ ()\n]+)/gm),
  ].map((match) => match[1]);
  for (let i = 0; i < 32; i++) run(i);
  const host = hostSnapshot();
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", { interval: 500 });
  await session.post("Profiler.start");
  for (let i = 0; i < iterations; i++) run(i);
  const { profile } = await session.post("Profiler.stop");
  session.disconnect();
  const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame]));
  const counts = new Map();
  for (const sample of profile.samples) {
    const frame = nodes.get(sample);
    if (!frame.url.startsWith("wasm:") || frame.functionName.startsWith("js-to-wasm:")) continue;
    const match = /(?:wasm-function\[|^\$func)(\d+)/.exec(frame.functionName);
    if (!match || !names[Number(match[1])])
      throw Error("Unknown Wasm frame " + JSON.stringify(frame));
    const index = Number(match[1]);
    counts.set(index, 1 + (counts.get(index) ?? 0));
  }
  if (!counts.size) throw Error("No Wasm samples");
  const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  console.log(
    JSON.stringify({
      ...host,
      moduleSha256: hash(wasm),
      inputSha256: hash(inputBytes),
      watSha256: hash(wat),
      phase,
      iterations,
      retainedOutputs: retained.length,
      warmup: 32,
      intervalMicroseconds: 500,
      samples: profile.samples.length,
      wasmFunctions: [...counts]
        .sort((a, b) => b[1] - a[1])
        .map(([index, samples]) => ({ index, name: names[index], samples })),
    }),
  );
} else {
  for (let i = 0; i < iterations; i++) run(i);
}
