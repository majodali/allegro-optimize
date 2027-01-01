// What is found out about the functions compiled together, before any text is written:
//   - which parameters each surely needs;
//   - which arguments must then be handed over unevaluated;
//   - how each parameter, binding and result is held.

import { Func, partsOf, PRIMITIVES, type Binding, type Kind, type Node } from "./ir.js";

/**
 * What evaluating an expression surely needs: parameters by place, and bindings. "all" where it never
 * gives a value: what refuses is then taken to need everything, as what does not end does.
 */
export type Needs = ReadonlySet<number | Binding> | "all";
const NOTHING: Needs = new Set();
const union = (a: Needs, b: Needs): Needs => (a === "all" || b === "all" ? "all" : a.size === 0 ? b : b.size === 0 ? a : new Set([...a, ...b]));
const both = (a: Needs, b: Needs): Needs => (a === "all" ? b : b === "all" ? a : new Set([...a].filter((x) => b.has(x))));

export function needsOf(n: Node, f: Func, memo: Map<Binding, Needs>): Needs {
  // What is needed only after an effect may never end, and is not worked out before it.
  const all = (of: readonly Node[]): Needs => {
    const at = f.loud ? of.findIndex((x) => mayPerform(x, f)) : -1;
    return (at < 0 ? of : of.slice(0, at + 1)).reduce<Needs>((a, x) => union(a, needsOf(x, f, memo)), NOTHING);
  };
  switch (n.op) {
    case "word": case "text": case "truth": case "symbol": case "function": case "constant": case "structure": case "given": return NOTHING;
    case "param": return new Set([n.index]);
    case "refuse": return "all";
    case "bound": {
      let m = memo.get(n.binding);
      // It may be read again in its own value, by a function in that.
      if (m === undefined) memo.set(n.binding, new Set([n.binding]));
      if (m === undefined) memo.set(n.binding, (m = union(new Set([n.binding]), needsOf(n.binding.value, f, memo))));
      return m;
    }
    case "if": {
      const first = needsOf(n.args[0], f, memo);
      return f.loud && mayPerform(n.args[0], f) ? first : union(first, both(needsOf(n.args[1], f, memo), needsOf(n.args[2], f, memo)));
    }
    // What a claim guards is not started before the claim holds: it may not end where it does not.
    case "claim": case "after": case "stop": return needsOf(n.args[0], f, memo);
    case "late": return NOTHING;
    case "call": return all(n.args.filter((_, i) => n.callee.strict.has(i)));
    case "apply": return needsOf(n.args[0], f, memo);
    // The entry put in is evaluated when it is read, and what a field holds too.
    case "write": return needsOf(n.args[0], f, memo);
    case "carried": case "put": return all(n.args.slice(0, 2));
    case "let": return needsOf(n.body, f, memo);
    // What is needed only after an effect may never end: it is not worked out before.
    case "rest": return all(n.args.slice(n.reads));
    default: return all(n.args);
  }
}

/**
 * What a function surely comes to before it has a value: what only the machine can evaluate (`late`), and which of its parameters. As `needsOf`, but
 * also what comes after an effect counts.
 */
export function surelyMeets(f: Func): { readonly late: boolean; readonly params: ReadonlySet<number> } {
  let late = false;
  const params = new Set<number>();
  const met = new Set<Binding>();
  const walk = (n: Node): void => {
    switch (n.op) {
      case "word": case "text": case "truth": case "symbol": case "function": case "constant": case "structure": case "refuse": case "rest": case "given": return;
      case "late": late = true; return;
      case "param": params.add(n.index); return;
      case "bound":
        if (!met.has(n.binding)) walk((met.add(n.binding), n.binding.value));
        return;
      case "let": return walk(n.body);
      case "if": case "claim": case "after": case "stop": case "apply": case "write": return walk(n.args[0]);
      case "carried": case "put": return n.args.slice(0, 2).forEach(walk);
      case "call": return n.args.forEach((a, i) => n.callee.strict.has(i) && walk(a));
      default: return n.args.forEach(walk);
    }
  };
  walk(f.body);
  return { late, params };
}

