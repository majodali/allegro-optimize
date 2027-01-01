// The form a function is compiled from: what is left of it, with every name resolved. It says
// nothing of JavaScript, so another emitter may read it. What is known of it is found in infer.ts.

/**
 * How a value is held in compiled code. An integer is a signed 64-bit one, a float is binary64 and
 * a text is whole bytes. "any" is a value whose kind is known only at a run.
 */
export type Kind = "int" | "float" | "bool" | "text" | "any";

/** Why a function is not compiled. It stays on the machine. */
export class Unsupported extends Error {}
/** It is too large for the compiler: then no part of it is left out either. */
export class TooLarge extends Unsupported {}

export type Node =
  /** 64 bits: an integer or a float, by what is done with it. */
  | { readonly op: "word"; readonly bits: bigint }
  /** Whole bytes, each a character from 0 to 255. */
  | { readonly op: "text"; readonly bytes: string }
  | { readonly op: "truth"; readonly value: boolean }
  | { readonly op: "symbol"; readonly symbol: object }
  /** A function as a value, with what it reads of the functions around it: a value for each of `func.captures`. */
  | { readonly op: "function"; readonly func: Func; readonly args: readonly Node[] }
  /** A value no run changes: evaluated at most once for all calls. */
  | { readonly op: "constant"; readonly func: Func }
  /** The body of a constant that is a function the machine has, which is asked for at a run (`asked`) and compiled by itself. */
  | { readonly op: "given" }
  /** A structure: every entry has a symbol as its key, or none has a key. An entry is evaluated when first read. */
  | { readonly op: "structure"; readonly keys: readonly object[] | undefined; readonly args: readonly Node[] }
  | { readonly op: "param"; readonly index: number }
  | { readonly op: "bound"; readonly binding: Binding }
  | { readonly op: "prim"; readonly name: string; readonly args: readonly Node[] }
  | { readonly op: "same" | "get"; readonly args: readonly [Node, Node] }
  | { readonly op: "count" | "kind" | "spelling"; readonly args: readonly [Node] }
  /** The key of the entry at a place: a symbol, or the empty structure where it has none. */
  | { readonly op: "key"; readonly args: readonly [Node, Node] }
  /** A structure with an entry added, or put in place of the one under its key. The entry, the third, is evaluated when first read. */
  | { readonly op: "put"; readonly args: readonly [Node, Node, Node] }
  | { readonly op: "if"; readonly args: readonly [Node, Node, Node] }
  /** The first, carrying a field. What the field holds, the second, is evaluated when first read. */
  | { readonly op: "write"; readonly field: object; readonly args: readonly [Node, Node] }
  /** What the first carries in the field the second names, or the third where it carries none. */
  | { readonly op: "carried"; readonly args: readonly [Node, Node, Node] }
  /**
   * The second, once the first is known to be true. `site` is the claim, where claims are counted. `outcome`: the claim itself is the value, and the second is
   * `true`. On the machine that value also tells how the claim came out, which is lost here: so it may only be looked into (`outcomeLeaves` in infer.ts).
   */
  | { readonly op: "claim"; readonly site?: object; readonly outcome?: true; readonly args: readonly [Node, Node] }
  /** The second, once the first has a value. */
  | { readonly op: "after"; readonly args: readonly [Node, Node] }
  /** After the arguments come a value for each of `callee.captures`. */
  | { readonly op: "call"; readonly callee: Func; readonly args: readonly Node[] }
  /** A call of a function worked out at a run: the first is the function. */
  | { readonly op: "apply"; readonly args: readonly Node[]; /** In a probe (`asProbe` in infer.ts): which of what it is given waits. The function's own probe is called in its place. */ readonly probe?: number }
  /** A call of the first with a list worked out at a run, the second: its entries with no key are the arguments. */
  | { readonly op: "spread"; readonly args: readonly [Node, Node] }
  | { readonly op: "let"; readonly body: Node }
  /**
   * What the machine is to evaluate in place of the function's value, as it may perform an effect or wait. It stands only where
   * its value would be the function's. First come the values `left` takes, so many as it `reads`, and then what
   * the machine surely evaluates before it performs anything: that is not evaluated here, but what it needs may be.
   */
  | { readonly op: "rest"; readonly left: Left; readonly reads: number; readonly args: readonly Node[] }
  /** An effect, performed by the machine for compiled code: its answer. The arguments are worked out in their order first. */
  | { readonly op: "perform"; readonly by: object; readonly args: readonly Node[] }
  /**
   * The first of `args`, which is all that is left of a function's value from here. The call may stop here: then `left` is the machine's to go on with, and the
   * others are what that reads. `next`: what is evaluated before the call may stop again.
   */
  | { readonly op: "stop"; readonly left: Left; readonly next: Node; readonly args: readonly Node[] }
  /** What only the machine can evaluate. Where that is needed the call stops. The arguments are what it reads. */
  | { readonly op: "late"; readonly why: string; readonly args: readonly Node[] }
  /** What is refuted whatever it is given. */
  | { readonly op: "refuse" };

