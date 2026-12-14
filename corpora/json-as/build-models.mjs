import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = path.resolve(process.env.JSON_AS_DIR ?? "../json-as");
const out = path.resolve(process.env.AS_SIMD_MODEL_OUT ?? "build/corpora/models");
const wasmOut = path.resolve(process.env.AS_SIMD_MODEL_WASM_OUT ?? out);
const classic = process.env.AS_SIMD_CLASSIC === "1";
const compileOnly = process.env.AS_SIMD_MODEL_COMPILE_ONLY === "1";
const { readSchema } = await import(pathToFileURL(path.join(root, "bench/simdjson/generate.mjs")));
mkdirSync(out, { recursive: true });
if (!compileOnly) copyFileSync(
  path.join(root, "bench/simdjson/check-model.py"),
  path.join(out, "check-model.py"),
);
const workloads = JSON.parse(
  readFileSync(path.join(root, "bench/simdjson/workloads.json"), "utf8"),
).corpora;
const selected = process.argv.slice(2);
for (const name of selected)
  if (!workloads.some((w) => w.name === name))
    throw Error("Unknown model " + name);
for (const { name, source, root: type } of workloads) {
  if (selected.length && !selected.includes(name)) continue;
  const fixture = path.join(out, name + ".ts");
  if (!compileOnly) {
    const classes = readSchema(path.join(root, source));
    writeFileSync(
      path.join(out, name + ".schema.json"),
      JSON.stringify({ root: type, classes }),
    );
    writeFileSync(
      fixture,
      'import { JSON } from "' +
        path.relative(out, path.join(root, "assembly/index")) +
        '";\n' +
        classes.map((c) => c.source).join("\n") +
        "\nexport function parse(text:string):" +
        type +
        " { return JSON.parse<" +
        type +
        ">(text); }\n" +
        "export function serialize(value:" +
        type +
        "):string { return JSON.stringify<" +
        type +
        ">(value); }\n" + (classic ? "export function validate(text:string):bool { return JSON.validate(text); }\n" : ""),
    );
  }
  if (process.env.AS_SIMD_MODEL_PREPARE_ONLY === "1") continue;
  mkdirSync(wasmOut, { recursive: true });
  const variants = process.env.AS_SIMD_MODEL_VARIANTS?.split(",") ?? [
    "native",
    "portable",
    "arm64",
    "x64",
    "jsc",
    "shared-mask",
  ];
  for (const variant of variants) {
    const sample = variant === "sample-x64";
    if (
      !["native", "portable", "arm64", "x64", "jsc", "shared-mask", "current", "current-x64", "sample-x64",
        "classic-v8", "classic-jsc", "classic-wago"].includes(
        variant,
      )
    )
      throw Error("Unknown variant " + variant);
    execFileSync(
      "node_modules/.bin/asc",
      [
        fixture,
        "--config",
        "none",
        "--enable",
        "simd",
        "--exportRuntime",
        "-O3",
        ...(classic ? ["--enable", "bulk-memory", "--noAssert", "--uncheckedBehavior", "always"] : []),
        "--transform",
        path.join(root, "transform"),
        ...(variant === "native" ? [] : ["--transform", "./transform"]),
        ...(sample || process.env.AS_SIMD_MODEL_WAT === "1"
          ? ["-t", path.join(wasmOut, name + "-" + variant + ".wat")]
          : []),
        "-o",
        path.join(wasmOut, name + "-" + variant + ".wasm"),
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          ...(sample ? {AS_SIMD_PACK_PREFIX: "", AS_SIMD_PERMUTATIONS: "", AS_SIMD_FLAG_COUNTS: ""} : {}),
          AS_SIMD_TARGET: classic ? process.env.AS_SIMD_TARGET ?? "arm64" : variant === "current" ? "" :
            ["jsc", "shared-mask", "current-x64", "sample-x64"].includes(variant) ? "x64" : variant,
          ...(classic ? {} : {
            AS_SIMD_LOOP_CONSTANTS: (variant.startsWith("current") || sample) ? "1" : "0",
            AS_SIMD_SHARED_MASKS: (variant.startsWith("current") || sample) ? "" : variant === "shared-mask" ? "1" : "0",
          }),
          AS_SIMD_ENGINE: variant.startsWith("classic-") ? variant.slice(8) : variant === "jsc" ? "jsc" : "",
          JSON_MODE: "SIMD",
          JSON_STRICT: "true",
          JSON_CACHE: "0",
        },
      },
    );
  }
}
