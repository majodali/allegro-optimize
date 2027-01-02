// Compiles a function of the kernel to JavaScript, and calls it.
//
// The function is run on JavaScript numbers first; where an integer leaves what they hold
// exactly, again on BigInt; where the host's stack runs out, again as generators; and where it refuses, on the
// machine, whose answer then stands. Running it again is right because it is pure.
//
// `compile` is for a host, `entry` for the machine (enter.ts). A host is answered with every entry of a
// structure worked out. The machine is not: an entry nothing has read may never end, or be refuted.
//
// Compiled code counts its steps, and a budget ends it (`Fuel`). Not yet: it tells no observer of the
// claims it decides. Called by the machine it counts them (`told`).

import { Refusal, type Kernel, type Limits, type PrimitiveContext, type Rest, type Value } from "../next/kernel/interface.js";
import { PutOff, Remaining, type Lent } from "../next/kernel/machine-enter.js";
import { Bits, CellV, Fn, Expr, KernelPrim, Lazy, NameRef, Param, Prim, Quoted, ScopeV, Struct, Sym, type V } from "../next/kernel/values.js";
import { emitJs, Symbols } from "./emit-js.js";
import { apart, type Shape } from "./instances.js";
import { asProbe, givesOf, surelyMeets } from "./infer.js";
import { Binding as Name, Unsupported, type Func, type Kind, type Left, type Node } from "./ir.js";
import { mayClaim, mayPerform } from "./reach.js";
import { bytesText, callingOf, droppedByAll, lower, NAMES, PERFORMS, PRIMITIVE_RESTS } from "./lower.js";
import { MANY, runtime, type Mode } from "./runtime-js.js";

export interface Answer {
  readonly value: Value;
  readonly refuted: boolean;
  /** How the evaluation ended. Compiled code ends "complete", or "limit" where the steps it was given ran out. */
  readonly ended: "complete" | "limit" | "paused";
  readonly by: Mode | "machine";
  /** Where the machine answered: why. */
  readonly why?: string;
}
export interface Compiled {
  readonly ok: true;
  readonly params: readonly Kind[];
  readonly result: Kind;
  source(mode: Mode): string;
  /** Calls it with values already worked out. The steps are for compiled code, and again for the machine where the call goes back to it. */
  call(args: readonly Value[], limits?: Limits): Answer;
}
export interface NotCompiled { readonly ok: false; readonly reason: string }

const INEXACT = { name: "inexact" };
const REFUSE = { name: "refuse" };
/** Thrown where the steps given ran out. */
const SPENT = { name: "spent" };
/**
 * The steps compiled code may take. It counts `n` down itself, one for each function entered and each turn of a
 * loop: a small integer, so that this is fast, filled up again from what else was given.
 */
class Fuel {
  n = 0;
  private rest = 0;
  private given = 0;
  start(steps: number): void {
    this.n = this.given = 0;
    this.rest = steps;
  }
  get used(): number {
    return this.given - this.n;
  }
  /** True while a value is tried that nothing may need (`attempt`). */
  trying = false;
  /** The steps that may go into such values, and how many were taken when they were last added to. */
  private spare = SPARE;
  private seen = 0;
  /** The steps that went into trying such values, in all, and how many were tried. */
  tried = 0;
  tries = 0;
  /**
   * Works out what nothing may need, in few steps: half of those to spare, which grow by one for each four that are taken otherwise. They are not counted.
   * It throws where they do not do.
   */
  attempt(f: () => void): void {
    if (this.trying) return f();
    const { n, used } = this;
    this.spare = Math.min(SPARE, this.spare + Math.max(0, used - this.seen) / 4);
    this.seen = used;
    const some = Math.floor(this.spare / 2);
    if (some < 128) throw TOO_LONG;
    this.trying = true;
    this.n = some;
    try {
      f();
    } finally {
      const took = some - Math.max(0, this.n);
      this.spare -= took;
      this.tried += took;
      this.tries++;
      this.trying = false;
      this.n = n;
    }
  }
  private fill(): void {
    if (this.trying) throw TOO_LONG;
    const some = Math.min(this.rest, 2 ** 30);
    if (!(some > 0)) throw SPENT;
    this.rest -= some;
    this.given += some;
    this.n += some;
  }
  /** Called where the one step just taken was not there. */
  more(): void {
    this.n = 0;
    this.fill();
    this.n--;
  }
  spend(steps: number): void {
    while (steps > this.n) {
      steps -= this.n;
      this.n = 0;
      this.fill();
    }
    this.n -= steps;
  }
}
/** Thrown where a value that nothing may need is not worked out so soon, or by a claim: what is not needed decides none. */
const TOO_LONG = { name: "too long" };
/** So many steps may go into such values before any other is taken. */
const SPARE = 2 ** 18;
/** Thrown where a function comes to what the machine must evaluate, in place of its value: that part, and the values it reads. */
class Leave {
  constructor(readonly left: Left, readonly values: readonly unknown[]) {}
}
/** Thrown where code that knows nothing of fields is given a value that carries some. */
const CARRIES = { name: "carries" };
/** Thrown where code that performs nothing itself calls a function that does: it is compiled again, as code that may. */
const LOUD = { name: "loud" };
/** So many effects are kept of one call that is not over. The machine then goes on with it, and with the calls inside it that are compiled. */
const MOST_SAID = 2 ** 16;
/** Thrown where only the machine can go on: what it needs may wait, or is not compiled. */
const LATE = { name: "late" };
const PLAIN_NAN = 0x7ff8000000000000n;
/** Thrown where what was handed over is not compiled: the call goes to the machine, for this reason. */
class NotHanded {
  constructor(readonly why: string) {}
}
/** What a call that hands over what is not compiled is answered with, and why. */
export const HANDED = "what it was handed is not compiled: ";

interface Carried { readonly value: unknown; readonly name: Sym; readonly held: unknown; readonly rest: Carried | undefined; from: V | undefined }

interface CodeValue { code: (...args: unknown[]) => unknown; readonly arity: number; /** Its value from what is at hand (runtime-js.ts). */ now?: (...args: unknown[]) => unknown; from?: V; /** For one made in compiled code: itself as written, with what it reads. */ readonly left?: () => unknown; /** What gives the generator of a call, in code for deep recursion. */ deep?: (...args: unknown[]) => unknown; /** What it was compiled to, where it was handed over, and for deep recursion. */ made?: Made; madeDeep?: Made; /** What its own values rest on, where that is shared with others. */ reads?: Reads }
/** The keys of a table, which others may share: its own are the first of them. */
/** What is put off (runtime-js.ts). */
interface Put { f: (() => unknown) | null; v: unknown; d: (() => unknown) | undefined; from?: V; stays: boolean; looked: boolean }
interface Keys { readonly names: string[]; readonly keys: Sym[] }
/** The runtime (runtime-js.ts): the classes values are held in, and what reads them. */
interface Runtime {
  readonly Thunk: new (f: () => unknown, d?: () => unknown) => Put;
  readonly Float: new (x: number) => { readonly x: number };
  readonly Structure: new () => { names?: string[]; keys?: Sym[]; [property: string]: unknown };
  readonly Table: new (shape: Keys, items: unknown[], length: number) => { readonly shape: Keys; readonly items: unknown[]; readonly length: number };
  readonly shapeOf: (names: string[], keys: Sym[]) => Keys;
  readonly List: new (items: unknown[]) => { readonly items: unknown[]; readonly length: number };
  readonly Code: new (code: (...args: unknown[]) => unknown, arity: number) => CodeValue;
  readonly F: (x: unknown) => unknown;
  readonly atOnce: (code: CodeValue["code"]) => NonNullable<CodeValue["deep"]>;
  readonly drive: (calls: unknown) => unknown;
  readonly WAITING: { n: number };
  /** A Carrying holds the fields written before its own in `rest`. */
  readonly Carrying: new () => Carried;
  readonly carry: (x: unknown, name: Sym, held: unknown) => Carried;
}
/**
 * What all the code compiled for one kernel shares: a runtime for each way of holding an integer, and how
 * symbols are numbered. A function handed over is compiled once, for code that meets fields or not.
 */
