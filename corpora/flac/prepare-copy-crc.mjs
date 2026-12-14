import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { flacCopyPrefix, flacCrcTableCheck } from "../../transform/lib/flac-copy-crc.js";

const destination = process.argv[2];
const source = readFileSync("corpora/flac/encode.ts", "utf8");
const before = "  const end = subframe(p, frame + 8, n);";
assert.equal(source.split(before).length, 2);
const testTable = "\nexport function __crcTestTable(): usize { return crcTable; }\n";
writeFileSync(join(destination, "encode.ts"),
  'import { copyCrc16 } from "./crc-copy-hand";\n' +
  source.replace(before, flacCopyPrefix + before) + flacCrcTableCheck + testTable);
writeFileSync(join(destination, "encode-control.ts"), source + testTable);
