// What may answer a call in place of the machine, and how the machine asks it.
//
// Added in allegro-optimize (UPSTREAM.md): Allegro has no such file.

import type { Kernel, Rest } from "./interface.js";
import { Expr, Fn, KernelPrim, Lazy, LimitReached, Prim, Refuted, Struct } from "./values.js";
import type { Sym, V } from "./values.js";
import { ScopeV } from "./values.js";
import type { Ctl, Gen, MachineState, Parts, Step } from "./machine-state.js";
import { Call, Signal } from "./machine-state.js";
import type { Evaluation } from "./machine-evaluation.js";

/**
 * What may answer a call of a composed function in place of the machine (compile/enter.ts). It gives the answer;
 * or an argument it needs that is not worked out, and it is asked again when that is; or nothing, and the machine
 * evaluates the call. `written` is the function as written, `turn` how often it has been asked for this call.
 * It may also ask that the machine evaluate the call so that it can be answered later, from a call inside it
 * (`OpenedCall`), and then answer such a call in place of the one asked about (`TakenOver`). An answer may be what is
 * left of the call to evaluate (`Remaining`).
 */
export type Enter = (fn: Fn, written: Fn, given: readonly V[], turn: number) => V | Remaining | Needed | OpenedCall | TakenOver | undefined;
/** What the machine lends it. `structure` makes a structure the machine takes as one it evaluated. */
export interface Lent {
  structure(entries: Struct["entries"]): Struct;
  /** Makes a structure, or a function, that is put off as it was written, as evaluating it does: that evaluates no entry, and takes no step. Undefined where the machine is to do it itself. */
  literal(v: Lazy): Struct | Fn | undefined;
  /** The function a name is bound to that nothing has read yet, made as reading it does: that takes no step. Undefined where it is bound to no function as it was written, or the machine is to do it itself. */
  named(name: Sym, from: ScopeV): Fn | undefined;
  /** The function as written that one was made from. */
  writtenOf(fn: Fn): Fn;
  /** Counts the claims a call it answered decided, each as it was evaluated and how often, with what they and the answer may rest on, and the steps it took. False where the machine evaluates the call again all the same, to compare: then nothing the call worked out is to be kept. */
  answered(claims: readonly (readonly [Expr, number])[], rests: readonly Rest[], steps: number): boolean;
  /** Ties the names of an expression to a scope, but for these. */
  tie(part: V, scope: ScopeV, but: ReadonlySet<Sym>): V;
  /** True for what is left of a claim that is counted as one that waits. */
  waits(claim: Expr): boolean;
  /** True once a function that is not called by the machine, but by what it calls, is worth compiling. */
  worth(fn: Fn): boolean;
  /** Counts what is spent on compiling a function that a run came to. */
  charge(fn: Fn): void;
  /** How many steps a call may take now: none where those that came to nothing were as many as the budget. */
  steps(): number;
  /** Tells of steps that came to no answer. They are not the evaluation's, which takes others for the same. */
  wasted(steps: number): void;
  /** Ends the evaluation at its limit: the steps a call was given ran out. */
  spent(): never;
  /**
   * Performs an effect for compiled code, as the machine would here, and gives its answer and what that rests on. An effect of
   * this call that was performed by a run which came to nothing is not performed again: it gives what it gave. Undefined where only the machine can tell the answer.
   */
  perform(by: Prim, args: readonly V[]): { readonly answer: V; readonly rest: Rest } | undefined;
  /** The call now asked about is run from its start again: the effects performed in it are met again. */
  again(): void;
  /** True where nothing happened since a call was opened that evaluating it again would do twice: no effect, no claim decided, and nothing waits. */
  untouched(call: OpenedCall): boolean;
}
export type Entering = (k: Kernel, lent: Omit<Lent, "worth" | "charge">) => Enter;
/** A value that whoever answers calls gave back put off. */
export class PutOff extends Lazy {
  /** The same as a call: a function, and what it is given. Undefined where it is only for the machine to evaluate. */
  call: { readonly fn: Fn; readonly given: readonly V[] } | undefined = undefined;
}
/** True where primitives alone are applied in it. */
const plain = (v: V): boolean => (v instanceof Expr ? (v.fn instanceof Prim || v.fn instanceof KernelPrim) && v.args.every(plain) : !(v instanceof Struct));
/** So many values made one of the other are worth asking for, though each only applies primitives. */
const CHAIN = 8;
/** True where a value is the end of such a chain. */
const chained = (v: PutOff): boolean => {
  let at: PutOff | undefined = v;
  for (let n = 0; at !== undefined && n < CHAIN; n++) at = at.call?.given.find((x): x is PutOff => x instanceof PutOff && !x.done && x.call !== undefined);
  return at !== undefined;
};
/**
 * What is asked for in the place of evaluating a value, as a call is. Not where it is a function, or only applies primitives, to what waits for no call and is no long chain: the
 * machine does that sooner than it asks.
 */