interface World {
  readonly k: Kernel;
  readonly symbols: Symbols;
  /** The claims counted, numbered, and how often each held in the call now answered. */
  readonly claims: Symbols;
  readonly tally: Map<number, number>;
  /** True once something in its answer goes back put off. */
  off: boolean;
  /** The steps left to the call now answered. */
  readonly fuel: Fuel;
  readonly runtimes: Partial<Record<Mode, Runtime>>;
  /** Where the machine calls compiled code: what it lends, and how many functions handed over were compiled of each as written. */
  lent?: Lent;
  /** True where every call is to run as code for deep recursion from the start (`startDeep`). */
  deep?: boolean;
  /** For tests: after each so many effects the run is given up, in one of the ways it may be, and starts again (`startStumbling`). */
  stumbles?: { readonly each: number; n: number };
  /** Only for the tests: no probe finds room on the host's stack, but for one that is code for deep recursion. */
  crowded?: boolean;
  /** How often a call ran again as code for deep recursion. */
  deepened?: number;
  /** True while what is run is code for deep recursion. */
  goesDeep?: boolean;
  readonly instances: WeakMap<Fn, number>;
  /** What the call now answered worked out of what was given back put off before. It is this call's until that is told, and then goes with what it is the value of. */
  /** How often a run looked into a value put off, or tried to: a chain of them is gone through again by each, which its steps do not tell. */
  walked: number;
  readonly working: Map<PutOff, unknown>;
  /** What is kept from one call to the next and holds such a value now: it is to be worked out again by the next. */
  readonly holding: { readonly t: Put; readonly f: Put["f"]; readonly d: Put["d"] }[];
  /** How often each call the machine handed over put off was tried, and how many were worked out. */
  readonly tried: WeakMap<Lazy, number>;
  /** How often a value was read that is this run's alone: of what it worked out of values put off, or of a call the machine has put off. */
  own: number;
  /** The structures and functions this run made of such calls, and what it made of their arguments. Once it is told they are what the machine has too: else that would make its own, and what stands in both be worked out twice. */
  readonly early: { readonly it: Lazy; readonly x: object; readonly args: readonly V[] }[];
  /** More than 0 while a constant of compiled code is worked out. */
  readonly lasting: { n: number };
  /** Who is answered now. */
  asked?: Asked | undefined;
  /** What the instances of a function made in a body are compiled as (instances.ts), by the function as written. */
  readonly shapes: WeakMap<Fn, { readonly shape: Shape; readonly versions: Versions }>;
  /** The probes of functions (`asProbe` in infer.ts), by the parameter that waits; null where there is none. And how many were made of functions made of one as written. */
  readonly probes: WeakMap<Fn, Map<string, Made | null>>;
  readonly probed: WeakMap<Fn, number>;
  /** The structures of the kernel compiled code has met, for each way of holding an integer, with fields or not. */
  readonly kept: Record<Kin, Record<Mode, WeakMap<Struct, Kept>>>;
  /** More than 0 while something is worked out that is to perform nothing. */
  /** `told`: something in it came to nothing where whoever reads it took it for pure. */
  readonly hush: { n: number; told: boolean };
  /** The effects performed or met again in this run, and what they rest on. */
  readonly said: { n: number; readonly rests: Set<Rest> };
  /** The places this run may have stopped at so far, and the one it is to stop at ("stop" in ir.ts). */
  /** `into`: the first of them in the function it is in, where a probe can tell what that one needs (`probed` in ir.ts); 0 where not. */
  readonly stop: { n: number; at: number; into: number };
  /** What stands around what is being evaluated (`around` in infer.ts), each counted. `from`: the last place the run may have stopped at before what is being evaluated was put off; 0 where it was not. */
  readonly hold: Hold;
  readonly handed: Record<Kin, WeakMap<Fn, Partial<Record<Mode, CodeValue>>>>;
}
/** Code that meets fields or not, and that performs or not: a value made for one is not another's. */
type Kin = "plain" | "fields" | "plain loud" | "fields loud" | "plain wary";
const kinOf = ({ fields, loud, wary }: Pick<Made, "fields" | "loud" | "wary">): Kin => (wary ? "plain wary" : `${fields ? "fields" : "plain"}${loud ? " loud" : ""}`);
/** A function made in a body is another one at each call of that body. The first is compiled by itself, and those after it as one. */
export const ALONE = 1;
/** Where they cannot be compiled as one, so many of them are, each by itself, when the machine calls them. */
export const INSTANCES = 4;
const forKinds = <T>(make: () => T): Record<Kin, T> => ({ plain: make(), fields: make(), "plain loud": make(), "fields loud": make(), "plain wary": make() });
const worlds = new WeakMap<Kernel, World>();
const worldOf = (k: Kernel): World => {
  let w = worlds.get(k);
  if (w === undefined) worlds.set(k, (w = { k, symbols: new Symbols(), claims: new Symbols(), tally: new Map(), off: false, fuel: new Fuel(), runtimes: {}, instances: new WeakMap(), walked: 0, working: new Map(), holding: [], early: [], tried: new WeakMap(), own: 0, lasting: { n: 0 }, shapes: new WeakMap(), probes: new WeakMap(), probed: new WeakMap(), hush: { n: 0, told: false }, said: { n: 0, rests: new Set() }, stop: { n: 0, at: Infinity, into: 0 }, hold: { uses: 0, forks: 0, from: 0 }, kept: forKinds(() => ({ numbers: new WeakMap(), bigint: new WeakMap() })), handed: forKinds(() => new WeakMap()) }));
  return w;
};
const isPrimitive = (v: unknown): v is Prim | KernelPrim => v instanceof Prim || v instanceof KernelPrim;
const runtimeOf = (w: World, mode: Mode): Runtime => {
  const named = (name: string): V => (w.k.symbolData(name) as unknown as Quoted).inner;
  const kinds = { bits: named("bits"), symbol: named("symbol"), structure: named("structure"), function: named("function") };
  // Bytes that are no UTF-8 are read as the kernel reads them.
  const symbolNamed = (bytes: string): V => named(new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0))));
  const spelling = (s: Sym): string => bytesText(new TextEncoder().encode(s.fqn));
  const property = (s: Sym): string => `$${w.symbols.number(s)}`;
  const properties = { has: (s: Sym) => w.symbols.has(s), get: property };
  return (w.runtimes[mode] ??= new Function("HOST", runtime(mode))({ INEXACT, REFUSE, Sym, kinds, property, properties, spelling, symbolNamed, isPrimitive, atHand: (v: V) => atHand(w, v), tally: w.tally, fuel: w.fuel, TOO_LONG, stopped, HUSH: w.hush, SAID: w.said, STOP: w.stop, HOLD: w.hold, LATE, blocks }));
};

/** The compiled functions in one way of holding an integer, on the runtime of their kernel. */
interface Made extends Runtime {
  readonly world: World;
  readonly mode: Mode;
  /** True where the code may meet fields. */
  readonly fields: boolean;
  /** True where it may perform effects itself. */
  readonly loud: boolean;
  /** True where what is read in a structure, or given to a function that is a value, may perform too. Such code meets no fields. */
  readonly wary: boolean;
  /** The answer of an effect that gave an empty structure. */
  empty?: unknown;
  /** True for code for deep recursion. */
  readonly deep: boolean;
  readonly funcs: readonly Func[];
  readonly run: (...args: unknown[]) => unknown;
  /** The first function as a value. */
  readonly value: CodeValue;
  /** And as one made from what it is given for its last parameters: the instances of one written function. */
  readonly closed: (...own: unknown[]) => CodeValue;
  /** The property an entry with this key has. */
  readonly property: (s: Sym) => string;
  /** What the call now answered read, and what the constants of this code have read. */
  readonly reads: Reads;
  readonly always: Reads;
}
/** Thrown where an answer would rest on what makes a claim weaker (`weakens`). */
const WEAKER = { name: "weaker" };
/**
 * What an answer rests on: of the values read, and the functions read, which rest on what they are compiled from.
 * What is kept from one call to the next (`Kept`) has one of its own, `shared`: what any call read in it. Two kept
 * structures, one of them in the other, share one, so that this stays a short list.
 */
class Reads {
  readonly rests = new Set<Rest>();
  readonly functions = new Set<CodeValue>();
  /** Those of the kept structures read. */
  readonly kept = new Set<Reads>();
  /** The one this was joined to. */
  private to: Reads | undefined;
  constructor(readonly shared: boolean, private readonly counting: boolean) {}
  get now(): Reads {
    let r: Reads = this;
    while (r.to !== undefined) r = r.to;
    if (r !== this) this.to = r;
    return r;
  }
  get empty(): boolean {
    return this.rests.size === 0 && this.functions.size === 0 && this.kept.size === 0;
  }
  add(r: Rest): void {
    if (this.counting && weakens(r)) throw WEAKER;
    this.now.rests.add(r);
  }
  read(f: CodeValue): void {
    this.now.functions.add(f);
  }
  /** Reads a kept structure too. */
  join(other: Reads): void {
    const [a, b] = [this.now, other.now];
    if (!this.shared) this.kept.add(b);
    else if (a !== b) {
      for (const r of b.rests) a.rests.add(r);
      for (const f of b.functions) a.functions.add(f);
      b.to = a;
    }
  }
  clear(): void {
    this.rests.clear();
    this.functions.clear();
    this.kept.clear();
  }
}
/** A structure as compiled code holds it, kept with the kernel's: made once, with the entries read in it so far. */
interface Kept { readonly x: object; readonly reads: Reads }
const make = (w: World, funcs: readonly Func[], mode: Mode, last = 0, deep = false): Made => {
  const rt = runtimeOf(w, mode);
  const { text, symbols, sources, lefts, effects } = emitJs(funcs, mode, w.symbols, w.claims, last, deep);
  const counting = w.lent !== undefined;
  const always = new Reads(false, counting);
  for (const r of funcs[0].rests) always.rests.add(r as Rest);
  const asked = (i: number): unknown => taken(funcs[i].asked as V, "any", made, always);
  const made: Made = { ...rt, ...new Function("RT", "HOST", text)(rt, { constants: symbols, sources, asked, lefts, Leave, lasting: w.lasting, HOLD: w.hold, STOP: w.stop, perform: (i: number, args: unknown[]) => performed(effects[i] as Prim, args, made), probed: (f: unknown, arity: number, i: number) => probedCode(f, arity, i, made) }), world: w, mode, fields: funcs[0].fields, loud: funcs[0].loud, wary: funcs[0].wary, deep, funcs, property: (s: Sym) => `$${w.symbols.number(s)}`, reads: new Reads(false, counting), always };
  return made;
};

/** Performs an effect, by the machine, in the midst of a call. What it cannot do here the machine does, which then meets again what was performed. */
function performed(by: Prim, args: readonly unknown[], made: Made): unknown {
  const { world: w } = made;
  if (w.fuel.trying) throw TOO_LONG;
  if (w.lent === undefined || w.hush.n > 0 || w.lasting.n > 0) throw new NotHanded("it performs an effect in a value that is put off");
  if (w.said.n >= MOST_SAID) throw new NotHanded("it performs too many effects");
  const had = new Map<unknown, Value>();
  const given_ = args.map((x) => {
    const c = made.fields && x instanceof made.Carrying ? x.value : x;
    if (c instanceof made.Code) throw new NotHanded("it hands an effect a function");
    // The entries of a structure are worked out here, in their order, before the effect is performed: one that performs does so first, and one that refuses or waits leaves the effect undone.
    return given({ k: w.k, whole: w.lent!.structure, had }, c, "any", made) as unknown as V;
  });
  const r = w.lent.perform(by, given_);
  if (r === undefined) throw new NotHanded("the answer of an effect is the machine's to tell");
  w.said.n++;
  w.said.rests.add(r.rest);
  if (w.stumbles !== undefined && ++w.stumbles.n % w.stumbles.each === 0) throw [INEXACT, new RangeError("stumbled"), REFUSE, new NotHanded("it stumbled"), LATE][(w.stumbles.n / w.stumbles.each) % 5];
  // Most give an empty structure, which holds nothing of its own.
  if (r.answer instanceof Struct && r.answer.entries.length === 0 && r.answer.fields === undefined) return (made.empty ??= taken(r.answer, "any", made, made.reads));
  return taken(r.answer, "any", made, made.reads);
}

/**
 * A function handed over, as compiled code holds it: compiled when first called, on the same runtime and
 * for the same fields, and called as it is. Where it is not compiled, the call that was given it goes to the
 * machine when it is first called. It goes back as the function it was.
 */