/** True where evaluating an expression may perform an effect. */
export function mayPerform(n: Node, f: Func): boolean {
  switch (n.op) {
    case "perform": case "late": return true;
    case "param": return f.performing.has(n.index);
    case "bound": return n.binding.performs;
    case "call": return n.callee.performs;
    // What stands in them is put off, and performs nothing when it is worked out (`quietly` in runtime-js.ts).
    case "function": case "structure": case "constant": return false;
    // An entry is worked out where it is read.
    case "get": return f.wary || partsOf(n).some((x) => mayPerform(x, f));
    case "apply": case "spread": return f.loud;
    case "put": return n.args.slice(0, 2).some((x) => mayPerform(x, f));
    case "write": case "stop": return mayPerform(n.args[0], f);
    default: return partsOf(n).some((x) => mayPerform(x, f));
  }
}
/** The name that is evaluated before all else in an expression; undefined where it is none. */
export function firstOf(n: Node): Binding | undefined {
  switch (n.op) {
    case "bound": return n.binding;
    case "let": return firstOf(n.body);
    case "param": case "function": case "structure": case "constant": case "call": case "rest": case "late": return undefined;
    default: return partsOf(n).length === 0 ? undefined : firstOf(partsOf(n)[0]);
  }
}
/**
 * What stands around the argument at a place, while that is evaluated: "fork" where the machine has something else to do if it waits, which may perform, refuse or not end;
 * "use" where only that value is needed, for another; undefined where it is the expression's own value.
 */
export function around(n: Node, i: number, f: Func): "fork" | "use" | undefined {
  switch (n.op) {
    case "if": return i === 0 ? "use" : undefined;
    case "claim": case "after": return i === 0 ? "fork" : undefined;
    case "stop": case "let": return undefined;
    // The machine works these out in full, their entries each for itself.
    case "perform": case "spread": case "apply": case "carried": case "write": return "fork";
    case "same":
      if (n.args.every((a) => a.op !== "symbol") && n.args.some((a) => givesOf(a, f) === "any")) return "fork";
  }
  return partsOf(n).some((a, j) => j > i && !harmless(a, f)) ? "fork" : "use";
}
/** The names among the arguments after a place that make the machine have something else to do there, where only names do: each does while it is not worked out. */
export function namesAfter(n: Node, i: number, f: Func): readonly Binding[] | undefined {
  if (n.op !== "prim" && n.op !== "same") return undefined;
  const after = n.args.slice(i + 1).filter((a) => !harmless(a, f));
  return after.every((a) => a.op === "bound") ? after.map((a) => (a as Extract<Node, { op: "bound" }>).binding) : undefined;
}
/** The same for the name evaluated before all else (`firstOf`). */
export function aroundFirst(n: Node, f: Func): "fork" | "use" | undefined {
  if (n.op === "bound") return undefined;
  if (n.op === "let") return aroundFirst(n.body, f);
  const [here, inside] = [around(n, 0, f), aroundFirst(partsOf(n)[0], f)];
  return here === "fork" || inside === "fork" ? "fork" : here ?? inside;
}
/**
 * Makes of a function one that tells whether it needs a parameter that waits and nothing else: what the machine would work out while that waits comes before it, so that a
 * run which still ends at the parameter found nothing else in the way. False where that cannot be made. The function is changed, and is for nothing else then.
 * Only primitives, choices and calls may stand between the parameter and the function's value. A call may be given it once: the function called is changed in the same way, for that
 * parameter, and so a loop is, or one that calls itself. So may a function that is a value be, which is asked for its probe at the run. Not where one of them waits or performs itself: that would be found at the end of a long run, for nothing.
 */
