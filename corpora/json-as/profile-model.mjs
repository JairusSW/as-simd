import { readFileSync } from "node:fs";

const [moduleFile, payload, phase] = process.argv.slice(2);
if (!["parse", "serialize"].includes(phase)) {
  throw Error(
    "Pass a model module, a JSON payload and either parse or serialize.",
  );
}
const encoded = Buffer.from(readFileSync(payload, "utf8"), "utf16le");
const {
  instance: { exports: api },
} = await WebAssembly.instantiate(readFileSync(moduleFile), {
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
for (let i = 0; i < 4000; i++) {
  const slot = i % retained.length;
  if (retained[slot]) api.__unpin(retained[slot]);
  retained[slot] = api.__pin(
    phase === "parse" ? api.parse(input) : api.serialize(model),
  );
}
