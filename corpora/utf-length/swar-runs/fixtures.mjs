import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [out, jsonAs = "../json-as"] = process.argv.slice(2);
const jsonRevision = "05a114f0f7223ee59513ea6c56a856933496fa58";
mkdirSync(out, { recursive: true });
const text = [
  ["ascii", "The quick brown fox jumps over the lazy dog. ".repeat(4096)],
  ["bmp", "ÀＢ犬λ文ßœ".repeat(8192)],
  ["supplementary", "hi🎶漢🎵!".repeat(8192)],
  ["mixed", ("The quick brown fox ".repeat(14) + "こんにちは! 🎶").repeat(768)],
  ["long-runs", ("The quick brown fox ".repeat(130) + "こんにちは! 🎶").repeat(128)],
];
for (const name of ["canada", "citm_catalog", "twitter"]) {
  const bytes = execFileSync("git", [
    "-C", jsonAs, "show", `${jsonRevision}:assembly/__benches__/payloads/${name}.min.json`,
  ], { maxBuffer: 16 * 1024 * 1024 });
  text.push([name, new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)]);
}
const fixtures = [];
for (const [name, value] of text) {
  const utf8 = Buffer.from(value, "utf8");
  const utf16 = Buffer.from(value, "utf16le");
  for (const [dir, bytes, units, want, kernel] of [
    ["utf8", utf8, utf8.length, value.length, "utf16_length_from_utf8"],
    ["utf16", utf16, value.length, utf8.length, "utf8_length_from_utf16"],
  ]) {
    const file = `${name}-${dir}.bin`;
    writeFileSync(join(out, file), bytes);
    fixtures.push({ name, dir, file, units, want, kernel, length: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex") });
  }
}
writeFileSync(join(out, "manifest.json"), JSON.stringify(fixtures, null, 2) + "\n");
