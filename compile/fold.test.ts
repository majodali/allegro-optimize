// Folds, and other loops that hand on what a function gives and do not need it before the end: what is little work is
// worked out early (`now` in runtime-js.ts), also by a function made in compiled code, and by one that calls others.

import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, program, ran, same } from "./support.js";

const DEFS = "say(n) => output.write(int.text(n))\nid(x) => if x > 0 then x else 0 - x\nup(x) => if x > 5 then x else up(x + 2)\ndown(x) => if x <= 0 then 0 else down(x - 1) + 1\npos(x) =>\n  claim(x > 0 - 1000000)\n  x\nspin(n) => spin(n + 1)\nfold(f, i, acc) => if i == 0 then acc else fold(f, i - 1, f(acc, i))\ncall(f, x) => f(x)\ncomp(f, g) => (x) => f(g(x))\n";
const TOO_DEEP = "the host's stack ran out";
const T = 6000;

test("a function handed over is compiled once, though calls of it stand in each other when it is first called", async () => {
  for (const n of [20, 300]) {
    const r = await same(program(`${DEFS}fr(f, n, z) => if n == 0 then z else f(n, fr(f, n - 1, z))\nsay(fr((a, b) => (a + b) % 1009, ${n}, 0))`), 3);
    assert.deepEqual(Object.keys(r.left), ["an argument it needs may perform an effect or wait"]);
  }
});

test("early work that is wasted soon ends, and is not held against another place where it pays", async () => {
  // Each turn hands on a call that takes long and that nothing needs. Then a fold inside a fold, which needs many calls for one value.
  const text = `long(n) => if n == 0 then 0 else long(n - 1)\nwaste(i, s) => if i == 0 then s else waste(i - 1, {n: s.n + 1, m: long(100000)})\ngo(k) => fold((a, i) => fold((b, j) => b + j * k + i, 40, a) % 1009, 3000, 0)\nsay(waste(3000, {n: 0, m: 0}).n)\nsay(go(3))`;
  const r = await same(program(DEFS + text), 3);
  assert.equal(r.end.kind, "completed");
  assert.equal(r.deepened, 0);
});

test("a function is made early only of what is at hand and of the kind it is read as", async () => {
  for (const [what, text, end = "completed"] of [
    // The machine refuses where the function is called, and not where it is made.
    ["a text for a number, not called", "add(k) => (a, i) => a + i * k\ngo(k) => fold(add(k), 0, 7)\nsay(go(\"abc\"))"],
    ["a text for a number", "add(k) => (a, i) => a + i * k\ngo(k) => fold(add(k), 5, 7)\nsay(go(\"abc\"))", "refuted"],
    ["a number for a truth", "add(k) => (a, i) => if k then a else a + i\ngo(k) => fold(add(k), 5, 7)\nsay(go(3))", "refuted"],
    ["a refused one that is not read", "add(k) => (a, i) => a + i\ngo(k) => fold(add(1 / k), 5, 7)\nsay(go(0))"],
    ["a refused one that is read now and then", "add(k) => (a, i) => if i > 9 then k else a + i\ngo(k) => fold(add(1 / k), 9, 7)\nsay(go(0))"],
    // Made early, held in what is given back, and called by the machine.
    ["given back", "add(k, m) =>\n  z = m + 1\n  (a) => a * k + z\ngo(k) => fold((s, i) => {n: s.f(s.n) % 1009, f: add(i, s.n)}, 50, {n: k, f: id})\nr = go(3)\nsay(r.n)\nsay(r.f(5))\nh = r.f\nsay(h(6))"],
    ["given back, with a float and a structure", "add(k, r) => (a) => float.add(float.mul(a, k), r.x)\ngo(k) => fold((s, i) => {f: add(k, {x: 0.25})}, 5, {f: id})\nr = go(1.5)\noutput.write(float.text(r.f(2.0)))"],
    // Called for its value, and not early.
    ["called, with a float", "add(k) => (a) => float.add(a, k)\nloop(i, f, a) => if i == 0 then a else if float.gt(f(a), 20.0) then loop(i - 1, add(0.25), 1.0) else loop(i - 1, add(float.mul(a, 0.5)), f(a))\ngo(k) => loop(50, add(k), k)\noutput.write(float.text(go(1.5)))"],
    ["called, with a number that carries a field", "nothing(on) => []\ntag = register(`type, nothing)\nadd(k) => (a) => a + k\nloop(i, f, a) => if i == 0 then a else if f(a) > 200 then loop(i - 1, add(tag(i, 2)), 1) else loop(i - 1, add(tag(a % 7, i)), f(a))\ngo(k) => loop(50, add(tag(k, 1)), k)\nsay(go(3))"],
    ["called, with a number read as a text", "add(k) => (a) => (a ++ k) ++ \"x\"\nloop(i, f, a) => if i == 0 then a else if text.starts(f(a), 0, \"q\") then a else loop(i - 1, add(1), f(a))\nsay(bits.length(loop(5, add(\"b\"), \"a\")))"],
    ["called, with a text", "add(k) => (a) => (a ++ k) ++ \"x\"\nloop(i, f, a) => if i == 0 then a else if text.starts(f(a), 0, \"abc\") then loop(i - 1, add(\"c\"), \"ab\") else loop(i - 1, add(a), f(a))\noutput.write(loop(5, add(\"b\"), \"a\"))"],
  ] as [string, string, string?][]) {
    const r = await same(program(DEFS + text), 6);
    assert.equal(r.end.kind, end, what);
    if (what.startsWith("given back")) assert.deepEqual(Object.keys(r.left), ["an argument it needs may perform an effect or wait"], what);
  }
});

