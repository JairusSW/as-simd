import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";

const root = "build/corpora";
const out = root + "/vector-equality/individual";
mkdirSync(out, { recursive: true });
const source = new WebAssembly.Module(
  readFileSync(root + "/index-native.wasm"),
);
const names = WebAssembly.Module.exports(source)
  .filter((x) => x.kind === "function")
  .map((x) => x.name);
assert.equal(names.length, 24);
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !k.startsWith("AS_SIMD_") && k !== "WAGO_PLUGINS",
  ),
);
for (const name of names) {
  const entry = out + "/" + name + ".ts";
  writeFileSync(
    entry,
    "export { " + name + ' } from "../../../../corpora/applications/index";\n',
  );
  for (const target of ["portable", "x64"]) {
    const profile = target === "x64" ? { ...env, AS_SIMD_TARGET: target } : env;
    const control = readFileSync(
      root + "/individual/" + name + "/current-" + target + ".wasm",
    );
    for (const [tag, flags] of [
      ["default", {}],
      ["both", { AS_SIMD_LATE_LOOPS: "1", AS_SIMD_WHOLE_EQUALITY: "1" }],
    ]) {
      const file = out + "/" + name + "-" + target + "-" + tag + ".wasm";
      execFileSync(
        "node_modules/.bin/asc",
        [
          entry,
          "--config",
          "none",
          "--enable",
          "simd",
          "-O3",
          "--transform",
          "./transform",
          "-o",
          file,
        ],
        { env: { ...profile, ...flags } },
      );
      assert.deepEqual(
        readFileSync(file),
        control,
        name + " " + target + " " + tag,
      );
    }
  }
}
console.log(
  "All 24 separately compiled programs reproduced their qualified portable and x64 binaries for both settings.",
);
