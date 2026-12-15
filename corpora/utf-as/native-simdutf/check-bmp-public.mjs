import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bmpAfterHeading, bmpStoreCapture, bmpStoreProfiles, bmpStoreFile } from "./bmp-store-profiles.mjs";

const root = process.env.UTF_WASM_DIR ?? "build/utf-bmp-public";
const engines = ["v8", "jsc", "wago"];
const capture = bmpStoreCapture(process.argv, true);
const profiles = capture?.profiles ?? bmpStoreProfiles;
const modules = ["stock", ...engines.flatMap(engine => [
  `bmp-store-control-${engine}`, `bmp-store-selected-${engine}`,
  ...profiles.map(([, width, mode]) => bmpStoreFile(width, mode, engine)),
])];
const implementations = await Promise.all(modules.map(async name => {
  const { instance } = await WebAssembly.instantiate(readFileSync(`${root}/${name}.wasm`), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const api = instance.exports;
  return { name, api, base: api.memory.grow(1) * 65536 };
}));
const main = "世界漢字中文東京京都。".repeat(450);
const valid = [main, bmpAfterHeading.slice(0, 6000), "ascii".repeat(100),
  "éa界".repeat(100), "🚀".repeat(100), ...Array.from({ length: 18 }, (_, i) => "a".repeat(i) + main)];
const malformed = ["\ud800", "\udfff"].flatMap(bad => [
  main.slice(0, 75) + bad + main.slice(76),
  "Heading: " + main.slice(0, 32) + bad + main.slice(33),
  main + bad,
]);
function invoke({ api, base }, content, terminated, mode) {
  const page = Buffer.from(api.memory.buffer, base, 65536);
  page.fill(0xa5);
  Buffer.from(content, "utf16le").copy(page, 35);
  try {
    const bytes = api.encodeMode(base + 35, content.length, base + 30005, terminated, mode);
    return { bytes, data: page.subarray(30005, 30005 + bytes).slice() };
  } catch (error) {
    assert.match(String(error), /AssemblyScript abort/);
    return { error: true };
  }
}
for (const text of [...valid, ...malformed]) for (const terminated of [false, true]) for (const mode of [0, 1, 2]) {
  const reference = invoke(implementations[0], text, terminated, mode);
  if (valid.includes(text)) {
    const data = Buffer.from(text);
    assert.equal(reference.bytes, data.length + Number(terminated));
    assert.deepEqual(reference.data, terminated ? Buffer.concat([data, Buffer.alloc(1)]) : data);
  } else if (mode === 2) {
    assert.equal(reference.error, true);
  }
  for (const implementation of implementations.slice(1)) {
    assert.deepEqual(invoke(implementation, text, terminated, mode), reference,
      `${implementation.name}, mode ${mode}, terminated ${terminated}, length ${text.length}`);
  }
}
if (capture?.probe) {
  const text = "世界漢字中文".repeat(24);
  const pageSize = 65536;
  const snapshot = ({ api, base }, source, dest, content = text) => {
    const page = Buffer.from(api.memory.buffer, base, pageSize);
    page.fill(0xa5);
    Buffer.from(content, "utf16le").copy(page, source);
    let result;
    try {
      result = api.encodeMode(base + source, content.length, base + dest, false, 0);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    return [result, Buffer.from(page)];
  };
  const byName = new Map(implementations.map(implementation => [implementation.name, implementation]));
  for (const engine of engines) {
    const control = byName.get(`bmp-store-control-${engine}`);
    const candidates = profiles.filter(([, , stores]) => stores.startsWith("public-"));
    for (const [, width, stores] of candidates) {
      const name = bmpStoreFile(width, stores, engine);
      for (const [src, dst] of [[35, 37], [37, 35], [35, pageSize - text.length * 3],
        [35, pageSize - text.length * 3 + 1], [pageSize - text.length * 2 + 1, 35]]) {
        assert.deepEqual(snapshot(byName.get(name), src, dst), snapshot(control, src, dst),
          `${name}, overlapping or boundary span ${src} -> ${dst}`);
      }
    }
    if (engine === "wago" && capture.id === "encode-bmp-isolated-tail") {
      const selected = byName.get("bmp-store-selected-wago");
      for (let length = 64; length <= 104; ++length) {
        for (const heading of ["", "Heading: "]) {
          for (const tail of ["界", "a", "é", "\ud800", "🚀"]) {
            const content = heading + "界".repeat(length - heading.length - tail.length) + tail;
            const dst = pageSize - length * 3;
            assert.deepEqual(snapshot(selected, 35, dst, content), snapshot(control, 35, dst, content),
              `Wago BMP fallback bytes at length ${length}, heading ${heading.length}, tail ${JSON.stringify(tail)}`);
          }
        }
      }
    }
  }
}
console.log("Public UTF8 encoding matched stock valid, WTF-8, replacement, error, and termination behavior.");