export function asProbe(f: Func, i: number, binding: (value: Node, f: Func) => Binding): boolean {
  return f.captures.length === 0 && probing(f, i, binding);
}
/** True where `asProbe` could make one of it, for a parameter that may wait: which of them does is known when it is asked for. Nothing is changed. */
const probeable = (f: Func): boolean => [...f.performing].some((i) => probing(f, i));
function probing(f: Func, i: number, binding?: (value: Node, f: Func) => Binding): boolean {
  const probed = new Map<Func, number>([[f, i]]);
  for (const [g, j] of probed) if (!probeWith(g, j, probed, binding && ((value) => binding(value, g)))) return false;
  if (probed.size === 1 && !calls(f)) return true;
  for (const g of probed.keys()) {
    let own = false;
    each(g, (n) => { own ||= n.op === "perform" || n.op === "late"; });
    if (own) return false;
  }
  return true;
}
/** True where it may come back to itself: it calls itself, or a function that is a value. */
const calls = (f: Func): boolean => {
  let found = false;
  each(f, (n) => { found ||= n.op === "apply" || (n.op === "call" && n.callee === f); });
  return found;
};
function probeWith(f: Func, i: number, probed: Map<Func, number>, binding: ((value: Node) => Binding) | undefined): boolean {
  const reading = new Map<Binding, boolean>();
  /** True where an expression reads it. */
  const reads = (n: Node): boolean => {
    if (n.op === "param") return n.index === i;
    if (n.op !== "bound") return partsOf(n).some(reads);
    let r = reading.get(n.binding);
    if (r === undefined) {
      reading.set(n.binding, false);
      reading.set(n.binding, (r = reads(n.binding.value)));
    }
    return r;
  };
  const done = new Set<Binding>();
  /** The same expression, with what stands beside the parameter first; undefined where that cannot be told. */
  const first = (n: Node): Node | undefined => {
    if (!reads(n) || n.op === "param" || n.op === "structure" || n.op === "function") return n;
    if (n.op === "bound") {
      if (done.has(n.binding)) return n;
      done.add(n.binding);
      const value = first(n.binding.value);
      if (value === undefined) return undefined;
      if (binding !== undefined) n.binding.value = value;
      return n;
    }
    if (n.op === "let") {
      const body = first(n.body);
      return body && { op: "let", body };
    }
    if (n.op === "stop") return first(n.args[0]);
    if (n.op === "call") {
      const at = n.args.findIndex(reads);
      if (n.args.some((a, j) => j > at && reads(a)) || (probed.get(n.callee) ?? at) !== at) return undefined;
      probed.set(n.callee, at);
      const own = first(n.args[at]);
      return own && { ...n, args: n.args.map((a, j) => (j === at ? own : a)) };
    }
    // Which function it is shows at a run. It is then asked for a probe of its own.
    if (n.op === "apply") {
      const at = n.args.findIndex(reads);
      if (at === 0 || n.args.some((a, j) => j > at && reads(a))) return undefined;
      const own = first(n.args[at]);
      return own && { ...n, probe: at - 1, args: n.args.map((a, j) => (j === at ? own : a)) };
    }
    // Structures are compared in full, their entries each for itself.
    if (n.op !== "if" && n.op !== "prim" && !(n.op === "same" && around(n, n.args.length - 1, f) !== "fork")) return undefined;
    const at = n.args.findIndex(reads);
    const args: Node[] = [];
    const before: Binding[] = [];
    for (const [j, a] of n.args.entries()) {
      const again = j > at && ((a.op === "param" && a.index === i) || (a.op === "bound" && n.args[at].op === "bound" && a.binding === (n.args[at] as typeof a).binding));
      if (n.op !== "if" && j > at && !again && reads(a)) return undefined;
      const own = first(a);
      if (own === undefined) return undefined;
      if (n.op === "if" || j <= at || again || harmless(a, f)) args.push(own);
      else if (binding !== undefined) {
        before.push(binding(own));
        args.push({ op: "bound", binding: before[before.length - 1] });
      }
    }
    // Each is evaluated by being compared.
    return before.reduceRight<Node>((then, b) => ({ op: "if", args: [{ op: "same", args: [{ op: "bound", binding: b }, { op: "bound", binding: b }] }, then, { op: "refuse" }] }), { ...n, args } as Node);
  };
  const body = first(f.body);
  if (body === undefined) return false;
  if (binding !== undefined) f.body = body;
  return true;
}
/** What may perform, from "nothing" up, until nothing changes. */
function findPerforming(funcs: readonly Func[]): void {
  // Who calls a function that is a value is not all known.
  for (const f of funcs) if (f.wary) each(f, (n) => {
    if (n.op === "function") for (let i = 0; i < n.func.arity; i++) n.func.performing.add(i);
  });
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of funcs) {
      each(f, (n) => {
        const [to, first] = n.op === "call" ? [n.callee, 0] : n.op === "function" ? [n.func, n.func.arity] : [undefined, 0];
        if (to !== undefined) partsOf(n).forEach((a, i) => {
          if (!to.performing.has(first + i) && mayPerform(a, f)) changed = to.performing.add(first + i) !== undefined;
        });
        if (n.op === "bound" && !n.binding.performs && mayPerform(n.binding.value, f)) changed = n.binding.performs = true;
      });
      if (!f.performs && mayPerform(f.body, f)) changed = f.performs = true;
    }
  }
  // What performs is worked out where it is needed, and not before.
  for (const f of funcs) f.performing.forEach((i) => f.strict.delete(i));
}
/** Which functions are called only where their value is the first one's. */
function findOutermost(funcs: readonly Func[]): void {
  for (const f of funcs) f.outermost = !f.constant;
  for (let changed = true; changed; ) {
    changed = false;
    const not = (f: Func): void => {
      if (f.outermost) changed = !(f.outermost = false);
    };
    for (const f of funcs) {
      const last = new Set<Node>();
      const walk = (n: Node): void => {
        last.add(n);
        if (n.op === "let") walk(n.body);
        if (n.op === "if") n.args.slice(1).forEach(walk);
        if (n.op === "claim" || n.op === "after") walk(n.args[1]);
        if (n.op === "stop") walk(n.args[0]);
      };
      walk(f.body);
      each(f, (n) => {
        if (n.op === "function") not(n.func);
        if (n.op === "call" && !(f.outermost && last.has(n))) not(n.callee);
      });
    }
  }
}

