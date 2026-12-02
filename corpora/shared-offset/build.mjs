import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const source = readFileSync("corpora/applications/buffers.ts", "utf8");
const out = "build/corpora";
mkdirSync(out, { recursive: true });
let kernels = 0;
const shared = source.replace(
  /while \(blocks--\) \{([\s\S]*?)\n  \}/g,
  (_, body) => {
    kernels++;
    const work = body
      .replace(/^    (a|b|dst) \+= 16;\n?/gm, "")
      .trimEnd()
      .replace(/v128\.(load|store)\((a|b|dst)\b/g, "v128.$1($2 + offset");
    // Keep a separate block counter: multiplying blocks by 16 can wrap.
    return (
      "let offset: usize = 0;\n  while (blocks--) {" +
      work +
      "\n    offset += 16;\n  }"
    );
  },
);
assert.equal(kernels, 13);
writeFileSync(out + "/shared-offset.ts", shared);
for (const mode of ["native", "offset", "cursors"])
  execFileSync(
    "node_modules/.bin/asc",
    [
      out + "/shared-offset.ts",
      "--config",
      "none",
      "--enable",
      "simd",
      "-O3",
      ...(mode === "native" ? [] : ["--transform", "./transform"]),
      "-o",
      out + "/shared-" + mode + ".wasm",
    ],
    {
      env: {
        ...process.env,
        AS_SIMD_TARGET: "x64",
        AS_SIMD_STREAM_CURSORS: mode === "offset" ? "0" : "1",
      },
    },
  );

for (const enabled of ["0", "1"])
  execFileSync(
    "node_modules/.bin/asc",
    [
      out + "/shared-offset.ts",
      "--config",
      "none",
      "--exportRuntime",
      "-O3",
      "--transform",
      "./transform",
      "-o",
      out + "/shared-swar-" + enabled + ".wasm",
    ],
    { env: { ...process.env, AS_SIMD_WORD_ADDRESSES: enabled } },
  );
execFileSync(
  process.execPath,
  [
    "corpora/check.mjs",
    ...["native", "swar-0", "swar-1"].map(
      (mode) => out + "/shared-" + mode + ".wasm",
    ),
  ],
  { stdio: "inherit" },
);