test("what a function made in compiled code gives does not pile up in a fold", async () => {
  for (const [what, text, lines] of [
    ["reads a parameter", `go(k) => fold((a, i) => a + i * k, ${T}, 0)\nsay(go(3))`, "54009000"],
    ["a name", `go(k) =>\n  z = k * 2\n  fold((a, i) => (a + i * z) % 1009, ${T}, 0)\nsay(go(3))`],
    ["a branch", `go(k) => fold((a, i) => if a > k then a - k else a + i, ${T}, 0)\nsay(go(300))`],
    ["makes a structure", `go(k) => fold((a, i) => {n: a.n + k, m: a.n, l: [i, k]}, ${T}, {n: 0, m: 0})\nr = go(3)\nsay(r.n)\nsay(r.m + r.l[0])`, "18000,17998"],
    ["reads an entry", `go(r) => fold((a, i) => (a + i * r.k) % 1009, ${T}, 0)\nsay(go({k: 3, l: 1}))`],
    ["reads a list", `go(l) => fold((a, i) => a + l[i % 3], ${T}, 0)\nsay(go([1, 2, 3]))`, "12000"],
    ["a float", `go(k) => fold((a, i) => float.add(a, k), ${T}, 0.0)\noutput.write(float.text(go(0.5)))`, "3000"],
    ["reads a function", `go(f) => fold((a, i) => f(a) % 1009, ${T}, 1)\nk(n) => go((x) => x * n + 1)\nsay(k(3))`],
    ["calls one of its block", `go(k) =>\n  h(y) => y * k + 1\n  fold((a, i) => h(a) % 1009, ${T}, 1)\nsay(go(3))`],
    ["calls two that call each other", `go(k) =>\n  h(y) => if y > 500 then g(y - 500) else y + k\n  g(y) => if y > 700 then h(y - 9) else y * 2 % 1009\n  fold((a, i) => h(a) + 1, ${T}, 1)\nsay(go(3))`],
    ["is made by another", `add(k) => (a, i) => a + i * k\ngo(k) => fold(add(k), ${T}, 0)\nsay(go(3))`, "54009000"],
    ["calls a function", `go(k) => fold((a, i) => id(a - k) + i % 3, ${T}, 0)\nsay(go(3))`],
    ["calls one that calls itself a little", `go(k) => fold((a, i) => up(a % 7) + k, ${T}, 0)\nsay(go(3))`],
    ["is made by one with a name", `add(k) =>\n  z = k * 2 + 1\n  (a, i) => a + i * z\ngo(k) => fold(add(k), ${T}, 0)\nsay(go(3))`],
    ["is made by one made by another", `add(k) => (m) => (a, i) => (a + i * k) % m\ngo(k) => fold(add(k)(1009), ${T}, 0)\nsay(go(3))`],
    ["is made in a branch", `add(k) => if k > 5 then (a, i) => a + i else (a, i) => a + i * k\ngo(k) => fold(add(k), ${T}, 0)\nsay(go(3))`, "54009000"],
    ["is made with a float", `add(k) => (a, i) => float.add(a, k)\ngo(k) => fold(add(k), ${T}, 0.0)\noutput.write(float.text(go(0.5)))`, "3000"],
    ["makes a float of an integer", `add(k) => (a, i) => float.add(a, int.float(i * k))\ngo(k) => fold(add(k), ${T}, 0.5)\noutput.write(float.text(go(3)))`, "54009000.5"],
    ["is made with a truth and a text", `add(up, t) => (a, i) => if up == (t == "abc") then a + 3 else a\ngo(k) => fold(add(k > 2, "abc"), ${T}, 0)\nsay(go(3))`, "18000"],
    ["is two put together", `go(k) => fold((a, i) => comp((x) => x % 1009, (x) => x * k + 1)(a), ${T}, 1)\nsay(go(3))`],
    ["folds a little itself", `go(k) => fold((a, i) => fold((b, j) => b + j * k + i, 3, a) % 1009, ${T}, 0)\nsay(go(3))`],
    ["folds more itself", `go(k) => fold((a, i) => fold((b, j) => b + j * k + i, 40, a) % 1009, ${T}, 0)\nsay(go(3))`],
  ] as [string, string, string?][]) {
    const r = await same(program(DEFS + text), 3);
    assert.equal(r.end.kind, "completed", what);
    if (lines !== undefined) assert.equal(r.lines.join(), lines, what);
    // One that did pile up for once is worked out again as code for deep recursion.
    assert.ok(r.left[TOO_DEEP] === undefined && r.share < 0.3, `${what}: ${r.share} ${JSON.stringify(r.left)}`);
    assert.equal(r.deepened, 0, `${what}: it did not fit on the host's stack`);
  }
});

