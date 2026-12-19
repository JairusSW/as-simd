import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/corpora/individual";
const [mode, baseline, candidate, payload] = process.argv.slice(2);
if (mode === "build-current") {
  mkdirSync(out, {recursive:true});
  execFileSync("node_modules/.bin/asc", [
    "corpora/applications/index.ts", "--config", "none", "--enable", "simd", "-O3",
    "-o", "build/corpora/index-native.wasm",
  ]);
}
const source = new WebAssembly.Module(
  readFileSync("build/corpora/index-native.wasm"),
);
const names = WebAssembly.Module.exports(source)
  .filter((e) => e.kind === "function")
  .map((e) => e.name);
assert.equal(names.length, 24);
const profiles = {
  "build-current": ["native","hand","current-portable","current-x64"],
  "build-arm64": ["current-arm64"],
  "build-jsc": ["current-portable-jsc","current-arm64-jsc","current-x64-jsc"],
  "build-v8": ["current-portable-v8","current-arm64-v8","current-x64-v8"],
  "build-wago": ["current-portable-wago","current-arm64-wago","current-x64-wago"],
  "build-swar": ["current-swar"],
  "build-streams": ["streams"],
  "build": ["native","hand","default-before-fold","x64-before-fold","default","x64"],
};
const variants=profiles[mode];
const current=["build-current","build-arm64","build-jsc","build-v8","build-wago","build-swar"].includes(mode);
for (const name of names) {
  const dir = out + "/" + name;
  if (variants) {
    mkdirSync(dir, { recursive: true });
    for (const variant of variants) {
      const entry = dir + "/" + (variant === "hand" ? "hand" : "app") + ".ts";
      const src = variant === "hand" ? "handwritten" : "applications";
      writeFileSync(
        entry,
        "export { " +
          name +
          ' } from "../../../../corpora/' +
          src +
          '/index";\n',
      );
      const transform = !["native", "hand"].includes(variant)
        ? ["--transform", "./transform"]
        : [];
      const engine = /-(v8|jsc|wago)$/.exec(variant)?.[1];
      execFileSync(
        "node_modules/.bin/asc",
        [
          entry,
          "--config",
          "none",
          variant === "current-swar" ? "--disable" : "--enable",
          "simd",
          "-O3",
          ...transform,
          "-o",
          dir + "/" + variant + ".wasm",
        ],
        {
          env: current ? {
            ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
              !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS")),
            ...(["x64","arm64"].includes(variant.split("-")[1]) ? {AS_SIMD_TARGET: variant.split("-")[1]} : {}),
            ...(engine ? {AS_SIMD_ENGINE: engine} : {}),
          } : {
            ...process.env,
            AS_SIMD_TARGET: variant.startsWith("x64") ? "x64" : "",
            AS_SIMD_LOOP_CONSTANTS: "1",
            AS_SIMD_PORTABLE_STREAMS: variant === "streams" ? "1" : "0",
            AS_SIMD_FOLDED_RANGES: variant.endsWith("before-fold") ? "0" : "1",
          },
          stdio: "inherit",
        },
      );
    }
    execFileSync(process.execPath, [
      "corpora/check.mjs",
      ...(variants.includes("native") ? variants : ["native", ...variants]).map((v) => dir + "/" + v + ".wasm"),
    ]);
    if (mode === "build-swar")
      execFileSync(process.execPath, ["corpora/check-simd-free.mjs", dir + "/current-swar.wasm"]);
  } else if (mode === "run") {
    const args = [
      dir + "/" + baseline + ".wasm",
      dir + "/" + candidate + ".wasm",
      payload,
      "65536",
      "134217728",
    ];
    process.stdout.write(
      execFileSync(process.execPath, ["corpora/applications/run.mjs", ...args]),
    );
  } else if (mode === "verify") {
    const rows = readFileSync(payload, "utf8")
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.equal(rows.length, names.length);
    const row = rows.find((r) => r.name === name);
    assert.deepEqual(
      row.moduleSha256,
      [baseline, candidate].map((v) =>
        createHash("sha256")
          .update(readFileSync(dir + "/" + v + ".wasm"))
          .digest("hex"),
      ),
    );
    const ratios = row.samples.map(([a, b]) => a / b).sort((a, b) => a - b);
    assert.equal(ratios.length, 9);
    assert.ok(ratios.every((r) => Number.isFinite(r) && r > 0));
    assert.equal(row.median, ratios[4]);
  } else throw Error("Expected build, run or verify");
}
