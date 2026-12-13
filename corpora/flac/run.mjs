import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hostSnapshot } from "../host-snapshot.mjs";
import { samples } from "./input.mjs";

const [left, right, file, mode] = process.argv.slice(2);
const wav = readFileSync(file),
  binaries = [left, right].map((p) => readFileSync(p));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const variants = await Promise.all(
  binaries.map(async (bytes) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(bytes, {
      env: {
        abort() {
          throw Error("abort");
        },
      },
    });
    const base = api.__new
      ? api.__pin(api.__new(270000, 1))
      : api.memory.grow(5) * 65536;
    return { api, p: base + 1, dst: base + 131077 };
  }),
);

const cases = mode
  ? [
      [16, 0],
      [17, 1],
      [63, 2],
      [257, 3],
      [511, 7],
      [1024, 8],
      [2031, 11],
      [2000, 0],
      [2000, 4],
      [2000, 2],
      [2000, 6],
      [2000, 8],
      [2000, 5],
      [2000, 7],
      [65535, 0],
      [4095, 16],
    ]
  : [
      [2000, 0],
      [2000, 4],
      [65535, 0],
    ];
for (const [n, clear] of cases) {
  const pcm = samples(wav, n, clear);
  const frames = variants.map(({ api, p, dst }) => {
    new Uint8Array(api.memory.buffer, p, pcm.length).set(pcm);
    const length = api.encode(p, n, dst);
    return Buffer.from(new Uint8Array(api.memory.buffer, dst, length));
  });
  assert.deepEqual(frames[0], frames[1]);
  if (mode === "--ffmpeg") {
    const decoded = execFileSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-err_detect",
        "crccheck+explode",
        "-f",
        "flac",
        "-i",
        "pipe:0",
        "-f",
        "s16le",
        "-c:a",
        "pcm_s16le",
        "pipe:1",
      ],
      { input: frames[0] },
    );
    assert.deepEqual(decoded, pcm, "PCM round trip " + [n, clear]);
  }
  if (mode) continue;
  const calls = Math.ceil(8388608 / pcm.length),
    times = [];
  for (let r = -2; r < 9; r++) {
    const pair = [];
    for (const i of r % 2 ? [1, 0] : [0, 1]) {
      const { api, p, dst } = variants[i];
      const start = performance.now();
      for (let k = 0; k < calls; k++) api.encode(p, n, dst);
      pair[i] = performance.now() - start;
    }
    if (r >= 0) times.push(pair);
  }
  console.log(
    JSON.stringify({
      ...hostSnapshot(),
      arch: process.arch,
      n,
      clear,
      calls,
      inputSha256: hash(pcm),
      moduleSha256: binaries.map(hash),
      outputSha256: hash(frames[0]),
      samples: times,
      median: times.map(([a, b]) => a / b).sort((a, b) => a - b)[4],
    }),
  );
}
if (mode)
  console.log(
    `Verified ${cases.length} complete FLAC files` +
      (mode === "--ffmpeg" ? " against FFmpeg decoding." : " byte for byte."),
  );
