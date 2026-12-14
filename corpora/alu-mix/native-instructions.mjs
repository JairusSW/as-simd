import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import b from "assemblyscript/binaryen";

const flags = [
  "--no-liftoff",
  "--no-wasm-lazy-compilation",
  "--print-wasm-code",
];
const args = process.argv.slice(2);
const registerTransfers = args.includes("--register-transfers");
if (registerTransfers && process.arch !== "arm64")
  throw Error("Register-transfer counting supports ARM64 V8 disassembly");
const pathArgs = args.filter(arg => arg !== "--register-transfers");
const gpRegister = /^(?:[wx]\d+|[wx]zr)$/;
const floatRegister = /^[bhsdq]\d+$/;
const modules = [];
for (const path of pathArgs) {
  const bytes = readFileSync(path);
  const m = b.readBinary(bytes);
  const names = new Map();
  for (let i = 0; i < m.getNumExports(); i++) {
    const item = b.getExportInfo(m.getExportByIndex(i));
    if (item.kind === b.ExternalFunction) names.set(item.value, item.name);
  }
  const child = spawnSync(
    process.execPath,
    [
      ...flags,
      "-e",
      'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))',
      path,
    ],
    { encoding: "utf8", maxBuffer: 32 << 20 },
  );
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error(child.stderr);
  const functions = [];
  for (const section of child.stdout
    .split("--- WebAssembly code ---")
    .slice(1)) {
    const index = Number(section.match(/^index: (\d+)$/m)?.[1]);
    const name = names.get(b.getFunctionInfo(m.getFunctionByIndex(index)).name);
    if (!name) continue;
    const counts = {};
    // Count static instruction sites in the entire function, including cleanup.
    for (const match of section.matchAll(
      /^0x\w+\s+[a-f\d]+\s+[a-f\d]+\s+(?:REX\.W )?(\w+)/gm,
    ))
      counts[match[1]] = (counts[match[1]] ?? 0) + 1;
    if (!Object.keys(counts).length)
      throw Error("Missing instruction listing for " + name);
    const transfers = { gpToFloat: 0, floatToGp: 0 };
    if (registerTransfers) {
      for (const [, dst, src] of section.matchAll(
        /^0x\w+\s+[a-f\d]+\s+[a-f\d]+\s+fmov\s+(\w+),\s*(\w+)\s*$/gm,
      )) {
        if (floatRegister.test(dst) && gpRegister.test(src)) transfers.gpToFloat++;
        if (gpRegister.test(dst) && floatRegister.test(src)) transfers.floatToGp++;
      }
    }
    functions.push({
      name,
      index,
      compiler: section.match(/^compiler: (\w+)$/m)[1],
      counts,
      ...(registerTransfers ? { transfers } : {}),
    });
  }
  if (functions.length !== names.size)
    throw Error("Incomplete listing for " + path);
  functions.sort((a, b) => a.index - b.index);
  modules.push({
    path,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    functions,
  });
  m.dispose();
}
console.log(
  JSON.stringify(
    {
      cpu: cpus()[0].model,
      arch: process.arch,
      node: process.version,
      v8: process.versions.v8,
      flags,
      modules,
    },
    null,
    2,
  ),
);
