// The kernel variant "compiled": the machine, with compiled code answering the calls it can.
//
// The machine asks here at each call of a composed function in a run (`Enter` in next/kernel/machine-enter.ts). It
// does not ask where it evaluates ahead, where an observer listens, inside an `attempt`, or under a slice.
// What is not answered here the machine evaluates, as it would have. compile/MACHINE.md is the design.
//
// When a function is compiled and tried, and when it is left alone for a while, was measured: MACHINE.md, "When
// to compile and enter".

import type { Kernel } from "../next/kernel/interface.js";
import { machineWith } from "../next/kernel/machine.js";
import { Needed, OpenedCall, Remaining, TakenOver, type Entering, type Lent } from "../next/kernel/machine-enter.js";
import { CellV, Expr, Fn, KernelPrim, Lazy, NameRef, Param, Prim, Struct, Sym, type ScopeV, type V } from "../next/kernel/values.js";
import { ALONE, entry, holdsMade, INSTANCES, lend, TOO_DEEP } from "./index.js";
import { mayPerform } from "./reach.js";

/** How often one call may stop for an argument that is not worked out. Each time it starts again. */
const TURNS = 200;
/** And it starts again only while what it did for nothing is no more than so many times what it did last, and this. */
const REPEATED = 8;
const REPEATED_ANYWAY = 200;
/** So many calls of a function that calls itself nowhere go by before it is compiled. */
const AFTER = 8;
/**
 * Compiling is paid for by calls: a function costs the size of all it reaches, as that is compiled with it. This much
 * may be spent to begin with, and so much more for each call the machine asked about. Compiling takes about 10
 * microseconds for one of size, and a call on the machine two or three times that.
 */
const CREDIT = 3000;
const EARNED = 2;
/** Where a call takes fewer steps than this before the rest of it, or a part of its answer, is given back for the machine to work out, it is as one that comes to nothing. */
const FEW = 3;
/**
 * Whether it pays is counted in steps for each function as written, as a clock would make two runs of a program differ. A call answered spares the machine the steps it took. To ask compiled code costs about as much as one step
 * on the machine, to set up one more function made of one as written costs another, and what is done for nothing takes about a sixth of what the machine takes for it.
 */
const FOR_NOTHING = 6;
/** Where compiled code owes this many steps, the function is left to the machine for a while: for so many calls at first, and twice as many each time after. */
const OWED = 64;
/** One call owes no more than this. A long run to the first wait may be what makes the next one pay: only where it goes on so is it a loss. */
const OWED_AT_ONCE = OWED / 4;
/** So often a call open on the machine is tried, each time after twice as many calls. */
const TRIED = 6;

/** What was asked of a kernel of this variant, and what came of it. */
export interface Entered {
  /** Calls the machine asked about. */
  asked: number;
  answered: number;
  /** Of those, the calls that were given back in part, for the machine to go on with. */
  parted: number;
  /** Of those, the calls that were open on the machine when they were answered. */
  takenOver: number;
  /** Claims decided in the calls answered. */
  claims: number;
  /** How often a call stopped for an argument that was not worked out. */
  needed: number;
  /** Functions compiled, and the time that took. */
  compiled: number;
  ms: number;
  /** Why functions were not compiled. */
  readonly not: Record<string, number>;
  /** Why calls of compiled functions were left to the machine. */
  readonly left: Record<string, number>;
}
const kept = new WeakMap<Kernel, Entered>();
/** What came of the calls so far, for a kernel of this variant. */
export const enteredBy = (k: Kernel): Entered | undefined => kept.get(k);

