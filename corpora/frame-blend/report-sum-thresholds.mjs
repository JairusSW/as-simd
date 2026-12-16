import { reportStreams } from "../report-paired-streams.mjs";

const build = process.argv[2];
const raw = process.argv[3] ?? `${build}/results`;
reportStreams(raw, {
  build,
  baselines: ["plain", "polyfill", "control", "hand"],
  candidates: ["auto"],
  profiles: ["plain", "polyfill", "control", "hand", "auto"],
  kernels: [
    "lumaMidpoint", "lumaHighlights", "depthShadows", "activeOverlay",
    "lumaResidual", "pcmMixActivity", "pcmResidualNegative", "pcm8MixNegative",
  ],
});
