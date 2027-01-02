// From the form a function is compiled from (ir.ts) to JavaScript, on what runtime-js.ts gives.
//
// There are two ways to hold an integer, and a text for each:
//   "numbers"  a JavaScript number. Each operation checks that its answer is a whole number a
//              double holds exactly, and throws INEXACT where it is not;
//   "bigint"   a BigInt, wrapped to 64 bits after each operation: always right, and slower.
// What refuses throws REFUSE. Whoever runs the code takes both up (index.ts).

import { around, aroundFirst, namesAfter, carriesOf, firstOf, givesOf, harmless, mayPerform, needsOf, type Needs } from "./infer.js";
import { partsOf, PRIMITIVES, Unsupported, type Binding, type Func, type Kind, type Left, type Node } from "./ir.js";
import { runtimeNames, type Mode } from "./runtime-js.js";

const JS: Readonly<Record<string, string>> = { lt: "<", gt: ">", le: "<=", ge: ">=", eq: "===", add: "+", sub: "-", mul: "*", div: "/" };
const quoted = (bytes: string): string => `"${bytes.replace(/[^ !#-[\]-~]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`)}"`;

function prim(name: string, [a, b, c]: readonly string[], mode: Mode): string {
  const [of, op] = name.split(".");
  if (name === "length") return mode === "numbers" ? `(${a}.length * 8)` : `BigInt(${a}.length * 8)`;
  if (name === "slice") return `slice(${a}, ${b}, ${c})`;
  if (name === "join") return `join(${a}, ${b})`;
  if (name === "symbol") return `symbolOf(${a})`;
  if (name === "text.starts") return `starts(${a}, ${b}, ${c})`;
  if (name === "text.int") return mode === "numbers" ? `C(Number(intIn(${a})))` : `intIn(${a})`;
  if (name === "float.text") return `floatText(${a})`;
  // Each gives a count or a byte, as a number.
  const small = name === "text.byte" ? `byteAt(${a}, ${b})` : name === "text.span" ? `span(${a}, ${b}, ${c})` : name === "text.until" ? `until(${a}, ${b}, ${c})` : undefined;
  if (small !== undefined) return mode === "numbers" ? small : `BigInt(${small})`;
  if (name === "int.text") return `String(${a})`;
  if (op === "lt" || op === "gt" || op === "le" || op === "ge" || op === "eq") return `(${a} ${JS[op]} ${b})`;
  if (name === "int.float") return mode === "numbers" ? a : `Number(${a})`;
  if (name === "float.int") return `I(${a})`;
  // The sign of what is not a number is a bit the kernel keeps and JavaScript does not show: N refuses it.
  if (name === "float.neg") return `N(${a})`;
  if (of === "float") return `(${a} ${JS[op]} ${b})`;
  if (op === "div") return `D(${a}, ${b})`;
  if (op === "mod") return `M(${a}, ${b})`;
  if (op === "neg") return mode === "numbers" ? `(0 - ${a})` : `W(-${a})`;
  // A product of numbers may be minus zero, which no integer is.
  if (mode === "numbers") return op === "mul" ? `C(${a} * ${b} + 0)` : `C(${a} ${JS[op]} ${b})`;
  return `W(${a} ${JS[op]} ${b})`;
}

const floatOf = (bits: bigint): number => {
  const d = new DataView(new ArrayBuffer(8));
  d.setBigInt64(0, bits);
  return d.getFloat64(0);
};
const floatText = (x: number): string => (Object.is(x, -0) ? "(-0)" : `(${x})`);
function literal(bits: bigint, want: Kind, mode: Mode): string {
  const x = floatOf(bits);
  if (want === "float") {
    if (Number.isNaN(x) && bits !== 0x7ff8000000000000n) throw new Unsupported("it holds a pattern that is not a number, and not the plain one");
    return floatText(x);
  }
  if (want === "text") {
    let t = "";
    for (let i = 56n; i >= 0n; i -= 8n) t += String.fromCharCode(Number((bits >> i) & 255n));
    return quoted(t);
  }
  if (want === "bool") return "R()";
  const small = Number.isSafeInteger(Number(bits));
  // Of 64 bits nothing tells the kind of, those that make a float of an ordinary size are held as one.
  if (want === "any" && !small && Math.abs(x) > 1e-100 && Math.abs(x) < 1e100) return `new Float(${floatText(x)})`;
  return mode === "bigint" ? `(${bits}n)` : small ? `(${bits})` : "X()";
}

/** Code of one kind as code of another. */
function as(code: string, from: Kind, to: Kind): string {
  if (from === to) return code;
  if (to === "any") return from === "float" ? `new Float(${code})` : code;
  const x = from === "any" ? code : as(code, from, "any");
  return `${{ int: "toInt", float: "toFloat", bool: "toBool", text: "toText" }[to]}(${x})`;
}

/**
 * A number for each symbol: symbol i is the constant HOST.constants[i], and an entry with it as its key is
 * the property "$i" of a structure. All that is compiled on one runtime numbers them alike.
 */
export class Symbols {
  readonly all: object[] = [];
  private readonly at = new Map<object, number>();
  number(s: object): number {
    let i = this.at.get(s);
    if (i === undefined) this.at.set(s, (i = this.all.push(s) - 1));
    return i;
  }
  has(s: object): boolean {
    return this.at.has(s);
  }
}

