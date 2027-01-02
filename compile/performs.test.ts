// Compiled code that performs effects itself (EFFECTS.md, "Performing effects in compiled code"): each is performed once and in the
// machine's order, wherever it stands, and also where the run that performed it comes to nothing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { claimsDiffer, program, ran, same, type Variant } from "./support.js";
import { emitTimed } from "../next/corpus/speed/programs.js";
import { machineWith } from "../next/kernel/machine.js";
import type { Entering } from "../next/kernel/machine-enter.js";
import { Bits, Prim, Quoted, Struct, type Sym, type V } from "../next/kernel/values.js";
import type { Kernel } from "../next/kernel/interface.js";
import { launch, type CapabilityImplementation } from "../next/launch/launcher.js";
import { output } from "../next/launch/output.js";
import { report } from "../next/launch/report.js";
import { shipped } from "../next/prims/index.js";
import { createCompiling } from "./enter.js";

const SAY = "say(n) => output.write(int.text(n))\ntold(x) =>\n  say(x)\n  x\n";

test("an effect is performed where the machine performs it, wherever it stands", async () => {
  for (const [what, text] of [
    ["in a value, below a call that waits for it", "down(n) => if n == 0 then 0 else 1 + more(n)\nmore(n) =>\n  say(n)\n  down(n - 1)\nsay(down(40))"],
    ["two in a sum, and in arguments read in another order", "f(a, b) => b * 2 + a\ngo(n) => if n == 0 then 0 else told(n) - told(n * 10) + f(told(n + 1), told(n + 2)) + go(n - 1)\nsay(go(5))"],
    ["in an argument nothing reads", "f(a, b) => if b > 2 then a else b\ngo(n) => if n == 0 then 0 else f(told(n), n) + go(n - 1)\nsay(go(5))"],
    ["in a name read twice, and in one read first of two", "go(n) => if n == 0 then 0 else\n  a = told(n)\n  b = told(n + 50)\n  c = b + a\n  if c > 54 then c + a + go(n - 1) else go(n - 1)\nsay(go(6))"],
    ["in a condition, before what the branches need", "spin(n) => if n == 0 then 0 else spin(n - 1)\ngo(n) => if n == 0 then 0 else\n  s = told(n * 100)\n  t = spin(n)\n  if told(n) > 2 then t + s else s\nsay(go(1))\nsay(go(4))"],
    ["by a function handed over", "twice(f, n) => if n == 0 then 0 else f(n) + f(n + 100) + twice(f, n - 1)\nsay(twice(told, 5))\nsay(twice((x) => x * 2, 5))\nsay(twice((x) => told(x) + 1, 5))"],
    ["by one that is a value of the block", "go(n) => if n == 0 then 0 else\n  h(x) => told(x + n)\n  h(1) + twice(h) + go(n - 1)\ntwice(f) => f(7) * f(8)\nsay(go(4))"],
    ["in what is put in a list, and read there", "map(f, l, i) => if i == 0 then [] else [f(l[i - 1]), map(f, l, i - 1)]\nr = map(told, [1, 2, 3], 3)\nsay(r[0] + r[1][0])\nsay(r[1][1][0])"],
    ["in what is put in a list, and read in compiled code", "go(n) => if n == 0 then 0 else\n  l = [told(n), told(n + 10), n]\n  l[1] + l[0] + l[1] + go(n - 1)\nsay(go(4))"],
    ["in what a call gives back put off", "mk(n) => {a: told(n), b: told(n + 1), c: n}\nr = mk(4)\nsay(r.c)\nsay(r.b)\nsay(r.b + r.a)"],
    ["in an order", "go(n) => if n == 0 then 0 else then(say(n), then(say(n + 1), go(n - 1)))\ngo(5)"],
    ["with claims between them", "go(n) => if n == 0 then 0 else\n  claim(told(n) > 0)\n  a = told(n * 2)\n  claim(a > n)\n  go(n - 1)\ngo(5)"],
  ]) {
    const s = await same(program(SAY + text));
    assert.ok(s.lines.length >= 3 && s.end.kind === "completed", what);
  }
});

