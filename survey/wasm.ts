// What Wasm would gain (step 5 of the plan). An emitter for functions of numbers alone, from the same form the
// JavaScript is made of (compile/ir.ts), with the same steps counted, and timings of both. Not part of the compiler.
//
//   npx tsx survey/wasm.ts

import type { Kernel, Value } from "../next/kernel/interface.js";
import type { Fn } from "../next/kernel/values.js";
import { createKernelOf } from "../compile/kernels.js";
import { compile } from "../compile/index.js";
import { givesOf, infer } from "../compile/infer.js";
import { partsOf, type Binding, type Func, type Kind, type Node } from "../compile/ir.js";
import { lower } from "../compile/lower.js";
import { evaluated, exported, shown, STEPS, value } from "../compile/support.js";

const INT: Readonly<Record<string, number>> = { add: 0x7c, sub: 0x7d, mul: 0x7e, div: 0x7f, mod: 0x81, lt: 0x53, gt: 0x55, le: 0x57, ge: 0x59 };
const FLOAT: Readonly<Record<string, number>> = { add: 0xa0, sub: 0xa1, mul: 0xa2, div: 0xa3, lt: 0x63, gt: 0x64, le: 0x65, ge: 0x66, eq: 0x61 };
/** A text is its place and its length in memory, in one integer. */
const TYPES: Readonly<Partial<Record<Kind, number>>> = { int: 0x7e, float: 0x7c, bool: 0x7f, text: 0x7e };

/** Why a function cannot be made of numbers alone, itself: undefined where it can. `texts`: one that reads bytes of a text can. */
export function hindrance(f: Func, texts = false): string | undefined {
  const holds = (kind: Kind): boolean => kind === "int" || kind === "float" || kind === "bool" || (texts && kind === "text");
  if (f.lazy.size > 0) return "an argument that may not be needed";
  if (!f.params.every(holds)) return f.params.includes("text") ? "a text" : "a structure, or a value of any kind";
  if (!f.constant && (!holds(f.result) || f.result === "text")) return f.result === "text" ? "a text" : "a structure, or a value of any kind";
  let why: string | undefined;
  const met = new Set<Binding>();
  const go = (n: Node): void => {
    if (n.op === "prim" && !/^(int|float)\.(?!text)/.test(n.name) && !(texts && (n.name === "text.byte" || n.name === "length"))) why ??= "a text";
    if (n.op === "text" || n.op === "spelling") why ??= "a text";
    if (["symbol", "structure", "get", "count", "key", "put", "kind"].includes(n.op)) why ??= "a structure, or a value of any kind";
    if (["function", "apply", "spread"].includes(n.op)) why ??= "a function as a value";
    if (["write", "carried", "rest"].includes(n.op)) why ??= n.op === "rest" ? "an effect" : "a field";
    if (n.op === "constant") why ??= "a constant";
    if (n.op === "bound" && !met.has(n.binding)) {
      met.add(n.binding);
      if (!holds(n.binding.kind)) why ??= "a structure, or a value of any kind";
      go(n.binding.value);
    }
    partsOf(n).forEach(go);
  };
  go(f.body);
  return why;
}
export const callees = (f: Func): Set<Func> => {
  const all = new Set<Func>(), met = new Set<Binding>();
  const go = (n: Node): void => {
    if (n.op === "call") all.add(n.callee);
    if (n.op === "bound" && !met.has(n.binding)) go((met.add(n.binding), n.binding.value));
    partsOf(n).forEach(go);
  };
  go(f.body);
  return all;
};

const uleb = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...uleb(n >>> 7)]);
const sleb = (n: bigint): number[] => {
  const low = Number(n & 127n), rest = n >> 7n;
  return (rest === 0n && low < 64) || (rest === -1n && low >= 64) ? [low] : [low | 128, ...sleb(rest)];
};
const list = (xs: readonly (readonly number[])[]): number[] => [...uleb(xs.length), ...xs.flat()];
const section = (id: number, bytes: number[]): number[] => [id, ...uleb(bytes.length), ...bytes];
const text = (s: string): number[] => [...uleb(s.length), ...[...s].map((c) => c.charCodeAt(0))];

