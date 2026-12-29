// What may perform an effect or wait is given back for the machine to go on with ("rest" in ir.ts; EFFECTS.md is the
// design). Whole programs write the same lines, decide the same claims and end the same way as on the machine alone.

import assert from "node:assert/strict";
import { test } from "node:test";
import { kernelOf, program, ran, same, sameBoth } from "./support.js";
import { readUnder, runProgram } from "../next/corpus/allegretto.js";
import { ROOT } from "../next/corpus/speed/programs.js";

const SAY = "say(n) => output.write(int.text(n))\n";
/** Runs a program every way, and checks that calls were given back in part. It is also run where compiled code performs the effects itself. */
async function parted(text: string, least = 1) {
  const r = await sameBoth(program(SAY + text));
  assert.ok(r.parted >= least, `${text}: ${r.parted} given back in part. ${JSON.stringify([r.not, r.left])}`);
  return r;
}

test("a loop that writes now and then is compiled up to each time it does", async () => {
  const loop = await parted("tell(i, acc) =>\n  say(acc)\n  go(i - 1, acc + i)\ngo(i, acc) => if i == 0 then say(acc) else if i % 100 == 0 then tell(i, acc) else go(i - 1, acc + i)\ngo(1000, 0)", 10);
  assert.equal(loop.lines.length, 11);
  assert.ok(loop.share < 0.3, `${loop.share}`);
  const inside = await parted("go(i, acc) =>\n  half = acc / 2\n  if i % 100 == 0 then say(half) else 0\n  if i == 0 then acc else go(i - 1, acc + i)\nsay(go(1000, 0))", 1);
  assert.equal(inside.lines.length, 12);
});

test("what is left holds what it reads: parameters, names, functions made and handed over, and claims before it", async () => {
  for (const [text, lines] of [
    // A name worked out before, one that is not, and one only the rest reads.
    ["f(n) =>\n  a = n * n\n  b = a + 1\n  c = b * 2\n  if a > 3 then say(a + b + c) else say(b)\nf(1)\nf(2)\nf(3)", ["2", "19", "39"]],
    // Names that read each other, a function of the block, and a block in a block.
    ["f(n) =>\n  a = n + 1\n  g(x) => x * a\n  more() =>\n    b = g(n)\n    say(b + g(b))\n  if n > 1 then more() else say(g(5))\nf(1)\nf(4)", undefined],
    // A name that performs, read after a test.
    ["f(n) =>\n  a = n * 3\n  w = say(a)\n  if a > 6 then w else say(0)\nf(1)\nf(4)", undefined],
    ["f(n) =>\n  claim(n > 0)\n  a = n * 3\n  claim(a > 1)\n  say(a)\nf(1)\nf(2)", ["3", "6"]],
    ["f(n) =>\n  claim(n > 0)\n  say(n)\n  claim(n > 1)\n  say(n + 1)\nf(2)\nf(1)", undefined],
    // What was handed over goes back as it was: one nothing reads stays put off.
    ["spin(n) => spin(n + 1)\nf(n, x, y) => if n > 0 then say(n) else say(x + y)\nf(1, spin(1), 1 / 0)\nf(0, 4, 5)", ["1", "9"]],
    ["f(n, l) => if n == 0 then say(l[0] + l[1]) else f(n - 1, [l[1], l[0] + l[1]])\nf(10, [0, 1])", ["144"]],
    ["each(f, n) => if n == 0 then 0 else each2(f, n)\neach2(f, n) =>\n  f(n)\n  each(f, n - 1)\neach(say, 3)\neach((x) => say(x * 2), 3)", undefined],
    ["f(n) =>\n  go(i, acc) => if i == 0 then say(acc + n) else go(i - 1, acc + n)\n  if n > 2 then go(n, 0) else say(0)\nf(1)\nf(5)\nf(6)", ["0", "30", "42"]],
    ["f(n) =>\n  go(i) => if i == 0 then output.write(int.text(n)) else go(i - 1)\n  if n > 2 then go(n) else say(0)\nf(1)\nf(5)", ["0", "5"]],
    // An effect within a value: that value is given back whole.
    ["count2(n) => if n == 0 then 0 else 1 + told(n)\ntold(n) =>\n  say(n)\n  count2(n - 1)\nsay(count2(3))", ["3", "2", "1", "3"]],
  ] as const) {
    const r = await parted(text);
    if (lines !== undefined) assert.deepEqual(r.lines, lines, text);
  }
});