function handedOver(f: Fn | Prim | KernelPrim, made: Made): CodeValue {
  const { world: w, mode } = made;
  const fn = isPrimitive(f) ? callingOf(f) : f;
  const by = w.handed[kinOf(made)];
  let at = by.get(fn);
  if (at === undefined) by.set(fn, (at = {}));
  let c = at[mode];
  if (c === undefined) {
    // Whoever calls it may have looked it up before a call among its arguments had it compiled. It is compiled once.
    let [plain, deep]: [CodeValue["code"] | undefined, CodeValue["deep"]] = [undefined, undefined];
    const compiled = (): CodeValue => {
      if (plain !== undefined) return it;
      const { code, now } = compiledFor(fn, made, it);
      plain = code;
      return Object.assign(it, { code, now });
    };
    const it: CodeValue = (c = at[mode] = new made.Code((...args: unknown[]): unknown => compiled().code(...args), fn.params.length));
    it.now = (...args) => compiled().now?.(...args);
    it.deep = (...args) => (it.deep = deep ??= deepOf(compiledFor(fn, made, it, true), made))(...args);
    it.from = f;
  }
  return c;
}
/** What gives the generator of a call, also for one that needs none. */
const deepOf = ({ code, deep }: Pick<CodeValue, "code" | "deep">, made: Made): NonNullable<CodeValue["deep"]> => deep ?? made.atOnce(code);
function compiledFor(fn: Fn, made: Made, it: CodeValue, deep = false, paid = false): Pick<CodeValue, "code" | "now" | "deep"> & { /** Why it is not compiled. */ readonly why?: unknown } {
  const leaving = (why: unknown) => ({ code: (): never => { throw why; }, why });
  const { lent, instances } = made.world;
  const not = (why: string) => leaving(lent !== undefined && !made.loud && why.startsWith(PERFORMS) ? LOUD : new NotHanded(why));
  /** Who calls it is not known here, and so is what it is given. */
  const unsure = made.wary ? fn.params.map((_, i) => i) : [];
  if (lent !== undefined) {
    const written = lent.writtenOf(fn);
    const n = instances.get(written) ?? 0;
    // One function is compiled for each way of holding an integer, and for fields.
    if (n >= 4 * INSTANCES) return leaving(new NotHanded("it is made anew at each call"));
    const shared = n >= ALONE || holdsMade(fn, lent) ? instanceOf(made.world, fn, lent) : undefined;
    if (shared !== undefined) {
      const version = shared.versions(made.fields, made.loud, unsure, made.wary);
      if (typeof version === "string") return not(version);
      if (version.funcs[0].fields && !made.fields) return leaving(CARRIES);
      const at = (it[deep ? "madeDeep" : "made"] = version.in(made.mode, deep));
      // Its own values are read once for all calls, as the entries of a structure are.
      const reads = (it.reads ??= new Reads(true, true));
      return at.closed(...shared.own.map((v) => waiting(v, at, reads)));
    }
    instances.set(written, n + 1);
    // It is compiled whatever it costs, as the run that met it would come to nothing: but what is compiled next waits for that to be earned.
    if (!paid) lent.charge(fn);
  }
  let funcs: readonly Func[];
  try {
    funcs = lower(made.world.k, fn, made.fields, true, lent !== undefined, false, made.loud, unsure, made.wary, lent?.writtenOf);
  } catch (e) {
    if (!(e instanceof Unsupported)) throw e;
    return not(e.message);
  }
  // It meets fields, and what calls it may not: that is compiled again, for fields, and calls it again.
  if (funcs[0].fields && !made.fields) return leaving(CARRIES);
  return (it[deep ? "madeDeep" : "made"] = make(made.world, funcs, made.mode, 0, deep)).value;
}

/**
 * An instance of a function made in a body, by what all of them are compiled as. Undefined where it is not one, or
 * is not compiled so: where it differs in more than the values it was made with.
 */
function instanceOf(w: World, fn: Fn, lent: Lent): { readonly fn: Fn; readonly versions: Versions; readonly own: readonly V[] } | undefined {
  const written = lent.writtenOf(fn);
  if (written === fn || w.k.moduleOf(written as unknown as Value) !== undefined) return undefined;
  let known = w.shapes.get(written);
  const it = apart(written, fn, known?.shape);
  if (it === undefined) return undefined;
  if (known === undefined) w.shapes.set(written, (known = { shape: it.shape, versions: versionsOf(w, it.shape.fn, true, it.own.length) }));
  return { fn: known.shape.fn, versions: known.versions, own: it.own };
}

/** What a name is bound to, where that is worked out or may be looked into. */
const boundTo = (name: Sym, from: NameRef["scope"], rests: Reads | undefined, room: Room): V | undefined => {
  for (let s: typeof from | undefined = from; s !== undefined; s = s.parent) {
    const b = s.bindings.get(name);
    if (b !== undefined) {
      if (rests !== undefined && b.memo !== undefined) for (const r of b.rests) rests.add(r);
      // One nothing has read yet may be a value put off, which is looked into as any. Names may stand for each other in a circle.
      return b.memo ?? (b.value instanceof Lazy && --room.reads >= 0 ? b.value : undefined);
    }
  }
  return undefined;
};
/** So many entries are read and sums worked out to find a value. Where a loop hands on what it does not need they stand in each other without end, and each call would go through them all. */
const READS = 8;
/** What is left of that, and, where a structure that is put off as it was written may be made, what makes it. */
interface Room { reads: number; readonly literal?: (v: Lazy) => V | undefined }
/** In a structure of more entries than this, one is not looked for: that is to cost next to nothing. */
const LOOKED_THROUGH = 16;
/**
 * Through what stands for a value that is worked out, to the value; undefined where it is not. Nothing else is
 * evaluated here. A type is written on a value as a name not yet looked up, so a name is, and so is an entry read in a
 * structure that is worked out. Arithmetic on what is worked out is done here. `rests` gets what it rests on.
 */
const settled = (v: V, rests?: Reads, room: Room = { reads: READS }): V | undefined => {
  for (;;) {
    if (v instanceof Lazy) {
      if (!v.done) v.worked?.();
      const x: V = v.value;
      const to = v.done || x instanceof Bits || x instanceof Quoted ? x : x instanceof NameRef ? boundTo(x.sym, x.scope, rests, room) : x instanceof Sym ? boundTo(x, v.scope, rests, room) : x instanceof Expr ? workedOutHere(x, v.scope, rests, room) : x instanceof Struct && x.entries.length <= MANY ? room.literal?.(v) : undefined;
      if (to === undefined) return undefined;
      if (rests !== undefined) for (const r of v.rests) rests.add(r);
      v = to;
    } else if (v instanceof NameRef) {
      const to = boundTo(v.sym, v.scope, rests, room);
      if (to === undefined) return undefined;
      v = to;
    } else if (v instanceof CellV && v.filled) {
      if (v.source !== undefined) rests?.add(v.source);
      v = v.value as V;
    } else return v;
  }
};
/** A value of an expression that is found at next to no cost: an entry read, or arithmetic. */
function workedOutHere(x: Expr, scope: ScopeV, rests: Reads | undefined, room: Room): V | undefined {
  if (--room.reads < 0) return undefined;
  if (x.fn instanceof KernelPrim) return x.fn.name === "get" ? entryRead(x, scope, rests, room) : undefined;
  return x.fn instanceof Prim ? computed(x.fn, x.args, scope, rests, room) : undefined;
}
/** A part of such an expression, worked out; undefined where it is not. */
function partOf(x: V, scope: ScopeV, rests: Reads | undefined, room: Room): V | undefined {
  const from = x instanceof Param ? scope.params?.get(x) : x instanceof Expr ? workedOutHere(x, scope, rests, room) : x instanceof Lazy || x instanceof NameRef || x instanceof Bits ? x : undefined;
  return from === undefined ? undefined : settled(from, rests, room);
}
/** The primitives that take next to no time, and refuse no 64 bits but a divisor of zero. */
const ARITHMETIC = /^(int\.(add|sub|mul|div|mod|neg|lt|gt|le|ge)|float\.(add|sub|mul|div|neg|lt|gt|le|ge|eq))$/;
/** What they are given of the kernel. */
const ON_BITS = {
  kind: () => "bits",
  bitsOf: (v: unknown) => v,
  bits: (bytes: Uint8Array, bitLength = bytes.length * 8) => new Bits(bytes, bitLength),
} as unknown as PrimitiveContext;
/** What a primitive gives for arguments that are worked out, by its own code. Where it refuses them the machine is to say so. */
function computed({ declaration: d }: Prim, args: readonly V[], scope: ScopeV, rests: Reads | undefined, room: Room): V | undefined {
  if (d.purity !== "pure" || d.arity !== args.length || !ARITHMETIC.test(NAMES.get(d.hash) ?? "")) return undefined;
  const given: V[] = [];
  for (const a of args) {
    const v = partOf(a, scope, rests, room);
    if (!(v instanceof Bits) || v.bitLength !== 64 || (v.fields !== undefined && ![...v.fields.keys()].every(droppedByAll))) return undefined;
    given.push(v);
  }
  rests?.add(PRIMITIVE_RESTS.get(d.hash) as Rest);
  try {
    return d.run(given as unknown as Value[], ON_BITS) as unknown as V;
  } catch (e) {
    if (e instanceof Refusal) return undefined;
    throw e;
  }
}
/**
 * What `r.x`, `r[0]` or `r.x.y` reads, as the structure holds it, where the structure is worked out and that is plain to see. Left out, and so for the
 * machine to work out: a structure that carries a field some rule may hand on, one with a key that is private or not worked out, and an entry that is not there.
 */
function entryRead(x: Expr, scope: ScopeV, rests: Reads | undefined, room: Room): V | undefined {
  if (x.args.length !== 2) return undefined;
  const [of, key] = x.args;
  const s = partOf(of, scope, rests, room);
  if (!(s instanceof Struct) || (s.fields !== undefined && ![...s.fields.keys()].every(droppedByAll))) return undefined;
  const { items, length } = s.shared ?? { items: s.entries, length: s.entries.length };
  if (length > LOOKED_THROUGH) return undefined;
  const name = key instanceof Quoted ? key.inner : undefined;
  const place = key instanceof Bits && key.bitLength === 64 && key.fields === undefined ? Number(new DataView(key.bytes.buffer, key.bytes.byteOffset, 8).getBigInt64(0)) : undefined;
  if (!(name instanceof Sym) && place === undefined) return undefined;
  let found: V | undefined;
  for (let i = 0; i < length; i++) {
    const [k, e] = items[i];
    const at = k === null ? null : settled(k);
    if (at !== null && !(at instanceof Sym)) return undefined;
    if (place === undefined ? at === name : i === place) found = e;
  }
  // What is not a value there is evaluated in a scope that is not known here.
  return found instanceof Lazy || found instanceof NameRef || found instanceof Bits || found instanceof Quoted || found instanceof Struct || found instanceof Fn || isPrimitive(found) ? found : undefined;
}
/**
 * True where what was handed over is worked out, and can be taken at once though nothing may need it: that costs next to
 * nothing, refuses nothing, and makes no claim weaker.
 */
function atHand(w: World, v: V): boolean {
  const rests = new Reads(false, w.lent !== undefined);
  try {
    const x = settled(v, rests, { reads: READS, literal: w.lent?.literal });
    // Its entries are taken when they are read. One with many is not made for what may not need it.
    if (x instanceof Struct) return x.fields === undefined && x.entries.length <= MANY && (x.entries.every(([key]) => key === null) || x.entries.every(([key]) => key !== null && settled(key) instanceof Sym));
    return x instanceof Bits ? x.fields === undefined && (x.whole || x.bitLength === 1) && x.bitLength < 512 : x instanceof Fn ? x.fields === undefined : x instanceof Quoted || isPrimitive(x);
  } catch (e) {
    if (e === WEAKER) return false;
    throw e;
  }
}

