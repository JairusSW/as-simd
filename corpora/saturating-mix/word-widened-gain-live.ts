import { i32x4_swar } from "../../assembly/v128/lanes";

export { pcmGain2, pcmGain4, lumaGain2, lumaGain4 } from "./word-widened-gain";

export function readWideScratch(): u64 {
  return i32x4_swar.take_hi();
}
