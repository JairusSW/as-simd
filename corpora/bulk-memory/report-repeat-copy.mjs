import { reportStreams } from "../report-paired-streams.mjs";

const [build, ...requested] = process.argv.slice(2);
const layouts = requested.length ? requested : ["disjoint", "15", "17", "4096"];
const baselines = ["plain", "control", "hand", "word-control"];
const candidates = ["auto", "word-auto"];
for (const [index, layout] of layouts.entries()) {
  if (index) console.log();
  const forwardOverlap = layout === "disjoint" ? undefined : Number(layout);
  console.log(`## ${forwardOverlap === undefined ? "Disjoint buffers" : `Destination ${forwardOverlap} bytes ahead`}\n`);
  reportStreams(`${build}/results/${layout}`, {
    build,
    bufferPhase: 0,
    forwardOverlap,
    baselines,
    candidates,
    profiles: [...baselines, ...candidates],
    kernels: ["repeatCursor", "repeatIndexed", "repeatRemaining"],
  });
}
