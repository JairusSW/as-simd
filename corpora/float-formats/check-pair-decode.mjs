import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(paths.length >= 2);
const window = 11 * 65536;
const apis = await Promise.all(paths.map(async path => {
  const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = exports.memory.grow(window / 65536) * 65536;
  return { exports, base, memory: new Uint8Array(exports.memory.buffer, base, window) };
}));

const float = new DataView(new ArrayBuffer(4));
function expectedBits(format, exponentBits, fractionBits, bias, code) {
  const sign = code >>> (exponentBits + fractionBits);
  const exponent = (code >>> fractionBits) & ((1 << exponentBits) - 1);
  const fraction = code & ((1 << fractionBits) - 1);
  if (format === 4 && exponent === 31)
    return ((sign << 31) | 0x7f800000 | (fraction ? 0x00400000 | (fraction << 21) : 0)) >>> 0;
  if (format === 3 && exponent === 15 && fraction === 7) return ((sign << 31) | 0x7fc00000) >>> 0;
  const value = exponent ? (1 + fraction * 2 ** -fractionBits) * 2 ** (exponent - bias) :
    fraction * 2 ** (1 - bias - fractionBits);
  float.setFloat32(0, sign ? -value : value);
  return float.getUint32(0);
}

function tableBytes(entries) {
  const size = entries.length;
  const original = Buffer.alloc(2 * size);
  const pair = Buffer.alloc(4 * size * size);
  const signed = Buffer.alloc(8 * size);
  const padded = Buffer.alloc(16 * size + 4);
  for (let i = 0; i < size; ++i) {
    original.writeUInt16LE(entries[i], 2 * i);
    for (let j = 0; j < size; ++j)
      pair.writeUInt32LE((entries[i] | entries[j] << 16) >>> 0, 4 * (j * size + i));
    for (const code of [i, i + size]) {
      const bits = ((entries[i] | (code >= size ? 0x8000 : 0)) << 16) >>> 0;
      signed.writeUInt32LE(bits, 4 * code);
      padded.writeUInt32LE(bits, 8 * code + 4);
    }
  }
  return { original, expanded: [pair, signed, padded] };
}

async function checkMutableTables(format, width, entries) {
  const { original, expanded } = tableBytes(entries);
  const count = 1 << (2 * width);
  const input = Buffer.alloc(count * width / 8, 255);
  // Repeated last code exercises signed values and the trailing padding word.
  const expected = (entries.at(-1) << 16 | 0x80000000) >>> 0;
  const run = async (path, test) => {
    const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(path), {
      env: { abort() { throw new Error("AssemblyScript abort"); } },
    });
    const base = exports.memory.grow(window / 65536) * 65536;
    const mem = Buffer.from(exports.memory.buffer);
    const table = mem.subarray(0, base).indexOf(original);
    const lookup = expanded.map(bytes => mem.subarray(0, base).indexOf(bytes));
    const src = mem.length - input.length;
    mem.set(input, src);
    return test({ exports, base, mem, table, lookup, src });
  };
  const checks = {
    changedOriginal({ exports, base, mem, table, src }) {
      mem.writeUInt16LE(0x2345, table + original.length - 2);
      const dst = base + 131072;
      exports.decodeFloats(dst, src, count, format);
      assert.ok(new Uint32Array(mem.buffer, dst, count).every(bits => bits === 0xa3450000));
    },
    overlapsOriginal({ exports, mem, table, src }) {
      const dst = table + original.length - 4;
      exports.decodeFloats(dst, src, count, format);
      return mem.subarray(dst, dst + 4 * count);
    },
    changedExpanded({ exports, base, mem, lookup, src }) {
      const layout = lookup.findIndex(address => address >= 0);
      const tail = lookup[layout] + expanded[layout].length - 4;
      mem.writeUInt32LE(0xfedcba98, tail);
      const dst = base + 131072;
      exports.decodeFloats(dst, src, count, format);
      assert.ok(new Uint32Array(mem.buffer, dst, count).every(bits => bits === expected));
    },
    overlapsExpanded({ exports, mem, lookup, table, src }) {
      const layout = lookup.findIndex(address => address >= 0);
      const dst = lookup[layout] + expanded[layout].length - 4;
      const reference = Buffer.from(mem);
      for (let offset = dst; offset < dst + 4 * count; offset += 8) {
        const bits = ((reference.readUInt16LE(table + original.length - 2) | 0x8000) << 16) >>> 0;
        reference.writeUInt32LE(bits, offset);
        reference.writeUInt32LE(bits, offset + 4);
      }
      exports.decodeFloats(dst, src, count, format);
      assert.deepEqual(mem.subarray(dst, dst + 4 * count), reference.subarray(dst, dst + 4 * count));
    },
    trappingSpans({ exports, base, mem, src }) {
      const dst = base + 131072;
      assert.throws(() => exports.decodeFloats(dst, src + 1, count, format), WebAssembly.RuntimeError);
      const prefix = Buffer.from(mem.subarray(dst, dst + 4 * count));
      mem.set(input, base);
      const end = mem.length - 36;
      assert.throws(() => exports.decodeFloats(end, base, count, format), WebAssembly.RuntimeError);
      return [prefix, mem.subarray(end)];
    },
  };
  const baseline = await run(paths[0], context =>
    context.table >= 0 ? checks.overlapsOriginal(context) : undefined);
  if (!baseline) return;
  const trapPrefix = await run(paths[0], checks.trappingSpans);
  for (const path of paths.slice(1)) {
    const hasExpanded = await run(path, ({ lookup }) => lookup.some(address => address >= 0));
    if (!hasExpanded) continue;
    await run(path, checks.changedOriginal);
    await run(path, checks.changedExpanded);
    await run(path, checks.overlapsExpanded);
    assert.deepEqual(await run(path, checks.overlapsOriginal), baseline, `${path} original table overlap`);
    assert.deepEqual(await run(path, checks.trappingSpans), trapPrefix, `${path} trap prefixes in large loops`);
  }
}

