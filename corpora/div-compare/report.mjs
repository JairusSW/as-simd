import { readFileSync } from "node:fs";
import { reportStreams } from "../report-paired-streams.mjs";

const [results, build, phase = "0", corpus = "div-compare"] = process.argv.slice(2);
const cursorMaps = corpus === "word-cursor-maps";
const kernels = cursorMaps ? WebAssembly.Module.exports(new WebAssembly.Module(readFileSync(build + "/v8/plain.wasm")))
  .filter(({ kind, name }) => kind === "function" && !name.startsWith("__")).map(({ name }) => name) : {
  "div-compare": ["audioGate", "sensorGate", "distanceGate64"],
  "affine-compare": ["calibratedMagnitude", "calibratedSensor", "calibratedDistance64"],
  "float-range": ["validatedGain", "symmetricLimit", "depthWindow", "blockGain"],
  "round-compare": ["quantizedGain", "floorDistance", "ceilDeadline", "truncatedMix"],
  "dynamic-round-compare": ["sensorBinGate", "timestampGate", "magnitudeGate", "intervalOverlap"],
  "int-float-compare": ["counterDisplayGate", "signedGridGate", "positionBins", "timestampGain"],
  "int-float-pairs": ["pcmOrder", "pixelLimit", "fixedDepth", "positionOrder", "timestampBlend"],
  "extended-narrow-masks": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags", "pcmMixedGate", "lumaMixedGate"],
  "captured-shifts": ["pcmMixedGate", "lumaMixedGate"],
  "repaired-compare": ["pcmMixedGate", "lumaMixedGate"],
  "packed-limits": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "float-limits": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "float-pairs": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "native-float-pairs": ["pcmChannelLimits", "pixelKeys", "signedPixelFlags"],
  "packed-saturation-unsigned": ["mix8", "difference8", "mix16", "difference16"],
  "lane-intervals": ["channelWindow", "wrappedSequence", "positionBand", "signedTimeWindow", "timestampWindow"],
}[corpus];
if (!kernels) throw new Error(`unknown comparison corpus ${corpus}`);
const unsignedSaturation = corpus === "packed-saturation-unsigned";
const twoControls = unsignedSaturation || ["captured-shifts", "repaired-compare", "packed-limits", "float-limits", "float-pairs"].includes(corpus);
const baselines = twoControls ? ["plain", "control"] : ["plain", "control", "hand"];
const candidates = cursorMaps ? ["word", "tile"] : unsignedSaturation ? ["word", "pair"] : ["auto"];
reportStreams(results, {
  baselines,
  candidates,
  kernels,
  profiles: [...baselines, ...candidates],
  build,
  bufferPhase: Number(phase),
});