/** What `calledHere` made of the arguments of a call the machine has put off: the machine makes its own. Such a one is never waited for, as only the machine's may perform. */
const copies = new WeakSet<Lazy>();
/** Thrown where a value is needed that is not worked out. */
class NotWorkedOut {
  /**
   * True where the machine, evaluating the call, would do nothing else until it has the value, and the run did nothing that is not done again for nothing: then it may wait
   * for the value, and the call is run again. `passed`: that value may be the call's own.
   */
  readonly alone: boolean;
  readonly passed: boolean;
  /** True where nothing is lost if the run is made again. */
  readonly clean: boolean;
  /** `early`: found before the run (`stopsAt`). */
  constructor(readonly value: Lazy, { world: w, loud, fields }: Made, readonly early = false) {
    this.clean = !fields && w.said.n === 0 && w.tally.size === 0 && w.lasting.n === 0 && !copies.has(value);
    this.alone = this.clean && loud && w.hush.n === 0 && w.hold.forks === 0;
    this.passed = w.hold.uses === 0;
  }
}
interface Hold { uses: number; forks: number; from: number }
/** True for what only the machine can bring on. */
const blocks = (e: unknown): boolean => e === LATE || e instanceof NotWorkedOut;
/**
 * What was put off and came to a wait, and what it waits for (`on`): until that is there it is not tried again. Values are often made one of the other, in a long
 * chain, and each try would go through all of them to the same wait. `needs`: what the machine is asked for in its place. Where that is all that stands
 * in its way it is that, and the machine does not hold each value of the chain.
 */
const blocked = new WeakMap<PutOff, { readonly on: Lazy; readonly needs: Lazy }>();
const isBlocked = (it: PutOff): boolean => {
  const at = blocked.get(it);
  if (at === undefined) return false;
  if (!at.on.done) return true;
  blocked.delete(it);
  return false;
};
/** The places of those that may wait, or perform, when they are worked out. A function that is worked out does neither, whatever a call of it does. */
const mayWait = (args: readonly V[]): number[] => args.flatMap((a, i) => (waitsOrPerforms(a) && !(settled(a) instanceof Fn) ? [i] : []));
const waitsOrPerforms = (v: V): boolean => (v instanceof PutOff && isBlocked(v)) || mayPerform(v);
/** So many functions made of one as written are given one. */
const PROBED = 4;
function probeOf(w: World, fn: Fn, i: number, mode: Mode): Made | null {
  const { probes, probed } = w;
  let all = probes.get(fn);
  if (all === undefined) probes.set(fn, (all = new Map()));
  const of = `${i} ${mode}`;
  let p = all.get(of);
  if (p !== undefined) return p;
  const written = w.lent?.writtenOf(fn) ?? fn;
  const n = probed.get(written) ?? 0;
  all.set(of, (p = null));
  if (written !== fn && n >= PROBED) return p;
  probed.set(written, n + 1);
  try {
    const funcs = lower(w.k, fn, false, true, w.lent !== undefined, false, true, [i], false, w.lent?.writtenOf);
    let id = 1e6;
    const beside = (value: Node, f: Func): Name => {
      const b = new Name(id++, "beside", f);
      const kind = givesOf(value, f);
      [b.value, b.kind, b.performs] = [value, kind === undefined || kind === "word" ? "any" : kind, true];
      return b;
    };
    if (!funcs[0].fields && asProbe(funcs[0], i, beside)) all.set(of, (p = make(w, funcs, mode)));
  } catch (e) {
    if (!(e instanceof Unsupported || e instanceof RangeError)) throw e;
  }
  return p;
}
/** A function that was made, as one that takes what it reads around it after its own parameters: once for each as written. */
const lifted = new WeakMap<Fn, Fn | null>();
function liftedOf(closed: Fn): Fn | null {
  let to = lifted.get(closed);
  if (to !== undefined) return to;
  const { body } = closed;
  const inner = body instanceof Fn ? body : body instanceof Expr ? body.args[1] : undefined;
  to = !(inner instanceof Fn) ? null : new Fn([...inner.params, ...closed.params], inner === body ? inner.body : new Expr((body as Expr).fn, [(body as Expr).args[0], inner.body]));
  lifted.set(closed, to);
  return to;
}
/** What `probedCode` gave, by the function and the parameter. */
const probedCodes = new WeakMap<CodeValue, Map<string, CodeValue>>();
/** In a probe: the probe of a function that is a value, for its parameter `i`. Where there is none the probe tells nothing. */
function probedCode(f: unknown, arity: number, i: number, made: Made): CodeValue {
  if (!(f instanceof made.Code) || f.arity !== arity) return refuse();
  let all = probedCodes.get(f);
  if (all === undefined) probedCodes.set(f, (all = new Map()));
  const of = `${i} ${kinOf(made)} ${made.mode}`;
  let c = all.get(of);
  if (c !== undefined) return c;
  const { lent } = made.world;
  let [fn, own]: [Fn | null | undefined, readonly unknown[]] = [undefined, []];
  if (f.from !== undefined) {
    const from = f.from as Fn | Prim | KernelPrim;
    fn = isPrimitive(from) ? callingOf(from) : from;
    const shared = lent === undefined ? undefined : instanceOf(made.world, fn, lent);
    if (shared !== undefined) [fn, own] = [shared.fn, shared.own.map((v) => waiting(v, made, made.reads))];
  } else {
    const left = f.left?.();
    const closed = !(left instanceof Leave) || left.values.includes(undefined) ? undefined : left.left.closed?.((part, scope, but) => lent!.tie(part as V, scope as ScopeV, but as ReadonlySet<Sym>));
    if (closed !== undefined) [fn, own] = [liftedOf(closed as Fn), (left as Leave).values.map((x) => (typeof x === "function" ? new made.Thunk(x as () => unknown) : x))];
  }
  const p = fn instanceof Fn ? probeOf(made.world, fn, i, made.mode) : null;
  if (p === null) return refuse();
  c = new made.Code((...args) => p.value.code(...args, ...own), arity);
  c.deep = (...args) => deepOf(deepProbe(p).value, p)(...args, ...own);
  all.set(of, c);
  return c;
}
/** The same probe as code for deep recursion, once it did not fit on the host's stack: a loop makes a chain as long as it goes round. */
const deepProbes = new WeakMap<Made, Made>();
function deepProbe(p: Made): Made {
  let d = deepProbes.get(p);
  if (d === undefined) deepProbes.set(p, (d = make(p.world, p.funcs, p.mode, 0, true)));
  return d;
}
/**
 * True where a call that came to a wait needs that alone: the machine, evaluating the call, would do nothing else until it is there. What else it would work out is worked out here. Where that needs a value the
 * machine has put off, which neither waits nor performs, it gives that one: the machine would work it out meanwhile, and may as well do so first. Not one that may claim: of several
 * such values this is the last that the machine comes to, and where one before it refutes the program it is never come to.
 */
function needsOnly(fn: Fn, args: readonly V[], e: NotWorkedOut, made: Made, inside = false): boolean | Lazy {
  if (!e.clean || made.fields) return false;
  const { world: w } = made;
  const i = args.findIndex((a) => {
    const it = a instanceof Lazy ? unsettled(a) : undefined;
    return it !== undefined && (it === e.value || (it instanceof PutOff && blocked.get(it)?.needs === e.value));
  });
  const flat = i < 0 ? null : probeOf(w, fn, i, made.mode);
  if (flat === null) return false;
  const probe = deepProbes.get(flat) ?? flat;
  const { hush, stop } = w;
  const [was, hold, into] = [hush.n, { ...w.hold }, stop.into];
  hush.n++;
  let at: NotWorkedOut | undefined;
  // What it waits for, where it is needed itself. Something beside it may wait for the same: the machine then goes on with each in an order of its own, and may meet another refusal first.
  const it = new probe.Thunk(() => {
    throw (at = new NotWorkedOut(e.value, probe));
  });
  try {
    if (w.crowded && !probe.deep) throw new RangeError("crowded");
    probe.value.code(...args.map((a, j) => (j === i ? it : waiting(a, probe, probe.reads))));
    return false;
  } catch (x) {
    if (x instanceof NotWorkedOut) return x.value === e.value ? x === at && x.clean : x.clean && !waitsOrPerforms(x.value) && !mayClaim(x.value) && x.value;
    // There is little left of the host's stack here. The probe of each value above would find the same, after as long a way down: the run is to begin again as code for deep recursion.
    if (inside && !made.deep && x instanceof RangeError) throw x;
    if (x instanceof RangeError && probe === flat) deepProbe(flat);
    // Whatever else stands in its way, the machine comes to it.
    else if (x === SPENT || stopped(x)) return false;
    else throw x;
  } finally {
    hush.n = was;
    stop.into = into;
    Object.assign(w.hold, hold);
  }
  return needsOnly(fn, args, e, made, inside);
}
/** What a function surely comes to, worked out once. */
const meets = new WeakMap<Func, ReturnType<typeof surelyMeets>>();
const meetsOf = (f: Func): ReturnType<typeof surelyMeets> => {
  let all = meets.get(f);
  if (all === undefined) meets.set(f, (all = surelyMeets(f)));
  return all;
};
/** True where what was put off is known to come to what only the machine can evaluate, whatever it is given, or is not compiled. */
const onlyWaits = (it: PutOff, made: Made): boolean => {
  const code = codeOf(it, made);
  return code === undefined || meetsOf((code.made ?? code.madeDeep as Made).funcs[0]).late;
};
/**
 * What surely stops it, where that is plain without running it: it waits itself, or is given a wait as it is and needs that. In a loop that waits at each turn, a run would
 * else go down the whole chain of its values first, for nothing.
 */
function stopsAt(it: PutOff, by: Made, made: Made): unknown {
  const all = meetsOf(by.funcs[0]);
  if (all.late) return LATE;
  const { given } = it.call as NonNullable<PutOff["call"]>;
  for (const i of all.params) {
    // A name of what is worked out waits for nothing, whatever that holds.
    const on = i < given.length && settled(given[i]) === undefined ? unsettled(given[i]) : undefined;
    if (on === undefined || (on instanceof PutOff && on.call !== undefined && !isBlocked(on) && !onlyWaits(on, made))) continue;
    if (waitsOrPerforms(on)) return new NotWorkedOut(blocked.get(on as PutOff)?.needs ?? on, made, true);
  }
  return undefined;
}
/** True where something else it is given waits too: whether that is needed as well would be found by going through it. */
const waitsBeside = (it: PutOff, on: Lazy): boolean => {
  let n = 0;
  for (const a of it.call!.given) {
    const x = unsettled(a);
    if (x !== undefined && x !== on && waitsOrPerforms(x) && !(x instanceof PutOff && blocked.get(x)?.needs === on)) n++;
  }
  return n > 0;
};
/** What was put off waits for something in it: then that is what is needed, and the machine asks for it as for a call. */
function waitsIn(it: PutOff, e: unknown, made: Made, hold: Hold): unknown {
  if (!(e === LATE || (e instanceof NotWorkedOut && waitsOrPerforms(e.value)))) return e;
  Object.assign(made.world.hold, hold);
  const only = e instanceof NotWorkedOut && !(e.early && waitsBeside(it, e.value)) && needsOnly(it.call!.fn, it.call!.given, e, made, true);
  // Not blocked by that: it is asked for again once the machine has it.
  if (only instanceof Lazy) {
    lacks.set(it, only);
    return new NotWorkedOut(only, made);
  }
  const needs = only ? (e as NotWorkedOut).value : it;
  blocked.set(it, { on: e instanceof NotWorkedOut ? e.value : it, needs });
  return new NotWorkedOut(needs, made);
}
/** What stands in the way of `settled`, where the machine may work it out. `rests` gets what it rests on already: a function that a call came to is put off, and yet rests on what that call read. */
const unsettled = (v: V, rests?: Reads): Lazy | undefined => {
  for (;;) {
    if (rests !== undefined && v instanceof Lazy) for (const r of v.rests) rests.add(r);
    if (rests !== undefined && v instanceof CellV && v.filled && v.source !== undefined) rests.add(v.source);
    if (v instanceof Lazy && !v.done) return v;
    if (v instanceof Lazy) v = v.value;
    else if (v instanceof NameRef) return new Lazy(v, v.scope);
    else if (v instanceof CellV && v.filled) v = v.value as V;
    else return undefined;
  }
};
/** Thrown where an answer has an entry that nothing has read. */
const PUT_OFF = { name: "put off" };
const refuse = (): never => {
  throw REFUSE;
};

