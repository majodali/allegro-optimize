// What a value of the kernel may come to: an effect or a wait, or a claim.

import { CellV, Expr, Fn, KernelPrim, Lazy, NameRef, Param, Prim, Struct, Sym, type ScopeV, type V } from "../next/kernel/values.js";

/** What is known to reach no effect and no unfilled cell. What a value reaches does not change. */
const quiet = new WeakSet<object>();
/** The same for claims. */
const claimless = new WeakSet<object>();
/**
 * True where working a value out may come to a claim. One that the machine works out before its turn is counted, also where the program is refuted
 * before the machine alone would have come to it.
 */
export const mayClaim = (root: V): boolean => reaches(root, claimless, (v) => v instanceof KernelPrim && v.name === "claim");
/**
 * True where working a value out may perform an effect, or wait: an effect or an unfilled cell is reached from it.
 * Working it out for compiled code would end there, and what was done until then would be done again. The machine
 * still performs nothing out of its order where this misses one, but `calledHere` in index.ts rests on it: what it looks into there is to perform nothing.
 */
export const mayPerform = (root: V): boolean => reaches(root, quiet, (v) => v instanceof Prim && v.declaration.purity === "effectful");
/** True where one of these is reached from a value, or what is not there yet. `without` holds what is known to reach none. */
function reaches(root: V, without: WeakSet<object>, isOne: (v: V) => boolean): boolean {
  const met = new Set<object>();
  const toRead: [V, ScopeV | undefined][] = [[root, undefined]];
  const bound = (name: Sym, from: ScopeV | undefined): void => {
    for (let s = from; s !== undefined; s = s.parent) {
      const b = s.bindings.get(name);
      if (b === undefined) continue;
      if (without.has(b) || met.has(b)) return;
      met.add(b);
      toRead.push([b.value, s]);
      return;
    }
  };
  // The nearest first: values are often made one of the other, in a long chain, and what performs then stands beside each.
  for (let i = 0; i < toRead.length; i++) {
    const [v, scope] = toRead[i];
    // What is written in a scope is read there: only what stands on its own is known once and for all.
    if (scope === undefined || v instanceof Lazy) {
      if (without.has(v) || met.has(v)) continue;
      met.add(v);
    }
    // Another part of the program is working it out, and may be waiting: what is written there may not tell.
    if (v instanceof Lazy && v.busy && !v.done) return true;
    if (v instanceof Fn || v instanceof Struct) for (const x of v.fields?.values() ?? []) toRead.push([x, scope]);
    if (v instanceof Lazy) toRead.push(v.done ? [v.value, undefined] : [v.written, v.scope]);
    else if (v instanceof CellV) {
      if (!v.filled) return true;
      toRead.push([v.value as V, undefined]);
    } else if (isOne(v)) return true;
    else if (v instanceof Param) {
      const given = scope?.params?.get(v);
      if (given !== undefined && given !== v) toRead.push([given, undefined]);
    } else if (v instanceof NameRef) bound(v.sym, v.scope);
    else if (v instanceof Sym) bound(v, scope);
    else if (v instanceof Expr) for (const x of [v.fn, ...v.args]) toRead.push([x, scope]);
    else if (v instanceof Fn) toRead.push([v.body, scope]);
    else if (v instanceof Struct) for (const [, e] of v.entries) toRead.push([e, scope]);
  }
  for (const x of met) without.add(x);
  return false;
}