test("nothing that is needed only after an effect is worked out before it", async () => {
  const SPIN = "spin(n) => spin(n + 1)\n";
  // Each writes what the machine does before it ends at its limit, and a refutation is told after what comes before it.
  for (const [text, lines] of [
    [`f(n) =>\n  a = n * 2\n  b = spin(a)\n  if a < 1 then say(b) else\n    say(a)\n    say(b)\nf(4)`, ["8"]],
    [`f(n, b) =>\n  a = n * 2\n  if a < 1 then say(b) else\n    say(a)\n    say(b)\nf(4, spin(1))`, ["8"]],
    [`f(n) =>\n  a = n * 2\n  if a < 1 then 0 else\n    say(a)\n    spin(a)\nf(4)`, ["8"]],
    [`f(n) =>\n  if n < 1 then 0 else\n    say(n)\n    claim(spin(n) > 0)\n    1\nf(4)`, ["4"]],
    // An argument after one that performs, and one that a function needs only in a branch.
    [`f(n, b) => if n < 9 then f(n + 1, b) else num(say(n)) + b\nnum(x) => if kind(x) == \`bits then 1 else 2\nsay(f(4, spin(1)))`, ["9"]],
    [`f(n, b) => if n < 9 then f(n + 1, b) else [num(p(n, b)), spin(1)][1]\np(n, b) => if n < 1 then b else say(n)\nnum(x) => if kind(x) == \`bits then 1 else 2\nsay(num(f(4, spin(1))))`, []],
    [`f(n, b) => if n < 9 then f(n + 1, b) else num(p(n, b)) + spin(1)\np(n, b) => if n < 1 then b else say(n)\nnum(x) => if kind(x) == \`bits then 1 else 2\nsay(f(4, spin(1)))`, ["9"]],
    // The value written is worked out before; the call that gives the one after it is not.
    [`go(i) =>\n  if i <= 100 then go(i + 1) else\n    say(i * 2)\n    go2(spin(i))\ngo2(x) => if x > 0 then say(x) else 0\ngo(1)`, ["202"]],
  ] as const) {
    for (const variant of ["machine", "compiled", "late"] as const) {
      const r = await ran(program(SAY + SPIN + text), variant, 20_000, true);
      assert.deepEqual((await ran(program(SAY + SPIN + text), variant, 20_000)).did, r.did, `${variant}: ${text}`);
      assert.deepEqual([r.did.lines, r.did.how.kind], [lines, "limit"], `${variant}: ${text}`);
      if (variant === "compiled") assert.ok(r.entered!.parted >= 1, text);
    }
  }
  for (const [text, lines] of [
    ["f(n) =>\n  b = 1 / (n - 4)\n  if n < 1 then 0 else\n    say(n)\n    say(b)\nf(4)", ["4"]],
    ["f(n) => if n > 0 then g(n) else 0\ng(n) =>\n  say(n)\n  claim(n > 9)\n  n\nf(4)", ["4"]],
    ["f(n) => if n > 0 then say(1 / (n - 4)) else 0\nsay(1)\nf(4)", ["1"]],
  ] as const) {
    const r = await same(program(SAY + text));
    assert.deepEqual([r.lines, r.end.kind], [lines, "refuted"], text);
  }
});