/** True where a value that was tried is to stay put off for what was thrown. */
const stopped = (e: unknown): boolean => e === TOO_LONG || e === REFUSE || e === INEXACT || e === CARRIES || e === WEAKER || e === PUT_OFF || e === LOUD || e === LATE || e instanceof RangeError || e instanceof Leave || e instanceof NotWorkedOut || e instanceof NotHanded;
/** So often a call is tried that the machine handed over put off: a run may come to nothing and start again. */
const TRIES = 3;
/** While a value is tried: that of a call the machine has put off, by the compiled code of what it calls. It stays put off on the machine until this run is told. */
function calledHere(it: Lazy, made: Made, reads: Reads): unknown {
  const { world: w } = made;
  const x: V = it.value;
  const n = w.tried.get(it) ?? 0;
  // What this makes of the call is not what the machine will make of it: were anything in that to perform, it would be performed here and there.
  if (!(x instanceof Expr) || n >= TRIES || w.lasting.n > 0 || waitsOrPerforms(it)) throw new NotWorkedOut(it, made);
  w.tried.set(it, n + 1);
  const { scope } = it;
  const by = x.fn instanceof NameRef ? w.lent?.named(x.fn.sym, x.fn.scope) : undefined;
  const fn = by ?? (x.fn instanceof Fn ? x.fn : x.fn instanceof Param || x.fn instanceof NameRef || x.fn instanceof Lazy ? partOf(x.fn, scope, reads, { reads: READS }) : undefined);
  if (!(fn instanceof Fn) || fn.fields !== undefined || fn.params.length !== x.args.length) throw new NotWorkedOut(it, made);
  const args = x.args.map((a) => {
    // It may stand in what is made, as the machine would put it there: what it reads it reads in this scope.
    const v = a instanceof Param ? scope.params?.get(a) : a instanceof Lazy || a instanceof Bits || a instanceof Quoted || isPrimitive(a) ? a : new Lazy(a, scope);
    if (v instanceof Lazy && v !== a && !(a instanceof Param)) copies.add(v);
    if (v === undefined) throw new NotWorkedOut(it, made);
    return waiting(v, made, reads);
  });
  const code = handedOver(fn, made);
  reads.read(code);
  const v = code.code(...args);
  w.own++;
  if (v instanceof made.Structure || v instanceof made.Code) w.early.push({ it, x: v, args: x.args.map((a, i) => (args[i] as { from?: V }).from as V) });
  return v;
}

/** What is taken when first needed. Where it is answered as it was given, it goes back as that. */
function waiting(v: V, made: Made, reads: Reads): object {
  const { working, holding } = made.world;
  const f = (): unknown => {
    const { own } = made.world;
    const x = taken(v, "any", made, reads);
    if (made.world.own !== own) hold();
    return x;
  };
  const d = pending(v) !== undefined ? function* (): Generator<unknown, unknown, unknown> {
    // Asking whether it is worked out may put it in.
    const it = settled(v) === undefined ? pending(v, reads) : undefined;
    const code = it !== undefined && !working.has(it) && made.world.lasting.n === 0 && !isBlocked(it) ? codeOf(it, made) : undefined;
    if (it === undefined || code === undefined) return f();
    reads.read(code);
    const { hush } = made.world;
    let x: unknown;
    const had = { ...made.world.hold };
    const by = code.madeDeep ?? code.made;
    hush.n++;
    try {
      const stop = by && stopsAt(it, by, made);
      if (stop !== undefined) throw stop;
      x = yield (code.deep as NonNullable<CodeValue["deep"]>)(...it.call!.given.map((a) => waiting(a, made, reads)));
    } catch (e) {
      hush.n--;
      throw waitsIn(it, e, made, had);
    }
    hush.n--;
    working.set(it, x);
    made.world.own++;
    hold();
    return x;
  } : undefined;
  const hold = (): void => {
    t.stays = true;
    holding.push({ t, f, d });
  };
  const t = new made.Thunk(f, d);
  t.from = v;
  return t;
}
/** What was given back put off and stands for this value, not worked out. */
const pending = (v: V, rests?: Reads): PutOff | undefined => {
  if (!(v instanceof Lazy) || v.done) return undefined;
  const it = unsettled(v, rests);
  return it instanceof PutOff && it.call !== undefined ? it : undefined;
};
/** The code of what was given back put off, where it is compiled, or is worth it by now. */
function codeOf(it: PutOff, made: Made): CodeValue | undefined {
  const { lent } = made.world;
  const { fn } = it.call as NonNullable<PutOff["call"]>;
  const code = handedOver(fn, made);
  if (code.made !== undefined) return code;
  if (none.has(code) || !(lent?.worth(fn) ?? false)) return undefined;
  const { code: run, now, why } = compiledFor(fn, made, code, false, true);
  if (why === CARRIES) throw CARRIES;
  if (why !== undefined) none.add(code);
  else Object.assign(code, { code: run, now });
  return why === undefined ? code : undefined;
}
/** So many parts of a function are looked at for what it holds. */
const LOOKED_AT = 64;
/**
 * True for a function that was made and holds another that was made, as those put together by another do: a call of it may go down a long chain, however small it is.
 * Compiled by itself it would have the next ones built into it, for the one call there often is.
 */
export function holdsMade(fn: Fn, { writtenOf }: Pick<Lent, "writtenOf">): boolean {
  if (writtenOf(fn) === fn) return false;
  const toRead: V[] = [fn.body];
  for (let i = 0; i < toRead.length && i < LOOKED_AT; i++) {
    let v = toRead[i];
    while (v instanceof Lazy && v.done) v = v.value;
    if (v instanceof Expr) toRead.push(v.fn, ...v.args);
    else if (v instanceof PutOff ? v.call !== undefined : v instanceof Fn && writtenOf(v) !== v) return true;
  }
  return false;
}
/** Those that are not compiled. */
const none = new WeakSet<CodeValue>();
/**
 * What a value that was put off could not be worked out without, though nothing in that waits: until the machine has worked it out, there is no use in trying again. Each value of a chain may be asked for
 * by itself, and would go down the whole chain to it.
 */
const lacks = new WeakMap<PutOff, Lazy>();
/** Works out what was given back put off by a call before. The machine is to do it where it is not compiled. What it reads is told to `reads`, and not to those of `made`: a structure that is kept may be read in a call of other code than the one it was taken for. */
function workedOut(it: PutOff, made: Made, reads: Reads): unknown {
  const { working } = made.world;
  let x = working.get(it);
  made.world.own++;
  if (x === undefined) made.world.walked++;
  if (x !== undefined) return x;
  const code = isBlocked(it) ? undefined : codeOf(it, made);
  if (code === undefined) throw new NotWorkedOut(blocked.get(it)?.needs ?? it, made);
  const without = lacks.get(it);
  if (without !== undefined) {
    if (settled(without) === undefined) throw new NotWorkedOut(without, made);
    lacks.delete(it);
  }
  reads.read(code);
  // It may be read sooner than the machine would read it, and so is to perform nothing.
  const { hush } = made.world;
  const hold = { ...made.world.hold };
  hush.n++;
  try {
    const stop = code.made && stopsAt(it, code.made, made);
    if (stop !== undefined) throw stop;
    const given = it.call!.given.map((a) => waiting(a, made, reads));
    // A function that comes of it is called by the code that is run: where that is code for deep recursion it is to be such code too. Who asks may not be, as what is at hand is looked up by one code for both.
    x = made.world.goesDeep ? made.drive((code.deep as NonNullable<CodeValue["deep"]>)(...given)) : code.code(...given);
  } catch (e) {
    hush.n--;
    if (e instanceof NotWorkedOut && !waitsOrPerforms(e.value) && !copies.has(e.value)) lacks.set(it, e.value);
    throw waitsIn(it, e, made, hold);
  }
  hush.n--;
  working.set(it, x);
  return x;
}
/** Once a call is told, what it worked out of what was put off is the value of that. The machine is given it when it asks. */
function workedNow(w: World, made: Made): void {
  if (w.working.size === 0 && w.early.length === 0) return;
  const to: Asked = { ...w.asked as Asked, had: new Map(), inTurn: true, rests: groundsOf(made) };
  /** Puts a value in. False where it is not to be had. */
  const put = (it: Lazy, x: unknown): boolean => {
    let v: V;
    try {
      v = finished(to, given(to, x, "any", made) as unknown as V);
    } catch (e) {
      if (e === REFUSE || e === PUT_OFF || e === WEAKER) return false;
      throw e;
    }
    // It may be one that was handed over, and the call did not read: what that rests on comes to it only now.
    const reads = new Reads(false, false);
    const is = settled(v, reads);
    it.value = is ?? v;
    it.rests = [...new Set([...it.rests, ...(to.rests ?? []), ...(is === undefined ? [] : reads.rests)])];
    // A function made in the call goes back put off itself. This is it then, and not a name for it: so compiled code can make it again.
    if (is === undefined && it instanceof PutOff && v instanceof PutOff) [it.value, it.scope, it.call] = [v.value, v.scope, v.call];
    else if (it instanceof PutOff) it.call = undefined;
    if (is !== undefined) Object.assign(it, { done: true, scope: NOWHERE });
    return true;
  };
  // Only when the machine asks: often nothing reads it again. By then it may be working it out itself, as where compiled code takes over the call that needed it.
  for (const { it, x, args } of w.early) if (!it.done) it.worked = () => {
    if (it.busy) return;
    it.worked = undefined;
    if (put(it, x)) for (const a of args) copies.delete(a as Lazy);
  };
  for (const [it, x] of w.working) it.worked = () => {
    it.worked = undefined;
    put(it, x);
  };
}
/** What a call worked out is not kept in what the next may read: only what is told is. */
function letGo(w: World): void {
  w.working.clear();
  w.early.length = 0;
  for (const { t, f, d } of w.holding) [t.v, t.f, t.d, t.stays, t.looked] = [undefined, f, d, false, false];
  w.holding.length = 0;
  // What it handed over, up to every function of a long chain, is not to be held on to until the next call.
  w.asked = undefined;
}

