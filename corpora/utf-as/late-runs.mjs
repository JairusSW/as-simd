const heading = "English heading. ";
const run = "𐐷🎵🚀𠮷𝄞";
export const lateRuns = new Map([
  ["after-ascii", heading.repeat(256) + run.repeat(2048)],
  ["after-bmp", "漢字中文。".repeat(256) + run.repeat(2048)],
  ["repeated-runs", (heading.repeat(16) + run.repeat(32)).repeat(64)],
]);
