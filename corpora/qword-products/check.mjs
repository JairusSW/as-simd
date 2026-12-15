import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, arch, engine] = process.argv.slice(2);
const kernels = {
  pcgAdvance: (a) => {
    for (let i = 0; i < 3; i++)
      a = a * 6364136223846793005n + 1442695040888963407n;
    return a;
  },
  recordTags: (a, _, lane) =>
    lane ? a * 0xc2b2ae3d27d4eb4fn - 13n : a * 0x9e3779b185ebca87n + 17n,
  channelProducts: (a, c) => a * c,
  weightedAccumulate: (a, c) => a * 0xbf58476d1ce4e5b9n + c,
};
const bytes = 32768;
const cases = [
  [1, 4, 8, 0],
  [12289, 130, 6148, 127],
  [12289, 129, 6149, 128],
  [12291, 131, 6163, 129],
  [192, 192, 6199, 259],
  [192, 6151, 192, 257],
  [192, 192, 192, 260],
  [193, 192, 8192, 253],
  [192, 193, 8192, 253],
  [193, 8192, 192, 256],
  [192, 8192, 193, 257],
  [129, 8192, 8192, 272],
  [194, 8201, 193, 129],
  [bytes - 2050, 512, 8192, 129],
  [512, bytes - 2050, 8192, 129],
  [512, 8192, bytes - 2050, 129],
  [bytes - 2055, 512, 8192, 128],
  [512, bytes - 16, bytes - 16, 1],
  [bytes - 15, 512, 4096, 1],
];
let state = 0x391e815b;
const fixture = Uint8Array.from({ length: bytes }, (_, i) => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return i % 73 === 0 ? 255 : i % 71 === 0 ? 0 : state;
});

function expected(name, args) {
  const output = fixture.slice();
  const view = new DataView(output.buffer);
  const [dst, a, c, blocks] = args;
  for (let offset = 0; offset < blocks * 16; offset += 16) {
    if (
      Math.max(dst, a, name === "pcgAdvance" || name === "recordTags" ? 0 : c) +
        offset +
        16 >
      bytes
    ) {
      return { output, trapped: true };
    }
    const vals = [0, 1].map((lane) => {
      const first = view.getBigUint64(a + offset + lane * 8, true);
      const second =
        name === "pcgAdvance" || name === "recordTags"
          ? 0n
          : view.getBigUint64(c + offset + lane * 8, true);
      return kernels[name](first, second, lane);
    });
    vals.forEach((value, lane) =>
      view.setBigUint64(dst + offset + lane * 8, value, true),
    );
  }
  return { output, trapped: false };
}

const bodies = new Map();
for (const profile of ["plain", "native", "hand", "gp", "mixed", "disabled", "default"]) {
  const wasm = readFileSync(`${dir}/${profile}.wasm`);
  const module = b.readBinary(wasm);
  for (const name of Object.keys(kernels)) {
    const exp = b.getExportInfo(module.getExport(name));
    const body = b.emitText(
      b.getFunctionInfo(module.getFunction(exp.value)).body,
    );
    bodies.set(`${profile}/${name}`, body);
    if (profile === "gp" || profile === "mixed")
      assert.match(body, /\bi64\.mul\b/, `${profile}/${name}`);
    if (profile !== "hand")
      assert.match(body, /\bi64x2\.mul\b/, `${profile}/${name} SIMD fallback`);
  }
  module.dispose();
  const {
    instance: { exports },
  } = await WebAssembly.instantiate(wasm, {
    env: {
      abort() {
        throw Error("unexpected AssemblyScript abort");
      },
    },
  });
  exports.memory.grow(1);
  const start = exports.memory.buffer.byteLength - bytes;
  const data = new Uint8Array(exports.memory.buffer, start, bytes);
  for (const name of Object.keys(kernels)) {
    for (const args of cases) {
      const { output, trapped } = expected(name, args);
      data.set(fixture);
      const invoke = () =>
        exports[name](
          start + args[0],
          start + args[1],
          start + args[2],
          args[3],
        );
      if (trapped) assert.throws(invoke, WebAssembly.RuntimeError);
      else invoke();
      assert.deepEqual(data, output, `${profile}/${name}/${args}`);
    }
  }
}
for (const name of Object.keys(kernels)) {
  const oneInput = name === "pcgAdvance" || name === "recordTags";
  const candidate = engine === "jsc"
    ? oneInput ? "gp" : arch === "x64" ? "mixed" : "native"
    : engine === "v8" ? oneInput ? "mixed" : "native" : "disabled";
  assert.equal(
    bodies.get(`default/${name}`),
    bodies.get(`${candidate}/${name}`),
    `${arch}/${engine}/default/${name} should match ${candidate}`,
  );
}
console.log(
  "Qword product profiles matched the independent wrapping, overlap and trap-prefix oracle.",
);
