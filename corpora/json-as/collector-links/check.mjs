import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

for (const name of process.argv.slice(2)) {
  const bytes = Buffer.from(
    readFileSync(
      "../json-as/assembly/__benches__/payloads/" + name + ".min.json",
      "utf8",
    ),
    "utf16le",
  );
  let expected;
  for (const variant of ["sample-x64", "links-store", "links-both"]) {
    const path = "build/corpora/models/" + name + "-" + variant + ".wasm";
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(path), {
      env: {
        abort() {
          throw Error("Collector abort in " + path);
        },
      },
    });
    const input = api.__pin(api.__new(bytes.length, 2));
    new Uint8Array(api.memory.buffer, input, bytes.length).set(bytes);
    const retained = new Uint32Array(7);
    for (let i = 0; i < 28; i++) {
      const slot = (i * 3) % retained.length;
      if (retained[slot]) api.__unpin(retained[slot]);
      retained[slot] = api.__pin(api.parse(input));
      if (i % 4 === 0) api.__collect();
      const probe = retained[(slot + 1) % retained.length] || retained[slot];
      const ptr = api.serialize(probe);
      const length = new DataView(api.memory.buffer).getUint32(ptr - 4, true);
      const digest = createHash("sha256")
        .update(new Uint8Array(api.memory.buffer, ptr, length))
        .digest("hex");
      expected ??= digest;
      assert.equal(
        digest,
        expected,
        name + " " + variant + " after collection",
      );
    }
    for (const ptr of retained) api.__unpin(ptr);
    api.__unpin(input);
    api.__collect();
  }
}
