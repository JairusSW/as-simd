import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [directory, engine] = process.argv.slice(2);
assert.ok(["v8", "jsc", "wago"].includes(engine));
function bodies(profile) {
  const functions = readFileSync(join(directory, `${profile}.wat`), "utf8").split(/^ \(func /m);
  return new Map(functions.flatMap(body => {
    const name = /^\$\S+\/mutable\/(\w+)\b/.exec(body)?.[1];
    return name ? [[name, body.split(/^ \)$/m, 1)[0]]] : [];
  }));
}

const native = bodies("native-default");
const words = bodies("words-default");
const vector = bodies("vector");
const old = bodies("native-control");
const shift = bodies("auto");
const independent = bodies("independent");
for (const name of ["pngGraySub", "pngRgbSub", "pngRgbaSub", "pcmStereoDelta", "xorDelta"]) {
  const useVector = engine === "jsc" && name !== "pngRgbSub" ||
    engine === "v8" && (name === "pngRgbaSub" || name === "pcmStereoDelta");
  assert.ok(native.has(name) && words.has(name), name);
  assert.equal(native.get(name), (useVector ? vector : old).get(name), `${engine} native ${name}`);
  assert.equal(words.get(name), (name === "pngRgbSub" ? shift : independent).get(name), `${engine} words ${name}`);
}
console.log(`${engine} default prefix bodies match the measured schedules.`);