/** Bindings gone through to the end, from which no name is reached again. */
const straight = new WeakSet<object>();
/** True where a function may come to be called again from inside: a name is reached from what it is bound to. */
function mayLoop(root: Fn): boolean {
  /** The bindings being gone through. */
  const open = new Set<object>();
  const met = new Set<object>();
  const toRead: (readonly [V, ScopeV | undefined] | { readonly over: object })[] = [[root, undefined]];
  for (let next = toRead.pop(); next !== undefined; next = toRead.pop()) {
    if ("over" in next) {
      open.delete(next.over);
      straight.add(next.over);
      continue;
    }
    const [v, scope] = next;
    if (v instanceof Lazy || (v instanceof Fn && scope === undefined)) {
      if (met.has(v)) continue;
      met.add(v);
    }
    const [name, from] = v instanceof NameRef ? [v.sym, v.scope] : v instanceof Sym ? [v, scope] : [undefined, undefined];
    if (v instanceof Lazy) toRead.push(v.done ? [v.value, undefined] : [v.written, v.scope]);
    else if (v instanceof CellV && v.filled) toRead.push([v.value as V, undefined]);
    else if (v instanceof Expr) for (const x of [v.fn, ...v.args]) toRead.push([x, scope]);
    else if (v instanceof Fn) toRead.push([v.body, scope]);
    else if (v instanceof Struct) for (const [, e] of v.entries) toRead.push([e, scope]);
    else if (name !== undefined) for (let s = from; s !== undefined; s = s.parent) {
      const b = s.bindings.get(name);
      if (b === undefined) continue;
      if (open.has(b)) return true;
      if (!straight.has(b)) {
        open.add(b);
        toRead.push({ over: b }, [(b.memo ?? b.value) as V, s]);
      }
      break;
    }
  }
  return false;
}

/** Functions found too large to pay for, and what their size is more than. */
const atLeast = new WeakMap<Fn, number>();
/** The size of what a function reaches, itself included, which is all compiled with it; Infinity where it is more than `most`. */
function sizeOf(root: Fn, most: number, keep = true): number {
  const met = new Set<object>();
  const toRead: [V, ScopeV | undefined][] = [[root, undefined]];
  let size = 0;
  for (let next = toRead.pop(); next !== undefined; next = toRead.pop()) {
    const [v, scope] = next;
    if (++size > most || (keep && v instanceof Fn && (atLeast.get(v) ?? 0) >= most)) {
      if (!keep) return most;
      atLeast.set(root, most);
      return Infinity;
    }
    if (v instanceof Lazy || (v instanceof Fn && scope === undefined)) {
      if (met.has(v)) continue;
      met.add(v);
    }
    const [name, from] = v instanceof NameRef ? [v.sym, v.scope] : v instanceof Sym ? [v, scope] : [undefined, undefined];
    if (v instanceof Lazy) toRead.push(v.done ? [v.value, undefined] : [v.written, v.scope]);
    else if (v instanceof CellV && v.filled) toRead.push([v.value as V, undefined]);
    // What a call made before was given is gone through too, however long the chain is that it is the end of.
    else if (v instanceof Param) {
      const given = scope?.params?.get(v);
      if (given !== undefined && given !== v) toRead.push([given, undefined]);
    } else if (v instanceof Expr) for (const x of [v.fn, ...v.args]) toRead.push([x, scope]);
    else if (v instanceof Fn) toRead.push([v.body, scope]);
    else if (v instanceof Struct) for (const [, e] of v.entries) toRead.push([e, scope]);
    else if (name !== undefined) for (let s = from; s !== undefined; s = s.parent) {
      const b = s.bindings.get(name);
      if (b === undefined) continue;
      if (!met.has(b)) {
        met.add(b);
        toRead.push([(b.memo ?? b.value) as V, s]);
      }
      break;
    }
  }
  return size;
}