/** A module: `run`, the first function; `steps`, those left; and `memory`, for texts. It traps for what is the machine's: a refusal, or no steps left. */
export function emitWasm(funcs: readonly Func[]): Uint8Array<ArrayBuffer> {
  const at = new Map(funcs.map((f, i) => [f, i] as const));
  const code = funcs.map((f) => {
    const locals: number[] = [];
    const local = (type: number): number => f.params.length + locals.push(type) - 1;
    const held = new Map<Binding, readonly [value: number, known: number]>();
    const type = (kind: Kind): number => TYPES[kind] as number;
    const gives = (n: Node, or: Kind): Kind => {
      const g = givesOf(n, f);
      return g === undefined || g === "word" || g === "any" ? or : g;
    };
    const kindOfTwo = (a: Node, b: Node): Kind => gives(a, gives(b, "int"));
    /** `depth`: the labels around it. A tail call of itself goes to the loop, the outermost. */
    const gen = (n: Node, want: Kind, depth: number, tail: boolean): number[] => {
      const g = (m: Node, kind: Kind, more = 0): number[] => gen(m, kind, depth + more, false);
      switch (n.op) {
        case "word": {
          if (want !== "float") return [0x42, ...sleb(BigInt.asIntN(64, n.bits))];
          return [0x44, ...new Uint8Array(BigUint64Array.of(BigInt.asUintN(64, n.bits)).buffer)];
        }
        case "truth": return [0x41, n.value ? 1 : 0];
        case "param": return [0x20, ...uleb(n.index)];
        case "let": return gen(n.body, want, depth, tail);
        case "claim": return [...g(n.args[0], "bool"), 0x45, 0x04, 0x40, 0x00, 0x0b, ...gen(n.args[1], want, depth, tail)];
        case "after": return [...g(n.args[0], gives(n.args[0], "int")), 0x1a, ...gen(n.args[1], want, depth, tail)];
        case "refuse": return [0x00];
        case "if": return [...g(n.args[0], "bool"), 0x04, type(want), ...gen(n.args[1], want, depth + 1, tail), 0x05, ...gen(n.args[2], want, depth + 1, tail), 0x0b];
        case "bound": {
          const { binding: b } = n;
          let l = held.get(b);
          if (l === undefined) held.set(b, (l = [local(type(b.kind)), local(0x7f)]));
          const [value, known] = l.map(uleb);
          return [0x20, ...known, 0x45, 0x04, 0x40, ...g(b.value, b.kind, 1), 0x21, ...value, 0x41, 1, 0x21, ...known, 0x0b, 0x20, ...value];
        }
        case "same": {
          const kind = kindOfTwo(...n.args);
          return [...g(n.args[0], kind), ...g(n.args[1], kind), kind === "bool" ? 0x46 : 0x51];
        }
        case "call": {
          const args = n.args.flatMap((a, i) => g(a, n.callee.params[i]));
          if (!tail || n.callee !== f) return [...args, 0x10, ...uleb(at.get(n.callee) as number)];
          // What a turn worked out is worked out again in the next.
          return [...args, ...n.args.flatMap((_, i) => [0x21, ...uleb(n.args.length - 1 - i)]), 0x0c, ...uleb(depth)];
        }
        case "prim": {
          const [of, name] = n.name.split(".");
          if (n.name === "length") return [...g(n.args[0], "text"), 0xa7, 0xad, 0x42, 3, 0x86];
          if (n.name === "text.byte") {
            const [t, i] = [local(0x7e), local(0x7e)].map(uleb);
            // Minus one at the end, and refused beyond it.
            return [...g(n.args[0], "text"), 0x21, ...t, ...g(n.args[1], "int"), 0x22, ...i, 0x20, ...t, 0xa7, 0xad, 0x5a, 0x04, 0x7e, 0x20, ...i, 0x20, ...t, 0xa7, 0xad, 0x52, 0x04, 0x40, 0x00, 0x0b, 0x42, 0x7f,
              0x05, 0x20, ...t, 0x42, 32, 0x88, 0x20, ...i, 0x7c, 0xa7, 0x31, 0, 0, 0x0b];
          }
          if (n.name === "int.neg") return [0x42, 0, ...g(n.args[0], "int"), 0x7d];
          if (n.name === "float.neg") return [...g(n.args[0], "float"), 0x9a];
          if (n.name === "int.float") return [...g(n.args[0], "int"), 0xb9];
          if (n.name === "float.int") return [...g(n.args[0], "float"), 0xb0];
          const kind = of as "int" | "float";
          return [...n.args.flatMap((a) => g(a, kind)), (kind === "int" ? INT : FLOAT)[name]];
        }
        default: throw new Error(`not of numbers alone: ${n.op}`);
      }
    };
    const result = type(f.result);
    const body = gen(f.body, f.result, 0, true);
    const step = [0x23, 0, 0x42, 1, 0x7d, 0x24, 0, 0x23, 0, 0x42, 0, 0x53, 0x04, 0x40, 0x00, 0x0b];
    const anew = [...held.values()].flatMap(([, known]) => [0x41, 0, 0x21, ...uleb(known)]);
    const whole = [...list(locals.map((t) => [1, t])), 0x03, result, ...step, ...anew, ...body, 0x0b, 0x0b];
    return [...uleb(whole.length), ...whole];
  });
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, list(funcs.map((f) => [0x60, ...list(f.params.map((p) => [TYPES[p] as number])), 1, TYPES[f.result] as number]))),
    ...section(3, list(funcs.map((_, i) => uleb(i)))),
    ...section(5, list([[0, 1]])),
    ...section(6, list([[0x7e, 1, 0x42, 0, 0x0b]])),
    ...section(7, list([[...text("run"), 0, 0], [...text("steps"), 3, 0], [...text("memory"), 2, 0]])),
    ...section(10, list(code))]);
}

