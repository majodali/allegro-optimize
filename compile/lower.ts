// From a function of the kernel to the form it is compiled from (ir.ts). What is outside the
// scope is refused with the reason, and the function stays on the machine.
//
// The scope now: pure functions over integers, floats, truths, texts, symbols, structures and
// functions, and the metadata fields these carry. What a function reads of those around it is handed to it as more parameters. It reads the kernel's own classes, as the survey does.

import type { Kernel, Rest, Value } from "../next/kernel/interface.js";
import { Bits, CellV, Decided, Expr, Fn, KernelPrim, Lazy, NameRef, Param, Prim, Quoted, Refuted, RULES, ScopeV, Struct, Sym, Writer, type V } from "../next/kernel/values.js";
import { shipped } from "../next/prims/index.js";
import { infer, outcomeLeaves, mayPerform } from "./infer.js";
import { Binding, Func, partsOf, PRIMITIVES, TooLarge, Unsupported, type Left, type Node } from "./ir.js";

/** A primitive is known by the hash of its content: one that only has the name of a shipped one is not it. */
export const NAMES: ReadonlyMap<string, string> = new Map(shipped.map((p) => [p.hash, p.name] as const));
/** So many functions made of one as written are compiled into what holds them. The others are handed over at a run: each may hold the next, without end. */
const INSIDE = 8;
/** A function larger than this is not compiled. */
const LARGEST = 20_000;
/** Nor one that stands for more parts than this, written out or as values it holds. */
const MOST_PARTS = 200_000;

/** Bytes as a text of characters from 0 to 255. */
export const bytesText = (bytes: Uint8Array): string => {
  let t = "";
  for (let i = 0; i < bytes.length; i += 4096) t += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return t;
};

const calling = new WeakMap<object, Fn>();
/** A primitive as a value is compiled as the function that calls it with what it is given: one for each primitive. */
export const callingOf = (p: Prim | KernelPrim): Fn => {
  let fn = calling.get(p);
  if (fn === undefined) {
    const params = Array.from({ length: p instanceof Prim ? p.declaration.arity : p.arity }, (_, i) => new Param(`a${i}`));
    calling.set(p, (fn = new Fn(params, new Expr(p, params))));
  }
  return fn;
};

/** The place of a function that is the same wherever it stands. */
const ANYWHERE = {};

type Scope = NameRef["scope"];
type Named = Binding | { readonly fn: Fn; readonly env: Env | undefined } | { readonly tied: V; readonly env: Env; /** What the kernel evaluates to it. */ readonly source: V };
/** What is in scope: the names of a block written in a function, a function's parameters, or a scope of the program around them. */
type Env =
  | { readonly names: Map<Sym, Named>; /** What each is bound to, as written. */ readonly written: Map<Sym, V>; readonly outer: Env | undefined }
  | { readonly params: readonly Param[]; readonly func: Func; readonly outer: Env | undefined }
  /** `outer` is where a value put off stands: what its own scope does not hold is read there. */
  | { readonly scope: Scope; readonly outer?: Env };
/** What tells one place to look names up from another. */
const placeOf = (env: Env | undefined): object | undefined => (env !== undefined && "scope" in env && env.outer === undefined ? env.scope : env);

/** What rests on a primitive: one record for each. */
export const PRIMITIVE_RESTS: ReadonlyMap<string, Rest> = new Map<string, Rest>(shipped.map((p) => [p.hash, { kind: "primitive", hash: p.hash, name: p.name }] as const));

/**
 * What stands for a value, seen through. A value put off is left as it is where it must be read in its own scope.
 * `rests` is told what the values passed through rested on.
 */
const seenThrough = (v: V, rests?: (r: Rest) => void): V => {
  for (;;) {
    if (v instanceof Lazy) {
      const x = v.value;
      if (!v.done && (x instanceof Expr || x instanceof Struct || x instanceof Fn || x instanceof Param || x instanceof Sym)) return v;
      if (rests !== undefined) v.rests.forEach(rests);
      v = x;
    } else if (v instanceof CellV && v.filled) {
      if (v.source !== undefined) rests?.(v.source);
      v = v.value as V;
    }
    else if (v instanceof Decided) throw new Unsupported("a value carries the outcome of a claim");
    else return v;
  }
};

/** The parts made functions of what they read, each once: it may be met again wherever it is compiled. */
const closedParts = new WeakMap<V, { readonly keys: readonly (Param | Sym)[]; readonly around: Scope | undefined; readonly fn: Fn }>();
/** A part as a function of the parameters and names it reads: a name is bound to a parameter in a block around it. */
function closedPart(k: Kernel, part: V, keys: readonly (Param | Sym)[], around: Scope | undefined, tie: Parameters<NonNullable<Left["closed"]>>[0]): Fn {
  const known = closedParts.get(part);
  if (known !== undefined && known.around === around && known.keys.length === keys.length && known.keys.every((x, i) => x === keys[i])) return known.fn;
  const params = keys.map((x) => (x instanceof Param ? x : new Param(x.fqn)));
  const names = keys.flatMap((x, i) => (x instanceof Sym ? [[x, params[i]] as const] : []));
  const body = around === undefined ? part : (tie(part, around, new Set(names.map(([x]) => x))) as V);
  const fn = new Fn(params, names.length === 0 ? body : new Expr(k.kernelPrimitive("block") as unknown as V, [new Struct(names), body]));
  closedParts.set(part, { keys, around, fn });
  return fn;
}

const NOTHING: ReadonlySet<Param | Sym> = new Set();
/** Parts found to leave nothing open. Evaluating what is in one does not change that, and one function after another may hold all of a long chain. */
const shut = new WeakSet<V>();
/**
 * The parameters and names a part leaves open: those it reads that neither a function or a block in it nor the scope of a
 * value put off in it has. A part with none is the same wherever it stands. Worked out once for each part, for
 * as long as nothing is evaluated.
 *
 * A value may hold itself, as a type holds methods that name it. So what is open in the parts found is
 * worked out from "nothing" up, until nothing changes.
 */