test("nothing that may not end moves to the other side of an effect", async () => {
  const SPIN = "spin(n) => spin(n + 1)\n";
  for (const [text, lines] of [
    // What both branches need, after a condition that performs.
    ["f(n) =>\n  t = spin(n)\n  if told(n) > 0 then t + 1 else t\nf(4)", ["4"]],
    // A name that performs, after what is no name: read at once, and by way of another name.
    ["f(n) =>\n  a = told(n)\n  spin(n) + a\nf(4)", []],
    ["f(n) =>\n  a = told(n)\n  b = spin(n) + a\n  b + 1\nf(4)", []],
    // An entry of a list, which its reader takes for pure.
    ["h(l, m) =>\n  x = l[0]\n  spin(m) + x\nf(n) => h([told(n), 1], n)\nf(4)", []],
  ] as const) for (const variant of ["machine", "compiled", "late", "deep"] as const) {
    const r = await ran(program(SAY + SPIN + text), variant, 20_000);
    assert.deepEqual([r.did.lines, r.did.how.kind], [lines, "limit"], `${variant}: ${text}`);
  }
});

test("what is given back to the machine holds what an effect gave, and performs it once", async () => {
  const twice = await same(program(`${SAY}mk(x) => {a: [x, 1], b: [x, 2]}\nf(n) => mk(told(n))\nr = f(4)\nsay(r.a[0] + r.b[0])`));
  assert.deepEqual(twice.lines, ["4", "8"]);
  // So many lines that what is left of a turn goes back, after one of them or another.
  const text = `${SAY}go(i) => if i == 0 then 0 else\n    a = told(i)\n    say(a * 2)\n    say(a * 3)\n    say(a * 5)\n    go(i - 1)\ngo(6000)`;
  const [alone, calling] = [await ran(program(text), "machine"), await ran(program(text), "compiled")];
  assert.deepEqual(calling.did, alone.did);
  assert.ok(calling.entered!.parted >= 4);
});

test("a run that comes to nothing after effects is gone on with, and performs none of them again", async () => {
  for (const [what, text, kind] of [
    ["an integer too large for a number", "go(i, a) => if i == 0 then a else\n    say(a % 7)\n    go(i - 1, a * 3 + i)\nsay(go(60, 1) % 1000)", "completed"],
    ["a division by zero", "go(i) => if i == 0 then 0 else\n    say(i)\n    say(12 / (i - 3))\n    go(i - 1)\ngo(6)", "refuted"],
    ["a claim that fails", "go(i) => if i == 0 then 0 else\n    say(i)\n    claim(i != 2)\n    go(i - 1)\ngo(6)", "refuted"],
    ["an effect that is refused", "go(i) => if i == 0 then 0 else\n    output.write(if i == 2 then bits.slice(\"é\", 0, 8) else \"x\")\n    go(i - 1)\ngo(6)", "refuted"],
  ]) {
    const s = await same(program(SAY + text));
    assert.ok(s.lines.length >= 4 && s.end.kind === kind, `${what}: ${JSON.stringify([s.lines, s.end])}`);
  }
  // The host's stack runs out in the midst of them.
  const deep = "down(n) => if n == 0 then 0 else 1 + more(n)\nmore(n) =>\n  say(n)\n  down(n - 1)\nsay(down(20000))";
  const [alone, calling] = [await ran(program(SAY + deep), "machine"), await ran(program(SAY + deep), "compiled")];
  assert.deepEqual(calling.did, alone.did);
  assert.ok(calling.deepened > 0 && calling.steps < alone.steps / 2);
});

test("an entry that is read by a name and by itself performs once, whichever is read first", async () => {
  // The structure was made a second time by the name, and its entry written again.
  const head = "capability output\nsay(n) => output.write(int.text(n))\ntold(x) =>\n  say(x)\n  x\nok(x) =>\n  claim(x > 0)\n  x\nvia(f, x) => f(x)\n";
  for (const entry of ["told(i)", "ok(i)", "told(ok(i))"]) for (const use of ["{x: v, y: m.x}.y + v", "m.x + v", "v + m.x", "via((z) => z + v + m.x, 1)", "via((z) => z + {x: v, y: m.x}.y, (if v > 0 then a else 2))", "{x: n.y, y: m.x}.y + n.y + v"]) {
    const block = `  m = {x: ${entry}, y: a}\n  n = {x: a, y: m.x}\n  v = m.x`;
    for (const body of [`g(i, a) =>\n${block}\n  ${use}\nsay(g(4, 1))`, `g(i, a) => if i == 0 then a else\n${block}\n  g(i - 1, ${use})\nsay(g(4, 1))`]) {
      const alone = await ran(head + body, "machine");
      for (const variant of ["compiled", "deep", "late", "usual", "checking", "stumbling", "crowded"] as const) {
        const it = await ran(head + body, variant);
        assert.deepEqual(it.did, alone.did, `${variant}: ${body}`);
        assert.deepEqual(claimsDiffer(alone.claims, it.claims), [], `${variant}: ${body}`);
      }
    }
  }
});

