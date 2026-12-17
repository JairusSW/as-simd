import { reportStreams } from "../report-paired-streams.mjs";

reportStreams(process.argv[2], {
  baselines: ["plain", "control", "hand"],
  candidates: ["auto"],
  kernels: process.argv[4] === "literal" ? ["channelOverlay", "parityOverlay", "protectedOverlay"] :
    ["consensusMask", "disagreementMask", "unanimousMask", "maskedAgreement"],
  profiles: ["plain", "control", "hand", "auto"],
  build: process.argv[3],
});