for (const [format, e, f, bias] of [[0, 2, 1, 1], [1, 2, 3, 1], [2, 3, 2, 3], [3, 4, 3, 7], [4, 5, 2, 15]]) {
  const width = 1 + e + f;
  const radix = 1 << width;
  const count = 2 * radix * radix;
  const input = new Uint8Array(count * width / 8);
  const expected = new Uint32Array(count);
  for (let i = 0; i < count; ++i) {
    const code = i % 2 ? (i >>> (width + 1)) : (i >>> 1) & (radix - 1);
    const shift = i * width & 7;
    const offset = (i * width) >>> 3;
    input[offset] |= code << shift;
    if (shift + width > 8) input[offset + 1] |= code >>> (8 - shift);
    expected[i] = expectedBits(format, e, f, bias, code);
  }
  for (const [i, { exports, base, memory }] of apis.entries()) {
    const dst = base + 2 * 65536 + 8;
    memory.set(input, 1);
    exports.decodeFloats(dst, base + 1, count, format);
    assert.deepEqual(new Uint32Array(memory.buffer, dst, count), expected, `${paths[i]} ${format} all code pairs`);
  }

  const end = new Uint8Array(1024);
  for (let i = 0; i < end.length; ++i) end[i] = (i * 73 + 45) & 255;
  for (const count of [0, 1, 2, 3, 4, 5, 7, 8, 15, 16, 17, 31, 63, 64, 65, 72, 129]) {
    const packed = Math.ceil(count * width / 8);
    for (const [src, dst] of [[1, 91], [1, 400], [1, 1], [7, 1], [1, 7], [end.length - packed, 1],
      [end.length - packed + 1, 1], [1, end.length - count * 4], [1, end.length - count * 4 + 1]]) {
      const results = apis.map(({ exports, base, memory }) => {
        const scratch = memory.subarray(window - end.length);
        const nearEnd = base + window - end.length;
        scratch.set(end);
        let trap = false;
        try {
          exports.decodeFloats(nearEnd + dst, nearEnd + src, count, format);
        } catch (error) {
          assert.ok(error instanceof WebAssembly.RuntimeError);
          trap = true;
        }
        return { trap, bytes: scratch.slice() };
      });
      for (const [i, result] of results.slice(1).entries())
        assert.deepEqual(result, results[0], `${paths[i + 1]} ${format} ${src}/${dst} ${count}`);
    }
  }
  if (width >= 6) {
    const entries = Array.from({ length: radix / 2 }, (_, code) => expectedBits(format, e, f, bias, code) >>> 16);
    await checkMutableTables(format, width, entries);
  }
}
console.log("All FP4, FP6, and FP8 code pairs agree with the bit oracle, including mutable tables, overlap, and trap prefixes.");
