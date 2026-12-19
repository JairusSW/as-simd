// JavaScriptCore shell (jsc) runner for four-argument application maps.
// Usage: jsc measure-jsc-shell.js -- BASE.wasm CANDIDATE.wasm INPUT KERNEL LENGTH CALLS
const [baselinePath, candidatePath, inputPath, kernel, lengthText, callsText] = arguments;
const length = Number(lengthText);
const calls = Number(callsText);
if (!baselinePath || !candidatePath || !inputPath || !kernel ||
    !Number.isInteger(length) || length < 16 || length % 16 ||
    !Number.isInteger(calls) || calls < 1) throw Error("invalid runner arguments");
const input = readFile(inputPath, "binary");
if (!input.length) throw Error("empty input");

function prepare(path) {
  const wasm = readFile(path, "binary");
  const instance = new WebAssembly.Instance(new WebAssembly.Module(wasm), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const exports = instance.exports;
  const base = exports.__pin(exports.__new(length * 4 + 65536, 1));
  const src = base;
  const dst = base + length * 3;
  const bytes = new Uint8Array(exports.memory.buffer, src, length);
  for (let i = 0; i < length; i++) bytes[i] = input[i % input.length];
  const fn = exports[kernel];
  if (typeof fn !== "function" || (fn.length !== 3 && fn.length !== 4))
    throw Error("expected a three- or four-argument vector map");
  const run = fn.length === 3
    ? () => fn(dst, src, length / 16)
    : () => fn(dst, src, src + length + 16, length / 16);
  run();
  return { run, output: new Uint8Array(exports.memory.buffer, dst, length) };
}

const baseline = prepare(baselinePath);
const candidate = prepare(candidatePath);
for (let i = 0; i < length; i++)
  if (baseline.output[i] !== candidate.output[i]) throw Error(`output mismatch at ${i}`);
const warmupCalls = 2048;
for (let i = 0; i < warmupCalls; i++) { baseline.run(); candidate.run(); }
const samples = [];
for (let sample = 0; sample < 9; sample++) {
  const pair = [0, 0];
  for (const index of sample % 2 ? [1, 0] : [0, 1]) {
    const variant = index ? candidate : baseline;
    const start = preciseTime();
    for (let i = 0; i < calls; i++) variant.run();
    pair[index] = (preciseTime() - start) * 1e9;
  }
  samples.push(pair);
}
print(JSON.stringify({ kernel, length, calls, warmupCalls, sampleOrder: "alternating",
  modules: [baselinePath, candidatePath], samples }));
