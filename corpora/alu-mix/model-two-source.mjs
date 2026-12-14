import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import binaryen from "assemblyscript/binaryen";

assert.equal(process.arch, "arm64", "capture ARM64 native V8 code");
const dir = process.argv[2] ?? "build/alu-mix/two-source/arm64/v8";
const llvm = process.env.LLVM_MCA ?? "llvm-mca";
const v8Flags = ["--no-liftoff", "--no-wasm-lazy-compilation", "--print-wasm-code"];
const modelFlags = ["-march=aarch64", "-mcpu=apple-m4", "-iterations=100",
  "-noalias", "-timeline", "-timeline-max-iterations=4", "-timeline-max-cycles=0", "-json"];

function capture(path, binary) {
  const module = binaryen.readBinary(binary);
  const { value: target } = binaryen.getExportInfo(module.getExport("saltedFinalize"));
  const index = Array.from({ length: module.getNumFunctions() }, (_, i) => i)
    .find(i => binaryen.getFunctionInfo(module.getFunctionByIndex(i)).name === target);
  module.dispose();
  assert.notEqual(index, undefined);
  const output = execFileSync(process.execPath, [...v8Flags, "-e",
    'new WebAssembly.Module(require("fs").readFileSync(process.argv[1]))', path],
  { encoding: "utf8", maxBuffer: 32 << 20 });
  const section = output.split("--- WebAssembly code ---")
    .find(part => part.match(/^index: (\d+)$/m)?.[1] === String(index));
  assert.ok(section?.includes("compiler: TurboFan"));
  return [...section.matchAll(/^0x([a-f\d]+)\s+[a-f\d]+\s+([a-f\d]{8})\s+(.+)$/gm)]
    .map(([, address, encoding, asm]) => ({ address: BigInt("0x" + address), encoding, asm }));
}

function hotLoop(instructions) {
  // Pick the first conditional backedge whose counter decrements by four.
  // Check the store footprint before normalizing an iteration to 64 bytes.
  const end = instructions.findIndex(({ asm }, i) =>
    /^(?:b\.\w+|cbn?z)\s+.*#-0x[\da-f]+ \(addr 0x[\da-f]+\)$/.test(asm) &&
    instructions.slice(Math.max(0, i - 8), i).some(({ asm }) =>
      /^sub (w\d+), \1, #0x4 \(4\)$/.test(asm)));
  assert.ok(end >= 0, "could not identify a four-block native loop");
  const backedge = instructions[end];
  const first = BigInt(backedge.asm.match(/\(addr (0x[\da-f]+)\)$/)[1]);
  const start = instructions.findIndex(({ address }) => address === first);
  assert.ok(start >= 0 && start < end);
  const loop = instructions.slice(start, end + 1);
  const stores = loop.flatMap(({ asm }) => {
    const match = /^str\s+([qx])\d+, \[x\d+(?:,|\])/.exec(asm);
    return match ? [match[1] === "q" ? 16 : 8] : [];
  });
  assert.equal(stores.reduce((total, width) => total + width, 0), 64, "unexpected loop store footprint");

  const body = loop.map(({ asm }) => {
    const destination = asm.match(/\(addr (0x[\da-f]+)\)$/);
    if (!destination) return asm.replace(/ \(-?\d+\)$/, "");
    const address = BigInt(destination[1]);
    assert.ok(address === first || address < first || address > backedge.address,
      "the modeled loop has an internal branch");
    return asm.replace(/#[+-]0x[\da-f]+ \(addr 0x[\da-f]+\)$/, address === first ? ".Lstart" : ".Lexit");
  });
  return {
    assembly: [".Lstart:", ...body.map(line => "  " + line), ".Lexit:", ""].join("\n"),
    encodingSha256: createHash("sha256").update(Buffer.from(loop.map(ins => ins.encoding).join(""), "hex")).digest("hex"),
  };
}

function countMultiplyOverlap(region) {
  const ins = region.Instructions;
  const timeline = region.TimelineView.TimelineInfo;
  assert.equal(timeline.length, 4 * ins.length);
  const cycles = new Map();
  for (const [i, entry] of timeline.entries()) {
    const opcode = ins[i % ins.length].trim();
    const kind = /^(?:mul|madd|msub)\s+[wx]/.test(opcode) ? 1 :
      /^(?:umlal2?|mul)(?:\.\w+)?\s+v/.test(opcode) ? 2 : 0;
    if (kind) {
      assert.ok(entry.CycleIssued >= 0);
      cycles.set(entry.CycleIssued, kind | (cycles.get(entry.CycleIssued) ?? 0));
    }
  }
  return [...cycles.values()].filter(kind => kind === 3).length;
}

const profiles = [];
const selected = process.argv.slice(3);
for (const profile of selected.length ? selected : ["plain", "hand", "gp-loads", "vector-loads"]) {
  const path = join(dir, profile + ".wasm");
  const binary = readFileSync(path);
  const loop = hotLoop(capture(path, binary));
  const output = execFileSync(llvm, modelFlags, { input: loop.assembly, encoding: "utf8" });
  const model = JSON.parse(output);
  assert.equal(model.TargetInfo.CPUName, "apple-m4");
  const [region] = model.CodeRegions;
  const { TotalCycles, Iterations, BlockRThroughput } = region.SummaryView;
  profiles.push({
    profile, sha256: createHash("sha256").update(binary).digest("hex"),
    bytesPerIteration: 64, modeledCyclesPer64B: TotalCycles / Iterations,
    resourceThroughputCyclesPer64B: BlockRThroughput,
    sharedMultiplyIssueCycles: countMultiplyOverlap(region), ...loop,
  });
}

console.log(JSON.stringify({
  cpu: cpus()[0].model, node: process.version, v8: process.versions.v8,
  llvm: execFileSync(llvm, ["--version"], { encoding: "utf8" }).split("\n")[0].trim(),
  v8Flags, modelFlags, profiles,
}, null, 2));