/** A function made in a body is set up anew for each that is made: that takes more than the machine does for so many parts, where it calls nothing. */
const SMALL = 32;
/** True where a function applies primitives alone, and few of them. */
function small(root: Fn): boolean {
  const toRead: [V, ScopeV | undefined][] = [[root.body, undefined]];
  for (let i = 0; i < toRead.length; i++) {
    if (i >= SMALL) return false;
    const [v, scope] = toRead[i];
    if (v instanceof Expr) {
      let by: V = v.fn;
      for (let n = 0; n < 4 && (by instanceof NameRef || by instanceof Sym || (by instanceof Lazy && by.done)); n++) {
        if (by instanceof Lazy) by = by.value;
        else {
          const name: Sym = by instanceof NameRef ? by.sym : by;
          let s = by instanceof NameRef ? by.scope : scope;
          while (s !== undefined && !s.bindings.has(name)) s = s.parent;
          const b = s?.bindings.get(name);
          if (b === undefined) return false;
          by = (b.memo ?? b.value) as V;
        }
      }
      if (!(by instanceof Prim || by instanceof KernelPrim)) return false;
      for (const x of v.args) toRead.push([x, scope]);
    } else if (v instanceof Fn) return false;
    else if (v instanceof Struct) for (const [, e] of v.entries) toRead.push([e, scope]);
  }
  return true;
}

/** A call that could not be paid for when it was made, and that the machine evaluates. */
class Waiting extends OpenedCall {
  /** How many calls the machine must have asked about before it is tried again, and how often it was. */
  after = 0;
  tried = 0;
  /** `given` is let go of once it is not to be tried again: it may be the start of a long stream. */
  constructor(readonly of: Known, readonly fn: Fn, public given: readonly V[]) {
    super();
  }
}

const count = (to: Record<string, number>, what: string): void => {
  to[what] = (to[what] ?? 0) + 1;
};

/** What is known of a function as written. */
interface Known {
  /** How many made from it were compiled, each by itself, and whether all others are as one. */
  compiled: number;
  shared: boolean;
  /** How many calls the machine evaluates before it is tried, or tried again. */
  waits: number;
  /** How many it was made to wait last, for a call that came to nothing; 0 once one is answered. */
  pause: number;
  /** The steps lost on it and not made good since, and for how many calls it was left alone for that last. */
  owed: number;
  left: number;
  /** The credit there must be before its size is looked at again. */
  from: number;
  /** The outermost of its calls that wait to be paid for. */
  open: Waiting | undefined;
}
/**
 * `after`: how many calls of a function that calls itself nowhere go by before it is compiled. With 0 each is compiled
 * at its first call, whatever it costs. `first` and `earned`: as `CREDIT` and `EARNED`.
 */