test("a budget ends a loop that writes for ever, which keeps no more than its last effects", async () => {
  const r = await ran(program(`${SAY}go(i) =>\n  say(i)\n  go(i + 1)\ngo(0)`), "compiled", 300_000);
  assert.equal(r.did.how.kind, "limit");
  assert.ok(r.did.lines.length > 20_000 && r.did.lines.every((x, i) => x === String(i)));
  // What is left of it goes back to the machine now and then.
  assert.ok(r.entered!.parted >= Math.floor(r.did.lines.length / 5_000), `${r.entered!.parted}`);
  // One that is no function's value cannot: past a number of effects the machine meets them again, and the loop inside is a call of its own.
  const inside = `${SAY}go(i) => if i == 0 then 7 else\n    say(i)\n    go(i - 1)\nsay(1 + go(70000))`;
  const s = await ran(program(inside), "compiled");
  assert.deepEqual([s.did.how.kind, s.did.lines.length, s.did.lines.at(-1), new Set(s.did.lines).size], ["completed", 70_001, "8", 70_000]);
});

test("a loop that writes at each turn is compiled whole", async () => {
  for (const text of [
    "go(i) => if i == 0 then 0 else\n    say(i)\n    go(i - 1)\ngo(2000)",
    "each(f, i) => if i == 0 then 0 else\n    f(i)\n    each(f, i - 1)\neach(say, 2000)",
    "maybe(i) => if i % 10 == 0 then say(i) else 0\ngo(i, a) => if i == 0 then a else\n    maybe(i)\n    go(i - 1, (a * 7 + i) % 1009)\ngo(20000, 1)",
  ]) {
    const [alone, calling] = [await ran(program(SAY + text), "machine"), await ran(program(SAY + text), "compiled")];
    assert.deepEqual(calling.did, alone.did);
    assert.ok(calling.entered!.asked < 10 && calling.steps < alone.steps, `${text}: ${JSON.stringify(calling.entered)}`);
  }
});

/** Runs a program with this output, and what may answer calls in place of the machine. */
async function under(text: string, createKernel: () => Kernel, write?: (line: (x: string) => void, x: string) => void) {
  const lines: string[] = [];
  const to: CapabilityImplementation = write === undefined ? output : { ...output, create: (host) => output.create({ ...host, line: (x: string) => write((y) => void (lines.push(y), host.line(y)), x) }) };
  const r = await launch({ createKernel, program: emitTimed(program(text)).program, configuration: { ceiling: ["output"] }, target: { capabilities: [to], primitives: shipped } });
  return { lines: r.lines, end: r.end as { kind: string; reason?: string } };
}

test("an effect that would be lost or done twice ends the run with a fault, before it is", async () => {
  const text = `${SAY}f(n) =>\n  say(n)\n  say(n + 1)\nf(5)`;
  /** Performs these, whatever the machine would, and then gives the call up. */
  const wrong = (lines: readonly string[]) => (): Kernel => {
    const left = [...lines];
    let by: Prim | undefined;
    const entering: Entering = (_k, lent) => (_fn, _written, given) => {
      if (given.length === 1) for (const x of left.splice(0)) lent.perform(by as Prim, [new Bits(new TextEncoder().encode(x), x.length * 8)]);
      return undefined;
    };
    const k = machineWith(entering);
    const make = k.primitiveFunction.bind(k);
    (k as { primitiveFunction: Kernel["primitiveFunction"] }).primitiveFunction = (d) => {
      const f = make(d);
      if (d.purity === "effectful") by = f as unknown as Prim;
      return f;
    };
    return k;
  };
  assert.deepEqual((await under(text, wrong(["5", "6"]))).lines, ["5", "6"]);
  assert.equal((await under(text, wrong(["5"]))).end.kind, "completed");
  for (const [lines, reason] of [[["6", "5"], /where the machine performs/], [["5", "7"], /where the machine performs/], [["5", "6", "7"], /that the machine does not/]] as const) {
    const r = await under(text, wrong(lines));
    assert.deepEqual([r.lines, r.end.kind], [lines, "fault"]);
    assert.match(r.end.reason!, reason);
  }
});

