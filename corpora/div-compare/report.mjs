import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0", corpus = "div-compare"] = process.argv.slice(2);
const kernels = {
  "div-compare": ["audioGate", "sensorGate", "distanceGate64"],
  "affine-compare": ["calibratedMagnitude", "calibratedSensor", "calibratedDistance64"],
  "float-range": ["validatedGain", "symmetricLimit", "depthWindow", "blockGain"],
  "round-compare": ["quantizedGain", "floorDistance", "ceilDeadline", "truncatedMix"],
  "int-float-compare": ["counterDisplayGate", "signedGridGate", "positionBins", "timestampGain"],
  "int-float-pairs": ["pcmOrder", "pixelLimit", "fixedDepth", "positionOrder", "timestampBlend"],
  "extended-narrow-masks": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags", "pcmMixedGate", "lumaMixedGate"],
  "captured-shifts": ["pcmMixedGate", "lumaMixedGate"],
  "repaired-compare": ["pcmMixedGate", "lumaMixedGate"],
  "packed-limits": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "float-limits": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "float-pairs": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "native-float-pairs": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "lane-intervals": ["channelWindow", "wrappedSequence", "positionBand", "signedTimeWindow", "timestampWindow"],
}[corpus];
if (!kernels) throw new Error(`unknown comparison corpus ${corpus}`);
const twoControls = ["captured-shifts", "repaired-compare", "packed-limits", "float-limits", "float-pairs"].includes(corpus);
const baselines = twoControls ? ["plain", "control"] : ["plain", "control", "hand"];
reportStreams(results, {
  baselines,
  candidates: ["auto"],
  kernels,
  profiles: [...baselines, "auto"],
  build,
  bufferPhase: Number(phase),
});
