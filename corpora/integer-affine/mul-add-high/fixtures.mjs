import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [payloads] = process.argv.slice(2);
const root = "build/mul-add-high/input";
mkdirSync(root, { recursive: true });
const fixtures = [];
function append(name, kernel, bytes, want) {
  const file = name + ".bin";
  writeFileSync(root + "/" + file, bytes);
  fixtures.push({
    name, file, dir: "", kernel, units: bytes.length, length: bytes.length, want,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}

const carries = Buffer.alloc(65536);
let state = 0x325e78144e9912dan, sum = 0n;
function random() {
  state = BigInt.asUintN(64, state * 0x5851f42d4c957f2dn + 0x14057b7ef767814fn);
  return state;
}
for (let i = 0; i < carries.length; i += 16) {
  const value = random(), carry = random();
  carries.writeBigUInt64LE(value, i);
  carries.writeBigUInt64LE(carry, i + 8);
  sum += (10n * value + carry) >> 64n;
}
append("carry-65536", "sumCarries", carries, Number(sum));

for (const name of ["canada", "lottie"]) {
  const numbers = [];
  function collect(value) {
    if (typeof value === "number" && !Number.isInteger(value)) numbers.push(value);
    else if (value !== null && typeof value === "object") Object.values(value).forEach(collect);
  }
  collect(JSON.parse(readFileSync(`${payloads}/${name}.min.json`, "utf8")));
  const bytes = Buffer.alloc(8 * numbers.length);
  let want = 0;
  numbers.forEach((value, index) => {
    bytes.writeDoubleLE(value, 8 * index);
    const text = String(value);
    want += text.length * 257 + text.charCodeAt(0) + text.charCodeAt(text.length - 1);
  });
  append(name, "formatFloats", bytes, want >>> 0);
}
writeFileSync(root + "/manifest.json", JSON.stringify(fixtures, null, 2) + "\n");