/** From "all of them" down, until nothing changes. */
function findStrict(funcs: readonly Func[]): void {
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of funcs) {
      const n = needsOf(f.body, f, new Map());
      if (n !== "all") for (const i of [...f.strict]) if (!n.has(i)) changed = f.strict.delete(i);
    }
  }
}

/** Every expression of a function, its bindings' among them, each once. */
function each(f: Func, visit: (n: Node) => void): void {
  const seen = new Set<Binding>();
  const walk = (n: Node): void => {
    visit(n);
    if (n.op === "bound" && !seen.has(n.binding)) {
      seen.add(n.binding);
      walk(n.binding.value);
    }
    partsOf(n).forEach(walk);
  };
  walk(f.body);
}

/** What an expression gives: a kind, 64 bits that may be either of two, or nothing yet known. */
type Gives = Kind | "word" | undefined;
const meet = (a: Gives, b: Gives): Gives =>
  a === undefined || a === b ? b : b === undefined ? a : a === "word" && b !== "bool" ? b : b === "word" && a !== "bool" ? a : "any";

export function givesOf(n: Node, f: Func, bound: (b: Binding) => Gives = (b) => b.kind, result: (f: Func) => Gives = (g) => g.result): Gives {
  switch (n.op) {
    case "word": case "text": return n.op;
    case "truth": case "same": return "bool";
    case "param": return f.params[n.index];
    case "bound": return bound(n.binding);
    case "prim": return PRIMITIVES[n.name][1];
    case "count": return "int";
    case "spelling": return "text";
    case "if": return meet(givesOf(n.args[1], f, bound, result), givesOf(n.args[2], f, bound, result));
    case "claim": case "after": return givesOf(n.args[1], f, bound, result);
    case "stop": return givesOf(n.args[0], f, bound, result);
    case "call": return result(n.callee);
    case "let": return givesOf(n.body, f, bound, result);
    case "refuse": case "rest": return undefined;
    default: return "any";
  }
}