/** What the functions share: a number for each symbol and for each shape of structure. */
class Shared {
  /** The claims counted, numbered as the symbols are. */
  readonly read = new Set<number>();
  readonly shapes = new Map<string, readonly number[]>();
  /** The functions whose value may be asked for early, and what gives the code of that for each function. */
  readonly early = new Set<Func>();
  readonly earlyOf = new Map<Func, () => string | undefined>();
  readonly used = new Set<number>();
  readonly lefts: Left[] = [];
  readonly effects: object[] = [];
  /** How many places a value is worked out early at by calls (`first` in runtime-js.ts). */
  private places = 0;
  /** `deep`: the functions that are generators, in code for deep recursion. */
  constructor(readonly symbols: Symbols, readonly claims: Symbols, readonly deep?: ReadonlySet<Func>) {}
  place(): string {
    return `at_${this.places++}`;
  }
  effect(by: object): number {
    const i = this.effects.indexOf(by);
    return i < 0 ? this.effects.push(by) - 1 : i;
  }
  left(l: Left): number {
    return this.lefts.push(l) - 1;
  }
  symbol(s: object): number {
    const i = this.symbols.number(s);
    this.used.add(i);
    return i;
  }
  shape(keys: readonly object[]): string {
    const ids = keys.map((s) => this.symbol(s));
    const name = `S${ids.join("_")}`;
    this.shapes.set(name, ids);
    return name;
  }
  text(): string {
    return [
      ...Array.from({ length: this.places }, (_, i) => `const at_${i} = new Place();`),
      ...[...this.used].map((i) => `const k${i} = constants[${i}];`),
      ...[...this.shapes].map(([name, ids]) => [
        `class ${name} extends Structure { constructor(${ids.map((i) => `a${i}`).join(", ")}) { super(); ${ids.map((i) => `this.$${i} = a${i};`).join(" ")} } }`,
        `${name}.prototype.names = [${ids.map((i) => `"$${i}"`).join(", ")}];`,
        `${name}.prototype.keys = [${ids.map((i) => `k${i}`).join(", ")}];`,
      ].join("\n")),
      ...[...this.read].map((i) => [
        // Where it was in the last table read: a name keeps its place in keys that are shared.
        `let in${i}, at${i} = -1;`,
        `function tabled${i}(o) { if (!(o instanceof Table)) R(); if (o.shape !== in${i}) { at${i} = o.shape.places.get("$${i}") ?? -1; in${i} = at${i} < 0 ? undefined : o.shape; } return at${i} >= 0 && at${i} < o.length ? forced(o.items, at${i}) : R(); }`,
        `function get${i}(o) { let v = o.$${i}; if (v === undefined) return tabled${i}(o); if (v instanceof Thunk) v = entry(o, "$${i}", v); return v; }`,
        ...(this.deep === undefined ? [] : [`function open${i}(o) { const v = o.$${i}; return v === undefined ? entryOpen(o, k${this.symbol(this.symbols.all[i])}) : open(v); }`]),
        `function seen${i}(o) { return o === undefined ? undefined : seen(entryIn(o, "$${i}")); }`,
      ].join("\n")),
    ].join("\n");
  }
}

/**
 * A function as a value: whoever calls it hands over values of any kind, or what evaluates them. `left`: itself as written, for the machine.
 * `near`: what it reads of the functions around it, where that is at hand. Whether it has something to work out early is told where it is compiled.
 */
function codeOf(f: Func, captured: readonly string[], now?: string, left?: string, near?: readonly string[], deep?: ReadonlySet<Func>): string {
  const { own, args } = entered(f, deep);
  const given = own.map((_, i) => `a${i}`);
  const early = near !== undefined ? `n${f.id} && ((${given.join(", ")}) => n${f.id}(${[...given, ...near].join(", ")}))` : now !== undefined ? `(${given.join(", ")}) => ${now}` : undefined;
  const { code, by } = calling(f, own, [...args, ...captured], deep);
  return `new Code(${code}, ${f.arity}${early === undefined ? (left === undefined && by === undefined ? "" : ", undefined") : `, ${early}`}${left === undefined ? (by === undefined ? "" : ", undefined") : `, () => ${left}`}${by === undefined ? "" : `, ${by}`})`;
}
/** What calls a function that is a value, and, in code for deep recursion, what gives the generator of a call. */
function calling(f: Func, own: readonly string[], args: readonly string[], deep?: ReadonlySet<Func>): { readonly code: string; readonly by?: string } {
  const call = `f${f.id}(${args.join(", ")})`;
  const waits = args.some((a) => a.includes("yield"));
  if (!deep?.has(f) && !waits) return { code: `(${own.join(", ")}) => ${as(call, f.result, "any")}` };
  const by = f.result === "any" && !waits ? `(${own.join(", ")}) => ${call}` : `function* (${own.join(", ")}) { return ${as(deep?.has(f) ? `(yield ${call})` : call, f.result, "any")}; }`;
  return { code: `(${own.join(", ")}) => drive((${by})(${own.join(", ")}))`, by };
}
/** The same for a function that is given its last parameters, so many, when it is made a value. */
function closedOver(f: Func, last: number, now?: string, deep?: ReadonlySet<Func>): string {
  const { own, args } = entered(f, deep);
  const arity = f.arity - last;
  const { code, by } = calling(f, own.slice(0, arity), args, deep);
  return `(${own.slice(arity).join(", ")}) => new Code(${code}, ${arity}${now === undefined || last === 0 ? (by === undefined ? "" : ", undefined") : `, (${own.slice(0, arity).map((_, i) => `a${i}`).join(", ")}) => { ${own.slice(arity).map((e, i) => `const a${arity + i} = seen(${e});`).join(" ")} return ${now}; }`}${by === undefined ? "" : `, undefined, ${by}`})`;
}
/** Code for deep recursion that needs a value which may be put off. `open`: gives that value, or what is to be yielded for it. */
const awaited = (open: string): string => `((q = ${open}) instanceof Thunk ? (yield q) : q)`;
function entered(f: Func, deep?: ReadonlySet<Func>): { readonly own: readonly string[]; readonly args: readonly string[] } {
  const own = Array.from({ length: f.arity }, (_, i) => `e${i}`);
  const args = own.map((e, i) => {
    const x = deep === undefined ? `F(${e})` : awaited(`open(${e})`);
    return f.lazy.has(i) ? e : as(f.params[i] !== "any" && f.carries.has(i) ? `U(${x})` : x, "any", f.params[i]);
  });
  return { own, args };
}