const keptIn = (made: Made): WeakMap<Struct, Kept> => made.world.kept[kinOf(made)][made.mode];
/** An argument as compiled code holds it, where it takes this kind. What is not of the kind is refused. `reads` is told what it rests on. */
function taken(v0: V, kind: Kind, made: Made, reads: Reads): unknown {
  const v = settled(v0, reads);
  if (!(v instanceof Struct) || kind !== "any") return takenNew(v0, v, kind, made, reads);
  // Without this, each call would make a structure again, and each start of a call: a list of many entries for one of them.
  const all = keptIn(made);
  let had = all.get(v);
  if (had === undefined) {
    const own = reads.shared ? reads : new Reads(true, made.world.lent !== undefined);
    all.set(v, (had = { x: takenNew(v0, v, kind, made, own) as object, reads: own }));
  }
  reads.join(had.reads);
  return had.x;
}
function takenNew(v0: V, v: V | undefined, kind: Kind, made: Made, reads: Reads): unknown {
  if (v === undefined) {
    const it = unsettled(v0, reads);
    // A name of a function that nothing has read yet: looking it up performs nothing, whatever the function does.
    const found = kind === "any" && it?.value instanceof NameRef ? made.world.lent?.named(it.value.sym, it.value.scope) : undefined;
    if (found !== undefined) return takenNew(v0, settled(v0, reads) ?? found, kind, made, reads);
    // So is making a function that was put off as it was written. One that compiled code made, it makes again itself (below): the machine's would have to be taken apart for it.
    const ours = it instanceof PutOff && it.call !== undefined && made.world.lasting.n === 0 && !isBlocked(it) && codeOf(it, made) !== undefined;
    const fn = kind === "any" && !ours && it?.value instanceof Fn ? made.world.lent?.literal(it) : undefined;
    if (fn !== undefined) return takenNew(v0, settled(v0, reads) ?? fn, kind, made, reads);
    // A constant is kept for all calls, also where this one comes to nothing, and so what it reads is the machine's to work out.
    if (it instanceof PutOff && it.call !== undefined && kind === "any" && made.world.lasting.n === 0) return workedOut(it, made, reads);
    if (it !== undefined && kind === "any" && made.world.fuel.trying) return calledHere(it, made, reads);
    if (it !== undefined) throw new NotWorkedOut(it, made);
  }
  const fields = v instanceof Bits || v instanceof Struct || v instanceof Fn ? v.fields : undefined;
  if (fields !== undefined && !made.fields) throw CARRIES;
  if (fields !== undefined && ![...fields.keys()].every(droppedByAll)) return refuse();
  let x = contentTaken(v, kind, made, reads);
  if (kind !== "any") return x;
  if (!made.fields) return x instanceof made.Structure ? Object.assign(x, { from: v }) : x;
  for (const [name, held] of fields ?? []) x = made.carry(x, name, waiting(held, made, reads));
  return fields !== undefined || x instanceof made.Structure ? Object.assign(x as object, { from: v }) : x;
}
/** The longer texts taken, each made once for all calls. */
const texts = new WeakMap<Bits, string>();
const textTaken = (v: Bits): string => {
  if (v.bitLength < 512) return bytesText(v.bytes);
  let t = texts.get(v);
  if (t === undefined) texts.set(v, (t = bytesText(v.bytes)));
  return t;
};
function contentTaken(v: V | undefined, kind: Kind, made: Made, reads: Reads): unknown {
  const { mode } = made;
  if (v instanceof Bits) {
    const { bitLength, bytes } = v;
    if (bitLength === 1) return kind === "bool" || kind === "any" ? (bytes[0] & 1) === 1 : refuse();
    if (kind === "bool" || !v.whole) return refuse();
    if (bitLength !== 64) return kind === "text" || kind === "any" ? textTaken(v) : refuse();
    const d = new DataView(bytes.buffer, bytes.byteOffset, 8);
    const n = d.getBigInt64(0);
    if (kind === "float") {
      const x = d.getFloat64(0);
      return Number.isNaN(x) && n !== PLAIN_NAN ? refuse() : x;
    }
    if (kind === "text") return bytesText(bytes);
    if (mode === "bigint") return n;
    if (Number.isSafeInteger(Number(n))) return Number(n);
    if (kind === "int") throw INEXACT;
    return bytesText(bytes);
  }
  if (kind !== "any") return refuse();
  if (v instanceof Quoted && v.inner instanceof Sym) return v.inner;
  if (v instanceof Fn || isPrimitive(v)) {
    const code = handedOver(v, made);
    reads.read(code);
    return code;
  }
  if (v instanceof Struct) {
    // An entry is taken when it is read: one that is not worked out, or not taken, stands in the way of nothing else.
    const entry = (e: V): unknown => waiting(e, made, reads);
    if (v.entries.every(([key]) => key === null)) return new made.List(v.entries.map(([, e]) => entry(e)));
    const keys = v.entries.map(([key]) => (key === null ? undefined : settled(key)));
    if (!keys.every((key) => key instanceof Sym)) return refuse();
    if (keys.length > MANY) return new made.Table(made.shapeOf((keys as Sym[]).map(made.property), keys as Sym[]), v.entries.map(([, e]) => entry(e)), keys.length);
    const s = new made.Structure();
    s.keys = keys as Sym[];
    s.names = s.keys.map(made.property);
    v.entries.forEach(([, e], i) => { s[(s.names as string[])[i]] = entry(e); });
    return s;
  }
  return refuse();
}

/** Who is answered: a host, or the machine, which gives how it makes a structure. */
interface Asked { readonly k: Kernel; /** Makes a structure of what an effect is given: all of it is worked out, each entry in full before the next, as on the machine, for any may perform. */ readonly whole?: (entries: Struct["entries"]) => Struct; readonly structure?: (entries: Struct["entries"]) => Struct; /** What was put off and is given back so in this answer, by what evaluates it, and each function made in compiled code. */ readonly off?: Map<Evaluates | CodeValue, V>; /** Those whose scope is still to be made. In a loop one reads the next without end, and so they are not made inside each other. */ readonly todo?: (() => void)[]; /** The structures already given back in this answer: one may stand in it in more places than could be gone through. */ readonly had?: Map<unknown, Value>; /** In code for deep recursion: those inside a structure are given back before it, and not within it. */ readonly inTurn?: boolean; /** What it all rests on, where that is not what the call now answered read. */ rests?: readonly Rest[] }
/** Makes the scopes that are still to be made, and gives the answer. */
const finished = <T>(to: Asked, x: T): T => {
  for (let next = to.todo?.pop(); next !== undefined; next = to.todo?.pop()) next();
  return x;
};
/** What evaluates a value that is put off. Asked with true it evaluates nothing, and tells what is left (Leave), or its value, or what else evaluates it. */
type Evaluates = (left?: true) => unknown;
/** Keeps what was answered, for when it is handed over. Not where an entry was handed over: this call alone knows what that rests on. */
function keep(s: Struct, x: object, entries: readonly unknown[], made: Made): void {
  const reads = new Reads(true, true);
  const all = keptIn(made);
  for (const e of entries) {
    if (e instanceof made.Thunk && ((e as { from?: V }).from !== undefined || (e as { v?: unknown }).v === undefined)) return;
    const v = made.F(e);
    if (v instanceof made.Code) {
      // One made in this call is another one on the machine.
      if (v.from === undefined) return;
      reads.read(v);
    } else if (v instanceof made.Structure) {
      const inner = all.get((v as { from?: V }).from as Struct);
      if (inner === undefined) return;
      reads.join(inner.reads);
    }
  }
  all.set(s, { x: Object.assign(x, { from: s }), reads });
}
/** What compiled code may not have worked out, as the kernel holds it. */
function entryGiven(to: Asked, e: unknown, made: Made): V {
  if (e instanceof made.Thunk) {
    const { from, v } = e as { from?: V; v?: unknown };
    // To a host, what was handed over without fields goes back worked out, as all else does.
    if (from !== undefined && (to.structure !== undefined || made.fields)) return from;
    if (to.structure !== undefined && v === undefined) return putOff(to, (e as unknown as { f: Evaluates }).f, made);
  }
  return given(to, made.F(e), "any", made) as unknown as V;
}
/** A value that is put off, for the machine to work out when it needs it: once, whoever else reads it. */
function putOff(to: Asked, f: Evaluates, made: Made): V {
  const off = to.off as NonNullable<Asked["off"]>;
  const had = off.get(f);
  if (had !== undefined) return had;
  const x = f(true);
  if (x === undefined) throw PUT_OFF;
  if (typeof x === "function") return putOff(to, x as Evaluates, made);
  if (!(x instanceof Leave)) return entryGiven(to, x, made);
  return x.left.scope === undefined ? x.left.part as V : asWritten(to, f, x, made);
}
/** What is left, as the kernel holds an expression that is put off. */
function asWritten(to: Asked, of: Evaluates | CodeValue, x: Leave, made: Made): Lazy {
  // It may be read by what it reads: a function of the block it stands in.
  const it = new PutOff(x.left.part as V, NOWHERE);
  (to.off as NonNullable<Asked["off"]>).set(of, it);
  made.world.off = true;
  (to.todo as (() => void)[]).push(() => { it.scope = scopeOf(to, x, made, it); });
  return it;
}
/** A function made in compiled code, which the machine makes again from what it is written as and reads: once in an answer, however often it stands there. */
function functionGiven(to: Asked, x: CodeValue, made: Made): V {
  const had = to.off?.get(x);
  if (had !== undefined) return had;
  const left = to.off === undefined ? undefined : x.left?.();
  return left instanceof Leave ? asWritten(to, x, left, made) : refuse();
}
/** A value that is worked out, and rests on this too. It holds what one that was worked out before came to, and never that one: the machine takes what such a value holds for known. */
function worked(v: V, rests: readonly Rest[]): Lazy {
  const all = new Set(rests);
  while (v instanceof Lazy) {
    for (const r of v.rests) all.add(r);
    v = v.value;
  }
  return Object.assign(new Lazy(v, NOWHERE), { done: true, rests: [...all] });
}
/** The scope of what is left, with what it reads. A claim in it rests on what the values it reads do. */
function scopeOf(to: Asked, { left, values }: Leave, made: Made, it?: PutOff): ScopeV {
  // Giving an answer to the machine evaluates nothing, and so the answer rests on the same in all its parts.
  const rests = to.rests ?? groundsOf(made);
  if (rests === undefined) throw WEAKER;
  if (to.structure !== undefined) to.rests = rests;
  const read = values.map((x) => {
    if (x === undefined) return undefined;
    // What evaluates a name may have done so: then it gives a value, which rests on what this call read as any other does.
    const v = typeof x === "function" ? putOff(to, x as Evaluates, made) : entryGiven(to, x, made);
    // A name, or an expression, is still to be worked out, and may perform: it is not to be taken for done.
    return rests.length === 0 || (v instanceof Lazy && !v.done) || v instanceof NameRef || v instanceof Expr || (x instanceof made.Thunk && (x as { from?: V }).from !== undefined) ? v : worked(v, rests);
  });
  const fn = it === undefined || read.includes(undefined) ? undefined : left.closed?.((part, scope, but) => made.world.lent!.tie(part as V, scope as ScopeV, but as ReadonlySet<Sym>));
  if (it !== undefined && fn !== undefined) it.call = { fn: fn as Fn, given: read as V[] };
  return left.scope?.(read) as ScopeV;
}
/** What compiled code answers, as a value of the kernel. Structures may stand in each other deeper than the host's stack goes: then those inside are given first. */
function given(to: Asked, x: unknown, kind: Kind, made: Made): Value {
  const { had } = to;
  if (had === undefined || !(x instanceof made.Structure || x instanceof made.Carrying)) return givenNew(to, x, kind, made);
  if (to.inTurn !== true) {
    const v = had.get(x) ?? givenNew(to, x, kind, made);
    had.set(x, v);
    return v;
  }
  const waits: unknown[] = [x];
  const met = new Set<unknown>();
  while (waits.length > 0) {
    const s = waits.at(-1);
    if (met.has(s) || had.has(s)) {
      waits.pop();
      if (!had.has(s)) had.set(s, givenNew(to, s, kind, made));
    } else {
      met.add(s);
      waits.push(...within(to, s, made));
    }
  }
  return had.get(x) as Value;
}
/** The structures in one that are given back as made here. */
function within(to: Asked, s: unknown, made: Made): unknown[] {
  if ((to.structure !== undefined || made.fields) && (s as { from?: V }).from !== undefined) return [];
  const all: unknown[] = s instanceof made.Carrying ? [s.value] : s instanceof made.List || s instanceof made.Table ? s.items.slice(0, s.length) : ((s as { names: string[] }).names).map((name) => (s as Record<string, unknown>)[name]);
  for (let c = s instanceof made.Carrying ? (s as Carried) : undefined; c !== undefined; c = c.rest) all.push(c.held);
  return all.map((e) => {
    if (!(e instanceof made.Thunk)) return e;
    const { from, v } = e as { from?: V; v?: unknown };
    return to.structure !== undefined ? (from !== undefined ? undefined : v) : from !== undefined && made.fields ? undefined : made.F(e);
  }).filter((e) => e instanceof made.Structure || e instanceof made.Carrying);
}
/** A text as the kernel holds it. A longer one is made once in an answer, where it may stand in each value of a chain; but not where fields may be put on it. */
function textGiven({ k, had }: Asked, x: string, made: Made): Value {
  const once = x.length >= 64 && !made.fields ? had : undefined;
  let v = once?.get(x);
  if (v === undefined) {
    const bytes = new Uint8Array(x.length);
    for (let i = 0; i < x.length; i++) bytes[i] = x.charCodeAt(i);
    v = k.bits(bytes);
    once?.set(x, v);
  }
  return v;
}
function givenNew(to: Asked, x: unknown, kind: Kind, made: Made): Value {
  const { k, structure } = to;
  if (x instanceof made.Code) return (x.from ?? functionGiven(to, x, made)) as unknown as Value;
  const from = (structure !== undefined || made.fields) && typeof x === "object" ? (x as { from?: Value }).from : undefined;
  // A constant goes back as its name: what that is tied to was worked out here, and not yet there.
  if (from !== undefined) return structure === undefined && ((from as unknown) instanceof NameRef || (from as unknown) instanceof Lazy) ? k.current(k.evaluate(from).value) : from;
  const entry = (e: unknown): V => entryGiven(to, e, made);
  const built = (entries: Struct["entries"]): Struct => (structure ?? to.whole ?? ((all) => new Struct(all)))(entries);
  if (made.fields && x instanceof made.Carrying) {
    const content = settled(given(to, x.value, "any", made) as unknown as V);
    // Bits were made here. A structure may be one that was handed over, which does not carry what this does.
    const v = content instanceof Bits ? content : content instanceof Struct ? built(content.entries) : refuse();
    const fields: [Sym, V][] = [];
    for (let c: Carried | undefined = x; c !== undefined; c = c.rest) fields.unshift([c.name, entry(c.held)]);
    v.fields = new Map(fields);
    return v as unknown as Value;
  }
  if (typeof x === "boolean") return k.bits(Uint8Array.of(x ? 1 : 0), 1);
  if (typeof x === "string") return textGiven(to, x, made);
  if (x instanceof Sym) return new Quoted(x) as unknown as Value;
  if (x instanceof made.Structure) {
    const at: readonly (readonly [Sym | null, unknown])[] = x instanceof made.List ? x.items.slice(0, x.length).map((e) => [null, e] as const)
      : x instanceof made.Table ? x.items.slice(0, x.length).map((e, i) => [x.shape.keys[i], e] as const)
      : (x.keys as Sym[]).map((key, i) => [key, x[(x.names as string[])[i]]] as const);
    const s = built(at.map(([key, e]) => [key, entry(e)]));
    if (structure !== undefined && !made.fields) keep(s, x, at.map(([, e]) => e), made);
    return s as unknown as Value;
  }
  const bytes = new Uint8Array(8);
  const d = new DataView(bytes.buffer);
  const float = x instanceof made.Float ? x.x : kind === "float" ? (x as number) : undefined;
  if (float === undefined) {
    if (typeof x !== "number" && typeof x !== "bigint") return refuse();
    d.setBigInt64(0, BigInt(x));
  } else if (Number.isNaN(float)) d.setBigInt64(0, PLAIN_NAN);
  else d.setFloat64(0, float);
  return k.bits(bytes);
}