/** True where an expression's value may carry fields. A primitive's result carries none: no other rule is compiled. */
export function carriesOf(n: Node, f: Func): boolean {
  if (!f.fields) return false;
  switch (n.op) {
    case "write": case "carried": case "get": case "apply": case "spread": return true;
    case "param": return f.carries.has(n.index);
    case "bound": return n.binding.carries;
    case "call": return n.callee.resultCarries;
    case "constant": return n.func.resultCarries;
    case "if": return carriesOf(n.args[1], f) || carriesOf(n.args[2], f);
    case "claim": case "after": return carriesOf(n.args[1], f);
    case "stop": return carriesOf(n.args[0], f);
    case "let": return carriesOf(n.body, f);
    default: return false;
  }
}
/** From "nothing carries a field" up, until nothing changes. What is called from outside may be given anything. */
function findCarries(funcs: readonly Func[]): void {
  for (const f of funcs) if (f === funcs[0] || f.asValue) for (let i = 0; i < f.arity; i++) f.carries.add(i);
  for (let changed = true; changed; ) {
    changed = false;
    const hand = (to: Func, first: number, args: readonly Node[], from: Func): void => args.forEach((a, i) => {
      if (!to.carries.has(first + i) && carriesOf(a, from)) changed = to.carries.add(first + i) !== undefined;
    });
    for (const f of funcs) {
      each(f, (n) => {
        if (n.op === "call") hand(n.callee, 0, n.args, f);
        if (n.op === "function") hand(n.func, n.func.arity, n.args, f);
        if (n.op === "bound" && !n.binding.carries && carriesOf(n.binding.value, f)) changed = n.binding.carries = true;
      });
      if (!f.resultCarries && carriesOf(f.body, f)) changed = f.resultCarries = true;
    }
  }
}

/** What a value is used as: of a kind, or "whole", where what it carries may be seen again. */
type Use = Kind | "whole";
/** What each parameter is used as, through the bindings and the calls it is handed to. */
function demands(funcs: readonly Func[]): Map<Func, Set<Use>[]> {
  const of = new Map(funcs.map((f) => [f, f.params.map(() => new Set<Use>())] as const));
  const asked = new Map<Binding, Set<Use>>();
  const ask = (n: Node, kind: Use, f: Func): boolean => {
    if (n.op === "param") {
      const s = (of.get(f) as Set<Use>[])[n.index];
      return !s.has(kind) && s.add(kind) !== undefined;
    }
    if (n.op === "bound") {
      let s = asked.get(n.binding);
      if (s === undefined) asked.set(n.binding, (s = new Set()));
      if (s.has(kind)) return false;
      s.add(kind);
      ask(n.binding.value, kind, f);
      return true;
    }
    if (n.op === "if") return [n.args[1], n.args[2]].map((x) => ask(x, kind, f)).some((x) => x);
    if (n.op === "claim" || n.op === "after") return ask(n.args[1], kind, f);
    if (n.op === "stop") return ask(n.args[0], kind, f);
    return n.op === "let" && ask(n.body, kind, f);
  };
  const handed: [arg: Node, from: Func, to: Set<Use>][] = [];
  for (const f of funcs) if (f.fields) {
    ask(f.body, "whole", f);
    each(f, (n) => {
      const kept = n.op === "structure" || n.op === "write" ? n.args : n.op === "put" ? [n.args[2]] : n.op === "carried" ? [n.args[0], n.args[2]] : n.op === "apply" ? n.args.slice(1) : n.op === "rest" ? n.args.slice(0, n.reads) : n.op === "stop" ? n.args.slice(1) : n.op === "late" ? n.args : [];
      for (const a of kept) ask(a, "whole", f);
    });
  }
  for (const f of funcs) each(f, (n) => {
    if (n.op === "prim") n.args.forEach((a, i) => ask(a, PRIMITIVES[n.name][0][i], f));
    if (n.op === "if" || n.op === "claim") ask(n.args[0], "bool", f);
    if (n.op === "key") ask(n.args[1], "int", f);
    // What is looked into may be of any kind, though where it is a number it is used as one.
    if (/^(get|count|kind|key|put|spelling|apply|spread|carried)$/.test(n.op)) ask(partsOf(n)[0], "any", f);
    if (n.op === "spread") ask(n.args[1], "any", f);
    if (n.op === "perform") for (const a of n.args) ask(a, "any", f);
    // Two values of any kinds may be compared: that tells nothing of either.
    if (n.op === "call") n.args.forEach((a, i) => handed.push([a, f, (of.get(n.callee) as Set<Use>[])[i]]));
    if (n.op === "function") n.args.forEach((a, i) => handed.push([a, f, (of.get(n.func) as Set<Use>[])[n.func.arity + i]]));
  });
  for (let changed = true; changed; ) {
    changed = false;
    for (const [a, from, to] of handed) for (const kind of [...to]) if (ask(a, kind, from)) changed = true;
  }
  return of;
}