test("what is worked out early is little, and a call that may take long is put off as before", async () => {
  // Only the branch taken is worked out, and calls end after so many.
  for (const [body, end] of [
    ["down(a % 7 + 30) + k", "completed"], ["down(a % 40) + down(k)", "completed"], ["if i < 0 then spin(a) else a + k", "completed"],
    ["if i == 1 then spin(a) else a + k", "limit"], ["k / a", "refuted"], ["pos(a - k)", "completed"],
  ]) {
    const text = program(`${DEFS}go(k) => fold((a, i) => ${body}, 300, 0)\nsay(go(3))`);
    if (end !== "limit") assert.equal((await same(text, 3)).end.kind, end, body);
    else for (const variant of ["machine", "compiled", "late"] as const) assert.equal((await ran(text, variant, 30_000)).did.how.kind, end, `${body} ${variant}`);
  }
  // What nothing needs is not met, whatever it is.
  for (const body of ["{n: a.n + 1, k: spin(a.n)}", "{n: a.n + 1, k: a.n / k}", "{n: a.n + 1, k: both(a.n)}"]) {
    const r = await same(program(`${DEFS}both(n) => both(n + 1) + both(n + 2)\ngo(k) => fold((a, i) => ${body}, 300, {n: 0, k: 1})\nsay(go(0).n)`), 3);
    assert.deepEqual(r.lines, ["300"], body);
    assert.equal(r.left[TOO_DEEP], undefined, body);
  }
});