test("so does one given another structure, and the same one is taken for the same", async () => {
  const text = "capability report\nf(c, n) => report.message({level: `note, text: [c, n]})\nd = claim(1 == 1)\nf(d, 5)";
  const int = (n: number): Bits => new Bits(Uint8Array.of(0, 0, 0, 0, 0, 0, 0, n), 64);
  /** Performs it with this in place of what stands under `text`, made of the symbols the program has, and gives the call up. */
  const told = async (make: (text: Struct["entries"][number], structure: (all: Struct["entries"]) => Struct) => Struct["entries"]) => {
    let [by, asked]: [Prim | undefined, number] = [undefined, 0];
    const k = machineWith((k, lent) => (_fn, _written, given) => {
      if (given.length !== 2 || asked++ > 0) return undefined;
      const s = k.symbolData("note") as unknown as V;
      const key = (name: string): Sym => (k.symbolData(name) as unknown as Quoted).inner as Sym;
      const entries = make([key("text"), lent.structure([[null, new Bits(Uint8Array.of(1), 1)], [null, int(5)]])], lent.structure);
      lent.perform(by as Prim, [lent.structure([[key("level"), s], ...entries])]);
      return undefined;
    });
    const primitive = k.primitiveFunction.bind(k);
    (k as { primitiveFunction: Kernel["primitiveFunction"] }).primitiveFunction = (d) => {
      const f = primitive(d);
      if (d.purity === "effectful" && d.part === "message") by = f as unknown as Prim;
      return f;
    };
    let messages = 0;
    const r = await launch({ createKernel: () => k, program: emitTimed(text).program, configuration: { ceiling: ["report"] }, target: { capabilities: [report({ message: () => void messages++, status: () => {} })], primitives: shipped } });
    return [r.end.kind, messages, asked > 0];
  };
  // The machine has the outcome of a claim where this has what it holds.
  assert.deepEqual(await told((e) => [e]), ["completed", 1, true]);
  for (const [what, make] of [
    ["another entry", ([k]) => [[k, int(5)]]],
    ["another deep in it", ([k, v], structure) => [[k, structure([(v as Struct).entries[0], [null, int(6)]])]]],
    ["one too few", () => []],
    ["one without its key", ([, v]) => [[null, v]]],
  ] as [string, Parameters<typeof told>[0]][]) assert.deepEqual(await told(make), ["fault", 1, true], what);
});

test("an effect that was begun and did not come back is not begun again", async () => {
  let failed = false;
  const r = await under(`${SAY}go(i) => if i == 0 then 0 else\n    say(i)\n    go(i - 1)\ngo(5)`, () => createCompiling(0), (line, x) => {
    line(x);
    // As where the host's stack runs out in it: compiled code takes that for its own.
    if (x === "3" && !failed) throw ((failed = true), new RangeError("Maximum call stack size exceeded"));
  });
  assert.deepEqual([r.lines, r.end.kind], [["5", "4", "3"], "fault"]);
  assert.match(r.end.reason!, /not known whether/);
});

test("the machine compares each effect of what it is answered, where it is told to", async () => {
  const text = `${SAY}f(a, b) => b - a\ngo(n) => if n == 0 then 0 else f(told(n), told(n + 1)) + go(n - 1)\nsay(go(6))`;
  const all = await Promise.all((["machine", "checking", "stumbling"] satisfies Variant[]).map((v) => ran(program(text), v)));
  assert.deepEqual(all.map((r) => r.did), all.map(() => all[0].did));
});

test("a function that is handed over in a function that writes is called early where that is little work", async () => {
  const text = `${SAY}sum(f, i, acc) => if i == 0 then acc else sum(f, i - 1, acc + f(i))\ngo(i) =>\n  say(sum((x) => x * i + 1, 200, 0))\n  if i == 0 then 0 else go(i - 1)\ngo(29)`;
  const r = await ran(program(text), "compiled");
  assert.equal(r.did.lines.length, 30);
  // Put off instead, each fold takes a step more, and twice the time.
  assert.ok(r.steps < 6_140, `${r.steps} steps`);
});