export const enteringAfter = (after: number, first = CREDIT, earned = EARNED): Entering => (k, lent) => {
  let wasted = 0;
  /** What was spent on compiling. */
  let spent = 0;
  const entered: Entered = { asked: 0, answered: 0, parted: 0, takenOver: 0, claims: 0, needed: 0, compiled: 0, ms: 0, not: {}, left: {} };
  kept.set(k, entered);
  const known = (written: Fn, fn: Fn): Known => {
    let it = of.get(written);
    if (it === undefined) of.set(written, (it = { compiled: 0, shared: false, waits: after === 0 || mayLoop(fn) ? 0 : fn !== written && small(fn) ? Infinity : after, pause: 0, owed: 0, left: 0, from: 0, open: undefined }));
    return it;
  };
  /** What is to be told of the call being answered, while it is not the one asked about. */
  let told: (() => void)[] | undefined;
  const all: Lent = {
    ...lent,
    worth: (fn) => {
      const it = known(fn, fn);
      if (it.waits > 0) it.waits--;
      return it.waits === 0 && paid(it, fn);
    },
    charge: (fn) => {
      if (after > 0) spent += sizeOf(fn, CREDIT, false);
    },
    wasted: (steps) => {
      wasted += steps;
      lent.wasted(steps);
    },
    answered: (claims, rests, steps) => {
      const tell = (): boolean => {
        for (const [, times] of claims) entered.claims += times;
        return lent.answered(claims, rests, steps);
      };
      if (told === undefined) return tell();
      told.push(tell);
      return true;
    },
  };
  lend(k, all);
  const of = new WeakMap<Fn, Known>();
  const code = new WeakMap<Fn, ReturnType<typeof entry>>();
  /** The steps a call took for nothing so far, where it is to start again. By its arguments: calls of one function wait for one another. */
  const repeated = new WeakMap<readonly V[], number>();
  /** What a call that needs what waits cost so far, by its arguments. */
  const asking = new WeakMap<readonly V[], number>();
  /** The calls that waited for an effect or a cell, by their arguments. */
  const waited = new WeakSet<readonly V[]>();
  /** True once what a function costs is paid. */
  const paid = (it: Known, fn: Fn): boolean => {
    // All that are compiled as one are paid for once.
    if (after === 0 || it.shared) return true;
    const credit = first + earned * entered.asked - spent;
    if (credit < it.from) return false;
    // What one that was made holds is handed over to it, and not compiled with it.
    const size = sizeOf(holdsMade(fn, lent) ? lent.writtenOf(fn) : fn, credit);
    if (size > credit) {
      it.from = 2 * credit;
      return false;
    }
    spent += size;
    return true;
  };
  const compiled = (it: Known, fn: Fn): ReturnType<typeof entry> & {} => {
    const from = performance.now();
    const performs = mayPerform(fn);
    const asOne = it.compiled < ALONE && !holdsMade(fn, lent) ? undefined : entry(k, fn, all, false, performs);
    const call = asOne ?? (entry(k, fn, all, true, performs) as Exclude<typeof asOne, undefined>);
    code.set(fn, call);
    entered.ms += performance.now() - from;
    // All that are compiled as one count once.
    if (asOne === undefined || !it.shared) {
      if (asOne === undefined) it.compiled++;
      else it.shared = true;
      if (typeof call === "string") count(entered.not, call);
      else entered.compiled++;
    }
    return call;
  };
  /** The calls open on the machine that wait to be paid for, the outermost first. */
  let open: Waiting[] = [];
  /** Tries one of them: its answer, or true where it is to be tried again, or false. */
  const tried = (w: Waiting): TakenOver | boolean => {
    if (!lent.untouched(w)) return false;
    let call = code.get(w.fn);
    if (entered.asked < w.after) return true;
    if (call === undefined) {
      if (w.of.compiled >= INSTANCES) return false;
      if (!paid(w.of, w.fn)) return true;
      call = compiled(w.of, w.fn);
    }
    const steps = lent.steps();
    if (typeof call === "string" || steps <= 0) return false;
    // Told when the answer takes the call's place, and not in the midst of the one asked about.
    const tell: (() => void)[] = (told = []);
    let r: ReturnType<typeof call>;
    try {
      r = call(w.given, steps);
    } finally {
      told = undefined;
    }
    if ("value" in r) {
      entered.answered++;
      entered.takenOver++;
      if (r.value instanceof Remaining) entered.parted++;
      return new TakenOver(w, r.value, () => tell.forEach((f) => f()));
    }
    // What it needs may be worked out by then. If its steps ran out, the machine goes on with the call: it is further.
    if ("spent" in r) lent.wasted(steps);
    w.after = 2 * entered.asked;
    return "needs" in r && ++w.tried < TRIED;
  };
  /** Answers one of them, where that can be by now. The outermost is tried first: its answer spares the most. */
  const takenOver = (): TakenOver | undefined => {
    const all = open;
    open = [];
    let taken: TakenOver | undefined;
    for (const w of all) {
      // Those after one that is answered were opened inside it.
      const now: TakenOver | boolean = taken === undefined && tried(w);
      if (now === true) open.push(w);
      else w.given = [];
      if (now instanceof TakenOver) taken = now;
    }
    return taken;
  };
  return (fn: Fn, written: Fn, given: readonly V[], turn: number) => {
    const it = known(written, fn);
    if (turn === 0) {
      entered.asked++;
      const taken = open.length > 0 ? takenOver() : undefined;
      if (taken !== undefined) return taken;
    }
    // One that is to start again is held to it too: in a deep recursion all calls are open before the first fails.
    if (it.waits > 0) {
      // The first call of a chain of functions goes through all of it: there is no use in waiting for more.
      if (it.compiled === 0 && !it.shared && it.pause === 0 && it.left === 0 && it.waits !== Infinity && holdsMade(fn, lent)) it.waits = 0;
      else {
        it.waits--;
        return undefined;
      }
    }
    const failed = (most = Infinity): void => {
      it.pause = Math.max(1, Math.min(it.pause * 2, most));
      it.waits = it.pause;
    };
    /** Counts what a call cost and what it spared. */
    const pays = (cost: number, spared: number): void => {
      it.owed += Math.min(cost, OWED_AT_ONCE) - spared;
      if (it.owed < 0) it.owed = it.left = 0;
      if (after === 0 || it.owed <= OWED) return;
      it.owed = 0;
      it.waits = Math.max(it.waits, (it.left = it.left === 0 ? OWED : 2 * it.left));
      count(entered.left, "it does not pay");
    };
    let call = code.get(fn);
    if (call === undefined) {
      if (it.compiled >= INSTANCES) return undefined;
      if (!paid(it, fn)) {
        // One frame for a function, however often it is called before its first call ends.
        if (it.open?.open) return undefined;
        open.push((it.open = new Waiting(it, fn, given)));
        return it.open;
      }
      call = compiled(it, fn);
      it.owed++;
    }
    if (typeof call === "string") return undefined;
    const steps = lent.steps();
    if (steps <= 0) {
      count(entered.left, "no steps are left to it");
      return undefined;
    }
    wasted = 0;
    const r = call(given, steps, turn);
    if ("spent" in r) return lent.spent();
    /** What it cost so far. A call that needs what waits owes nothing until it is asked again: in a loop that waits all of them are open before the first is answered. */
    const cost = (asking.get(given) ?? 0) + 1 + wasted / FOR_NOTHING;
    if ("value" in r) {
      entered.answered++;
      if (r.value instanceof Remaining) entered.parted++;
      // Where little comes before what the machine goes on with, it does that sooner itself. So it does with a call that waited for an effect and calls nothing then.
      if (r.steps < (r.off || r.value instanceof Remaining ? FEW : waited.has(given) ? 2 : 0)) failed();
      else it.pause = 0;
      pays(cost, r.steps);
      return r.value;
    }
    const all = (repeated.get(given) ?? 0) + wasted;
    if ("why" in r) count(entered.left, r.why);
    else if (turn >= TURNS || all > REPEATED_ANYWAY + REPEATED * wasted) count(entered.left, "it starts again too often");
    else if (r.alone === undefined && mayPerform(r.needs)) count(entered.left, "an argument it needs may perform an effect or wait");
    else {
      entered.needed++;
      repeated.set(given, all);
      if (r.alone !== undefined) {
        asking.set(given, cost);
        waited.add(given);
      } else {
        pays(cost, 0);
        asking.delete(given);
      }
      // It is further down a chain of values: the machine is spared those between.
      if (r.alone !== undefined && !given.includes(r.needs)) it.pause = 0;
      return new Needed(r.needs, () => {
        failed();
        if (r.alone !== undefined) pays(cost, 0);
        count(entered.left, "an argument it needs came to an effect, a wait or a refutation");
      }, r.alone);
    }
    pays(cost, 0);
    // Each call the machine goes on to make needs less of the stack, and a run costs far less than it does on the machine.
    failed("why" in r && r.why === TOO_DEEP ? Math.floor(wasted / 16) : Infinity);
    // One that went far and came to a wait is likely one of a chain, and so are the next ones, that would each go down it.
    if ("needs" in r && mayPerform(r.needs)) it.waits = Math.max(it.waits, Math.floor(wasted / 16));
    return undefined;
  };
};

/** The arguments are those of `enteringAfter`. */
export const createCompiling = (after = AFTER, first = CREDIT, earned = EARNED): Kernel => machineWith(enteringAfter(after, first, earned));
/** For tests: the machine evaluates again each call that was answered with effects in it, and ends with a fault where it would have performed others, or in another order. */
export const createChecking = (): Kernel => machineWith(enteringAfter(0), true);
