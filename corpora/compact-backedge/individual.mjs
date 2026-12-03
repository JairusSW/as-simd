import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const root = "build/corpora",
  out = root + "/compact-individual";
const [mode, base, profile, payload] = process.argv.slice(2);
const names = WebAssembly.Module.exports(
  new WebAssembly.Module(readFileSync(root + "/index-native.wasm")),
)
  .filter((x) => x.kind === "function")
  .map((x) => x.name);
const clean = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !k.startsWith("AS_SIMD_") && k !== "WAGO_PLUGINS",
  ),
);
if (mode === "build") {
  mkdirSync(out, { recursive: true });
  const changed = [];
  for (const name of names) {
    const dir = root + "/individual/" + name,
      path = dir + "/cursor.wasm";
    execFileSync(
      "node_modules/.bin/asc",
      [
        dir + "/app.ts",
        "--config",
        "none",
        "--enable",
        "simd",
        "-O3",
        "--transform",
        "./transform",
        "-o",
        path,
      ],
      { env: { ...clean, AS_SIMD_COMPACT_CURSOR: "1" } },
    );
    if (
      !readFileSync(path).equals(readFileSync(dir + "/current-portable.wasm"))
    ) {
      changed.push(name);
      execFileSync(process.execPath, [
        "corpora/check.mjs",
        dir + "/current-portable.wasm",
        path,
      ]);
    }
  }
  assert.deepEqual(changed.sort(), [
    "bitmapDifference",
    "lumaBlend",
    "morphologyHorizontalMax",
    "pcmMix",
    "pcmResidual",
    "raidParity",
  ]);
  writeFileSync(out + "/names.json", JSON.stringify(changed));
} else if (mode === "build-jsc") {
  for (const name of JSON.parse(readFileSync(out + "/names.json", "utf8"))) {
    const dir = root + "/individual/" + name;
    execFileSync(
      "node_modules/.bin/asc",
      [
        dir + "/app.ts",
        "--config",
        "none",
        "--enable",
        "simd",
        "-O3",
        "--transform",
        "./transform",
        "-o",
        dir + "/jsc-streams.wasm",
      ],
      {
        env: { ...clean, AS_SIMD_ENGINE: "jsc", AS_SIMD_PORTABLE_STREAMS: "1" },
      },
    );
    for (const target of ["", "arm64"]) {
      const file =
        dir + "/jsc-default" + (target ? "-" + target : "") + ".wasm";
      execFileSync(
        "node_modules/.bin/asc",
        [
          dir + "/app.ts",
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
        { env: { ...clean, AS_SIMD_ENGINE: "jsc", AS_SIMD_TARGET: target } },
      );
      assert.deepEqual(
        readFileSync(file),
        readFileSync(dir + "/jsc-streams.wasm"),
      );
    }
    execFileSync(process.execPath, [
      "corpora/check.mjs",
      dir + "/current-portable.wasm",
      dir + "/jsc-streams.wasm",
    ]);
  }
} else {
  const changed = JSON.parse(readFileSync(out + "/names.json", "utf8"));
  const rows =
    mode === "verify"
      ? readFileSync(payload, "utf8").trim().split("\n").map(JSON.parse)
      : [];
  if (mode === "verify") assert.equal(rows.length, changed.length);
  for (const name of changed) {
    const paths = [base, profile].map(
      (tag) => root + "/individual/" + name + "/" + tag + ".wasm",
    );
    if (mode === "run")
      process.stdout.write(
        execFileSync(process.execPath, [
          "corpora/applications/run.mjs",
          ...paths,
          payload,
          "65536",
          "134217728",
        ]),
      );
    else if (mode === "verify") {
      const row = rows.find((r) => r.name === name);
      const host = payload.split("/").pop().split("-")[0];
      const data = readFileSync(
        "../json-as/assembly/__benches__/payloads/twitter.min.json",
      );
      assert.equal(
        row.inputSha256,
        createHash("sha256").update(data).digest("hex"),
      );
      assert.equal(row.arch, host === "hub" ? "x64" : "arm64");
      assert.equal(
        row.engine,
        payload.includes("-bun-") ? "JavaScriptCore" : "V8",
      );
      assert.equal(row.length, 65536);
      assert.equal(row.callsPerRound, 2048);
      assert.deepEqual(
        row.moduleSha256,
        paths.map((p) =>
          createHash("sha256").update(readFileSync(p)).digest("hex"),
        ),
      );
      const ratios = row.samples.map(([a, b]) => a / b).sort((a, b) => a - b);
      assert.ok(
        ratios.length === 9 &&
          ratios.every((x) => Number.isFinite(x) && x > 0) &&
          ratios[4] === row.median,
      );
    } else throw Error("Expected build, run or verify");
  }
}
