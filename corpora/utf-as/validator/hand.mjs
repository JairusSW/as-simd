import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [file, profile] = process.argv.slice(2);
const width = profile === "hand2" ? 2 : 4;
assert.ok(["hand2", "hand4", "mixed4"].includes(profile));
const code = readFileSync(file, "utf8");
const start = code.indexOf("@unsafe export function validateSimd(");
const stop = code.indexOf("  // Tail:", start);
assert.ok(start >= 0 && stop > start);
const loop = code.slice(start, stop).replace("const b3 =", "let b3 =");
const vectorCount = width * 4;
const first = profile === "mixed4" ? vectorCount / 2 : 0;
let vectors = Array.from({ length: vectorCount - first }, (_, n) => "v" + (n + first));
const checks = vectors.map((value, n) =>
  `const ${value} = v128.load(basePtr + <usize>skip, ${64 + (n + first) * 16});`);
while (vectors.length > 1) {
  const pairs = [];
  for (let i = 0; i < vectors.length; i += 2)
    pairs.push(`v128.or(${vectors[i]}, ${vectors[i + 1]})`);
  vectors = pairs;
}
const words = Array.from({ length: first * 2 }, (_, i) =>
  `load<u64>(basePtr + <usize>skip, ${64 + i * 8})`);
const gp = words.length ? `((${words.join(" | ")}) & 0x8080808080808080) == 0 && ` : "";
checks.push(`if (!(${gp}i8x16.bitmask(${vectors[0]}) == 0)) break;`);
checks.push(`b3 = v${vectorCount - 1};`, `skip += ${64 * width};`);
const bulk = `
      if (pos >= 0 && u64(basePtr) + u64(len - pos) <= (u64(memory.size()) << 16)) {
        let skip: i32 = 0;
        while (skip <= len - pos - ${64 * (width + 1)}) {
          ${checks.join("\n          ")}
        }
        pos += skip;
      }
`;
const clear = "      prevIncomplete = v128.splat<u8>(0);\n";
assert.equal(loop.split(clear).length, 2);
writeFileSync(file, code.slice(0, start) + loop.replace(clear, clear + bulk) + code.slice(stop));