function openIn(): (v: V) => ReadonlySet<Param | Sym> {
  const all = new Map<V, ReadonlySet<Param | Sym>>();
  /** As `seenThrough`, but a claim's outcome is let pass: it is refused only where it is compiled. */
  const through = (v: V): V => {
    while ((v instanceof Lazy && (v.done || !(v.value instanceof Expr || v.value instanceof Struct || v.value instanceof Fn || v.value instanceof Param || v.value instanceof Sym))) || (v instanceof CellV && v.filled)) v = v.value as V;
    return v;
  };
  /** What a part is made of, and what of that it closes. */
  const madeOf = (v: V): { readonly parts: readonly V[]; readonly closes?: (x: Param | Sym) => boolean } => {
    const held = v instanceof Bits || v instanceof Struct || v instanceof Fn ? [...(v.fields?.values() ?? [])] : [];
    // What a function carries is written outside it. That its parameters are taken for closed there costs nothing: none is read there.
    if (v instanceof Fn) return { parts: [v.body, ...held], closes: (x) => x instanceof Param && v.params.includes(x) };
    if (v instanceof Lazy) return { parts: [v.value], closes: (x) => (x instanceof Param ? given(v.scope, x) : tied(v.scope, x)) };
    if (v instanceof Struct) return { parts: [...v.entries.flatMap(([key, e]) => (key === null || through(key) instanceof Sym ? [e] : [key, e])), ...held] };
    if (!(v instanceof Expr)) return { parts: held };
    const head = through(v.fn);
    const names = head instanceof KernelPrim && head.name === "block" && v.args.length > 0 ? through(v.args[0]) : undefined;
    const bound = new Set(names instanceof Struct ? names.entries.map(([key]) => (key === null ? undefined : through(key))) : []);
    return { parts: [v.fn, ...v.args], closes: bound.size === 0 ? undefined : (x) => bound.has(x) };
  };
  const given = (s: Scope, p: Param): boolean => {
    const x = s.params?.get(p);
    return x !== undefined && x !== p;
  };
  const tied = (from: Scope, name: Sym): boolean => {
    for (let s: Scope | undefined = from; s !== undefined; s = s.parent) if (s.bindings.has(name)) return true;
    return false;
  };
  return (root0) => {
    const root = through(root0);
    const known = all.get(root);
    if (known !== undefined) return known;
    // The parts of a part come before it, but where it holds itself.
    const order: { readonly v: V; readonly parts: readonly V[]; readonly closes?: (x: Param | Sym) => boolean }[] = [];
    const toRead: { readonly v?: V; readonly over?: (typeof order)[number] }[] = [{ v: root }];
    for (let next = toRead.pop(); next !== undefined; next = toRead.pop()) {
      if (next.over !== undefined) order.push(next.over);
      const { v } = next;
      if (v === undefined) continue;
      if (all.has(v)) continue;
      if (shut.has(v)) {
        all.set(v, NOTHING);
        continue;
      }
      if (all.size > MOST_PARTS) throw new TooLarge("it is too large");
      all.set(v, v instanceof Param || v instanceof Sym ? new Set([v]) : NOTHING);
      if (v instanceof Param || v instanceof Sym) continue;
      const { parts, closes } = madeOf(v);
      if (parts.length === 0) continue;
      const own = parts.map(through);
      toRead.push({ over: { v, parts: own, closes } }, ...own.map((v) => ({ v })));
    }
    for (let changed = true; changed; ) {
      changed = false;
      for (const { v, parts, closes } of order) {
        const before = all.get(v) as ReadonlySet<Param | Sym>;
        let now: Set<Param | Sym> | undefined;
        for (const part of parts) for (const x of all.get(part) as ReadonlySet<Param | Sym>) if (!before.has(x) && !now?.has(x) && closes?.(x) !== true) (now ??= new Set(before)).add(x);
        if (now !== undefined) {
          all.set(v, now);
          changed = true;
        }
      }
    }
    for (const { v } of order) if ((all.get(v) as ReadonlySet<Param | Sym>).size === 0) shut.add(v);
    return all.get(root) as ReadonlySet<Param | Sym>;
  };
}

/** What is worked out, through what stands for it; undefined where it is not. */
const workedOut = (v: V | undefined): V | undefined => {
  while (v !== undefined && ((v instanceof Lazy && v.done) || (v instanceof CellV && v.filled))) v = v.value;
  return v;
};
/** True where no primitive hands a field on: its rule gives nothing, whatever it is told. Compiled code knows no other rule. */
export const droppedByAll = (field: Sym): boolean => {
  const gives = workedOut(RULES.get(field)?.body);
  return gives instanceof Struct && gives.entries.length === 0 && gives.fields === undefined;
};

/** What evaluating something may come to: a claim, or a call of a function worked out at a run. `holds`: a claim is met in it, evaluated or not. */
interface Comes { claims: boolean; applies: boolean; holds: boolean }
/**
 * Tells where evaluating a node may decide a claim. A function only held decides none, but where something met on the
 * way calls a function worked out at a run, that may be any that is met. What functions and bindings come to is
 * worked out once for all that is asked, from "nothing" up, until nothing changes.
 */
function deciding(): (root: Node) => boolean {
  interface Body extends Comes { /** What is evaluated with it, and what it only holds. */ readonly evaluates: Set<Body>; readonly has: Set<Body> }
  const all = new Map<Func | Binding, Body>();
  const read = (root: Node, toRead: (Func | Binding)[]): Body => {
    const it: Body = { claims: false, applies: false, holds: false, evaluates: new Set(), has: new Set() };
    const nodes: (Node | undefined)[] = [root];
    const met = (of: Func | Binding): Body => {
      let b = all.get(of);
      if (b === undefined) {
        all.set(of, (b = { claims: false, applies: false, holds: false, evaluates: new Set(), has: new Set() }));
        toRead.push(of);
      }
      return b;
    };
    while (nodes.length > 0) {
      const n = nodes.pop();
      if (n === undefined) continue;
      if (n.op === "claim") it.claims = it.holds = true;
      if (n.op === "given") it.holds = true;
      if (n.op === "apply" || n.op === "spread") it.applies = true;
      if (n.op === "call") it.evaluates.add(met(n.callee));
      if (n.op === "constant") it.evaluates.add(met(n.func));
      if (n.op === "bound") it.evaluates.add(met(n.binding));
      if (n.op === "function") it.has.add(met(n.func));
      nodes.push(...partsOf(n));
    }
    return it;
  };
  const settle = (bodies: readonly Body[]): void => {
    for (let changed = true; changed; ) {
      changed = false;
      for (const b of bodies) {
        const [claims, applies, holds] = [b.claims, b.applies, b.holds];
        for (const x of b.evaluates) {
          b.claims ||= x.claims;
          b.applies ||= x.applies;
          b.holds ||= x.holds;
        }
        for (const x of b.has) b.holds ||= x.holds;
        changed ||= b.claims !== claims || b.applies !== applies || b.holds !== holds;
      }
    }
  };
  return (root) => {
    const toRead: (Func | Binding)[] = [];
    const it = read(root, toRead);
    const made: Body[] = [];
    for (let of = toRead.pop(); of !== undefined; of = toRead.pop()) {
      const b = all.get(of) as Body;
      const value = of instanceof Func ? of.body : of.value;
      if (value !== undefined) Object.assign(b, read(value, toRead));
      made.push(b);
    }
    // Those met last are mostly what the others call.
    settle([...made.reverse(), it]);
    return it.claims || (it.applies && it.holds);
  };
}
/**
 * A constant is evaluated once for all calls, and the claims it decides are no one call's. One the machine
 * evaluates too is left to it. One written in a function is evaluated where it stands, at each call.
 */
function settleClaims(funcs: readonly Func[], inlined: readonly Node[]): void {
  const decides = deciding();
  for (const f of funcs) {
    if (!f.constant || f.body.op === "given") continue;
    // One that waits may have come by the time it is needed. What an entry performs is performed once, whoever reads it: then the structure is to be the machine's own, and not another one like it.
    if (!decides(f.body) && !(f.asked !== undefined && isLate(f.body))) f.asked = undefined;
    else if (f.asked === undefined) {
      f.each = true;
      f.source = undefined;
    }
  }
  if (inlined.some(decides)) throw new Unsupported("a value put off decides a claim, and reads what is around it");
}

/** True where evaluating it comes to something only the machine can evaluate, or may perform, or gives a structure or a function that holds such. */
function isLate(root: Node): boolean {
  const met = new Set<object>();
  const toRead = [root];
  for (let n = toRead.pop(); n !== undefined; n = toRead.pop()) {
    if (n.op === "late" || n.op === "perform") return true;
    const inside = n.op === "call" ? n.callee : n.op === "constant" ? n.func : n.op === "bound" ? n.binding : undefined;
    if (inside !== undefined && !met.has(inside)) {
      met.add(inside);
      toRead.push(inside instanceof Func ? inside.body : inside.value);
    }
    toRead.push(...partsOf(n));
  }
  return false;
}

