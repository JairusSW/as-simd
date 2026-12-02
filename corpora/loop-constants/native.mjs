import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import b from "assemblyscript/binaryen";

const flags = [
  "--no-liftoff",
  "--no-wasm-lazy-compilation",
  "--print-wasm-code",
];
const modules = [];
for (const path of process.argv.slice(2)) {
  const bytes = readFileSync(path);
  const m = b.readBinary(bytes);
  const name = b.getExportInfo(m.getExport("csvSpecials")).value;
  let index = 0;
  while (b.getFunctionInfo(m.getFunctionByIndex(index)).name !== name) index++;
  m.dispose();
  const child = spawnSync(
    process.execPath,
    [
      ...flags,
      "--print-wasm-code-function-index=" + index,
      "-e",
      'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))',
      path,
    ],
    { encoding: "utf8" },
  );
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error(child.stderr);
  const instructions = [];
  let loop;
  const section = child.stdout
    .split("--- WebAssembly code ---")
    .find((s) => s.split("\n").includes("index: " + index));
  if (!section) throw Error("Missing machine code for " + name);
  for (const [, offset, asm] of section.matchAll(
    /^0x\w+\s+([a-f\d]+)\s+[a-f\d]+\s+(.*)$/gm,
  )) {
    const end = parseInt(offset, 16);
    instructions.push({ end, asm });
    const match = asm.match(/^jnc .*<\+0x([a-f\d]+)>/);
    if (!match) continue;
    const start = parseInt(match[1], 16);
    if (start >= end) continue;
    const body = instructions.filter((i) => i.end >= start);
    loop = {
      start,
      end,
      instructions: body.length,
      gpToVectorMoves: body.filter((i) => /^vmovq xmm\d+,r\w+$/.test(i.asm))
        .length,
      byteShuffles: body.filter((i) => i.asm.startsWith("vpshufb ")).length,
    };
    break;
  }
  if (!loop) throw Error("Missing unsigned loop backedge in " + path);
  modules.push({
    path,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    function: "csvSpecials",
    index,
    loop,
  });
}
console.log(
  JSON.stringify(
    {
      cpu: cpus()[0].model,
      node: process.version,
      v8: process.versions.v8,
      flags,
      modules,
    },
    null,
    2,
  ),
);
