import { readFileSync } from "node:fs";
import { join } from "node:path";

export function fixtures(inputDir) {
  const inputs = [
    ["ascii", Buffer.from("The quick brown fox jumps over the lazy dog. ".repeat(2048))],
    ["dense", Buffer.from("你好世界，🎵🎶Здравствуй!".repeat(2048))],
    ["mixed", Buffer.from(("Hello, AssemblyScript. ".repeat(6) + "こんにちは! 🎵").repeat(768))],
    ...["canada", "citm_catalog", "twitter"].map(name =>
      [name, readFileSync(join(inputDir, name + ".min.json"))]),
  ];
  const documents = process.env.AS_SIMD_UTF8_FIXED_DOCS;
  if (documents) inputs.push(
    ["pairs", Buffer.from("Приветмир".repeat(4096))],
    ["triples", Buffer.from("你好世界日本語".repeat(4096))],
    ...["chinese", "japanese", "russian", "korean"].map(name =>
      [name, readFileSync(join(documents, name + ".html"))]),
  );
  return inputs;
}
