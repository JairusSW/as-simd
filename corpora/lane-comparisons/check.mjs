import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const path of process.argv.slice(2)) {
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(path)), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = exports.memory.grow(5) * 65536;
  const src = base + 1, dst = base + 131075;
  const memory = new DataView(exports.memory.buffer);
  for (let code = 0; code < 65536; ++code) memory.setUint16(src + 2 * code, code, true);
  exports.halfRange(dst, src, 0, 8192);
  for (let code = 0; code < 65536; ++code) {
    const magnitude = code & 32767;
    assert.equal(memory.getUint16(dst + 2 * code, true), magnitude > 31744 ? 2 : magnitude >= 31616 ? 1 : 0);
  }
  exports.pcmNonnegative(dst, src, 0, 8192);
  for (let code = 0; code < 65536; ++code)
    assert.equal(memory.getUint16(dst + 2 * code, true), code >= 32768 ? 65535 : 0);

  for (let batch = 0; batch < 0x200000; batch += 32768) {
    for (let i = 0; i < 32768; i++) {
      const point = batch + i;
      memory.setUint8(src + 4 * i, 0xf0 | point >>> 18);
      memory.setUint8(src + 4 * i + 1, 0x80 | (point >>> 12 & 63));
      memory.setUint8(src + 4 * i + 2, 0x80 | (point >>> 6 & 63));
      memory.setUint8(src + 4 * i + 3, 0x80 | (point & 63));
    }
    exports.supplementaryRange(dst, src, 0, 8192);
    for (let i = 0; i < 32768; i++) {
      const point = batch + i;
      assert.equal(memory.getInt32(dst + 4 * i, true), point < 0x10000 || point > 0x10ffff ? -1 : 0);
    }
  }
  console.log(`${path} matched all halfwords and all 21-bit UTF-8 payloads`);
}