/** Why a function that performs an effect is not compiled as others are: then it may be as one that performs (`loud`). */
export const PERFORMS = "it performs an effect";
/**
 * The functions compiled together: the first is the one asked for. `fields`: they may be given values that carry
 * some. `handed`: the first is called as a function handed over, by code that hands what it may not need unevaluated.
 * `counting`: the machine calls it, and counts the claims it decides. `leaving`: the machine takes back what is left of a
 * body where that may perform an effect or wait ("rest" in ir.ts). It tells which claims are counted as ones that wait.
 * `loud`: they perform effects themselves (EFFECTS.md, "Performing effects in compiled code"), and what is evaluated keeps the machine's order. Only effects that
 * answer at once: what else is not compiled is left to the machine where it is needed ("late" in ir.ts). `waiting`: the parameters of the first that may
 * perform, or wait, when they are evaluated. `wary`: so may what is read in a structure, and what a function that is a value is given.
 */
export function lower(k: Kernel, root: Fn, fields = false, handed = false, counting = false, leaving: false | ((claim: Expr) => boolean) = false, loud = false, waiting: readonly number[] = [], wary = false, writtenOf?: (fn: Fn) => Fn): readonly Func[] {
  const funcs: Func[] = [];
  const rests = new Set<object>();
  const value = (v: V): V => seenThrough(v, (r) => void rests.add(r));
  /** One function of the kernel may stand in two places, and read other things in each. */
  const made = new Map<Fn, Map<object | undefined, Func>>();
  const open = openIn();
  /** Where a function is called or made a value: what it reads of those around it is handed over there. */
  const sites: { readonly args: Node[]; /** How many were written. */ readonly written: number; readonly callee: Func; readonly from: Func }[] = [];
  const written = new Map<Node, { readonly fn: Fn; readonly env: Env | undefined }>();
  const pending: (() => void)[] = [];
  let [bindings, nodes, depth] = [0, 0, 0];

  const inside = new Map<Fn, Set<object>>();
  /**
   * What the machine has for a function that is not to be compiled into this: it is asked for at a run. Undefined for one that is. `writtenOf` gives the function as written that one was made
   * of. One made in compiled code is as written, in a scope of its own.
   */
  const handedIn = (fn: Fn, env: Env | undefined): V | undefined => {
    if (!counting) return undefined;
    const from = writtenOf?.(fn) ?? fn;
    // One that was made and reads nothing around it is the same wherever it stands, also in the body of another.
    if (from !== fn && open(fn).size === 0) env = undefined;
    const scope = env !== undefined && "scope" in env && env.outer === undefined ? env.scope : undefined;
    if (env === undefined ? from === fn : scope === undefined) return undefined;
    const one = scope ?? fn;
    let all = inside.get(from);
    if (all === undefined) inside.set(from, (all = new Set()));
    if (all.has(one) || all.size < INSIDE) {
      all.add(one);
      return undefined;
    }
    return scope === undefined ? fn : new Lazy(fn, scope);
  };
  const given = new Map<Fn, Map<Scope | undefined, Node>>();
  const funcOf = (fn: Fn, env: Env | undefined, name: string): Func => {
    let at = made.get(fn);
    if (at === undefined) made.set(fn, (at = new Map()));
    let f = at.get(ANYWHERE) ?? at.get(placeOf(env));
    if (f !== undefined) return f;
    if (k.moduleOf(fn as unknown as Value) !== undefined) throw new Unsupported("it calls a module");
    f = new Func(funcs.length, name, fn.params.length, false);
    at.set(open(fn).size === 0 ? ANYWHERE : placeOf(env), f);
    funcs.push(f);
    const it = f;
    pending.push(() => {
      it.body = (loud ? loudly : tail)(fn.body, { params: fn.params, func: it, outer: env }, it);
    });
    return f;
  };
  /** A value of the program around the function, or a structure that reads nothing: one for all that use it. */
  const [names, structures, carriers, putOff]: Map<object | undefined, Map<V, Node>>[] = [new Map(), new Map(), new Map(), new Map()];
  const primitives = new Map<V, Node>();
  /** Where a value put off is read: in its own scope, and then where it stands. One place for each, so that it is compiled once. */
  const scopes = new Map<Lazy, Map<object | undefined, Env>>();
  const scopeOf = (v: Lazy, around: Env | undefined): Env => {
    // One that leaves nothing open stands in its own scope alone, wherever it is read: that is one place, not many.
    const env = open(v).size === 0 ? undefined : around;
    let at = scopes.get(v);
    if (at === undefined) scopes.set(v, (at = new Map()));
    let own = at.get(placeOf(env));
    if (own === undefined) at.set(placeOf(env), (own = { scope: v.scope, outer: env }));
    return own;
  };
  /** What a parameter stands for: one of a function being compiled, or what a call made before was given. */
  const paramOf = (p: Param, env: Env | undefined): { readonly func: Func; readonly index: number } | { readonly given: V } | undefined => {
    for (let e = env; e !== undefined; e = e.outer) {
      const given = "scope" in e ? e.scope.params?.get(p) : undefined;
      if (given !== undefined && given !== p) return { given };
      const index = "params" in e ? e.params.indexOf(p) : -1;
      if (index >= 0 && "func" in e) return { func: e.func, index };
    }
    return undefined;
  };
  /** `asked`: what the machine evaluates to it once, for all that read it. Without that it is a value written in a function. */
  const constantOf = (constants: Map<V, Node>, v: V, name: string, body: (f: Func) => Node, source?: V, asked?: V): Node => {
    let n = constants.get(v);
    if (n === undefined) {
      const f = new Func(funcs.length, name, 0, true);
      f.source = source;
      if (counting) f.asked = asked;
      funcs.push(f);
      constants.set(v, (n = { op: "constant", func: f }));
      pending.push(() => { f.body = body(f); });
    }
    return n;
  };
  /** Those that stand in one place: what is written once may stand in several scopes of the program, and be another value in each. */
  const standing = (all: Map<object | undefined, Map<V, Node>>, env: Env | undefined): Map<V, Node> => {
    let here = all.get(placeOf(env));
    if (here === undefined) all.set(placeOf(env), (here = new Map()));
    return here;
  };
  const closed = (n: Node): boolean => {
    const w = written.get(n);
    return n.op !== "param" && n.op !== "bound" && n.op !== "let" && (w === undefined || alone(w.fn, w.env)) && partsOf(n).every(closed);
  };
  const aloneAt = new Map<V, Map<object | undefined, boolean>>();
  /**
   * True where a function, or a value put off, surely reads nothing of the functions around it. Names of the
   * program it may read, and call. What calls itself is met again while it is looked into: that reads nothing more.
   */
  const alone = (it: Fn | Lazy, env: Env | undefined): boolean => {
    let known = aloneAt.get(it);
    if (known === undefined) aloneAt.set(it, (known = new Map()));
    const before = known.get(placeOf(env));
    if (before !== undefined) return before;
    const met = new Map<V, Set<object | undefined>>();
    const toRead: (readonly [V, Env | undefined])[] = [[it, env]];
    let is = true;
    for (let next = toRead.pop(); is && next !== undefined; next = toRead.pop()) {
      const [v, at] = next;
      let places = met.get(v);
      if (places === undefined) met.set(v, (places = new Set()));
      if (places.has(placeOf(at))) continue;
      places.add(placeOf(at));
      for (const x of open(v)) {
        if (x instanceof Param) {
          const p = paramOf(x, at);
          if (p === undefined || !("given" in p)) is = false;
          else toRead.push([p.given, undefined]);
        } else {
          // A name a block inside it binds is not found here, or stands for one around it: that errs on the safe side.
          const n = look(x, at);
          if (n === undefined || "tied" in n) continue;
          if ("fn" in n) toRead.push([n.fn, n.env]);
          else is = false;
        }
      }
    }
    known.set(placeOf(env), is);
    return is;
  };
  const use = (n: Node & { readonly args: readonly Node[] }, callee: Func, from: Func, fn: Fn, env: Env | undefined): Node => {
    sites.push({ args: n.args as Node[], written: n.args.length, callee, from });
    written.set(n, { fn, env });
    return n;
  };
  const valued = new Map<Func, readonly [V, Env | undefined]>();
  const asValue = (fn: Fn, env: Env | undefined, name: string, from: Func): Node => {
    const by = handedIn(fn, env);
    if (by !== undefined) {
      const at = by instanceof Lazy ? by.scope : undefined;
      let here = given.get(fn);
      if (here === undefined) given.set(fn, (here = new Map()));
      let n = here.get(at);
      if (n === undefined) here.set(at, (n = constantOf(new Map(), fn, name, () => ({ op: "given" }), by, by)));
      return n;
    }
    const func = funcOf(fn, env, name);
    func.asValue = true;
    valued.set(func, [fn, env]);
    return carrying(fn, use({ op: "function", func, args: [] }, func, from, fn, env), env, from);
  };
  const writes = (field: Sym, x: Node, held: Node): Node => {
    if (!droppedByAll(field)) throw new Unsupported("a field has a rule that may hand it on");
    fields = true;
    return { op: "write", field, args: [x, held] };
  };
  /** What a value of the program carries, written on it. */
  const carrying = (v: Bits | Struct | Fn, content: Node, env: Env | undefined, f: Func): Node =>
    [...(v.fields ?? [])].reduce<Node>((x, [field, held]) => writes(field, x, node(held, env, f)), content);
  /** What the kernel evaluates to a value that stands in a scope of the program; undefined where it stands in a function. */
  const sourceOf = (v: V, env: Env | undefined): V | undefined => {
    if (env === undefined) return v;
    return "scope" in env && env.outer === undefined ? new Lazy(v, env.scope) : undefined;
  };

  const look = (s: Sym, env: Env | undefined): Named | undefined => {
    for (let e = env; e !== undefined; e = e.outer) {
      const n = "scope" in e ? tiedTo(e.scope, s) : "names" in e ? e.names.get(s) : undefined;
      if (n !== undefined) return n;
    }
    return undefined;
  };
  const named = (s: Sym, env: Env | undefined): Named => {
    const n = look(s, env);
    if (n === undefined) throw new Unsupported(`the name ${s.fqn} is bound nowhere in it`);
    return n;
  };
  /** What a name of the program is bound to. The names in that are looked up from where it is bound. */
  const tiedTo = (from: Scope, name: Sym): Named | undefined => {
    for (let s: Scope | undefined = from; s !== undefined; s = s.parent) {
      const b = s.bindings.get(name);
      if (b === undefined) continue;
      const [to, env] = [value(b.value), { scope: s }];
      return to instanceof Fn ? { fn: to, env } : { tied: to, env, source: new NameRef(s, name) };
    }
    return undefined;
  };
  const tied = (from: Scope, name: Sym): Named => {
    const n = tiedTo(from, name);
    if (n === undefined) throw new Unsupported(`the name ${name.fqn} is bound nowhere`);
    return n;
  };
  /** The function a callee surely is, and where it is written; undefined where that is worked out at a run. */
  const calleeOf = (v: V, env: Env | undefined): { readonly fn: Fn; readonly env: Env | undefined; readonly name: string } | undefined => {
    const f = value(v);
    if (f instanceof Fn) return handedIn(f, env) !== undefined ? undefined : { fn: f, env, name: "unnamed" };
    if (f instanceof Lazy) return f.value instanceof Fn && handedIn(f.value, scopeOf(f, env)) === undefined ? { fn: f.value, env: scopeOf(f, env), name: "unnamed" } : undefined;
    if (f instanceof Param) {
      const p = paramOf(f, env);
      return p !== undefined && "given" in p ? calleeOf(p.given, undefined) : undefined;
    }
    if (f instanceof NameRef || f instanceof Sym) {
      const n = f instanceof Sym ? named(f, env) : tied(f.scope, f.sym);
      if ("fn" in n) return handedIn(n.fn, n.env) !== undefined ? undefined : { ...n, name: f instanceof Sym ? f.fqn : f.sym.fqn };
    }
    return undefined;
  };

  /** A primitive by whatever name it is called, where what is called surely is one. */
  const primitiveOf = (v: V, env: Env | undefined): V => {
    if (v instanceof Param) {
      const p = paramOf(v, env);
      return p !== undefined && "given" in p ? primitiveOf(value(p.given), undefined) : v;
    }
    if (!(v instanceof Sym || v instanceof NameRef)) return v;
    const n = v instanceof Sym ? look(v, env) : tiedTo(v.scope, v.sym);
    return n !== undefined && "tied" in n && (n.tied instanceof Prim || n.tied instanceof KernelPrim) ? n.tied : v;
  };

  /** Values put off that read what is around them, and so are evaluated where they are read. */
  const inlined: Node[] = [];
  const from = new Map<Node, Func>();
  const readHere = (n: Node, f: Func): Node => {
    inlined.push(n);
    from.set(n, f);
    return n;
  };
  /** What each expression was written as, and where. */
  const origin = new Map<Node, readonly [V, Env | undefined]>();
  const node = (v0: V, env: Env | undefined, f: Func): Node => {
    if (++nodes > LARGEST) throw new TooLarge("it is too large");
    if (++depth > 1_000) throw new TooLarge("it is nested too deep");
    try {
      const n = loud ? nodeOrLate(v0, env, f) : nodeOf(value(v0), env, f);
      if (counting && n.op !== "constant") origin.set(n, [n.op === "late" ? v0 : value(v0), env]);
      return n;
    } finally {
      depth--;
    }
  };
  /** In code that may perform, what is not compiled stands in the way of nothing else. */
  const nodeOrLate = (v: V, env: Env | undefined, f: Func): Node => {
    try {
      return nodeOf(value(v), env, f);
    } catch (e) {
      if (!(e instanceof Unsupported) || e instanceof TooLarge) throw e;
      return { op: "late", why: e.message, args: f.constant ? [] : (orNone(() => partLeft(v, env, f, false))?.reads ?? []) };
    }
  };
  const nodeOf = (v: V, env: Env | undefined, f: Func): Node => {
    if ((v instanceof Bits || v instanceof Struct) && v.fields !== undefined) {
      const x = carrying(v, contentOf(v, env, f), env, f);
      return closed(x) ? constantOf(standing(carriers, env), v, "a value with fields", () => x, sourceOf(v, env)) : x;
    }
    return contentOf(v, env, f);
  };
  /** The bindings written out in a block, each lowered when it is read; undefined where the block is refused. */
  const blockOf = (given: V, env: Env | undefined, f: Func): Env | undefined => {
    if (!(given instanceof Struct)) throw new Unsupported("a block's bindings are worked out at a run");
    const [names, written] = [new Map<Sym, Named>(), new Map<Sym, V>()];
    const inner: Env = { names, written, outer: env };
    for (const [key, e0] of given.entries) {
      const name = key === null ? undefined : value(key);
      if (!(name instanceof Sym) || names.has(name)) return undefined;
      const e = value(e0);
      written.set(name, e0);
      if (e instanceof Fn) names.set(name, { fn: e, env: inner });
      else {
        const b = new Binding(bindings++, name.fqn, f);
        names.set(name, b);
        unworked.set(b, () => node(e, inner, f));
      }
    }
    return inner;
  };
  const contentOf = (v: V, env: Env | undefined, f: Func): Node => {
    if (v instanceof Bits) {
      if (v.bitLength === 1) return { op: "truth", value: (v.bytes[0] & 1) === 1 };
      if (v.bitLength === 64) return { op: "word", bits: new DataView(v.bytes.buffer, v.bytes.byteOffset, 8).getBigInt64(0) };
      if (!v.whole) throw new Unsupported("it holds bits that are no whole bytes");
      return { op: "text", bytes: bytesText(v.bytes) };
    }
    if (v instanceof Param) {
      const p = paramOf(v, env);
      if (p === undefined) throw new Unsupported("it reads a parameter of a function that is not in it");
      return "given" in p ? node(p.given, undefined, f) : f.reads({ owner: p.func, from: p.index });
    }
    if (v instanceof Lazy) {
      // What no run changes is evaluated once for all that read it.
      const own = scopeOf(v, env);
      const read = (f: Func): Node => node(v.value, own, f);
      return !(v.value instanceof Fn) && alone(v, env) ? constantOf(standing(putOff, own), v, "a value put off", read, undefined, v) : readHere(read(f), f);
    }
    if (v instanceof Refuted) return { op: "refuse" };
    if (v instanceof NameRef || v instanceof Sym) {
      const [n, name] = v instanceof Sym ? [named(v, env), v.fqn] : [tied(v.scope, v.sym), v.sym.fqn];
      if ("fn" in n) return asValue(n.fn, n.env, name, f);
      if ("tied" in n) return constantOf(standing(names, n.env), n.tied, name, (f) => node(n.tied, n.env, f), n.source, n.source);
      return f.reads({ owner: n.owner, from: worked(n) });
    }
    if (v instanceof Quoted) return { op: "symbol", symbol: v.inner };
    if (v instanceof Fn) return asValue(v, env, "unnamed", f);
    if (v instanceof Struct) {
      const keys = v.entries.map(([key]) => (key === null ? null : value(key)));
      const keyed = keys.length > 0 && keys[0] !== null;
      if (keys.some((key) => (key === null) === keyed)) throw new Unsupported("a structure has entries with a key and without");
      if (keyed && (new Set(keys).size !== keys.length || !keys.every((key) => key instanceof Sym))) throw new Unsupported("a structure's keys are not symbols, each once");
      const s: Node = { op: "structure", keys: keyed ? (keys as Sym[]) : undefined, args: v.entries.map(([, e]) => node(e, env, f)) };
      return closed(s) ? constantOf(standing(structures, env), v, "a structure", () => s, v.fields === undefined ? sourceOf(v, env) : undefined) : s;
    }
    // Where it is answered it goes back as the primitive, its source.
    if (v instanceof Prim || v instanceof KernelPrim) return constantOf(primitives, v, "a primitive as a value", (f) => asValue(callingOf(v), undefined, "a primitive", f), v);
    if (!(v instanceof Expr)) throw new Unsupported("it handles a key or a cell as a value");

    let head = primitiveOf(value(v.fn), env);
    // An effect is called as an entry of its capability. Known for one, it keeps its place among what is evaluated, and what it is given does too.
    const read = loud && !(head instanceof Prim) ? headOf(v, env) : head;
    if (read instanceof Prim && read.declaration.purity === "effectful") head = read;
    const part = (x: V): Node => node(x, env, f);
    if (head instanceof Prim) {
      const d = head.declaration;
      const name = d.purity === "pure" ? NAMES.get(d.hash) : undefined;
      if (d.purity !== "pure") {
        if (!loud || d.atOnce !== true) throw new Unsupported(`${PERFORMS}: ${d.capability}.${d.part}`);
        if (f.constant) throw new Unsupported("a value of the program performs an effect");
        return v.args.length === d.arity ? { op: "perform", by: head, args: v.args.map(part) } : { op: "refuse" };
      }
      rests.add(PRIMITIVE_RESTS.get(d.hash) ?? d);
      if (name === undefined || PRIMITIVES[name] === undefined) throw new Unsupported(`the primitive ${d.name} is not compiled`);
      return v.args.length === d.arity ? { op: "prim", name, args: v.args.map(part) } : { op: "refuse" };
    }
    if (head instanceof KernelPrim) {
      const op = head.name;
      if (v.args.length !== head.arity || op === "refuse") return { op: "refuse" };
      if (op === "if") return { op, args: [part(v.args[0]), part(v.args[1]), part(v.args[2])] };
      if (op === "put") return { op, args: [part(v.args[0]), part(v.args[1]), part(v.args[2])] };
      if (head instanceof Writer) return writes(head.field, part(v.args[0]), part(v.args[1]));
      if (op === "carried") {
        fields = true;
        return { op, args: [part(v.args[0]), part(v.args[1]), part(v.args[2])] };
      }
      if (op === "same" || op === "get" || op === "key") return { op, args: [part(v.args[0]), part(v.args[1])] };
      if (op === "count" || op === "kind" || op === "spelling") return { op, args: [part(v.args[0])] };
      if (op === "apply") {
        // With its list written out, it is the call that has the entries as its arguments.
        const list = value(v.args[1]);
        if (list instanceof Struct) return contentOf(new Expr(v.args[0], list.entries.filter(([key]) => key === null).map(([, e]) => e)), env, f);
        return { op: "spread", args: [part(v.args[0]), part(v.args[1])] };
      }
      if (op === "length" || op === "slice" || op === "join" || op === "symbol") return { op: "prim", name: op, args: v.args.map(part) };
      // What is performed here answers at once, so that the first is over when it has a value.
      if (op === "also" || (loud && op === "then")) {
        const first = value(v.args[0]);
        const claims = first instanceof Expr && value(first.fn) instanceof KernelPrim && (value(first.fn) as KernelPrim).name === "claim" && first.args.length === 1;
        return claims ? { op: "claim", ...(counting ? { site: first } : {}), args: [part(first.args[0]), part(v.args[1])] } : { op: "after", args: [part(first), part(v.args[1])] };
      }
      if (op === "claim") return { op, ...(counting ? { site: v.site ?? v } : {}), outcome: true, args: [part(v.args[0]), { op: "truth", value: true }] };
      if (op === "block") {
        const inner = blockOf(value(v.args[0]), env, f);
        return inner === undefined ? { op: "refuse" } : { op: "let", body: node(v.args[1], inner, f) };
      }
      if (op === "then") throw new Unsupported(`${PERFORMS}: it puts some in an order`);
      throw new Unsupported(`the kernel's ${op} is not compiled`);
    }
    const callee = calleeOf(head, env);
    if (callee === undefined) return { op: "apply", args: [part(head), ...v.args.map(part)] };
    if (callee.fn.params.length !== v.args.length) return { op: "refuse" };
    const to = funcOf(callee.fn, callee.env, callee.name);
    return use({ op: "call", callee: to, args: v.args.map(part) }, to, f, callee.fn, callee.env);
  };
  /** A binding is lowered when something reads it: one nothing reads stands in no function's way. */
  const unworked = new Map<Binding, () => Node>();
  const worked = (b: Binding): Binding => {
    const work = unworked.get(b);
    if (work !== undefined) {
      unworked.delete(b);
      b.value = work();
    } else if (b.value === undefined) throw new Unsupported("a binding reads itself");
    return b;
  };

  /** Where a name is bound, and to what, as written. */
  const writtenAt = (s: Sym, env: Env | undefined): readonly [V, Env] | undefined => {
    for (let e = env; e !== undefined; e = e.outer) {
      if ("names" in e && e.written.has(s)) return [e.written.get(s) as V, e];
      if ("scope" in e) for (let at: Scope | undefined = e.scope; at !== undefined; at = at.parent) {
        const b = at.bindings.get(s);
        if (b !== undefined) return [b.value, { scope: at }];
      }
    }
    return undefined;
  };
  const [quiet, heard] = [new Map<V, Set<object | undefined>>(), new Map<V, Set<object | undefined>>()];
  /**
   * True where an effect, `then` or an unfilled cell is reached from a value, whether or not evaluating it comes to that. So
   * a function that performs, held as a value, counts too: compiled code never calls one but in place of its own value.
   */
  const performs = (root: V, env: Env | undefined): boolean => {
    if (heard.get(root)?.has(placeOf(env))) return true;
    if (!reachesEffect(root, env)) return false;
    heard.set(root, (heard.get(root) ?? new Set()).add(placeOf(env)));
    return true;
  };
  const reachesEffect = (root: V, env: Env | undefined): boolean => {
    const met: [V, object | undefined][] = [];
    const toRead: (readonly [V, Env | undefined])[] = [[root, env]];
    for (let next = toRead.pop(); next !== undefined; next = toRead.pop()) {
      const [v, at] = next;
      if (v instanceof Bits && v.fields === undefined) continue;
      if (v instanceof Prim) {
        if (v.declaration.purity === "pure") continue;
        return forget(met);
      }
      if (v instanceof KernelPrim) {
        if (v.name !== "then") continue;
        return forget(met);
      }
      let places = quiet.get(v);
      if (places === undefined) quiet.set(v, (places = new Set()));
      if (places.has(placeOf(at))) continue;
      places.add(placeOf(at));
      met.push([v, placeOf(at)]);
      if (met.length > MOST_PARTS) throw new TooLarge("it is too large");
      if (v instanceof Lazy) toRead.push(v.done ? [v.value, undefined] : [v.value, scopeOf(v, at)]);
      else if (v instanceof CellV) {
        if (!v.filled) return forget(met);
        toRead.push([v.value as V, undefined]);
      } else if (v instanceof Param) {
        const p = paramOf(v, at);
        if (p !== undefined && "given" in p) toRead.push([p.given, undefined]);
      } else if (v instanceof Sym || v instanceof NameRef) {
        const to = v instanceof Sym ? writtenAt(v, at) : writtenAt(v.sym, { scope: v.scope });
        if (to !== undefined) toRead.push(to);
      } else if (v instanceof Expr) for (const x of [v.fn, ...v.args]) toRead.push([x, at]);
      else if (v instanceof Fn) toRead.push([v.body, at]);
      else if (v instanceof Struct) for (const [, e] of v.entries) toRead.push([e, at]);
      if (v instanceof Bits || v instanceof Struct || v instanceof Fn) for (const x of v.fields?.values() ?? []) toRead.push([x, at]);
    }
    return false;
  };
  /** What was met on the way to an effect is not known to be quiet. */
  const forget = (met: readonly (readonly [V, object | undefined])[]): true => {
    for (const [v, place] of met) quiet.get(v)?.delete(place);
    return true;
  };

  /** The value of a function, or what is left of it where it comes to something that may perform. */
  const tail = (v0: V, env: Env | undefined, f: Func): Node => {
    if (!leaving) return node(v0, env, f);
    const v = value(v0);
    if (!performs(v, env)) return node(v0, env, f);
    if (++nodes > LARGEST) throw new TooLarge("it is too large");
    if (++depth > 1_000) throw new TooLarge("it is nested too deep");
    try {
      return (v instanceof Expr ? partly(v, env, f) : undefined) ?? restOf(v, env, f);
    } finally {
      depth--;
    }
  };
  /** The value of a function that performs itself. Before what may perform or wait the rest of a body may be left to the machine ("stop" in ir.ts). */
  const loudly = (v0: V, env: Env | undefined, f: Func): Node => {
    const v = value(v0);
    if (!leaving) return node(v0, env, f);
    /** The rest of the function from here, which may be left. `next` is what is evaluated first of it. */
    const from = (body: Node, next: Node): Node => {
      const left = orNone(() => partLeft(v, env, f, false));
      return left === undefined ? body : { op: "stop", left: left.left, next, args: [body, ...left.reads] };
    };
    const head = v instanceof Expr ? primitiveOf(value(v.fn), env) : undefined;
    if (!(v instanceof Expr && head instanceof KernelPrim && v.args.length === head.arity && /^(if|block|also|then)$/.test(head.name))) {
      const n = node(v0, env, f);
      return from(n, n);
    }
    if (++nodes > LARGEST) throw new TooLarge("it is too large");
    if (++depth > 1_000) throw new TooLarge("it is nested too deep");
    try {
      const [first, second, third] = v.args;
      if (head.name === "if") {
        const test = node(first, env, f);
        return from({ op: "if", args: [test, loudly(second, env, f), loudly(third, env, f)] }, test);
      }
      if (head.name === "block") {
        const inner = value(first) instanceof Struct ? blockOf(value(first), env, f) : undefined;
        if (inner !== undefined) return { op: "let", body: loudly(second, inner, f) };
        const n = node(v0, env, f);
        return from(n, n);
      }
      const line = value(first);
      const it = node(isClaim(line) ? line.args[0] : line, env, f);
      const body = loudly(second, env, f);
      return from(isClaim(line) ? { op: "claim", ...(counting ? { site: line } : {}), args: [it, body] } : { op: "after", args: [it, body] }, it);
    } finally {
      depth--;
    }
  };
  const orNone = <T>(get: () => T): T | undefined => {
    try {
      return get();
    } catch (e) {
      if (e instanceof Unsupported) return undefined;
      throw e;
    }
  };
  /** An expression that may perform, evaluated as far as may be; undefined where that is not at all. */
  const partly = (v: Expr, env: Env | undefined, f: Func): Node | undefined => {
    const head = primitiveOf(value(v.fn), env);
    if (head instanceof Prim) return undefined;
    if (head instanceof KernelPrim) {
      if (v.args.length !== head.arity) return undefined;
      const [first, second, third] = v.args;
      if (head.name === "if") return performs(first, env) ? undefined : { op: "if", args: [node(first, env, f), tail(second, env, f), tail(third, env, f)] };
      // Once the first is worked out, and has performed nothing, both only go on with the second.
      if (head.name === "also" || head.name === "then") return sequel(v, value(first), second, env, f);
      if (head.name === "block" && value(first) instanceof Struct) {
        const inner = blockOf(value(first), env, f);
        return inner && { op: "let", body: tail(second, inner, f) };
      }
      return undefined;
    }
    const callee = calleeOf(head, env);
    if (callee === undefined || callee.fn.params.length !== v.args.length || k.moduleOf(callee.fn as unknown as Value) !== undefined) return undefined;
    if (v.args.some((a) => performs(a, env))) return undefined;
    const to = funcOf(callee.fn, callee.env, callee.name);
    return use({ op: "call", callee: to, args: v.args.map((a) => node(a, env, f)) }, to, f, callee.fn, callee.env);
  };
  /** Where the first part of a sequence comes to an end with no effect: how many such places its conditions lead to. */
  const quietEnds = (v0: V, env: Env | undefined): number => {
    const v = value(v0);
    if (!performs(v, env)) return 1;
    return isTest(v, env) ? quietEnds(v.args[1], env) + quietEnds(v.args[2], env) : 0;
  };
  const isTest = (v: V, env: Env | undefined): v is Expr => {
    const head = v instanceof Expr && v.args.length === 3 ? primitiveOf(value(v.fn), env) : undefined;
    return head instanceof KernelPrim && head.name === "if" && !performs((v as Expr).args[0], env);
  };
  /** What is called: a primitive read from a structure of the program too, as a capability's parts are. */
  const headOf = (v: Expr, env: Env | undefined): V => {
    const head = primitiveOf(value(v.fn), env);
    if (!(head instanceof Expr) || head.args.length !== 2) return head;
    const [get, key] = [primitiveOf(value(head.fn), env), value(head.args[1])];
    let [from, at]: readonly [V, Env | undefined] = [value(head.args[0]), env];
    for (let i = 0; i < 8 && (from instanceof Sym || from instanceof NameRef || from instanceof Lazy); i++) {
      const to: readonly [V, Env] | undefined = from instanceof Lazy ? [from.value, scopeOf(from, at)] : from instanceof Sym ? writtenAt(from, at) : writtenAt(from.sym, { scope: from.scope });
      if (to === undefined) return head;
      [from, at] = [value(to[0]), to[1]];
    }
    if (!(get instanceof KernelPrim && get.name === "get" && from instanceof Struct)) return head;
    const name = key instanceof Quoted ? key.inner : key;
    const entry = from.entries.find(([k]) => k !== null && value(k) === name);
    const to = entry === undefined ? undefined : primitiveOf(value(entry[1]), at);
    return to instanceof Prim ? to : head;
  };
  /**
   * What a function needs of its parameters before it performs anything or waits, by the parts it evaluates first.
   * `deep`: how many calls it looks through.
   */
  const needsFirst = (v0: V, env: Env | undefined, deep = 3): Param[] => {
    const v = value(v0);
    if (v instanceof Param) return [v];
    if (!(v instanceof Expr)) return [];
    const head = headOf(v, env);
    const all: Param[] = [];
    for (const a of firstOf(v, head, env, deep)) all.push(...needsFirst(a, env, deep));
    return all;
  };
  /** The arguments surely evaluated, in their order, up to one that may perform: that one is the last. */
  const firstOf = (v: Expr, head: V, env: Env | undefined, deep: number): V[] => {
    let of: readonly V[] = [];
    if (head instanceof Prim) of = v.args.length === head.declaration.arity ? v.args : [];
    else if (head instanceof KernelPrim) of = v.args.length === head.arity && /^(if|also|then|claim|same|kind|count|key|get)$/.test(head.name) ? v.args.slice(0, 1) : [];
    else {
      const callee = deep === 0 ? undefined : calleeOf(head, env);
      if (callee === undefined || callee.fn.params.length !== v.args.length) return [];
      const { fn } = callee;
      of = [...new Set(needsFirst(fn.body, callee.env, deep - 1))].flatMap((p) => (fn.params.includes(p) ? [v.args[fn.params.indexOf(p)]] : []));
    }
    const at = of.findIndex((a) => performs(a, env));
    return at < 0 ? [...of] : of.slice(0, at + 1);
  };
  /**
   * A line of a body stands in a claim that its value is no failure. This finds what is evaluated first in such a claim, and
   * gives how the claim is made of something else in its place. All around it performs nothing and surely evaluates it.
   */
  const lineOf = (v: V, env: Env | undefined): { readonly part: V; readonly put: (x: V) => V } => {
    const whole = { part: v, put: (x: V) => x };
    // What is left of a claim that waits is told as itself.
    if (!(v instanceof Expr) || (leaving as (claim: Expr) => boolean)(v) || !performs(v, env)) return whole;
    const head = primitiveOf(value(v.fn), env);
    const check = head instanceof Fn && head.fields === undefined && v.args.length === 1 && head.params.length === 1 && open(head).size === 0 && !performs(head, env) && needsFirst(head.body, undefined).includes(head.params[0]);
    if (!check && !(head instanceof KernelPrim && v.args.length === head.arity && (head.name === "claim" || head.name === "if") && !v.args.slice(1).some((a) => performs(a, env)))) return whole;
    const inner = lineOf(value(v.args[0]), env);
    return {
      part: inner.part,
      put: (x) => {
        const made = new Expr(v.fn, [inner.put(x), ...v.args.slice(1)]);
        made.at = v.at;
        // It is counted as the claim written.
        if (head instanceof KernelPrim && head.name === "claim") made.site = v.site ?? v;
        return made;
      },
    };
  };
  /**
   * A sequence: what follows is gone on with where the first part performs nothing. Where it does, that branch of it and what follows
   * are left. What follows is compiled once at most, or its size would double with each such line.
   */
  const sequel = (whole: Expr, first: V, second: V, env: Env | undefined, f: Func): Node | undefined => {
    const { part, put } = lineOf(first, env);
    if (quietEnds(part, env) > 1 || (performs(part, env) && !isTest(part, env))) return undefined;
    const from = (v0: V, took?: { readonly is: Param; readonly test: Expr }): Node => {
      const v = value(v0);
      if (isTest(v, env) && performs(v, env)) {
        const by = { is: took?.is ?? new Param("took"), test: v };
        return { op: "if", args: [node(v.args[0], env, f), from(v.args[1], by), from(v.args[2], by)] };
      }
      // The claim rests on the tests that led to the branch too: it is held as one that a value which rests on them has taken.
      if (performs(v, env)) return restOf(new Expr(whole.fn, [put(took === undefined ? v : new Expr(took.test.fn, [took.is, v, took.is])), second]), env, f, took?.is, before(v, env, f));
      const line = put(v);
      return isClaim(line) ? { op: "claim", ...(counting ? { site: isClaim(first) ? first : line } : {}), args: [node(line.args[0], env, f), tail(second, env, f)] } : { op: "after", args: [node(line, env, f), tail(second, env, f)] };
    };
    return from(part);
  };
  /** What the machine surely evaluates of an expression before it performs anything or waits. */
  const before = (v0: V, env: Env | undefined, f: Func): Node[] => {
    const v = value(v0);
    if (!performs(v, env)) return [node(isClaim(v) ? v.args[0] : v, env, f)];
    if (!(v instanceof Expr)) return [];
    return firstOf(v, headOf(v, env), env, 3).flatMap((a) => before(a, env, f));
  };
  const isClaim = (v: V): v is Expr => v instanceof Expr && v.args.length === 1 && value(v.fn) instanceof KernelPrim && (value(v.fn) as KernelPrim).name === "claim";
  /** A part of a function as the machine is to evaluate it, in place of the function's value. `took` and `needed`: as below, and what is evaluated before it performs anything. */
  const restOf = (v: V, env: Env | undefined, f: Func, took?: Param, needed = before(v, env, f)): Node => {
    const { left, reads } = partLeft(v, env, f, false, took) as { left: Left; reads: Node[] };
    return { op: "rest", left, reads: reads.length, args: [...reads, ...needed] };
  };
  /** True where an expression is soon over, and performs, decides and calls nothing but by the names it reads. */
  const little = (v0: V, env: Env | undefined, room = { left: 24 }): boolean => {
    const v = value(v0);
    if (--room.left < 0) return false;
    if (v instanceof Param || v instanceof Sym || (v instanceof Bits && v.fields === undefined)) return true;
    if (!(v instanceof Expr)) return false;
    const head = primitiveOf(value(v.fn), env);
    return (head instanceof Prim ? head.declaration.purity === "pure" : head instanceof KernelPrim && head.name === "if") && v.args.every((a) => little(a, env, room));
  };
  /**
   * A part left to the machine, which evaluates it as written, in a scope that holds what it reads. `took`: a parameter in it that
   * stands for true. `late`: every function is lowered, and it takes only what its function reads as it is: undefined where that is not all.
   */
  const partLeft = (v: V, env: Env | undefined, f: Func, late: boolean, took?: Param): { readonly left: Left; readonly reads: Node[] } | undefined => {
    type Level = Env & object;
    /** What is read of each place around it, and where among the values each is. */
    const params = new Map<Level, Map<Param, number>>();
    const names = new Map<Level, Map<Sym, number | undefined>>();
    const reads: Node[] = [];
    /** The scopes of the program it reads a name in that is not tied. */
    const around = new Set<Scope>();
    const toRead: (readonly [V, Env | undefined])[] = [[v, env]];
    const levelOf = (x: Param | Sym, from: Env | undefined): Level => {
      for (let e = from; e !== undefined; e = e.outer) {
        if ("scope" in e) {
          if (e.outer !== undefined) throw new Unsupported("what is left of it stands in a value put off");
          return e;
        }
        if (x instanceof Param ? "params" in e && e.params.includes(x) : "names" in e && e.names.has(x)) return e;
      }
      throw new Unsupported("what is left of it reads what is not in it");
    };
    const isRead = (owner: Func, from: number | Binding): boolean => !late || owner === f || f.captures.some((c) => c.owner === owner && c.from === from);
    for (let next = toRead.pop(); next !== undefined; next = toRead.pop()) {
      const [part, at] = next;
      for (const x of open(part)) {
        if (x === took) continue;
        const e = levelOf(x, at);
        if ("scope" in e) around.add(e.scope);
        if ("params" in e) {
          const own = params.get(e) ?? new Map<Param, number>();
          params.set(e, own);
          if (own.has(x as Param)) continue;
          const from = e.params.indexOf(x as Param);
          if (!isRead(e.func, from)) return undefined;
          own.set(x as Param, reads.push(f.reads({ owner: e.func, from })) - 1);
        } else if ("names" in e) {
          const own = names.get(e) ?? new Map<Sym, number | undefined>();
          names.set(e, own);
          if (own.has(x as Sym)) continue;
          const [n, written] = [e.names.get(x as Sym) as Named, e.written.get(x as Sym) as V];
          // One that performs may have done so by then, and is not to do it again.
          const known = n instanceof Binding && (late ? n.value !== undefined : loud || !performs(written, e));
          if (known && !isRead(n.owner, n)) return undefined;
          own.set(x as Sym, known ? reads.push(f.reads({ owner: n.owner, from: worked(n) })) - 1 : undefined);
          // One that may not be worked out by then is bound as it is written.
          if (!known || (!late && n.owner === f)) toRead.push([written, e]);
        }
      }
    }
    const scopeIn = (e: Env | undefined, values: readonly (V | undefined)[], made: Map<Level, ScopeV>): ScopeV => {
      if (e === undefined) return new ScopeV(undefined);
      if ("scope" in e) return e.scope;
      let s = made.get(e);
      if (s !== undefined) return s;
      const outer = scopeIn(e.outer, values, made);
      if ("params" in e) s = new ScopeV(outer, new Map([...(outer.params ?? []), ...[...(params.get(e) ?? [])].map(([p, i]) => [p, values[i] as V] as const)]));
      else {
        s = new ScopeV(outer);
        for (const [name, i] of names.get(e) ?? []) {
          const written = e.written.get(name) as V;
          const x = (i === undefined ? undefined : values[i]) ?? (written instanceof Expr || written instanceof Sym || written instanceof Struct ? new Lazy(written, s) : written);
          s.bindings.set(name, { value: x, memo: undefined, rests: [] });
        }
      }
      made.set(e, s);
      return s;
    };
    const taken = took === undefined ? undefined : reads.push({ op: "truth", value: true }) - 1;
    const scope = (values: readonly (V | undefined)[]): ScopeV => {
      const s = scopeIn(env, values, new Map());
      return took === undefined ? s : new ScopeV(s, new Map([...(s.params ?? []), [took, values[taken as number] as V]]));
    };
    const closed: Left["closed"] = (tie) => {
      if (!(v instanceof Expr || v instanceof Fn) || took !== undefined || around.size > 1) return undefined;
      // A wait is the machine's: with nothing to work out for it, nothing is spared by asking.
      const head = v instanceof Expr ? headOf(v, env) : undefined;
      if (v instanceof Expr && head instanceof Prim && head.declaration.purity === "effectful" && head.declaration.atOnce !== true && v.args.every((a) => little(a, env))) return undefined;
      const keys: (Param | Sym)[] = [];
      for (const own of [...params.values(), ...names.values()]) for (const [x, i] of own) {
        if (i === undefined || keys[i] !== undefined) return undefined;
        keys[i] = x;
      }
      return closedPart(k, v, keys, [...around][0], tie);
    };
    return { left: { part: v, scope: scope as Left["scope"], closed }, reads };
  };

  funcOf(root, undefined, "root").asValue ||= handed;
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) next();
  // Where nothing comes before what is left, the machine may as well evaluate it all.
  if (!loud) for (let n = funcs[0].body; n.op === "let" || n.op === "rest"; ) {
    if (n.op === "rest") throw new Unsupported("it may perform an effect or wait from the start");
    n = n.body;
  }
  // What a function reads of those around it is handed over wherever it is used, and so read there too.
  for (let changed = true; changed; ) {
    changed = false;
    for (const { args, written, callee, from } of sites) {
      for (let i = args.length - written; i < callee.captures.length; i++) {
        args.push(from.reads(callee.captures[i]));
        changed = true;
      }
    }
  }
  if (counting) settleClaims(funcs, inlined);
  for (const f of funcs) {
    f.fields = fields;
    f.loud = loud;
    f.wary = wary;
    if (!counting) continue;
    const left = (from: readonly [V, Env | undefined] | undefined): ReturnType<typeof partLeft> => {
      try {
        return from && partLeft(...from, f, true);
      } catch (e) {
        if (e instanceof Unsupported) return undefined;
        throw e;
      }
    };
    f.leftOf = (n) => left(origin.get(n));
    if (f.asValue && f.captures.length === 0) f.itself = left(valued.get(f))?.left;
  }
  rests.forEach((r) => funcs[0].rests.add(r));
  waiting.forEach((i) => funcs[0].performing.add(i));
  infer(funcs);
  if (outcomeLeaves(funcs)) throw new Unsupported("it uses the outcome of a claim as a value");
  // Such a value is evaluated wherever it is read, and what it performs would be performed at each.
  if (loud && inlined.some((n) => mayPerform(n, from.get(n) as Func))) throw new Unsupported("a value put off may perform an effect, and reads what is around it");
  return funcs;
}