/**
 * True where an expression may be evaluated though nothing may need it: it is soon over and does not
 * refuse. An integer too large for a number only costs the other way of holding it.
 */
export function harmless(n: Node, f: Func): boolean {
  switch (n.op) {
    case "word": case "text": case "truth": case "symbol": case "function": case "structure": return true;
    case "constant": return n.func.body.op === "given" || n.func.body.op === "structure" || n.func.body.op === "function" || (n.func.body.op === "write" && harmless(n.func.body, n.func)) || (n.func.body.op === "constant" && n.func.body.func !== n.func && harmless(n.func.body, f));
    case "param": return !f.lazy.has(n.index);
    // A symbol carries no field: writing one on it is refused.
    case "write": {
      const x = n.args[0];
      const plain = x.op === "constant" ? x.func.body.op === "structure" : /^(word|text|truth|structure|function)$/.test(x.op) || ((x.op === "prim" || x.op === "param") && givesOf(x, f) !== "any");
      return plain && harmless(x, f);
    }
    case "bound": return harmless(n.binding.value, f);
    case "prim":
      return /^(int\.(add|sub|mul|neg|lt|gt|le|ge|float|text)|float\.(add|sub|mul|div|lt|gt|le|ge|eq)|length|join)$/.test(n.name) &&
        n.args.every((a, i) => fits(a, PRIMITIVES[n.name][0][i], f) && harmless(a, f));
    default: return false;
  }
}
/** True where an expression is surely of a kind as it stands. */
const fits = (n: Node, kind: Kind, f: Func): boolean => {
  const g = givesOf(n, f);
  return kind === "any" || g === kind || (g === "word" && (kind === "int" || kind === "float"));
};