export const askedFor = (v: Lazy): PutOff["call"] =>
  v instanceof PutOff && v.call !== undefined && !(v.written instanceof Fn) && (!plain(v.written) || v.call.given.some((x) => x instanceof PutOff && !x.done && !plain(x.written)) || chained(v)) ? v.call : undefined;
/** An effect performed for an `Enter`, in the order of all of them. Without an answer or a refusal it was begun, and did not come back. */
export interface Performed {
  readonly by: Prim;
  readonly args: readonly V[];
  answer?: V;
  refused?: string;
}
/** What is left to evaluate of a call, in place of its value: a part of a body, and the scope it is evaluated in. */
export class Remaining {
  constructor(readonly part: V, readonly scope: ScopeV) {}
}
export class Needed {
  /**
   * `givenUp` is called where the machine does not work it out, and evaluates the call. `alone`: until it has the value, the machine would do nothing else for the call,
   * and nothing was done for it: so the value may perform, and wait. `passed`: it may be the call's own value.
   */
  constructor(readonly value: Lazy, readonly givenUp: () => void, readonly alone?: { readonly passed: boolean }) {}
}
/** A call the machine evaluates, that an `Enter` may answer while it is open. */
export class OpenedCall {
  /** True while the machine evaluates it. */
  open = false;
  /** What had happened, and the steps spent, when it was opened. */
  happened = 0;
  spent = 0;
}
/** The answer to a call that is open: what the machine did for it is dropped. `answered` is called where the answer takes its place. Thrown as far as that call's frame. */
export class TakenOver {
  constructor(readonly call: OpenedCall, readonly value: V | Remaining, readonly answered: () => void) {}
}
/** Thrown where an argument worked out for an `Enter` came to an effect: only the machine's own order may perform it. */
export class NotAhead {}

