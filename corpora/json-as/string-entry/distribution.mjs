import { readFileSync } from "node:fs";

const text = readFileSync(process.argv[2], "utf8");
JSON.parse(text);
let values = 0;
const hits = [0, 0, 0];
const widths = [4, 8, 16];
for (let pos = 0; pos < text.length; pos++) {
  if (text[pos] !== '"') continue;
  const start = ++pos;
  let event;
  while (text[pos] !== '"') {
    if (text[pos] === "\\") {
      event ??= pos;
      ++pos;
    }
    ++pos;
  }
  const distance = (event ?? pos) - start;
  let next = pos + 1;
  while (/\s/.test(text[next] ?? "")) ++next;
  if (text[next] === ":") continue;
  ++values;
  for (const [i, width] of widths.entries()) if (distance < width) ++hits[i];
}
console.log({ stringValues: values, widths, firstEventInBlock: hits });
