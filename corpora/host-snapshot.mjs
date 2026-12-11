import { cpus, loadavg } from "node:os";
import { spawnSync } from "node:child_process";

function snapshot(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
}
export function hostSnapshot() {
  const processes = snapshot("ps", ["-A", "-o", "pcpu=,comm="])
    ?.split("\n")
    .map((line) => line.trim().match(/^([\d.]+)\s+(.+)$/))
    .filter(Boolean)
    .map(([, cpu, command]) => ({
      cpu: Number(cpu),
      command: command.split("/").pop(),
    }))
    .sort((a, b) => b.cpu - a.cpu)
    .slice(0, 8);
  return {
    started: new Date().toISOString(),
    loadAverage: loadavg(),
    processes,
    power:
      process.platform === "darwin"
        ? snapshot("pmset", ["-g", "batt"])
        : undefined,
    cpu: cpus()[0].model,
    ...(globalThis.Bun
      ? {
          engine: "JavaScriptCore",
          bun: Bun.version,
          bunRevision: Bun.revision,
          jscWasmRelaxedSIMD: process.env.JSC_useWasmRelaxedSIMD,
        }
      : { engine: "V8", node: process.version, v8: process.versions.v8 }),
    runtimeFlags: process.execArgv,
  };
}
