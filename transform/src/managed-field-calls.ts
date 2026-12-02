import b from "assemblyscript/binaryen";
import {
  BinaryOp,
  DecoratorFlags,
  Program,
  TypeRef,
  UnaryOp,
} from "assemblyscript/dist/assemblyscript.js";
import { FieldAccessors } from "./field-copy.js";

const lanes = new Map<string, [number, boolean, TypeRef]>([
  ["i8x16.extract_lane_s", [1, true, TypeRef.I32]],
  ["i8x16.extract_lane_u", [1, false, TypeRef.I32]],
  ["i16x8.extract_lane_s", [2, true, TypeRef.I32]],
  ["i16x8.extract_lane_u", [2, false, TypeRef.I32]],
  ["i32x4.extract_lane", [4, false, TypeRef.I32]],
  ["i64x2.extract_lane", [8, false, TypeRef.I64]],
  ["f32x4.extract_lane", [4, false, TypeRef.F32]],
  ["f64x2.extract_lane", [8, false, TypeRef.F64]],
]);

// Match before asc expands its shadow-stack markers. Keep the real receivers
// rooted normally. The eliminated vector snapshot needs no root slot.
export function fuseManagedFieldCalls(
  program: Program,
  fields: FieldAccessors,
  lanePrefix: string,
): void {
  const prefix = lanePrefix.slice(0, -"/portable-lanes/".length);
  const loadName = prefix + "/value/V128Fallback.load";
  const high = prefix + "/fallback/__as_simd_v128_hi";
  const resolve = program.resolver.resolveFunction;
  program.resolver.resolveFunction = function (...args) {
    const fn = resolve.apply(this, args);
    if (fn?.internalName === loadName)
      fn.decoratorFlags &= ~DecoratorFlags.Inline;
    return fn;
  };
  const m = program.module;
  const call = m.call;
  function unroot(expr: number) {
    let n = b.getExpressionInfo(expr) as b.CallInfo;
    if (
      n.id === b.CallId &&
      n.target === "~lib/rt/__tostack" &&
      n.operands.length === 1
    )
      n = b.getExpressionInfo(n.operands[0]) as b.CallInfo;
    return n;
  }
  function getter(expr: number): { offset: number; ptr: number } | undefined {
    const n = unroot(expr);
    if (n.id !== b.CallId || n.isReturn || n.operands.length !== 1) return;
    const offset = fields.reads.get(n.target);
    if (offset !== undefined && offset <= 0xfffffff0)
      return { offset, ptr: n.operands[0] };
    return undefined;
  }
  const word = (index: number) => m.local_get(index, TypeRef.I32);
  const half = (index: number) => m.local_get(index, TypeRef.I64);
  const store = (offset: number, local: number) =>
    m.store(8, word(0), half(local), TypeRef.I64, offset, 1);

  function writeField(dst: number, receiver: number, expr: number): number {
    const producer = unroot(expr);
    if (producer.id !== b.CallId || producer.isReturn) return 0;
    const [value, offsetArg, alignment] = producer.operands;
    if (
      producer.target === lanePrefix + "i32x4.splat" &&
      producer.operands.length === 1
    ) {
      const name = "~as-simd/splat-field/" + dst;
      if (!m.getFunction(name)) {
        const bits = () => m.unary(UnaryOp.ExtendU32ToU64, word(1));
        const repeated = m.binary(
          BinaryOp.OrI64,
          bits(),
          m.binary(BinaryOp.ShlI64, bits(), m.i64(32)),
        );
        m.addFunction(
          name,
          b.createType([b.i32, b.i32]),
          TypeRef.None,
          [TypeRef.I64],
          m.block(null, [
            m.local_set(2, repeated, false),
            m.global_set(high, half(2)),
            store(dst + 8, 2),
            store(dst, 2),
          ]),
        );
      }
      return call.call(m, name, [receiver, value], TypeRef.None);
    }

    const loaded = producer.target === loadName;
    let src = fields.reads.get(producer.target);
    if (loaded) {
      if (
        producer.operands.length !== 3 ||
        b.getExpressionId(alignment) !== b.ConstId
      )
        return 0;
      const offset = b.getExpressionInfo(offsetArg) as b.ConstInfo;
      if (offset.id !== b.ConstId || typeof offset.value !== "number") return 0;
      src = offset.value;
    } else if (producer.operands.length !== 1) return 0;
    if (src === undefined || src < 0 || src > 0xfffffff0) return 0;
    const name =
      (loaded ? "~as-simd/load-field/" : "~as-simd/copy-field/") +
      src +
      "/" +
      dst;
    if (!m.getFunction(name)) {
      const load = (offset: number) =>
        m.load(8, false, word(1), TypeRef.I64, offset, 1);
      const steps = [
        m.local_set(2, load(src), false),
        m.local_set(3, load(src + 8), false),
      ];
      if (loaded) steps.push(m.global_set(high, half(3)));
      steps.push(store(dst + 8, 3), store(dst, 2));
      m.addFunction(
        name,
        b.createType([b.i32, b.i32]),
        TypeRef.None,
        [TypeRef.I64, TypeRef.I64],
        m.block(null, steps),
      );
    }
    return call.call(m, name, [receiver, value], TypeRef.None);
  }

  function readLane(op: string, expr: number, laneIndex: number): number {
    const lane = lanes.get(op);
    if (!lane) return 0;
    const idx = b.getExpressionInfo(laneIndex) as b.ConstInfo;
    const [bytes, signed, type] = lane;
    if (
      idx.id !== b.ConstId ||
      typeof idx.value !== "number" ||
      idx.value < 0 ||
      idx.value >= 16 / bytes
    )
      return 0;
    const src = getter(expr);
    if (!src) return 0;
    const name =
      "~as-simd/read-field/" + op + "/" + idx.value + "/" + src.offset;
    if (!m.getFunction(name)) {
      const start = idx.value * bytes;
      // A load ending on the last byte checks the whole field span.
      let body = m.load(bytes, signed, word(0), type, src.offset + start, 1);
      if (start === 8 && bytes === 4) {
        const upper = m.load(8, false, word(0), TypeRef.I64, src.offset + 8, 1);
        body = m.unary(UnaryOp.WrapI64ToI32, upper);
        if (type === TypeRef.F32)
          body = m.unary(UnaryOp.ReinterpretI32ToF32, body);
      } else if (start + bytes !== 16) {
        const length = src.offset + 16;
        const end = m.binary(
          BinaryOp.AddI64,
          m.unary(UnaryOp.ExtendU32ToU64, word(0)),
          m.i64(length, Math.floor(length / 0x100000000)),
        );
        const size = m.binary(
          BinaryOp.ShlI64,
          m.unary(UnaryOp.ExtendU32ToU64, m.memory_size()),
          m.i64(16),
        );
        body = m.block(
          null,
          [m.if(m.binary(BinaryOp.GtU64, end, size), m.unreachable()), body],
          type,
        );
      }
      m.addFunction(name, TypeRef.I32, type, null, body);
    }
    return call.call(m, name, [src.ptr], type);
  }

  m.call = function (name, args, type, tail) {
    if (!tail && args?.length === 2) {
      const dst = fields.writes.get(name);
      let replacement = 0;
      if (dst !== undefined && dst <= 0xfffffff0)
        replacement = writeField(dst, args[0], args[1]);
      else if (name.startsWith(lanePrefix))
        replacement = readLane(name.slice(lanePrefix.length), args[0], args[1]);
      if (replacement) return replacement;
    }
    return call.call(this, name, args, type, tail);
  };
}
