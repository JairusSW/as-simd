import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { packedBytePredicate } from "../../transform/lib/packed-byte-predicates.js";
import { WordScanFusion } from "../../transform/lib/word-scan-fusion.js";

function makeModule(projection) {
  const m = new b.Module();
  m.setMemory(2, 2, "memory");
  const get = i => m.local.get(i, b.i32);
  const splat = byte => m.i64.const(BigInt.asIntN(64, BigInt(byte) * 0x0101010101010101n));
  const scan = (label, index, counter, classes) => {
    function mask(offset, scratch) {
      const ptr = offset ? get(7) : m.local.tee(7,
        m.i32.add(get(0), m.i32.shl(get(index), m.i32.const(4))), b.i32);
      const word = m.local.tee(scratch, m.i64.load(offset, 1, ptr), b.i64);
      const byteMask = ([byte, normalized], i) => {
        const input = i === 0 ? word : m.local.get(scratch, b.i64);
        const project = value => {
          if (!normalized) return value;
          if (projection === "premasked") return m.i64.shr_u(m.i64.and(value, splat(240)), m.i64.const(4));
          return projection === "high" ? m.i64.and(m.i64.shr_u(value, m.i64.const(4)), splat(15)) :
            m.i64.and(m.i64.shl(value, m.i64.const(4)), splat(240));
        };
        const different = m.i64.xor(project(input), splat(byte));
        const sameWord = m.i64.xor(project(m.local.get(scratch, b.i64)), splat(byte));
        const carry = m.i64.add(m.i64.and(different, splat(127)), splat(127));
        return m.i64.and(m.i64.xor(m.i64.or(carry, sameWord), splat(255)), splat(128));
      };
      return m.i64.and(classes.map(byteMask).reduce((a, d) => m.i64.or(a, d)), splat(128));
    }
    const total = m.i32.wrap(m.i64.add(m.i64.popcnt(mask(0, 8)), m.i64.popcnt(mask(8, 9))));
    return [
      m.local.set(index, m.i32.const(0)),
      m.loop(label, m.if(m.i32.lt_u(get(index), get(1)), m.block(null, [
        m.local.set(counter, m.i32.add(get(counter), total)),
        m.local.set(index, m.i32.add(get(index), m.i32.const(1))),
        m.br(label),
      ]))),
    ];
  };

  const params = b.createType([b.i32, b.i32, b.i32]);
  const subset = projection ? [[projection === "low" ? 64 : 4, true]] : [[10, false], [13, false]];
  m.addFunction("scan", params, b.none, [b.i32, b.i32, b.i32, b.i32, b.i32, b.i64, b.i64], m.block(null, [
    m.local.set(5, m.i32.const(19)),
    m.local.set(7, m.i32.const(11)),
    m.local.set(8, m.i64.const(13)),
    m.local.set(9, m.i64.const(17)),
    ...scan("separator", 3, 5, [[44, false], ...subset]),
    ...scan("line", 4, 6, subset),
    // Return the values left by the original scans as well as their counts.
    m.i32.store(0, 1, get(2), get(5)),
    m.i32.store(4, 1, get(2), get(6)),
    m.i32.store(8, 1, get(2), m.i32.add(get(3), get(4))),
    m.i32.store(12, 1, get(2), get(7)),
    m.i64.store(16, 1, get(2), m.local.get(8, b.i64)),
    m.i64.store(24, 1, get(2), m.local.get(9, b.i64)),
  ]));
  m.addFunctionExport("scan", "scan");
  return m;
}

for (const projection of [undefined, "high", "low", "premasked"]) {
  const plain = makeModule(projection);
  assert.ok(plain.validate());
  const original = await WebAssembly.instantiate(plain.emitBinary());
  plain.dispose();
  for (const mode of ["pack", "batch"]) await check(original, projection, mode);
}

async function check(original, projection, mode) {
  const control = makeModule(projection);
  new WordScanFusion(control, mode).run();
  const controlBytes = control.emitBinary();
  control.dispose();

  const candidate = makeModule(projection);
  const fusion = new WordScanFusion(candidate, mode + "-shared");
  fusion.run();
  assert.equal(fusion.rewrites, 1);
  assert.ok(candidate.validate());
  const generated = candidate.emitBinary();
  assert.notDeepEqual(generated, controlBytes);
  const optimized = await WebAssembly.instantiate(generated);
  candidate.dispose();

  for (const count of [0, 1, 63, 64, 65, 127, 128, 129, 257]) {
    const all = [original, optimized].map(({ instance: { exports: api } }) => {
      const mem = new Uint8Array(api.memory.buffer);
      for (let i = 0; i < count * 16; ++i) mem[i + 19] = projection ? i & 255 : [0, 10, 11, 13, 44, 248][i % 6];
      api.scan(19, count, 4104);
      return mem.slice(4104, 4136);
    });
    assert.deepEqual(all[0], all[1], mode + ": count " + count);
  }
  for (const { instance: { exports: api } } of [original, optimized])
    assert.throws(() => api.scan(api.memory.buffer.byteLength - 15, 1, 32), WebAssembly.RuntimeError);
}

const m = new b.Module();
function shiftedZeroFlags(offset) {
  const splat = byte => m.i64.const(BigInt.asIntN(64, BigInt(byte) * 0x0101010101010101n));
  const word = m.local.tee(0, m.i64.shr_u(m.i64.load(offset, 1, m.i32.const(0)), m.i64.const(4)), b.i64);
  const biasedLowBits = m.i64.add(m.i64.and(word, splat(127)), splat(127));
  return m.i64.and(m.i64.xor(m.i64.or(biasedLowBits, m.local.get(0, b.i64)), splat(255)), splat(128));
}
assert.equal(packedBytePredicate([shiftedZeroFlags(0), shiftedZeroFlags(8)]), undefined,
  "unmasked shifts leave cross-byte bits that can change the zero test");
m.dispose();
console.log("Nested packed counts and masked nibble projections preserved counts, live locals, and trapping reads.");