/** A part of a body for the machine to evaluate: `part` in the scope made of the values it reads. One is undefined where it is bound as it was written. Without a scope it reads nothing. */
export interface Left {
  readonly part: object;
  readonly scope?: (values: readonly unknown[]) => object;
  /** The part as a function of those values; undefined where it reads more. `tie` ties the names it reads of the program around it, but for some. */
  readonly closed?: (tie: (part: object, scope: object, but: ReadonlySet<object>) => object) => object | undefined;
}

/** A name of a block bound to a value. It is evaluated when first needed, at most once. */
export class Binding {
  value!: Node;
  kind: Kind = "any";
  /** True where its value may carry fields. */
  carries = false;
  /** True where evaluating it may perform. */
  performs = false;
  constructor(readonly id: number, readonly name: string, readonly owner: Func) {}
}

/** What a function reads of one around it: a parameter or a binding of that one. */
export type Captured = { readonly owner: Func; readonly from: number | Binding };

export class Func {
  body!: Node;
  /** Each is a parameter of its own, after those it is written with. */
  readonly captures: Captured[] = [];
  result: Kind = "any";
  readonly params: Kind[];
  /** The parameters it surely needs, by place. */
  readonly strict: Set<number>;
  /** The parameters handed over as they are written, evaluated when first needed. The others are handed over as values. */
  readonly lazy = new Set<number>();
  /** True where it is used as a value: what calls it is then not all known. */
  asValue = false;
  /** True where the functions compiled together may meet values that carry fields. */
  fields = false;
  /** The parameters whose value may carry fields, by place, and whether its result may. */
  readonly carries = new Set<number>();
  resultCarries = false;
  /** For a constant: what the kernel evaluates to the same value, where that is known. */
  source: object | undefined = undefined;
  /** For a constant: what the machine is asked for in its place, where evaluating it would decide claims. */
  asked: object | undefined = undefined;
  /** For a constant: true where it is evaluated at each use. */
  each = false;
  /** For an expression of this function that nothing may need: that part as written, and what it reads. Undefined where the machine is not to have it. */
  leftOf: ((n: Node) => { readonly left: Left; readonly reads: readonly Node[] } | undefined) | undefined = undefined;
  /** For a function used as a value that reads nothing of those around it: itself as written, for the machine. */
  itself: Left | undefined = undefined;
  /** True where the functions compiled together perform effects themselves (`loud` in lower.ts): then a call of a function worked out at a run may too. */
  loud = false;
  /** True where, in such code, what is read in a structure or given to a function used as a value may perform too (`wary` in lower.ts). */
  wary = false;
  /** True where evaluating its body may perform. */
  performs = false;
  /** The parameters that may perform when they are evaluated, by place: they are handed over put off. */
  readonly performing = new Set<number>();
  /** True where all calls of it stand where their value is that of the function compiled for the machine. */
  outermost = false;
  /** True where a parameter may perform or wait, all calls of it are outermost, and a probe can tell whether it is all that is needed (`probeable` in infer.ts). */
  probed = false;
  /** What an answer worked out by this function may rest on, but for what it is given. */
  readonly rests = new Set<object>();
  constructor(readonly id: number, readonly name: string, readonly arity: number, /** True for a constant. */ readonly constant: boolean) {
    this.params = Array.from({ length: arity }, () => "any");
    this.strict = new Set(this.params.keys());
  }
  /** What stands in this function for a parameter or a binding of this one or of one around it. */
  reads(c: Captured): Node {
    if (c.owner === this) return c.from instanceof Binding ? { op: "bound", binding: c.from } : { op: "param", index: c.from };
    let i = this.captures.findIndex((x) => x.owner === c.owner && x.from === c.from);
    if (i < 0) {
      i = this.captures.push(c) - 1;
      this.strict.add(this.params.push("any") - 1);
    }
    return { op: "param", index: this.arity + i };
  }
}

export const partsOf = (n: Node): readonly Node[] => ("args" in n ? n.args : n.op === "let" ? [n.body] : []);

/** The primitives compiled: what each takes and gives. */
export const PRIMITIVES: Readonly<Record<string, readonly [takes: readonly Kind[], gives: Kind]>> = {
  ...Object.fromEntries(["add", "sub", "mul", "div", "mod"].map((o) => [`int.${o}`, [["int", "int"], "int"]])),
  ...Object.fromEntries(["lt", "gt", "le", "ge"].map((o) => [`int.${o}`, [["int", "int"], "bool"]])),
  ...Object.fromEntries(["add", "sub", "mul", "div"].map((o) => [`float.${o}`, [["float", "float"], "float"]])),
  ...Object.fromEntries(["lt", "gt", "le", "ge", "eq"].map((o) => [`float.${o}`, [["float", "float"], "bool"]])),
  "int.neg": [["int"], "int"],
  "float.neg": [["float"], "float"],
  "int.float": [["int"], "float"],
  "float.int": [["float"], "int"],
  "int.text": [["int"], "text"],
  "float.text": [["float"], "text"],
  "text.byte": [["text", "int"], "int"],
  "text.int": [["text"], "int"],
  "text.span": [["text", "int", "text"], "int"],
  "text.starts": [["text", "int", "text"], "bool"],
  "text.until": [["text", "int", "text"], "int"],
  // The kernel's own over bits.
  length: [["text"], "int"],
  slice: [["text", "int", "int"], "text"],
  join: [["text", "text"], "text"],
  /** The symbol a text spells. */
  symbol: [["text"], "any"],
};