/** Makes the part that asks. */
export function makeEntered(m: MachineState) {
  let ev!: Evaluation;
  /** An answer is evaluated in place of the call. */
  const inPlace = (r: V | Remaining, scope: ScopeV): Step => (r instanceof Remaining ? ev.evaluate(r.part, r.scope) : ev.evaluate(r, scope));
  const answeredWith = (r: Exclude<ReturnType<Enter>, Needed>, scope: ScopeV, machine: () => Step): Step => {
    if (r === undefined) return machine();
    if (r instanceof TakenOver) throw r;
    return r instanceof OpenedCall ? new Call(openedGen(r, { machine }, scope), undefined) : inPlace(r, scope);
  };
  /**
   * Asks. Where the call is not answered, whoever evaluates it now meets the effects performed in it again, and takes what they gave (`effect` in
   * machine-evaluation.ts). They are the next ones it comes to, as nothing else runs between: another than these is a fault, and is told.
   */
  const asked = (enter: Enter, fn: Fn, given: readonly V[], turn: number): ReturnType<Enter> => {
    const [mark, before] = [m.replayed, m.from];
    m.from = mark;
    m.asking++;
    let r: ReturnType<Enter>;
    try {
      r = enter(fn, m.core.writtenOf(fn), given, turn);
    } catch (e) {
      m.replayed = mark;
      throw e;
    } finally {
      m.asking--;
      m.from = before;
    }
    if (m.checking && m.replayed !== mark) r = undefined;
    if (r === undefined || r instanceof Needed || r instanceof OpenedCall) m.replayed = mark;
    ev.settle();
    return r;
  };
  /** A call that something else may answer. `machine` evaluates it here. */
  const entered = (enter: Enter, fn: Fn, given: readonly V[], scope: ScopeV, machine: () => Step): Step => {
    const r = asked(enter, fn, given, 0);
    if (!(r instanceof Needed)) return answeredWith(r, scope, machine);
    const ctl: Ctl = {};
    return ev.framed(enteredGen(enter, fn, given, scope, machine, r, ctl), ctl);
  };
  /** The frame may stand for a long loop, and does not keep what its first turn was given: neither how it starts nor its first step. */
  const begun = (start: { machine: (() => Step) | undefined }): Call => {
    const machine = start.machine as () => Step;
    start.machine = undefined;
    return ev.bounce(machine);
  };
  /** Evaluates a call in a frame of its own, which an answer to it can be thrown to. The steps the machine took until then were for nothing. */
  const openedGen = function* (call: OpenedCall, start: { machine: (() => Step) | undefined }, scope: ScopeV): Gen {
    [call.open, call.happened, call.spent] = [true, m.happened, m.spent];
    let taken: TakenOver;
    try {
      return yield begun(start);
    } catch (e) {
      if (!(e instanceof TakenOver && e.call === call)) throw e;
      taken = e;
    } finally {
      call.open = false;
    }
    m.wasted += m.spent - call.spent;
    m.spent = call.spent;
    taken.answered();
    return inPlace(taken.value, scope);
  };
  /**
   * What is needed is worked out here, and only where that performs nothing and waits for nothing, or the machine would do nothing else until then. Else the
   * machine evaluates the call: it starts what a primitive takes together, and orders what is performed.
   */
  const enteredGen = function* (enter: Enter, fn: Fn, given: readonly V[], scope: ScopeV, machine: () => Step, first: Needed, ctl: Ctl): Gen {
    const waits = new Refuted("it would wait", undefined);
    let r: ReturnType<Enter> = first;
    for (let turn = 1; r instanceof Needed; turn++) {
      const { value: needed, givenUp, alone }: Needed = r;
      if (alone !== undefined) {
        ctl.pass = alone.passed;
        const s = ev.needStep(ev.evaluate(needed, scope), scope);
        if (s instanceof Call) yield s;
        ctl.pass = undefined;
        if (!needed.done || needed.value instanceof Refuted) {
          givenUp();
          return machine();
        }
        r = asked(enter, fn, given, turn);
        continue;
      }
      m.withoutEffects++;
      ctl.onSuspend = () => waits;
      try {
        const s = ev.evaluate(needed, scope);
        if (s instanceof Call) yield s;
      } catch (e) {
        if (!(e instanceof NotAhead || (e instanceof Signal && e.value === waits))) throw e;
        givenUp();
        return machine();
      } finally {
        m.withoutEffects--;
        ctl.onSuspend = undefined;
      }
      if (!needed.done || needed.value instanceof Refuted) {
        givenUp();
        return machine();
      }
      r = asked(enter, fn, given, turn);
    }
    return answeredWith(r, scope, machine);
  };

  /** What the machine lends. */
  const lent = (): Omit<Lent, "worth" | "charge"> => ({
    writtenOf: m.core.writtenOf,
    tie: (part, scope, but) => m.core.tie(part, scope, new Map(), but),
    waits: (claim) => m.core.waitingClaims.has(claim),
    steps: () => (m.wasted < m.budget ? m.budget - m.spent : 0),
    wasted: (steps) => void (m.wasted += steps),
    spent: () => {
      m.spent = m.budget;
      throw new LimitReached();
    },
    answered: (claims, rests, steps) => {
      // What is evaluated again is counted then.
      if (m.checking && m.asking > 0 && m.replayed !== m.from) return false;
      m.spent += steps;
      rests.forEach(ev.rest);
      if (claims.length > 0) m.happened++;
      for (const [claim, times] of claims) m.core.decidedElsewhere(claim, times, [{ kind: "kernel", variant: m.variant }, ...rests]);
      return true;
    },
    perform: (by, args) => ev.performFor(by, args),
    again: () => void (m.replayed = m.from),
    untouched: (call) => call.open && call.happened === m.happened,
    literal: (v) => {
      if (v.done || v.busy || !(v.value instanceof Struct || v.value instanceof Fn) || m.scratch !== undefined || m.programs !== undefined || m.ahead) return undefined;
      const s = ev.evaluate(v.value, v.scope);
      if (!(s instanceof Struct || s instanceof Fn)) return undefined;
      [v.value, v.done] = [s, true];
      if (v.scope.params !== undefined) v.scope = new ScopeV(undefined);
      return s;
    },
    named: (name, from) => {
      if (m.scratch !== undefined || m.programs !== undefined || m.ahead || m.reaching !== undefined || m.core.observed()) return undefined;
      let s: ScopeV | undefined = from;
      while (s !== undefined && !s.bindings.has(name)) s = s.parent;
      const b = s?.bindings.get(name);
      if (s === undefined || b === undefined || b.memo !== undefined || !(b.value instanceof Fn)) return undefined;
      const fn = ev.evaluate(b.value, s);
      if (!(fn instanceof Fn)) return undefined;
      [b.memo, b.rests] = [fn, []];
      return fn;
    },
    structure: (entries) => {
      const s = new Struct(entries);
      m.core.built.add(s);
      return s;
    },
  });
  return {
    /** Hands this part the others, and the one that answers. */
    wire: (parts: Parts, entering: Entering | undefined, kernel: Kernel): void => {
      ({ ev } = parts);
      m.enter = entering?.(kernel, lent());
    },
    entered,
  };
}
export type Entered = ReturnType<typeof makeEntered>;