export function infer(funcs: readonly Func[]): void {
  if (funcs[0].loud) {
    findPerforming(funcs);
    findOutermost(funcs);
  }
  findStrict(funcs);
  if (funcs[0].fields) findCarries(funcs);
  const uses = demands(funcs);
  const sites: [callee: Func, args: readonly Node[], from: Func, first: number][] = [];
  const bindings = new Map<Binding, Func>();
  for (const f of funcs) {
    f.params.forEach((_, i) => {
      const all = (uses.get(f) as Set<Use>[])[i];
      const u = [...all].filter((x) => x !== "whole");
      // Held as one kind, a value carries nothing.
      f.params[i] = u.length === 1 && !(all.has("whole") && f.carries.has(i)) ? u[0] : "any";
      // Whoever calls it as a value does not know what it needs.
      if (f.asValue && i < f.arity && !f.strict.has(i)) f.lazy.add(i);
    });
    each(f, (n) => {
      if (n.op === "call") sites.push([n.callee, n.args, f, 0]);
      if (n.op === "function") sites.push([n.func, n.args, f, n.func.arity]);
      if (n.op === "bound") bindings.set(n.binding, f);
    });
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of funcs) for (const i of f.lazy) f.params[i] = "any";
    // What bindings and results give, from "nothing known" up.
    const [bound, result] = [new Map<Binding, Gives>(), new Map<Func, Gives>()];
    const at = [(b: Binding): Gives => bound.get(b), (f: Func): Gives => result.get(f)] as const;
    for (let more = true; more; ) {
      more = false;
      for (const [b, f] of bindings) {
        const g = meet(bound.get(b), givesOf(b.value, f, ...at));
        if (g !== bound.get(b)) [more] = [true, bound.set(b, g)];
      }
      for (const f of funcs) {
        const g = meet(result.get(f), givesOf(f.body, f, ...at));
        if (g !== result.get(f)) [more] = [true, result.set(f, g)];
      }
    }
    const kind = (g: Gives): Kind => (g === undefined || g === "word" ? "any" : g);
    for (const b of bindings.keys()) b.kind = kind(bound.get(b));
    for (const f of funcs) f.result = f.constant ? "any" : kind(result.get(f));
    for (const [callee, args, from, first] of sites) args.forEach((a, at) => {
      const i = first + at;
      const g = givesOf(a, from);
      if (callee.params[i] !== "any" && g !== undefined && g !== "any" && !fits(a, callee.params[i], from)) {
        callee.params[i] = "any";
        changed = true;
      }
      if (!callee.strict.has(i) && !callee.lazy.has(i) && !(fits(a, callee.params[i], from) && harmless(a, from))) {
        callee.lazy.add(i);
        changed = true;
      }
    });
  }
  if (funcs[0].loud) for (const f of funcs) f.probed = f.outermost && probeable(f);
}

/**
 * True where the outcome of a claim ("claim" in ir.ts) may come to where more than its content is seen: in the answer, in a structure or a function, or in what the machine is given to go on with. No
 * effect sees it. Compiled code holds it as `true`, and only the machine tells how the claim came out. What only looks into one may be left to the machine as any other part.
 */
export function outcomeLeaves(funcs: readonly Func[]): boolean {
  const [params, bindings, results] = [new Map(funcs.map((f) => [f, new Set<number>()] as const)), new Set<Binding>(), new Set<Func>()];
  let any = false;
  /** Its value may be one. */
  const may = (n: Node, f: Func): boolean => {
    switch (n.op) {
      case "param": return params.get(f)!.has(n.index);
      case "bound": return bindings.has(n.binding);
      case "call": return results.has(n.callee);
      case "constant": return results.has(n.func);
      case "if": return may(n.args[1], f) || may(n.args[2], f);
      case "claim": return n.outcome === true || may(n.args[1], f);
      case "after": return may(n.args[1], f);
      case "stop": return may(n.args[0], f);
      case "let": return may(n.body, f);
      default: return false;
    }
  };
  for (const f of funcs) each(f, (n) => { any ||= n.op === "claim" && n.outcome === true; });
  if (!any) return false;
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of funcs) {
      each(f, (n) => {
        if (n.op === "call") n.args.forEach((a, i) => { if (!params.get(n.callee)!.has(i) && may(a, f)) changed = params.get(n.callee)!.add(i) !== undefined; });
        if (n.op === "bound" && !bindings.has(n.binding) && may(n.binding.value, f)) changed = bindings.add(n.binding) !== undefined;
      });
      if (!results.has(f) && may(f.body, f)) changed = results.add(f) !== undefined;
    }
  }
  for (const f of funcs) {
    if ((f === funcs[0] || f.asValue || f.constant) && results.has(f)) return true;
    let leaves = false;
    each(f, (n) => {
      if (leaves) return;
      const out = n.op === "structure" || n.op === "function" || n.op === "put" || n.op === "write" || n.op === "carried" || n.op === "apply" || n.op === "spread" || n.op === "rest" || n.op === "late" ? n.args
        : n.op === "stop" ? n.args.slice(1) : [];
      leaves = out.some((a) => may(a, f));
    });
    if (leaves) return true;
  }
  return false;
}
