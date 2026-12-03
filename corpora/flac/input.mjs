import assert from "node:assert/strict";
export function samples(wav, n, clear) {
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  let data, format;
  for (let p = 12; p + 8 <= wav.length; ) {
    const size = wav.readUInt32LE(p + 4),
      id = wav.toString("ascii", p, p + 4);
    const chunk = wav.subarray(p + 8, p + 8 + size);
    assert.equal(chunk.length, size);
    if (id === "fmt ") format = chunk;
    if (id === "data") data = chunk;
    p += 8 + size + (size & 1);
  }
  assert.deepEqual(
    [
      format.readUInt16LE(0),
      format.readUInt16LE(2),
      format.readUInt32LE(4),
      format.readUInt16LE(14),
    ],
    [1, 1, 8000, 16],
  );
  assert.ok(data?.length && data.length % 2 === 0);
  const pcm = Buffer.alloc(2 * n);
  for (let i = 0; i < n; i++)
    pcm.writeUInt16LE(
      data.readUInt16LE((2 * i) % data.length) & (-1 << clear),
      2 * i,
    );
  return pcm;
}