test("claims in lines that write are counted as on the machine, also where specializing left them to wait", async () => {
  const waits = await parted("f(m, n) =>\n  claim(n > m)\n  if n > 8 then say(n) else 0\n  n + 1\ng = specialize(n => f(3, n), 1000)\nsay(g(7))\nsay(g(9))", 0);
  assert.deepEqual(waits.lines, ["8", "9", "10"]);
  // The line's claim rests on the test, and one in the branch that is taken is counted once.
  const pos = "pos(n) =>\n  claim(n > 0)\n  n\n";
  const both = await parted(`${pos}f(i) =>\n  if pos(i) % 5 == 0 then say(pos(i)) else pos(i + 1)\n  if i == 1 then 0 else f(i - 1)\nf(20)`, 4);
  assert.deepEqual(both.lines, ["20", "15", "10", "5"]);
  // A name that decides a claim, worked out before the line and read after it.
  const name = await parted(`${pos}f(i) =>\n  a = pos(i) * 2\n  if a > 5 then say(a) else say(0)\n  say(a + 1)\nf(2)\nf(4)`);
  assert.deepEqual(name.lines, ["0", "5", "8", "9"]);
  // One that is worked out on one of two ways to the line, and read after it: its claim is decided once.
  const one = await parted(`${pos}f(i) =>\n  a = pos(i) * 2\n  if (if i > 2 then a > 5 else false) then say(i) else say(0)\n  say(a)\nf(4)`);
  assert.deepEqual(one.lines, ["4", "8"]);
  // One that rests on an assumption is no more than assumed, and those that do not are decided.
  const assumed = await same(program(`${SAY}x =\n  assume(1 == 1)\n  7\nf(i, a) =>\n  if i % 5 == 0 then say(a) else 0\n  claim(a > 0)\n  if i == 0 then 0 else f(i - 1, a + 1)\nf(20, x)\nf(20, 7)`), 0, true);
  assert.ok(assumed.claims.some((c) => c.assumed > 0) && assumed.parted > 0);
});

test("a long loop that writes takes no room for a turn, and one that writes at each turn is soon left alone where the machine performs", async () => {
  const often = await ran(program(`${SAY}go(i, acc) =>\n  b = (acc * 7 + i) % 1000003\n  c = (b * 7 + i) % 1000003\n  if c % 3 == 0 then tell(i, b) else go(i - 1, c)\ntell(i, b) =>\n  say(b)\n  if i < 0 then 0 else go(i - 1, b)\ngo(6000, 1)`), "compiled", undefined, true);
  assert.equal(often.did.how.kind, "completed");
  assert.ok(often.entered!.parted > 5, `${often.entered!.parted}`);
  const each = await ran(program(`${SAY}go(i) =>\n  if i == 0 then 0 else\n    say(i)\n    go(i - 1)\ngo(3000)`), "compiled", undefined, true);
  assert.ok(each.entered!.parted < 50, `${each.entered!.parted}`);
});

test("a body of many lines with two quiet ends each is compiled in proportion", async () => {
  const lines = Array.from({ length: 16 }, (_, i) => `  if n == ${i} then (if n == 3 then say(n) else 1) else 2`).join("\n");
  assert.deepEqual((await parted(`f(n) => if n > 3 then f(n - 1) else g(n)\ng(n) =>\n${lines}\n  n\nf(9)`)).lines, ["3"]);
});

test("what is left may wait, for an input or a timer, or run in an order", async () => {
  const waits = "capability output\ninput n\nf(a, i) => if i > 0 then f(a, i - 1) else g(a)\ng(a) =>\n  output.write(\"first\")\n  output.write(int.text(a))\nf(n + 1, 5)\n// expect: first\n// later: n = 4\n// expect: 5\n// end: completed\n";
  for (const variant of ["machine", "compiled", "late"] as const) assert.deepEqual((await runProgram(waits, "waits", readUnder(ROOT), () => kernelOf(variant))).problems, [], variant);
  const order = await parted("f(n) => if n > 9 then then(say(n), say(n + 1)) else f(n + 1)\nf(1)");
  assert.deepEqual(order.lines, ["10", "11"]);
});

// ---- Programs made at random --------------------------------------------------