type Held = ReadonlySet<Binding>;
/** How much more code may be written to work something out early. `given`: for `now`, where the parameters are what it is given. `near`: for what a function made here reads, in which no function is made. */
interface Room { left: number; readonly given?: boolean; readonly near?: boolean }
const NONE: Held = new Set();
/** Where a value goes: it is the function's, or it is put in a variable. */
type Sink = "return" | Binding;

function func(f: Func, mode: Mode, shared: Shared, nows: Map<Func, string>): string {
  const memo = new Map<Binding, Needs>();
  /** What counts a claim that holds, where claims are counted. */
  const counted = (site: object | undefined, put: (count: string) => string): string | undefined => (site === undefined ? undefined : put(`T(${shared.claims.number(site)})`));
  const reading = new Map<Binding, ReadonlySet<Binding>>();
  /** The bindings with a variable, those that may have a value already, and those with a function that evaluates them where first needed. */
  const variables = new Set<Binding>();
  const begun = new Set<Binding>();
  const later = new Map<Binding, string>();
  /** Above 0 while such a function is made. It runs at any time, also after what is made only after it here: so all it evaluates may have a value already. */
  let inLater = 0;
  let [loops, closes] = [false, false];
  /** The variables for what was around an argument. */
  let places = 0;

  /** True in code for deep recursion, and there what a call of this function gives, or what a value put off gives. */
  const deep = shared.deep !== undefined;
  const result = (callee: Func, call: string): string => (shared.deep?.has(callee) ? `(yield ${call})` : call);
  const giving = (n: Node): Kind | "word" | undefined => givesOf(n, f);

  /** Code of a value without the fields it may carry. */
  const content = (n: Node, code: string): string => (carriesOf(n, f) ? `U(${code})` : code);
  const bare = (n: Node, held: Held): string => content(n, expr(n, "any", held));

  /** Code that tells, while it runs, what stands around what it evaluates (`around` in infer.ts), for where that waits. */
  const holding = (as: "fork" | "use" | undefined, code: string): string => (as === undefined ? code : `(HOLD.${as}s++, q = ${code}, HOLD.${as}s--, q)`);
  /** An argument of an expression, evaluated. */
  const arg = (n: Node, i: number, want: Kind, held: Held): string => {
    const a = partsOf(n)[i];
    if (!f.loud || !mayPerform(a, f)) return expr(a, want, held);
    const as = around(n, i, f);
    const names = as === "fork" ? namesAfter(n, i, f)?.filter((b) => !held.has(b)) : undefined;
    if (names === undefined) return holding(as, expr(a, want, held));
    // Those worked out by now give the machine nothing to do.
    names.forEach((b) => variables.add(b));
    const w = `w${places++}`;
    return `(HOLD.uses++, ${w} = HOLD.forks, HOLD.forks += ${names.length === 0 ? "0" : `${names.map((b) => `v${b.id} === undefined`).join(" || ")} ? 1 : 0`}, q = ${expr(a, want, held)}, HOLD.forks = ${w}, HOLD.uses--, q)`;
  };
  /** An expression that evaluates what it is given in its own way, or runs code not known here. */
  const inFull = (n: Node, code: string): string => (f.loud && (n.op !== "perform" ? mayPerform(n, f) : n.args.some((a) => mayPerform(a, f))) ? holding("fork", code) : code);
  const bareArg = (n: Node, i: number, held: Held): string => content(partsOf(n)[i], arg(n, i, "any", held));

  /** An expression evaluated, as code of this kind. */
  const expr = (n: Node, want: Kind, held: Held): string => {
    const to = (code: string, from: Kind): string => as(from === "any" && want !== "any" ? content(n, code) : code, from, want);
    switch (n.op) {
      case "word": return literal(n.bits, want, mode);
      case "text": return to(quoted(n.bytes), "text");
      case "truth": return to(String(n.value), "bool");
      case "symbol": return to(`k${shared.symbol(n.symbol)}`, "any");
      case "function": return to(n.args.length === 0 ? `m${n.func.id}` : made(n, n.args.map((a, i) => handed(n.func, n.func.arity + i, a, held)), held), "any");
      case "constant": return to(`h${n.func.id}()`, "any");
      case "structure": {
        const args = n.args.map((a) => quiet(a, held)).join(", ");
        return to(n.keys === undefined ? `new List([${args}])` : `new ${shared.shape(n.keys)}(${args})`, "any");
      }
      case "param": return to(f.lazy.has(n.index) ? `(p${n.index} = ${deep ? awaited(`open(p${n.index})`) : `F(p${n.index})`})` : `p${n.index}`, f.params[n.index]);
      case "bound": {
        variables.add(n.binding);
        return to(held.has(n.binding) ? `v${n.binding.id}` : askedFor(n.binding), n.binding.kind);
      }
      case "prim": {
        const [takes, gives] = PRIMITIVES[n.name];
        return to(prim(n.name, n.args.map((_, i) => arg(n, i, takes[i], held)), mode), gives);
      }
      case "same": {
        const [a, b] = n.args;
        if (b.op === "symbol") return to(`sameSymbol(${arg(n, 0, "any", held)}, ${expr(b, "any", held)})`, "bool");
        if (a.op === "symbol") return to(`sameSymbol(${arg(n, 1, "any", held)}, ${expr(a, "any", held)})`, "bool");
        const [x, y] = [giving(a), giving(b)];
        const kind = x === "word" ? y : y === "word" ? x : x === y ? x : "any";
        // A text longer than eight bytes costs steps to compare.
        if (kind === "text" && !n.args.some((x) => x.op === "text" && x.bytes.length < 8)) return to(`sameText(${arg(n, 0, kind, held)}, ${arg(n, 1, kind, held)})`, "bool");
        if (kind === "int" || kind === "text" || kind === "bool") return to(`(${arg(n, 0, kind, held)} === ${arg(n, 1, kind, held)})`, "bool");
        // Equality is of bits: zero is not minus zero, and what is not a number is itself.
        if (kind === "float") return to(`Object.is(${arg(n, 0, kind, held)}, ${arg(n, 1, kind, held)})`, "bool");
        return to(inFull(n, `same(${bare(a, held)}, ${bare(b, held)})`), "bool");
      }
      case "get": {
        const [o, key] = n.args;
        if (key.op === "symbol") {
          const i = shared.symbol(key.symbol);
          shared.read.add(i);
          return to(deep ? awaited(`open${i}(${bareArg(n, 0, held)})`) : `get${i}(${bareArg(n, 0, held)})`, "any");
        }
        return to(deep ? awaited(`entryOpen(${bareArg(n, 0, held)}, ${bareArg(n, 1, held)})`) : `get(${bareArg(n, 0, held)}, ${bareArg(n, 1, held)})`, "any");
      }
      case "count": return to(mode === "numbers" ? `count(${bareArg(n, 0, held)})` : `BigInt(count(${bareArg(n, 0, held)}))`, "int");
      case "kind": return to(`kind(${bareArg(n, 0, held)})`, "any");
      case "spelling": return to(`spelled(${bareArg(n, 0, held)})`, "text");
      case "key": return to(`keyAt(${bareArg(n, 0, held)}, ${arg(n, 1, "int", held)})`, "any");
      case "put": return to(`added(${bareArg(n, 0, held)}, ${bareArg(n, 1, held)}, ${quiet(n.args[2], held)})`, "any");
      case "write": {
        const [x, e] = n.args;
        const plain = x.op === "structure" || x.op === "function" || /^(int|float|bool|text)$/.test(giving(x) ?? "");
        const [code, field] = [expr(x, "any", held), `k${shared.symbol(n.field)}`];
        return to(plain ? `new Carrying(${code}, ${field}, ${quiet(e, held)}, undefined)` : `carry(${code}, ${field}, ${quiet(e, held)})`, "any");
      }
      case "carried": return to(`((q = ${deep ? "heldOpen" : "heldIn"}(${expr(n.args[0], "any", held)}, ${expr(n.args[1], "any", held)})) !== undefined ? ${deep ? "q instanceof Thunk ? (yield q) : q" : "q"} : ${expr(n.args[2], "any", held)})`, "any");
      case "if": return `(${arg(n, 0, "bool", held)} ? ${expr(n.args[1], want, held)} : ${expr(n.args[2], want, held)})`;
      case "claim": return `(${arg(n, 0, "bool", held)} ? ${counted(n.site, (t) => `(${t}, ${expr(n.args[1], want, held)})`) ?? expr(n.args[1], want, held)} : R())`;
      case "after": return `(${arg(n, 0, "any", held)}, ${expr(n.args[1], want, held)})`;
      case "call": return to(result(n.callee, `f${n.callee.id}(${n.args.map((a, i) => handed(n.callee, i, a, held)).join(", ")})`), n.callee.result);
      case "apply": return to(inFull(n, `${deep ? "(yield called" : "code"}(${n.probe === undefined ? bare(n.args[0], held) : `probed(${bare(n.args[0], held)}, ${n.args.length - 1}, ${n.probe})`}, ${n.args.length - 1})(${n.args.slice(1).map((a) => quiet(a, held)).join(", ")})${deep ? ")" : ""}`), "any");
      case "spread": return to(inFull(n, `${deep ? "(yield spreadDeep" : "spread"}(${bare(n.args[0], held)}, ${bare(n.args[1], held)})${deep ? ")" : ""}`), "any");
      case "let": return expr(n.body, want, held);
      case "perform": return to(`perform(${shared.effect(n.by)}, [${n.args.map((a) => expr(a, "any", held)).join(", ")}])`, "any");
      case "stop": return expr(n.args[0], want, held);
      case "late": return to("L()", "any");
      case "refuse": case "given": return "R()";
      case "rest": throw new Error("what is left stands inside something");
    }
  };
  /** A function as a value. What it reads of this one is read when it is called. */
  const made = (n: Extract<Node, { op: "function" }>, captured: readonly string[], held: Held): string => {
    closes = true;
    return codeOf(n.func, captured, undefined, f.leftOf === undefined ? undefined : leftBy(n, held), n.args.map((a) => near(a, held)), shared.deep);
  };
  /** What a function made here reads, where it is at hand when that is called. A name may have been worked out by then. */
  const near = (a: Node, held: Held): string => {
    // A name that holds a function gives it at once. It may be the one made here, so its name is asked, and not what it is.
    if (a.op === "bound" && harmless(a, f)) return held.has(a.binding) ? expr(a, "any", held) : `${asked(a.binding)}()`;
    const at = ready(a, held, { left: 24, near: true }) ?? "undefined";
    if (a.op !== "bound" || held.has(a.binding)) return at;
    variables.add(a.binding);
    return `v${a.binding.id} !== undefined ? ${as(`v${a.binding.id}`, a.binding.kind, "any")} : ${at}`;
  };
  const handed = (callee: Func, i: number, a: Node, held: Held): string => (callee.lazy.has(i) ? put(a, held) : expr(a, callee.params[i], held));

  /** An expression nothing may need: its value where that is at hand, and otherwise what evaluates it. */
  /** What is put in a structure, or handed to a function not known here, may be read where the machine reads it later: evaluating it is to perform nothing, but where all code is wary of that. */
  const quiet = (n: Node, held: Held): string => {
    if (!f.loud || f.wary || !mayPerform(n, f)) return put(n, held);
    const code = put(n, held);
    return `hushed(${code})`;
  };
  const put = (n: Node, held: Held): string => {
    if (n.op === "param" && f.lazy.has(n.index)) return `p${n.index}`;
    if (n.op === "let") return put(n.body, held);
    if (harmless(n, f) || (n.op === "bound" && held.has(n.binding))) return expr(n, "any", held);
    const at = ready(n, held, { left: 24 });
    closes = true;
    let off: string;
    if (n.op === "bound") {
      const b = (variables.add(n.binding), asked(n.binding));
      const value = expr(n, "any", held);
      if (value.includes("yield")) off = n.binding.kind !== "float" ? `new Thunk(${b}, d${n.binding.id})` : `put_off(function* () { return ${value}; }, () => ${b})`;
      else off = n.binding.kind !== "float" ? `new Thunk(${b})` : `new Thunk((w) => w ? ${b} : ${value})`;
    } else {
      const evaluated = expr(n, "any", held);
      if (f.loud && mayPerform(n, f)) {
        // Where the call may stop so that this is still to be made (`from` in HOLD).
        const value = `{ const was = HOLD.from; if (HOLD.forks === 0) HOLD.from = s; const x = ${evaluated}; HOLD.from = was; return x; }`;
        const left = f.leftOf === undefined ? undefined : leftBy(n, held);
        off = `((s) => ${evaluated.includes("yield") ? `put_off(function* () ${value}${left === undefined ? "" : `, () => ${left}`})` : left === undefined ? `new Thunk(() => ${value})` : `new Thunk((w) => { if (w) return ${left}; ${value} })`})(STOP.n)`;
        // What it reads that is at hand is worked out now: it then stands in the way of nothing.
        const now = [...readsOf(n)].filter((b) => !held.has(b) && !harmless(b.value, f) && givesOf(b.value, f) === b.kind && b.kind !== "float").flatMap((b) => {
          const code = ready(b.value, held, { left: 24 });
          return code === undefined ? [] : [(variables.add(b), begun.add(b), `v${b.id} === undefined && (v${b.id} = ${code})`)];
        });
        if (now.length > 0) off = `(${now.join(", ")}, ${off})`;
      } else if (evaluated.includes("yield")) off = `put_off(function* () { return ${evaluated}; }${f.leftOf === undefined ? "" : `, () => ${leftBy(n, held)}`})`;
      else off = f.leftOf === undefined ? `new Thunk(() => ${evaluated})` : `new Thunk((w) => w ? ${leftBy(n, held)} : ${evaluated})`;
    }
    return at === undefined ? off : at.includes("seen(") ? `((MISS.n = 0, q = ${at}) !== undefined ? q : late(MISS.n, ${off}))` : `((q = ${at}) !== undefined ? q : ${off})`;
  };

  /** Code of what is left of an expression that is not evaluated, for the machine; or undefined where it cannot have it. */
  const leftBy = (n: Node, held: Held): string => {
    if (n.op === "constant") {
      const part = n.func.source ?? n.func.asked;
      return part === undefined ? "undefined" : `new Leave(lefts[${shared.left({ part })}], [])`;
    }
    const it = f.leftOf?.(n);
    return it === undefined ? "undefined" : `new Leave(lefts[${shared.left(it.left)}], [${it.reads.map((a) => readBy(a, held)).join(", ")}])`;
  };
  /** What such a part reads: a value, or for a binding not worked out yet the function that evaluates it, which stands for it wherever it is read. */
  const readBy = (a: Node, held: Held): string => {
    if (a.op !== "bound" || held.has(a.binding)) return put(a, held);
    variables.add(a.binding);
    return asked(a.binding);
  };

  /** Code that gives a value of kind "any" where it is at hand, and undefined where it is not. It evaluates nothing that may run long or refuse. */
  const ready = (n: Node, held: Held, room: Room): string | undefined => {
    if (--room.left < 0) return undefined;
    /** The values of these, without the fields they carry. */
    const parts = (of: readonly Node[]): string[] | undefined => {
      const all = of.map((x) => {
        const code = ready(x, held, room);
        return code && content(x, code);
      });
      return all.every((x) => x !== undefined) ? (all as string[]) : undefined;
    };
    switch (n.op) {
      case "function": {
        if (n.args.length === 0 || !(room.given || room.near)) return expr(n, "any", held);
        return room.near ? undefined : madeEarly(n, held, room);
      }
      case "word": case "text": case "truth": case "symbol": return expr(n, "any", held);
      case "constant": return `c${n.func.id}`;
      case "param":
        if (room.given) return f.params[n.index] !== "any" && f.carries.has(n.index) ? `U(a${n.index})` : `a${n.index}`;
        return f.lazy.has(n.index) ? `seen(p${n.index})` : expr(n, "any", held);
      case "bound": return held.has(n.binding) ? expr(n, "any", held) : ready(n.binding.value, held, room);
      case "let": return ready(n.body, held, room);
      case "stop": return ready(n.args[0], held, room);
      case "get": {
        if (n.args[1].op !== "symbol") {
          const all = parts(n.args);
          return all && `itemSeen(${all.join(", ")})`;
        }
        const o = ready(n.args[0], held, room);
        const i = shared.symbol(n.args[1].symbol);
        shared.read.add(i);
        return o === undefined ? undefined : `seen${i}(${content(n.args[0], o)})`;
      }
      case "structure": {
        // Its entries are at hand all of them. Where one is not it would be put off by what is given here, and that may be gone.
        const all = n.args.map((a) => ready(a, held, room));
        if (all.length === 0 || !all.every((x) => x !== undefined)) return undefined;
        const names = all.map((_, i) => `x${i}`).join(", ");
        return `allSeen((${names}) => ${n.keys === undefined ? `new List([${names}])` : `new ${shared.shape(n.keys)}(${names})`}, ${all.join(", ")})`;
      }
      case "if": {
        const [c, a, b] = [parts([n.args[0]]), ready(n.args[1], held, room), ready(n.args[2], held, room)];
        // Only the branch taken is worked out: the other may call the function again.
        return c === undefined || (a === undefined && b === undefined) ? undefined : `((q = ${c[0]}) === true ? ${a} : q === false ? ${b} : undefined)`;
      }
      case "write": {
        if (room.given) return undefined;
        const x = ready(n.args[0], held, room);
        return x === undefined ? undefined : `carrySeen(${x}, k${shared.symbol(n.field)}, ${put(n.args[1], held)})`;
      }
      case "carried": {
        if (n.args[1].op !== "symbol") return undefined;
        const [x, e] = [ready(n.args[0], held, room), ready(n.args[2], held, room)];
        return x === undefined || e === undefined ? undefined : `heldSeen(${x}, ${expr(n.args[1], "any", held)}, ${e})`;
      }
      case "apply": {
        const to = parts([n.args[0]]);
        return to && `${room.given ? "nextOf" : "nowOf"}(${to[0]}, ${n.args.length - 1}${room.given ? "" : `, ${shared.place()}`})(${n.args.slice(1).map((a) => ready(a, held, room) ?? "undefined").join(", ")})`;
      }
      case "call": {
        shared.early.add(n.callee);
        return `${room.given ? "next" : "first"}(n${n.callee.id}${room.given ? "" : `, ${shared.place()}`})(${n.args.map((a) => ready(a, held, room) ?? "undefined").join(", ")})`;
      }
      case "same": {
        const all = parts(n.args);
        return all && `sameSeen(${all.join(", ")})`;
      }
      case "prim": {
        if (n.name === "join") {
          const all = parts(n.args);
          return all && `joinSeen(${all.join(", ")})`;
        }
        if (n.name === "int.float" || n.name === "int.neg") {
          const all = parts(n.args);
          return all && `intSeen(${mode === "numbers" ? "0" : "0n"}, ${all[0]}, (a, b) => ${n.name === "int.neg" ? "a - b" : `new Float(Number(b))`})`;
        }
        const [of, op] = n.name.split(".");
        if (!/^(add|sub|mul|div|mod|lt|gt|le|ge)$/.test(op ?? "")) return undefined;
        const all = parts(n.args);
        if (all === undefined) return undefined;
        const gives = PRIMITIVES[n.name][1];
        // By zero it is not at hand: that is refused only where it is needed.
        const e = of === "int" && (op === "div" || op === "mod") ? `b == 0 ? undefined : ${op === "div" ? "D" : "M"}(a, b)` : `a ${JS[op]} b${of === "int" && op === "mul" && mode === "numbers" ? " + 0" : ""}`;
        return `${of}Seen(${all.join(", ")}, (a, b) => ${gives === "float" ? `new Float(${e})` : e})`;
      }
      default: return undefined;
    }
  };

  /** A function made where a call of this one is worked out early: only where all it reads is at hand, and of the kind it is read as. */
  const madeEarly = (n: Extract<Node, { op: "function" }>, held: Held, room: Room): string | undefined => {
    const left = f.leftOf?.(n);
    const [captured, reads] = [n.args, left?.reads ?? []].map((of) => of.map((a) => ready(a, held, room)));
    if ([...captured, ...reads].includes(undefined)) return undefined;
    const kinds = n.func.params.slice(n.func.arity);
    const [xs, ys] = [captured.map((_, i) => `x${i}`), reads.map((_, i) => `y${i}`)];
    const itself = f.leftOf === undefined ? undefined : left === undefined ? "undefined" : `new Leave(lefts[${shared.left(left.left)}], [${ys.join(", ")}])`;
    const made = codeOf(n.func, xs.map((x, i) => (kinds[i] === "float" ? `${x}.x` : x)), undefined, itself, xs, shared.deep);
    const all = captured.map((x, i) => (kinds[i] === "any" ? x : `${kinds[i]}Only(${n.func.carries.has(n.func.arity + i) ? `U(${x})` : x})`));
    return `allSeen((${[...xs, ...ys].join(", ")}) => ${made}, ${[...all, ...reads].join(", ")})`;
  };

  /** The name of the function that evaluates a binding where it is first needed. */
  const asked = (b: Binding): string => {
    if (!later.has(b)) {
      later.set(b, "");
      closes = true;
      begun.add(b);
      inLater++;
      const value = run(b.value, NONE, "      ", b);
      inLater--;
      const left = f.leftOf === undefined ? "" : `if (w) return v${b.id} !== undefined ? ${as(`v${b.id}`, b.kind, "any")} : ${leftBy(b.value, NONE)}; `;
      if (value.includes("yield")) {
        waiting.add(b);
        later.set(b, `    const d${b.id} = function* () {\n      if (v${b.id} !== undefined) return v${b.id};\n${value}      return v${b.id};\n    };\n    const b${b.id} = (w) => { ${left}return v${b.id} !== undefined ? v${b.id} : drive(d${b.id}()); };\n`);
      } else later.set(b, `    const b${b.id} = (${f.leftOf === undefined ? "" : "w"}) => {\n${f.leftOf === undefined ? "" : `      ${left}\n`}      if (v${b.id} !== undefined) return v${b.id};\n${value}      return v${b.id};\n    };\n`);
    }
    return `b${b.id}`;
  };
  const waiting = new Set<Binding>();
  /** The value of such a binding. While its function is made, whether that waits is not known yet: then it does where it may. */
  const askedFor = (b: Binding): string => {
    const by = asked(b);
    return deep && (waiting.has(b) || (later.get(b) === "" && mayWait(b))) ? `(yield d${b.id}())` : `${by}()`;
  };
  const mayWait = (b: Binding): boolean => [b, ...reads(b)].some((x) => waits(x.value, f, shared.deep as ReadonlySet<Func>));
  /** The names an expression reads itself. */
  const readsOf = (n: Node): ReadonlySet<Binding> => {
    const out = new Set<Binding>();
    const walk = (x: Node): void => {
      if (x.op === "bound") out.add(x.binding);
      else partsOf(x).forEach(walk);
    };
    walk(n);
    return out;
  };
  /** The bindings a binding's value reads, and what those read. */
  const reads = (b: Binding): ReadonlySet<Binding> => {
    const known = reading.get(b);
    if (known !== undefined) return known;
    const out = new Set<Binding>();
    const walk = (n: Node): void => {
      if (n.op === "bound" && !out.has(n.binding)) {
        out.add(n.binding);
        walk(n.binding.value);
      }
      partsOf(n).forEach(walk);
    };
    walk(b.value);
    reading.set(b, out);
    return out;
  };

  /** Gives what is left of the function to the machine. */
  const leaving = (left: Left, reads: readonly Node[], held: Held): string => {
    const values = reads.map((a) => {
      if (a.op !== "bound" || held.has(a.binding)) return put(a, held);
      variables.add(a.binding);
      // What was put off may read it too, and then both must have the same.
      return later.has(a.binding) ? `b${a.binding.id}` : `(v${a.binding.id} === undefined ? undefined : ${as(`v${a.binding.id}`, a.binding.kind, "any")})`;
    });
    return `throw new Leave(lefts[${shared.left(left)}], [${values.join(", ")}]);\n`;
  };

  /** Statements that evaluate an expression and put its value where it goes. */
  const run = (n: Node, before: Held, pad: string, sink: Sink): string => {
    // What is worked out ahead for what follows comes after the place to stop: nothing is lost there.
    if (n.op === "stop") return `${f.outermost && mayPerform(n.next, f) && !(n.next.op === "call" && n.next.callee.outermost && !n.next.args.some((a) => mayPerform(a, f))) ? `${pad}if (stops()) ${leaving(n.left, n.args.slice(1), before)}` : ""}${run(n.args[0], before, pad, sink)}`;
    // What it surely needs is evaluated first, each after what it reads.
    const needs = needsOf(n, f, memo);
    // One that performs does so in its place: before all else only where it is what comes first.
    const first = f.loud ? firstOf(n) : undefined;
    const waitsFor = (b: Binding): boolean => b.performs && b !== first;
    const held = new Set(before);
    const working = new Set<Binding>();
    let text = "";
    const work = (b: Binding): void => {
      if (held.has(b) || b === sink || working.has(b)) return;
      working.add(b);
      if (needs !== "all") for (const r of reads(b)) if (needs.has(r) && !r.performs) work(r);
      if (held.has(b)) return;
      variables.add(b);
      const known = inLater > 0 || begun.has(b);
      begun.add(b);
      const by = b === first && b.performs ? aroundFirst(n, f) : undefined;
      const code = run(b.value, held, known ? pad + "  " : pad, b);
      const kept = by === undefined ? code : `${pad}HOLD.${by}s++;\n${code}${pad}HOLD.${by}s--;\n`;
      text += known ? `${pad}if (v${b.id} === undefined) {\n${kept}${pad}}\n` : kept;
      held.add(b);
    };
    if (needs !== "all") for (const b of needs) if (typeof b !== "number" && !waitsFor(b)) work(b);
    return text + last(n, held, pad, sink);
  };
  const last = (n: Node, held: Held, pad: string, sink: Sink): string => {
    if (n.op === "let") return last(n.body, held, pad, sink);
    if (n.op === "if") return `${pad}if (${arg(n, 0, "bool", held)}) {\n${run(n.args[1], held, pad + "  ", sink)}${pad}} else {\n${run(n.args[2], held, pad + "  ", sink)}${pad}}\n`;
    if (n.op === "claim") return `${pad}if (!${arg(n, 0, "bool", held)}) R();\n${counted(n.site, (t) => `${pad}${t};\n`) ?? ""}${run(n.args[1], held, pad, sink)}`;
    if (n.op === "after") return `${pad}${arg(n, 0, "any", held)};\n${run(n.args[1], held, pad, sink)}`;
    if (n.op === "stop") return run(n, held, pad, sink);
    if (n.op === "rest") return pad + leaving(n.left, n.args.slice(0, n.reads), held);
    if (sink !== "return") return `${pad}v${sink.id} = ${expr(n, sink.kind, held)};\n`;
    if (n.op === "call" && n.callee === f) {
      // A call of itself as its value goes round: no room is taken for each turn.
      loops = true;
      const changed = n.args.flatMap((a, i) => (a.op === "param" && a.index === i ? [] : [i]));
      return `${changed.map((i) => `${pad}const t${i} = ${handed(f, i, n.args[i], held)};\n`).join("")}${changed.map((i) => `${pad}\0${i} = t${i};\n`).join("")}${pad}continue L;\n`;
    }
    return `${pad}return ${expr(n, f.result, held)};\n`;
  };

  const body = run(f.body, NONE, "    ", "return");
  const early = (): string | undefined => ready(f.body, NONE, { left: 24, given: true });
  shared.earlyOf.set(f, early);
  const now = f.asValue && f.captures.length === 0 ? early() : undefined;
  if (now !== undefined) nows.set(f, now);
  if (f.asValue && f.captures.length > 0) shared.early.add(f);
  const whole = shared.deep?.has(f) ? `drive(f${f.id}())` : `f${f.id}()`;
  // Where something evaluated later reads the parameters, each turn has its own.
  const own = loops && closes;
  const names = f.params.map((_, i) => i);
  return [
    `// ${f.name.replace(/[^\w. ()-]/g, "?")}`,
    `function${shared.deep?.has(f) ? "*" : ""} f${f.id}(${names.map((i) => (own ? `a${i}` : `p${i}`)).join(", ")}) {`,
    // A step for each call and each turn. A constant is no call.
    ...(f.loud && f.outermost && f.id !== 0 ? [`  STOP.into = ${f.probed ? "STOP.n + 1" : "0"};`] : []),
    `  ${loops ? "L: for (;;) " : ""}{${f.constant ? "" : " if (--FUEL.n < 0) FUEL.more();"}`,
    ...(own && names.length > 0 ? [`    let ${names.map((i) => `p${i} = a${i}`).join(", ")};`] : []),
    ...(places > 0 ? [`    let ${Array.from({ length: places }, (_, i) => `w${i}`).join(", ")};`] : []),
    ...(variables.size > 0 ? [`    let ${[...variables].map((b) => `v${b.id}`).join(", ")};`] : []),
    [...later.values()].join("") + body.replaceAll("\0", own ? "a" : "p") + "  }",
    "}",
    ...(f.asked !== undefined ? [`let c${f.id};\nfunction h${f.id}() { return c${f.id} !== undefined ? c${f.id} : (c${f.id} = kept(() => asked(${f.id}))); }`]
      : f.each ? [`let c${f.id};\nfunction h${f.id}() { return ${whole}; }`]
      : f.constant ? [`let c${f.id};\nfunction h${f.id}() { return c${f.id} !== undefined ? c${f.id} : (c${f.id} = kept(() => ${f.source !== undefined ? `from(${whole}, sources[${f.id}])` : whole})); }`]
      : []),
    ...(f.asValue && f.captures.length === 0 ? [`const m${f.id} = ${codeOf(f, [], now, f.itself && `new Leave(lefts[${shared.left(f.itself)}], [])`, undefined, shared.deep)};`] : []),
  ].join("\n");
}

