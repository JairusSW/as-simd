import { cpKey, cpNonce, cpInput, cpAssociatedData } from "./upstream/assembly/chacha20poly1305";
import {
  chacha20CounterPtr, chacha20InputPtr, chacha20KeyPtr, chacha20OutputPtr,
} from "./upstream/assembly/chacha20";
import { poly1305InputPtr, poly1305OutputPtr, poly1305KeyPtr } from "./upstream/assembly/poly1305";

export { openUpdate, sealUpdate } from "./upstream/assembly/chacha20poly1305";
export { poly1305Init, poly1305Update, poly1305Digest } from "./upstream/assembly/poly1305";
export { chacha20StreamXORUpdate } from "./upstream/assembly/chacha20";

export function inputPtr(): usize { return changetype<usize>(cpInput); }
export function keyPtr(): usize { return changetype<usize>(cpKey); }
export function noncePtr(): usize { return changetype<usize>(cpNonce); }
export function aadPtr(): usize { return changetype<usize>(cpAssociatedData); }
export function outputPtr(): usize { return chacha20OutputPtr; }
export function macPtr(): usize { return poly1305OutputPtr; }
export function polyInputPtr(): usize { return poly1305InputPtr; }
export function polyKeyPtr(): usize { return poly1305KeyPtr; }
export function streamCounterPtr(): usize { return chacha20CounterPtr; }
export function streamInputPtr(): usize { return chacha20InputPtr; }
export function streamKeyPtr(): usize { return chacha20KeyPtr; }