function chance(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}
/** Functions that call one another, `n` falling at each call, and write in every place where that may be written. */
function writing(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  const names = ["f0", "f1", "f2"];
  type Vars = readonly string[];
  const pure = (vars: Vars, deep: number): string => {
    if (deep <= 0 || below(4) === 0) return below(4) === 0 ? pick(["0", "1", "2", "7", "13"]) : pick(vars);
    const e = (): string => pure(vars, deep - 1);
    const how = below(24);
    if (how === 0) return `(${e()} / ${e()})`;
    if (how < 4) return `(if ${test_(vars, deep - 1)} then ${e()} else ${e()})`;
    if (how < 7) return `mix(${e()}, ${e()})`;
    if (how < 9) return `[${e()}, ${e()}][${pick(["0", "1"])}]`;
    return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 1009)`;
  };
  const test_ = (vars: Vars, deep: number): string => `(${pure(vars, deep)} ${pick(["<", ">", "==", "!="])} ${pure(vars, deep)})`;
  /** What may perform, as an expression. */
  const acts = (vars: Vars, deep: number): string => {
    const how = below(12);
    if (deep <= 0 || how < 2) return `say(${pure(vars, 1)})`;
    if (how < 7) return `${pick(names)}(n - 1, ${pure(vars, 1)}, ${below(6) === 0 ? acts(vars, 0) : pure(vars, 1)})`;
    if (how < 9) return `(if ${test_(vars, 1)} then ${acts(vars, deep - 1)} else ${below(2) === 0 ? pure(vars, 1) : acts(vars, deep - 1)})`;
    if (how === 9) return `(${pure(vars, 1)} + num(${acts(vars, deep - 1)}))`;
    if (how === 10) return `then(${acts(vars, 0)}, ${acts(vars, deep - 1)})`;
    return `via(${pick(["say", "(x) => say(x + a)", "(x) => x + b"])}, ${pure(vars, 1)})`;
  };
  const body = (): string => {
    const vars = ["n", "a", "b"];
    const lines = [`  if n <= 0 then ${pick(["a", "say(b)", "a + 1"])} else`];
    for (let i = below(6); i > 0; i--) {
      const how = below(10);
      if (how < 5) {
        lines.push(`    v${i} = ${pure(vars, 2)}`);
        vars.push(`v${i}`);
      } else if (how === 5) lines.push(`    w${i} = ${acts(vars, 1)}`);
      else if (how === 6) lines.push(`    claim(${test_(vars, 1).replace(/^\((.*) (<|>|==|!=) (.*)\)$/, "$1 != $3 + 5003")})`);
      else if (how === 7) {
        lines.push(`    h${i}(x) => ${pure([...vars, "x"], 1)}`);
        lines.push(`    u${i} = h${i}(${pure(vars, 1)})`);
        vars.push(`u${i}`);
      } else lines.push(`    ${acts(vars, 1)}`);
    }
    lines.push(`    ${acts(vars, 2)}`);
    return lines.join("\n");
  };
  return `${SAY}num(x) => if kind(x) == \`bits then 1 else 2\nmix(x, y) => if x > y then x - y else mix(y + 3, x)\nvia(f, x) => f(x)\n${names.map((f) => `${f}(n, a, b) =>\n${body()}`).join("\n")}\n${names.map((f) => `${f}(${2 + below(4)}, ${below(20)}, ${below(20)})`).join("\n")}`;
}
const RANDOM = Number(process.env.WRITING ?? 60);
const SEED = Number(process.env.SEED ?? 20261228);
for (const part of [0, 1]) test(`programs that write, made at random, do what they do on both kernels (${part + 1})`, async () => {
  const below = chance(SEED + part);
  const ends: Record<string, number> = {};
  let [parts, lines] = [0, 0];
  for (let i = 0; i < RANDOM; i++) {
    const text = program(writing(below));
    try {
      // Compiled code performs what it can itself, and then leaves all effects to the machine.
      const r = await sameBoth(text, 2);
      const other = await ran(text, "reference");
      assert.deepEqual(other.did.lines, r.lines);
      parts += r.parted;
      lines += r.lines.length;
      ends[r.end.kind] = (ends[r.end.kind] ?? 0) + 1;
    } catch (e) {
      throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
    }
  }
  console.log(`${lines} lines, ${parts} calls given back in part, ends ${JSON.stringify(ends)}`);
  assert.ok(parts >= RANDOM && lines >= RANDOM * 2);
});