/** True where an expression may wait for a call or for a value put off, apart from what the names it reads stand for. */
function waits(n: Node, f: Func, deep: ReadonlySet<Func>): boolean {
  return n.op === "get" || n.op === "carried" || n.op === "apply" || n.op === "spread" || (n.op === "param" && f.lazy.has(n.index)) || (n.op === "call" && deep.has(n.callee)) || partsOf(n).some((x) => waits(x, f, deep));
}
/** The functions that are generators in code for deep recursion: those that may wait for a value put off, or call themselves, and those that call such a one. */
function deepOf(funcs: readonly Func[]): ReadonlySet<Func> {
  const deep = new Set<Func>();
  const calls = new Map<Func, ReadonlySet<Func>>();
  for (const f of funcs) {
    const [to, met] = [new Set<Func>(), new Set<Binding>()];
    const walk = (n: Node): void => {
      if (n.op === "call") to.add(n.callee);
      if (n.op === "get" || n.op === "carried" || n.op === "apply" || n.op === "spread" || (n.op === "param" && f.lazy.has(n.index))) deep.add(f);
      if (n.op === "bound" && !met.has(n.binding)) {
        met.add(n.binding);
        walk(n.binding.value);
      }
      partsOf(n).forEach(walk);
    };
    walk(f.body);
    calls.set(f, to);
  }
  for (const f of funcs) {
    const all = new Set(calls.get(f));
    for (const g of all) calls.get(g)?.forEach((h) => all.add(h));
    if (all.has(f)) deep.add(f);
  }
  for (let size = -1; size !== deep.size; ) {
    size = deep.size;
    for (const f of funcs) if ([...calls.get(f) as ReadonlySet<Func>].some((g) => deep.has(g))) deep.add(f);
  }
  return deep;
}