test("what is worked out early is what the call gives, or nothing", async () => {
  for (const [what, text, end = "completed"] of [
    // One entry takes too long now and then: then the whole is put off.
    ["a structure", "go(k) => fold((a, i) => {n: a.n + k, m: down(i % 60) + a.m % 7}, 500, {n: 0, m: 1})\nr = go(3)\nsay(r.n)\nsay(r.m)"],
    // A name that takes long is a float, held as a number once it is worked out, which each tenth turn asks for.
    ["a float in a name", "each(f, i, acc) => if i == 0 then acc else if i % 10 == 0 then (if float.gt(acc, 0.0) then each(f, i - 1, f(acc, i)) else 0.5) else each(f, i - 1, f(acc, i))\ngo(k) =>\n  z = float.add(int.float(down(k)), 1.0)\n  each((a, i) => float.add(a, z), 500, 1.0)\noutput.write(float.text(go(40)))"],
    // A call with too few arguments is refuted, though what it leaves out is not read.
    ["arity", "two(f) => fold((a, i) => {n: f(a.n)}, 50, {n: 1})\nr = two((x, y) => x + 1)\nsay(r.n)", "refuted"],
  ] as [string, string, string?][]) {
    const r = await same(program(DEFS + text), 3);
    assert.equal(r.end.kind, end, what);
    if (end === "completed") assert.deepEqual(Object.keys(r.left), ["an argument it needs may perform an effect or wait"], what);
  }
});

test("a function handed on by a loop is asked early with what it read when it was made", async () => {
  const text = `go(i, f, a) => if i == 0 then a else go(i - 1, (x) => (x * 3 + i) % 1009, f(a))\nsay(go(${T}, (x) => x, 1))\nkeep(i, f, a) =>\n  z = i * 2\n  if i == 0 then a else keep(i - 1, if i % 5 == 0 then (x) => (x + z) % 1009 else f, f(a))\nsay(keep(${T}, (x) => x, 1))`;
  const r = await same(program(DEFS + text), 3);
  assert.ok(r.share < 0.25, String(r.share));
});

// ---- Programs made at random --------------------------------------------------

