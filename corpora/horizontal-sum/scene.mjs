import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";
import { rasterize } from "./scene-input.mjs";
const [baseline, candidate, payload, check] = process.argv.slice(2);
const model = readFileSync(payload);
const rings = JSON.parse(model).features[0].geometry.coordinates;
const hash = (x) => createHash("sha256").update(x).digest("hex");
const binaries = [baseline, candidate].map((x) => readFileSync(x));
for (const [width, height] of [
  [320, 192],
  [1024, 640],
  [2048, 1280],
]) {
  const frames = rasterize(rings, width, height),
    pixels = width * height;
  let sad = 0,
    squared = 0,
    sum = 0;
  for (let i = 0; i < pixels; i++) {
    const a = frames[i],
      difference = a - frames[pixels + i];
    sad += Math.abs(difference);
    squared += difference * difference;
    sum += a;
  }
  const expected = [sad >>> 0, squared >>> 0, sum >>> 0];
  const variants = await Promise.all(
    binaries.map(async (bytes) => {
      const {
        instance: { exports: e },
      } = await WebAssembly.instantiate(bytes, {env:{abort(){throw Error("AssemblyScript abort");}}});
      const p = e.__new ? e.__pin(e.__new(frames.length+16,1)) : e.memory.grow(Math.ceil((frames.length + 16) / 65536)) * 65536;
      new Uint8Array(e.memory.buffer, p, frames.length).set(frames);
      const call = () =>
        e.compare(p, p + pixels, pixels / 16, p + frames.length);
      call();
      assert.deepEqual(
        [...new Uint32Array(e.memory.buffer, p + frames.length, 3)],
        expected,
      );
      return call;
    }),
  );
  if (check === "--verify") continue;
  const calls = Math.ceil(67108864 / pixels),
    samples = [];
  for (let r = -2; r < 9; r++) {
    const times = [];
    for (const i of r % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      for (let k = 0; k < calls; k++) variants[i]();
      times[i] = performance.now() - start;
    }
    if (r >= 0) samples.push(times);
  }
  console.log(
    JSON.stringify({
      ...hostSnapshot(),
      arch: process.arch,
      width,
      height,
      calls,
      expected,
      inputSha256: hash(frames),
      mapSha256: hash(model),
      moduleSha256: binaries.map(hash),
      median: samples.map(([a, b]) => a / b).sort((a, b) => a - b)[4],
      samples,
    }),
  );
}