/** The functions compiled: for values that carry no fields, or for any. A string is why they are not. `in`: for a way of holding an integer, and for deep recursion or not. */
interface Version { readonly funcs: readonly Func[]; readonly in: (mode: Mode, deep: boolean) => Made }
/** `loud`: as code that may perform effects. `waiting`: the parameters given what may perform or wait, in such code. `wary`: as `lower` has it. */
type Versions = (fields: boolean, loud: boolean, waiting?: readonly number[], wary?: boolean) => Version | string;
/** Each version, compiled when first asked for. `last`: how many parameters at the end are what an instance has of its own. `leaving`: as `lower` has it. */
const versionsOf = (w: World, fn: Fn, handed: boolean, last = 0, leaving = false): Versions => {
  const all = new Map<string, Version | string>();
  const compiled = (fields: boolean, loud: boolean, waiting: readonly number[], wary: boolean): Version | string => {
    try {
      const funcs = lower(w.k, fn, fields, handed, w.lent !== undefined, leaving && (w.lent?.waits ?? false), loud, waiting, wary, w.lent?.writtenOf);
      const made: Partial<Record<Mode | `${Mode} deep`, Made>> = { numbers: make(w, funcs, "numbers", last) };
      return { funcs, in: (mode, deep) => (made[deep ? `${mode} deep` as const : mode] ??= make(w, funcs, mode, last, deep)) };
    } catch (e) {
      if (e instanceof Unsupported) return e.message;
      // The compiler goes through a function on the host's stack, which it may not fit.
      if (e instanceof RangeError) return "it is nested too deep";
      throw e;
    }
  };
  return (fields, loud, waiting = [], wary = false) => {
    const of = (fields: boolean): string => `${fields} ${loud} ${waiting} ${wary}`;
    let v = all.get(of(fields));
    if (v === undefined) {
      if (all.size >= MOST_VERSIONS) return "it is called in too many ways";
      all.set(of(fields), (v = compiled(fields, loud, waiting, wary)));
    }
    // A function that handles fields itself was compiled for them the first time.
    if (!fields && typeof v !== "string" && v.funcs[0].fields) all.set(of(true), v);
    return v;
  };
};
/** So often a call that may stop is begun again for a value that waited. */
const MOST_TURNS = 4;
/** So often one function is compiled at most, for what it is given. */
const MOST_VERSIONS = 16;
/** True where a run gave no answer for a reason that holds from where it was on: what it did before that stands. */
const comesToNothing = (e: unknown): boolean => e === LATE || e === REFUSE || e === WEAKER || e === PUT_OFF || e instanceof RangeError || e instanceof NotHanded || (e instanceof NotWorkedOut && waitsOrPerforms(e.value));
const MAY_REST = "it may rest on an assumption, a sample or a limit";
/** Why a call was left to the machine that may well be answered with less room taken: its own calls, later. */
export const TOO_DEEP = "the host's stack ran out";
type Outcome<T> = { readonly value: T; readonly by: Mode; readonly steps: number; /** True where something in it goes back put off. */ readonly off: boolean } | { readonly needs: Lazy; /** Where it may wait: as `NotWorkedOut` has it. */ readonly alone?: { readonly passed: boolean } } | { readonly why: string } | { readonly spent: true; readonly by: Mode };
/** `loud`: a function reaches an effect. `late`: it was given what may perform or wait, and so what it is given is looked at from now on. */
interface How { loud: boolean; late: boolean; /** What was put in a structure or handed to a function that is a value performed or waited: it is run as code that is wary of that, where there is such. */ wary?: boolean; /** What it was given that may wait did not fit on the host's stack: such values are often made one of the other. */ deep?: boolean }
/**
 * Runs a version in each way of holding an integer it takes, and the one for fields where a value carries some.
 * Each run may take this many steps. Those of a run that answers nothing are only told to the machine. Where one that may stop comes to nothing, it runs again up to
 * the last place it may have stopped at, or where it put off what it could not work out: from there on it is the machine's. `args`: what it is given, by the parameters of what was compiled.
 */