/** Folds and loops in a function that hand on functions reading its parameters and names. */
function folding(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  const int = (deep: number, own: readonly string[], fns: readonly string[]): string => {
    if (deep <= 0 || below(5) === 0) return below(5) === 0 ? pick(["0", "1", "7"]) : pick(own);
    const e = (): string => int(deep - 1, own, fns);
    const how = below(20);
    if (how === 15) return `${made(deep - 1, own, fns)}(${e()})`;
    if (how === 16) return `fold((b, j) => (b + ${int(deep - 1, [...own, "b", "j"], fns)}) % 1009, ${below(4) === 0 ? 40 : below(6)}, ${e()})`;
    if (how === 0) return `(${e()} / ${below(4) === 0 ? e() : "3"})`;
    if (how < 4) return `${pick(["id", "up", "pos", "down"])}(${e()} % 40)`;
    if (how < 6) return `(if ${e()} > ${e()} then ${e()} else ${e()})`;
    if (how < 9) return `${pick(["call", "call", "pair"])}(${pick(fns)}, ${e()})`.replace(/^pair\((.*)$/, "pair($1.n");
    return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 1009)`;
  };
  /** A call that makes a function. */
  const made = (deep: number, own: readonly string[], fns: readonly string[]): string => {
    const e = (): string => int(deep, own, fns);
    return pick([() => `mk1(${e()}, ${e()})`, () => `mk2(${e()})`, () => `mk3(${pick(fns)}, ${e()})`, () => `mk4(${e()})(${e()})`])();
  };
  const lines: string[] = [];
  const own = ["k", "m", "r.a", "r.l[1]"];
  const fns = ["id", "f", "r.f"];
  for (let i = below(4); i > 0; i--) {
    if (below(2) === 0) (lines.push(`  v${i} = ${int(2, own, fns)}`), own.push(`v${i}`));
    else (lines.push(`  h${i}(y) => ${int(2, [...own, "y"], fns)}`), fns.push(`h${i}`));
  }
  if (below(2) === 0) fns.push(made(1, own, fns));
  if (below(2) === 0) fns.push(`comp(${pick(fns)}, ${pick(fns)})`);
  const turns = 1 + below(60);
  const step = below(3) === 0
    ? `fold((a, i) => {n: ${int(2, [...own, "a.n", "a.o", "i"], fns)}, o: ${int(2, [...own, "a.n", "a.o"], fns)}}, ${turns}, {n: k, o: ${int(1, own, fns)}}).${pick(["n", "o"])}`
    : below(2) === 0 ? `fold((a, i) => ${int(3, [...own, "a", "i"], fns)}, ${turns}, ${int(1, own, fns)})`
      : `loop(${turns}, ${pick(fns)}, ${int(1, own, fns)}, k)`;
  const loop = `loop(i, f, a, k) => if i == 0 then a else loop(i - 1, ${below(2) === 0 ? "f" : `(x) => ${int(2, ["x", "i", "k", "a"], ["f", "id"])}`}, call(f, a % 1009), k)`;
  const makers = "mk1(k, m) => (x) => (x * k + m) % 1009\nmk2(k) =>\n  z = k * 2 + 1\n  if k > 9 then (x) => (x + z) % 1009 else (x) => x / k\nmk3(f, n) => (x) => f(x % 30) + n\nmk4(k) => (m) => (x) => if x > m then x - k else x\n";
  return `${DEFS}${makers}pair(f, x) => {n: f(x), m: x}\n${loop}\ngo(k, m, f, r) =>\n${[...lines, `  ${step}`].join("\n")}\nq = {a: ${below(9)}, l: [2, ${below(9)}], f: (x) => x + ${below(9)}}\nsay(go(${below(9)}, ${below(99)}, up, q))\nsay(go(${below(9)}, 5, q.f, {a: go(1, 2, id, q), l: [1, 3], f: id}))`;
}
const RANDOM = Number(process.env.FOLD ?? 40);
const SEED = Number(process.env.SEED ?? 20270101);
for (const part of [0, 1]) test(`folds with functions made in compiled code, made at random, do what they do on both kernels (${part + 1})`, async () => {
  const below = chance(SEED + 1000 * part);
  const ends: Record<string, number> = {};
  let [answered, lines, compared] = [0, 0, 0];
  for (let i = 0; i < RANDOM; i++) {
    const text = program(folding(below));
    try {
      const first = await ran(text, "machine", 60_000);
      const { kind } = first.did.how;
      ends[kind] = (ends[kind] ?? 0) + 1;
      // One that is refuted may spend all of it too: what is after a refutation is looked over, in any number of steps (proposals/README.md, 1).
      if (kind === "limit" || first.steps >= 60_000) continue;
      // Where a program is refuted, compiled code may count other claims than the machine (CLAUDE.md, "Open").
      if (kind === "refuted") {
        for (const variant of ["compiled", "late"] as const) assert.deepEqual((await ran(text, variant)).did, first.did, variant);
        continue;
      }
      const r = await same(text, 6);
      // The reference kernel has a limit of its own to how deep it goes, which a fold may come to.
      const reference = await ran(text, "reference");
      if (reference.did.how.kind !== "limit") (compared++, assert.deepEqual(reference.did.lines, r.lines));
      [answered, lines] = [answered + r.answered, lines + r.lines.length];
    } catch (e) {
      throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
    }
  }
  console.log(`${lines} lines, ${answered} calls answered, ${compared} compared with the reference kernel, ends ${JSON.stringify(ends)}`);
  assert.ok(answered >= RANDOM / 2 && lines >= RANDOM / 2 && compared >= RANDOM / 4);
});
