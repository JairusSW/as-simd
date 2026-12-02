import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { basename, join } from "node:path";
import binaryen from "assemblyscript/binaryen";

const [out, ...files] = process.argv.slice(2);
if (process.arch !== "x64" || files.length !== 3)
  throw Error(
    "Run on x64 with an output directory and the three packed Wasm modules.",
  );
mkdirSync(out, { recursive: true });
const modules = [];
for (const file of files) {
  const bytes = readFileSync(file);
  const module = binaryen.readBinary(bytes);
  const exports = {};
  for (const name of ["fourFieldDoubles", "fieldDouble", "countByteBits"]) {
    const target = binaryen.getExportInfo(module.getExport(name)).value;
    for (let i = 0; i < module.getNumFunctions(); i++) {
      if (
        binaryen.getFunctionInfo(module.getFunctionByIndex(i)).name === target
      )
        exports[name] = i;
    }
    if (exports[name] === undefined) throw Error("Missing export " + name);
  }
  module.dispose();
  const listing = basename(file) + ".asm";
  writeFileSync(
    join(out, listing),
    execFileSync(process.execPath, [
      "--no-liftoff",
      "--no-wasm-lazy-compilation",
      "--print-wasm-code",
      "-e",
      'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))',
      file,
    ]),
  );
  modules.push({
    module: basename(file),
    exports,
    listing,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}
writeFileSync(
  join(out, "manifest.json"),
  JSON.stringify(
    {
      cpu: cpus()[0].model,
      node: process.version,
      v8: process.versions.v8,
      modules,
    },
    null,
    2,
  ),
);