function answered<T>(w: World, versions: Versions, how: How, args: readonly V[], steps: number, run: (made: Made, funcs: readonly Func[]) => T, turn = 0, fn?: Fn): Outcome<T> {
  let fields = false;
  let waiting: readonly number[] = how.late ? mayWait(args) : [];
  let loud = how.loud || waiting.length > 0;
  let wary = how.wary === true;
  let version = versions(false, loud, waiting, wary);
  // Where it cannot be compiled for what may wait, it may still answer without that.
  if (typeof version === "string" && waiting.length > 0) version = versions(false, (loud = how.loud), (waiting = []), wary);
  let at = Infinity;
  let deep = w.deep ?? (waiting.length > 0 && how.deep === true);
  let made!: Made;
  let beside: ReturnType<typeof needsOnly> = false;
  for (let mode: Mode = "numbers"; ; ) {
    if (typeof version === "string") return { why: version };
    try {
      made = version.in(mode, deep);
      made.WAITING.n = 0;
      w.goesDeep = made.deep;
      // What an earlier run came to that was not answered is nothing's.
      w.tally.clear();
      w.off = false;
      made.reads.clear();
      w.hush.n = w.said.n = 0;
      w.hush.told = false;
      w.said.rests.clear();
      w.lent?.again();
      [w.stop.n, w.stop.at, w.stop.into] = [0, at, 0];
      w.hold.uses = w.hold.forks = w.hold.from = 0;
      w.fuel.start(steps);
      w.walked = 0;
      const value = run(made, version.funcs);
      const keeps = w.lent === undefined || told(w, w.lent, made);
      if (keeps === undefined && w.lent !== undefined) {
        w.lent.wasted(w.fuel.used);
        return { why: MAY_REST };
      }
      if (keeps === true) workedNow(w, made);
      return { value, by: mode, steps: w.fuel.used, off: w.off };
    } catch (e) {
      if (e === SPENT) return { spent: true, by: mode };
      w.lent?.wasted(w.fuel.used + w.walked);
      // Something performed or waited where it is taken for pure. It is run again as code that takes nothing for that.
      if (w.hush.told && how.wary === undefined && !fields && w.lent !== undefined && (e === LATE || e instanceof NotHanded || (e instanceof NotWorkedOut && waitsOrPerforms(e.value)))) {
        const to = versions(false, true, waiting, true);
        how.wary = typeof to !== "string" && !to.funcs[0].fields;
        if (how.wary) {
          [version, at, wary, loud] = [to, Infinity, true, (how.loud = true)];
          continue;
        }
      }
      if (e === INEXACT) mode = "bigint";
      else if (e === CARRIES) [version, at, wary] = [versions((fields = true), loud, waiting), Infinity, false];
      // Nothing was performed yet. From now on it is run as code that may.
      else if (e === LOUD) {
        version = versions(fields, true, waiting);
        if (typeof version === "string") return { why: HANDED + version };
        how.loud = loud = true;
      }
      // It is given what may perform or wait: that is handed on as it is, up to where it is needed.
      else if (e instanceof NotWorkedOut && !how.late && w.lent !== undefined && waitsOrPerforms(e.value)) {
        // One that performs nothing may need that alone: then there is no use in going through it again, to hand on what is not there.
        if (!how.loud && !fields && fn !== undefined && turn === 0 && needsOnly(fn, args, e, made) === true) return { needs: e.value, alone: { passed: false } };
        how.late = loud = true;
        waiting = mayWait(args);
        version = versions(fields, true, waiting, wary);
        if (typeof version === "string") return { needs: e.value };
      }
      // Something already waited where it is taken for pure, so what comes of this code is not used, deep or not. Where it may stop, it stops there first. From the next turn on it goes deep.
      else if (e instanceof RangeError && !deep && !(w.hush.told && turn === 0 && at === Infinity && w.stop.n > 0)) {
        deep = true;
        if (waiting.length > 0) how.deep = true;
        w.deepened = (w.deepened ?? 0) + 1;
      }
      else if (e instanceof NotWorkedOut && !e.alone && fn !== undefined && (w.stop.n < 2 || turn < MOST_TURNS) && waitsOrPerforms(e.value) && (beside = needsOnly(fn, args, e, made)) !== false) return beside === true ? { needs: e.value, alone: { passed: false } } : { needs: beside };
      // Not again and again from the start, where it may stop further on.
      else if (e instanceof NotWorkedOut && e.alone && waiting.length > 0 && waitsOrPerforms(e.value) && (w.stop.n < 2 || turn < MOST_TURNS)) return { needs: e.value, alone: { passed: e.passed } };
      else if (w.stop.n > 0 && at === Infinity && comesToNothing(e)) {
        at = w.hold.from > 0 ? w.hold.from : w.stop.n;
        // It waits for more than one thing, in a function that is given all of that as one value: stopping where that begins, it is asked for that alone, and then goes through it once.
        // Further on the machine would be left with what each turn made of it. It is then asked for by itself, and `into` is never set by the function that was asked for: so each does this once.
        const { into } = w.stop;
        if (e instanceof NotWorkedOut && into > 0 && into < at) at = into;
      }
      else if (e === LATE) return { why: "it needs from the start what only the machine can evaluate" };
      else if (e === REFUSE) return { why: "it refuses, or was given what compiled code does not take" };
      else if (e === WEAKER) return { why: MAY_REST };
      else if (e === PUT_OFF) return { why: "its answer has an entry put off" };
      else if (e instanceof NotWorkedOut) return { needs: e.value };
      else if (e instanceof NotHanded) return { why: HANDED + e.why };
      // The host's stack ran out, and that of code that keeps a list of its own did.
      else if (e instanceof RangeError) return { why: TOO_DEEP };
      else throw e;
    } finally {
      letGo(w);
    }
  }
}

/**
 * A claim that rests on an assumption or a sample is weaker than decided, and what rests on a limit is not kept.
 * What is told here is what an answer may rest on, which would weaken claims that do not: only the machine can say which do.
 */
const weakens = (r: Rest): boolean => r.kind === "assumption" || r.kind === "limit" || (r.kind === "kernel" && r.sampled !== undefined);
/** What a call may rest on; undefined where it must be the machine's. */
function restsOf(made: Made): readonly Rest[] | undefined {
  const rests = new Set<Rest>();
  const met = new Set<Reads>([made.always, made.reads]);
  for (const { now, kept } of met) {
    for (const x of kept) met.add(x);
    for (const r of now.rests) rests.add(r);
    for (const f of now.functions) {
      if (f.made !== undefined) met.add(f.made.always);
      if (f.madeDeep !== undefined) met.add(f.madeDeep.always);
      if (f.reads !== undefined) met.add(f.reads);
    }
  }
  const all = [...rests];
  return all.some(weakens) ? undefined : all;
}
/** That of calls that read nothing that rests on anything, for as long as the constants have read no more. */
const usual = new WeakMap<Made, { readonly size: number; readonly rests: readonly Rest[] | undefined }>();
/** What a call may rest on, as `restsOf`, kept where it is as usual. */
function groundsOf(made: Made): readonly Rest[] | undefined {
  const { said } = made.world;
  const all = groundsRead(made);
  return all === undefined || said.rests.size === 0 ? all : [...new Set([...all, ...said.rests])];
}
function groundsRead(made: Made): readonly Rest[] | undefined {
  const { reads, always } = made;
  const plain = reads.empty && always.functions.size === 0 && always.kept.size === 0;
  let known = plain ? usual.get(made) : undefined;
  if (known === undefined || known.size !== always.rests.size) {
    known = { size: always.rests.size, rests: restsOf(made) };
    if (plain) usual.set(made, known);
  }
  return known.rests;
}
/** The scope of what is worked out, which is evaluated in none. */
const NOWHERE = new ScopeV(undefined);
/** Tells the machine the claims a call decided, and what its answer and they may rest on; or undefined where it must decide them. False: it evaluates the call again. */
function told(w: World, lent: Lent, made: Made): boolean | undefined {
  const rests = groundsOf(made);
  if (rests === undefined) return undefined;
  return lent.answered(w.tally.size === 0 ? [] : [...w.tally].map(([n, times]) => [w.claims.all[n] as Expr, times] as const), rests, w.fuel.used - 1);
}

/** How often a call did not fit on the host's stack, and ran again as code for deep recursion. */
export const deepened = (k: Kernel): number => worldOf(k).deepened ?? 0;
/** The values tried that nothing may have needed, and the steps that took. */
export const triedBy = (k: Kernel): readonly [number, number] => [worldOf(k).fuel.tries, worldOf(k).fuel.tried];
/** For tests: compiled code of this kernel is not tried on the host's stack first. */
export const startDeep = (k: Kernel): void => {
  worldOf(k).deep = true;
};
/** For tests: a run is given up after each so many effects, so that they are met again. */
export const startStumbling = (k: Kernel, each: number): void => {
  worldOf(k).stumbles = { each, n: 0 };
};
/** From now on every probe that uses the host's stack finds it full. The tests use it. */
export const startCrowded = (k: Kernel): void => {
  worldOf(k).crowded = true;
};
/** Code compiled for this kernel from now on is called by its machine. */
export const lend = (k: Kernel, lent: Lent): void => {
  worldOf(k).lent = lent;
};
/**
 * A function as the machine calls it, with arguments that may not be worked out: it gives the answer, or an
 * argument, or a part of one, that it needs, or what is left for the machine to evaluate, or why it must evaluate the call, or that its steps ran out. A string is why it is
 * not compiled. `loud`: it reaches an effect. `alone`: it is compiled by itself, and not as an instance of the function as written. Undefined where it is none.
 */
export function entry(k: Kernel, fn: Fn, lent: Lent, alone: boolean, loud = false): ((args: readonly V[], steps: number, turn?: number) => Outcome<V | Remaining>) | string | undefined {
  const w = worldOf(k);
  const shared = alone ? undefined : instanceOf(w, fn, lent);
  if (!alone && shared === undefined) return undefined;
  const versions = shared?.versions ?? versionsOf(w, fn, true, 0, true);
  // One that reaches an effect is compiled as code that may perform, where that can be.
  const how: How = { loud: loud && typeof versions(false, true) !== "string", late: false };
  const first = versions(false, how.loud);
  if (typeof first === "string") return first;
  const codeIn = (m: Made): CodeValue["code"] => (shared === undefined ? m.value : m.closed(...shared.own.map((v) => waiting(v, m, m.reads)))).code;
  // The machine has counted the call itself, so entering the function is free.
  return (args, steps, turn) => answered(w, versions, how, shared === undefined ? args : [...args, ...shared.own], steps + 1, (m) => {
    const to: Asked = { k, structure: lent.structure, off: new Map(), todo: [], had: new Map(), inTurn: m.deep };
    w.asked = to;
    let x: unknown;
    try {
      x = codeIn(m)(...args.map((a) => waiting(a, m, m.reads)));
    } catch (e) {
      if (!(e instanceof Leave)) throw e;
      return finished(to, new Remaining(e.left.part as V, scopeOf(to, e, m)));
    }
    return finished(to, given(to, x, "any", m) as unknown as V);
  }, turn, shared === undefined ? fn : shared.fn);
}

export function compile(k: Kernel, f: Value): Compiled | NotCompiled {
  let root = f as unknown as V;
  while (root instanceof Lazy && root.done) root = root.value;
  if (!(root instanceof Fn)) return { ok: false, reason: "it is not a composed function" };
  const fn = root;
  const w = worldOf(k);
  const versions = versionsOf(w, fn, false);
  const first = versions(false, false);
  if (typeof first === "string") return { ok: false, reason: first };
  const { params, result } = first.funcs[0];

  const call = (args: readonly Value[], limits?: Limits): Answer => {
    const r: Outcome<Value> = args.length !== params.length ? { why: "the number of arguments" }
      : answered(w, versions, { loud: false, late: false }, [], limits?.steps ?? Infinity, (m, funcs) => given({ k, had: new Map(), inTurn: m.deep }, m.run(...args.map((a, i) => taken(a as unknown as V, funcs[0].params[i], m, m.reads))), funcs[0].result, m));
    if ("value" in r) return { value: r.value, refuted: false, ended: "complete", by: r.by };
    if ("spent" in r) return { value: k.expression(f, [...args]), refuted: false, ended: "limit", by: r.by };
    const on = k.evaluate(k.expression(f, [...args]), limits);
    return { value: k.current(on.value), refuted: on.refuted, ended: on.ended, by: "machine", why: "why" in r ? r.why : "it was given what is not worked out" };
  };
  return { ok: true, params, result, source: (mode) => emitJs(first.funcs, mode).text, call };
}
