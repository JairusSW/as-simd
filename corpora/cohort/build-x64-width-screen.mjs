import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve(
  process.env.AS_SIMD_WIDTH_SCREEN_DIR ?? "build/x64-width-screen",
);
mkdirSync(out, { recursive: true });
const asc = resolve("node_modules/.bin/asc");
const clean = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")),
);
const profiles = ["plain", "hand", "wago", "width2", "width8", "width16"];
const hashes = {};
for (const profile of profiles) {
  const source =
    profile === "hand"
      ? "corpora/handwritten/index.ts"
      : "corpora/applications/index.ts";
  const wasm = `${out}/${profile}.wasm`;
  const automatic = profile !== "plain" && profile !== "hand";
  const width = /^width(\d+)$/.exec(profile)?.[1];
  execFileSync(
    asc,
    [
      source,
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      "--exportRuntime",
      ...(automatic ? ["--transform", "./transform"] : []),
      "-o",
      wasm,
    ],
    {
      stdio: "inherit",
      env: {
        ...clean,
        ...(automatic ? { AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "wago" } : {}),
        ...(width ? { AS_SIMD_MULTI_STREAM_FACTOR: width } : {}),
      },
    },
  );
  hashes[profile] = createHash("sha256")
    .update(readFileSync(wasm))
    .digest("hex");
}
assert.equal(
  new Set(Object.values(hashes)).size,
  profiles.length,
  "a width did not change the module",
);
execFileSync(
  process.execPath,
  ["corpora/check.mjs", ...profiles.map((profile) => `${out}/${profile}.wasm`)],
  { stdio: "inherit" },
);
const manifest = {
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  assemblyscript: execFileSync(asc, ["--version"], { encoding: "utf8" }).trim(),
  hashes,
};
writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");