/** What of the host's WebAssembly is used here: its types come with a browser's, which this project does not take. */
interface Module { readonly exports: Wasm }
const { Instance, Module: Compiled } = (globalThis as unknown as { WebAssembly: { Instance: new (m: object) => Module; Module: new (b: Uint8Array) => object } }).WebAssembly;
export interface Wasm { readonly run: (...args: unknown[]) => unknown; readonly steps: { value: bigint }; readonly memory: { readonly buffer: ArrayBuffer; grow(pages: number): number } }
export function funcsOf(k: Kernel, f: Value): readonly Func[] {
  const funcs = lower(k, f as unknown as Fn);
  infer(funcs);
  return funcs;
}
export const wasmOf = (funcs: readonly Func[]): Wasm => new Instance(new Compiled(emitWasm(funcs))).exports;

const median = (xs: readonly number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1];
const once = (f: () => void): number => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};
const settled = (f: () => void): number => {
  const until = performance.now() + 700;
  const all: number[] = [];
  while (all.length < 25 || performance.now() < until) all.push(once(f));
  return median(all.slice(all.length >> 1));
};

const PROGRAMS: readonly (readonly [name: string, text: string, args: readonly (bigint | string)[]])[] = [
  ["a sum in a loop, 100,000", "sum(i, n, acc) => if i > n then acc else sum(i + 1, n, acc + i)\nexport f(n) => sum(1, n, 0)", [100_000n]],
  ["fib(25), calls", "export f(n) => if n < 2 then n else f(n - 1) + f(n - 2)", [25n]],
  ["division, collatz to 3,000", "one(n, k) => if n == 1 then k else one(if n % 2 == 0 then n / 2 else 3 * n + 1, k + 1)\nmost(i, best, k) => all(i - 1, if k > best then k else best)\nall(i, best) => if i == 0 then best else most(i, best, one(i, 0))\nexport f(n) => all(n, 0)", [3_000n]],
  ["a product kept below 2^53, 100,000", "go(i, x) => if i == 0 then x else go(i - 1, (x * 48271 + i) % 2147483647)\nexport f(n) => go(n, 1)", [100_000n]],
  ["floats, 100,000", "go(i, x) => if i == 0 then x else go(i - 1, float.add(float.mul(x, 0.999), int.float(i)))\nexport f(n) => go(n, 1.5)", [100_000n]],
  ["a hash that wraps at 2^64, 100,000", "go(i, h) => if i == 0 then h else go(i - 1, h * 1099511628211 + i)\nexport f(n) => go(n, 1469598103934665603)", [100_000n]],
  ["a sum past 2^53, 100,000", "go(i, h) => if i == 0 then h else go(i - 1, h + 9007199254740)\nexport f(n) => go(n, 0)", [100_000n]],
  ["bytes of a text, 100,000 counted", "scan(t, i, n) =>\n  b = text.byte(t, i)\n  if b < 0 then n else scan(t, i + 1, if b == 32 then n + 1 else n)\nexport f(t) => scan(t, 0, 0)", ["ab cd efg ".repeat(10_000)]],
  ["the same, a hash of them", "scan(t, i, h) =>\n  b = text.byte(t, i)\n  if b < 0 then h else scan(t, i + 1, h * 1099511628211 + b)\nexport f(t) => scan(t, 0, 7)", ["ab cd efg ".repeat(10_000)]],
  ["one small call", "export f(n) => n * 3 + 1", [5n]],
];