export interface Emitted {
  /** The text of a function body that takes RT, the runtime (runtime-js.ts), and HOST. It gives the first of the functions, as it is called, as a value, and as what makes a value of it from its last parameters. */
  readonly text: string;
  /** HOST.constants: the symbols, numbered (Symbols). */
  readonly symbols: readonly object[];
  /** HOST.asked gives what the machine has for a constant, by the number of its function. */
  /** HOST.lasting.n is more than 0 while one is worked out, as it is kept for all calls. */
  /** HOST.sources: for each function that is a constant, what the kernel evaluates to the same value. */
  readonly sources: readonly (object | undefined)[];
  /** HOST.lefts: the parts left to the machine. HOST.Leave is thrown with one, and the values it reads. */
  readonly lefts: readonly Left[];
  /** What HOST.perform performs, by its number. */
  readonly effects: readonly object[];
}
/** `forDeep`: made of generators, so that recursion takes no room on the host's stack. It is slower. `symbols` and `claims`: how those already compiled on the same runtime number them. `last`: how many parameters `closed` takes. */
export function emitJs(funcs: readonly Func[], mode: Mode, symbols = new Symbols(), claims = new Symbols(), last = 0, forDeep = false): Emitted {
  const shared = new Shared(symbols, claims, forDeep ? deepOf(funcs) : undefined);
  const nows = new Map<Func, string>();
  const text = funcs.map((f) => func(f, mode, shared, nows)).join("\n");
  // What is worked out early may itself call others so, which are met on the way.
  const early = [...function* () {
    for (const f of shared.early) {
      const now = shared.earlyOf.get(f)?.();
      yield `const n${f.id} = ${now === undefined ? "undefined" : `(${f.params.map((_, i) => `a${i}`).join(", ")}) => ${now}`};\n`;
    }
  }()].join("");
  const now = nows.get(funcs[0]);
  const head = `"use strict";\nconst { ${runtimeNames(mode).join(", ")} } = RT;\nconst { constants, sources, asked, lefts, Leave, lasting, perform, probed, HOLD, STOP } = HOST;\nlet q;\n// Works a constant out.\nfunction kept(f) { lasting.n++; try { return f(); } finally { lasting.n--; } }\n`;
  return { symbols: symbols.all, lefts: shared.lefts, effects: shared.effects, sources: funcs.map((f) => f.source), text: `${head}${shared.text()}\n${text}\n${early}return { run: ${shared.deep?.has(funcs[0]) ? "(...args) => drive(f0(...args))" : "f0"}, value: ${codeOf(funcs[0], [], now, undefined, undefined, shared.deep)}, closed: ${closedOver(funcs[0], last, now, shared.deep)} };\n` };
}
