import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, ...profiles] = process.argv.slice(2);
const nativeLanes = {
  pcgAdvance: ["i64x2.mul"],
  lcgAdvance: ["i32x4.mul"],
  encoderPhase: ["i16x8.mul"],
  channelPhase: ["i8x16.add", "i8x16.sub"],
};

function operations(profile, name, opcodes) {
  const module = b.readBinary(readFileSync(`${dir}/${profile}.wasm`));
  try {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    const count = (ops) => ops.reduce((sum, op) => sum +
      [...body.matchAll(new RegExp(`\\(${op.replace(".", "\\.")}\\s`, "g"))].length, 0);
    return { count: count(opcodes), loads: count(["v128.load"]) };
  } finally {
    module.dispose();
  }
}

for (const [name, opcodes] of Object.entries(nativeLanes)) {
  const control = operations("native-control", name, opcodes);
  const native = operations("native", name, opcodes);
  const hand = operations("hand", name, opcodes);
  assert.ok(control.loads > 0 && native.loads > 0 && hand.loads > 0);
  assert.ok(control.count / control.loads > native.count / native.loads, name);
  assert.equal(native.count / native.loads, hand.count / hand.loads, name);
}
for (const name of ["lcgAdvance", "encoderPhase"]) {
  const opcodes = ["i32.mul", "i64.mul"];
  assert.ok(operations("word", name, opcodes).count > 0, name);
  assert.ok(operations("word", name, opcodes).count < operations("word-control", name, opcodes).count, name);
}
const calibrations = {
  pcgAdvance: [64, Array(3).fill([6364136223846793005n, 1442695040888963407n])],
  lcgAdvance: [32, Array(4).fill([1664525n, 1013904223n])],
  encoderPhase: [
    16,
    [
      [17n, 831n],
      [-43n, 99n],
      [3n, -202n],
    ],
  ],
  channelPhase: [
    8,
    [
      [1n, 73n],
      [-1n, 107n],
      [1n, 85n],
    ],
  ],
};
const reads = {
  8: DataView.prototype.getUint8,
  16: DataView.prototype.getUint16,
  32: DataView.prototype.getUint32,
  64: DataView.prototype.getBigUint64,
};
const writes = {
  8: DataView.prototype.setUint8,
  16: DataView.prototype.setUint16,
  32: DataView.prototype.setUint32,
  64: DataView.prototype.setBigUint64,
};

function block(bytes, dst, src, width, stages) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const input = bytes.slice(src, src + 16);
  const inputView = new DataView(
    input.buffer,
    input.byteOffset,
    input.byteLength,
  );
  for (let i = 0; i < 16; i += width / 8) {
    let value = BigInt(reads[width].call(inputView, i, true));
    for (const [multiplier, bias] of stages)
      value = BigInt.asUintN(width, value * multiplier + bias);
    writes[width].call(
      view,
      dst + i,
      width === 64 ? value : Number(value),
      true,
    );
  }
}

function initial() {
  let state = 15321098;
  return Uint8Array.from({ length: 6144 }, (_, i) => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return i % 71 === 0 ? 0 : i % 73 === 0 ? 255 : state >>> 24;
  });
}
for (const profile of profiles) {
  const {
    instance: { exports },
  } = await WebAssembly.instantiate(readFileSync(`${dir}/${profile}.wasm`), {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const start = exports.memory.grow(1) * 65536;
  const view = new Uint8Array(exports.memory.buffer, start, 6144);
  for (const [name, [width, stages]] of Object.entries(calibrations)) {
    for (const [dst, src, blocks] of [
      [2080, 17, 0],
      [2080, 17, 103],
      [253, 253, 31],
      [39, 17, 91],
      [17, 39, 91],
    ]) {
      const expected = initial();
      view.set(expected);
      for (let i = 0; i < blocks; i++)
        block(expected, dst + i * 16, src + i * 16, width, stages);
      exports[name](start + dst, start + src, blocks);
      assert.deepEqual(
        view,
        expected,
        `${profile}/${name}/${dst}/${src}/${blocks}`,
      );
    }

    const bytes = initial();
    view.set(bytes);
    const edge = exports.memory.buffer.byteLength - 16;
    new Uint8Array(exports.memory.buffer, edge, 16).set(bytes.subarray(0, 16));
    block(bytes, 2048, 0, width, stages);
    assert.throws(
      () => exports[name](start + 2048, edge, 2),
      WebAssembly.RuntimeError,
    );
    assert.deepEqual(
      view,
      bytes,
      `${profile}/${name} preserves stores before a trapping read`,
    );
  }
}
console.log(
  `${dir} matches the modular lane oracle, including unaligned, overlapping and trapping inputs.`,
);