if (process.argv[1]?.endsWith("wasm.ts")) {
  console.log("| Program | Compiled now | Held as | Wasm | Times | First call, now | First call, Wasm |\n|---|---|---|---|---|---|---|");
  for (const [name, source, given] of PROGRAMS) {
    const k = createKernelOf("machine");
    const f = exported(k, source).get("f") as Value;
    const c = compile(k, f);
    if (!c.ok) throw new Error(c.reason);
    const args = given.map((x) => value(k, x));
    const funcs = funcsOf(k, f);
    const why = funcs.map((g) => hindrance(g, true)).find((x) => x !== undefined);
    if (why !== undefined) throw new Error(`${name}: ${why}`);
    let a = c.call(args, STEPS);
    // As a call of either from the machine: from the kernel's values, and back to one.
    let w!: Wasm;
    const call = (): Value => {
      w.steps.value = 50_000_000n;
      const r = w.run(...given.map((x) => {
        const { bytes } = args[0] as unknown as { bytes: Uint8Array };
        if (typeof x !== "string") return new DataView(bytes.buffer, bytes.byteOffset).getBigInt64(0);
        if (w.memory.buffer.byteLength < bytes.length) w.memory.grow(Math.ceil(bytes.length / 65536));
        new Uint8Array(w.memory.buffer).set(bytes);
        return BigInt(bytes.length);
      }));
      const d = new DataView(new ArrayBuffer(8));
      if (typeof r === "bigint") d.setBigInt64(0, r);
      else d.setFloat64(0, r as number);
      return k.bits(new Uint8Array(d.buffer), 64);
    };
    const firstWasm = once(() => { w = wasmOf(funcsOf(k, f)); call(); });
    const firstNow = once(() => { const d = compile(createKernelOf("machine"), f); if (d.ok) d.call(args, STEPS); });
    const want = evaluated(k, f, given);
    a = c.call(args, STEPS);
    if (shown(k, a.value, a.refuted) !== want || shown(k, call(), false) !== want) throw new Error(`${name}: ${want}, ${shown(k, a.value, a.refuted)}, ${shown(k, call(), false)}`);
    const [now, then] = given[0] === 5n ? [1000, 1000].map((n, i) => settled(() => { for (let j = 0; j < n; j++) i === 0 ? c.call(args, STEPS) : call(); }) / n) : [settled(() => void c.call(args, STEPS)), settled(() => void call())];
    const ms = (x: number): string => (x < 0.01 ? `${(x * 1000).toFixed(2)} µs` : `${x.toFixed(2)} ms`);
    console.log(`| ${name} | ${ms(now)} | ${a.by} | ${ms(then)} | ${(now / then).toFixed(1)} | ${ms(firstNow)} | ${ms(firstWasm)} |`);
  }
}
