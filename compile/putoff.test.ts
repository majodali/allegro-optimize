// What compiled code gave back put off, and is needed later: compiled code works it out, whoever needs it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, program, ran, same } from "./support.js";

const DEFS = `say(n) => output.write(int.text(n))
pos(x) =>
  claim(x > 0 - 1000000)
  x
mk(n) => if n == 0 then {n: 0, t: 0} else {n: n, t: mk(n - 1)}
told(n) => if n == 0 then {n: 0, t: 0} else {n: pos(n), t: told(n - 1)}
len(l) => if l.n == 0 then 0 else 1 + len(l.t)
add(l, a) => if l.n == 0 then a else add(l.t, a + l.n)
map(f, l) => if l.n == 0 then l else {n: f(l.n), t: map(f, l.t)}
keep(f, l) => if l.n == 0 then l else if f(l.n) then {n: l.n, t: keep(f, l.t)} else keep(f, l.t)
from(n) => {n: n, t: from(n + 1)}
at(l, i) => if i == 0 then l.n else at(l.t, i - 1)
`;
const NEEDS = "an argument it needs may perform an effect or wait";

test("a list given back with its tail put off is gone through in compiled code", async () => {
  for (const [what, text, lines] of [
    ["once", "say(len(mk(1500)))", ["1500"]],
    ["deeper than the host's stack", "say(len(mk(12000)))", ["12000"]],
    ["in a loop", "say(add(mk(1500), 0))", ["1125750"]],
    ["mapped", "say(add(map((x) => x * 2, mk(1500)), 0))", ["2251500"]],
    ["kept in part, and mapped", "say(add(keep((x) => x % 3 == 0, map((x) => x * 2, mk(1500))), 0))", ["751500"]],
    ["twice", "l = mk(1500)\nsay(len(l))\nsay(add(l, 0))\nsay(l.t.t.n)", ["1500", "1125750", "1498"]],
    ["with claims, twice", "l = told(1500)\nsay(len(l))\nsay(add(l, 0))\nsay(l.t.t.n)", ["1500", "1125750", "1498"]],
    ["an endless one, further each time", "s = from(1)\nsay(at(s, 700))\nsay(at(s, 900))\nsay(at(s, 100))", ["701", "901", "101"]],
    ["by a function made in compiled code", "over(k) => (l) => add(map((x) => x + k, l), 0)\nf = over(3)\nsay(f(mk(1000)))", ["503500"]],
    ["with integers too large for numbers", "big(n) => if n == 0 then {n: 0, t: 0} else {n: 9007199254740000 + n, t: big(n - 1)}\nsay(add(big(1500), 0) % 1009)"],
    ["each entry from the last", "f(n) =>\n  r = f(n - 1)\n  if n == 0 then {a: 0, b: 1} else {a: (r.b + 1) % 1009, b: (r.a + r.b) % 1009}\nsay(f(1500).a)"],
  ] as [string, string, string[]?][]) {
    const r = await same(program(DEFS + text), 3);
    assert.equal(r.end.kind, "completed", what);
    if (lines !== undefined) assert.deepEqual(r.lines, lines, what);
    assert.deepEqual(Object.keys(r.left).filter((x) => x !== NEEDS), [], what);
    assert.ok(r.share < 0.4, `${what}: ${r.share}`);
    // The machine is asked for the first of them at most, and not for one after another.
    assert.ok(r.needed < 10, `${what}: ${r.needed} asked for`);
  }
});

test("what is put off reads names of the program, and is compiled all the same", async () => {
  const text = program(`${DEFS}say(add(keep((x) => x % 3 == 0, map((x) => x * 2, mk(1500))), 0))`);
  const [alone, late] = [await ran(text, "machine"), await ran(text, "late")];
  assert.deepEqual(late.did, alone.did);
  assert.ok(late.entered!.needed < 400 && late.steps < 0.25 * alone.steps, `${late.entered!.needed} asked for, ${late.steps} steps`);
});

test("the machine does sums that piled up itself, and asks for those that read a call", async () => {
  const asked = async (text: string): Promise<number> => {
    const [alone, r] = [await ran(program(DEFS + text), "machine"), await ran(program(DEFS + text), "compiled")];
    assert.deepEqual(r.did, alone.did);
    return r.steps / alone.steps;
  };
  const piled = await asked("init(x) => {n: x, k: x}\nup(i, s) => if i == 0 then s else up(i - 1, {n: s.n + 1, k: s.k})\ns0 = init(3)\nr = up(3000, s0)\nsay(r.n)");
  const last = await asked("f(n) =>\n  r = f(n - 1)\n  if n == 0 then {a: 0, b: 1} else {a: (r.b + 1) % 1009, b: (r.a + r.b) % 1009}\nsay(f(1500).a)");
  assert.ok(piled > 0.38 && last < 0.2, `${piled}, ${last}`);
});

test("a claim in what was put off is counted once, also where a call that worked it out came to nothing", async () => {
  for (const text of [
    // The call works out one entry, and then comes to one that is the machine's.
    "two(s) => s.a + s.b\nbox(n) => {a: pos(n), b: bits.int(pos(n + 1))}\nr = box(4)\nsay(two(r))\nsay(two(r))",
    // It refuses after it.
    "bad(s) => if s.a > 0 then s.a / s.z else 0\nbox(n) => {a: pos(n), z: n - 4, c: pos(n + 2)}\nr = box(5)\nsay(bad(r))\nq = box(4)\nsay(q.c)\nsay(bad(q))",
    // A constant of a function reads it.
    "r = told(3)\nf(x) => x + r.t.n\nsay(f(1))\nsay(f(2))\nsay(r.t.n)",
    "nil = 1\nf0(n, x, s) =>\n  c2 = f2(n - 1, pos(n), 1)\n  c2\nf1(n, x, s) =>\n  v2 = 1\n  c1 = {a: s.b + 1, b: pos(v2), t: 1}\n  {a: 1, b: v2, t: f2(n - 1, x, c1)}\nf2(n, x, s) =>\n  c2 = s\n  c1 = f0(n - 1, 1, c2.t)\n  {a: x, b: (s.a - x) % 101, t: f1(n - 1, c1.a, s)}\nr1 = f1(4, 8, nil)\nsay(r1.t.t.t.b)",
  ]) await same(program(DEFS + text), 3);
});

test("what is read later rests on what it would on the machine alone", async () => {
  for (const text of [
    // The list is kept from the call that took it first, and read further in a call of another function.
    "g0(n, k) => if n <= 0 then {n: 0, m: k, t: 0} else {n: n, m: 1, t: g0(n - 1, k)}\ng1(n) =>\n  z = bits.int(1)\n  if n <= 0 then 1 else {n: n, m: 1, t: g0(n - 1, z)}\nover(l) => if l.n <= 0 then l else l\nsum(l) => if l.n <= 0 then pos(l.m) else (1 + sum(l.t)) % 1009\nl = over(g1(14))\nsay(sum(over(l)))\nsay(sum(l))",
    // What was put off is a value that was handed over, and is known by the time that is asked.
    "g1(n) =>\n  r = g1(n - 1)\n  if n <= 0 then {n: 0, m: 1, t: 0} else {n: n, m: bits.int(r.m), t: r}\nover(l) => if l.n <= 0 then l else {n: l.n, m: (if (l.m / 3) > 1 then 1 else 1), t: over(l.t)}\nsum(l) => if l.n <= 0 then 1 else ((if l.n > 3 then 7 else l.m) + sum(l.t)) % 1009\nl = over(g1(4))\nsay(sum(over(l)))\nsay(l.t.m)",
    "ups(n, z) => {n: n, u: z, t: ups(n - 1, z + 1)}\nl = ups(9, bits.int(7))\na = l.t\nsay(a.u)\nsay(a.t.t.u)\nsay(l.t.t.u)",
  ]) await same(program(DEFS + text), 3);
});

test("what was put off and is refuted, or performs nothing until needed, is told as the machine tells it", async () => {
  const refuted = await same(program(`${DEFS}box(n) => {a: n, t: {n: 10 / n, t: 0}}\nr = box(0)\nsay(r.a)\nsay(add(r.t, 0))`), 3);
  assert.deepEqual([refuted.lines, refuted.end.kind], [["0"], "refuted"]);
  const spins = await same(program(`${DEFS}spin(n) => spin(n + 1)\nbox(n) => {a: n, b: spin(n), t: mk(n)}\nr = box(30)\nsay(r.a)\nsay(len(r.t))`), 3);
  assert.deepEqual(spins.lines, ["30", "30"]);
});

// Lists made, changed and gone through by functions called one after another from the program, some more than once.
const RANDOM = Number(process.env.PUTOFF ?? 25);
const SEED = Number(process.env.SEED ?? 20270102);
for (const part of [1, 2]) test(`lists that one function makes and others go through, made at random, do what they do on both kernels (${part})`, async () => {
  const below = chance(SEED + part);
  const pick = <T>(xs: readonly T[]): T => xs[below(xs.length)];
  const num = (d: number, names: readonly string[]): string => (d === 0 || below(4) === 0 ? pick([...names, String(below(9))]) : pick([
    () => `((${num(d - 1, names)} ${pick(["+", "-", "*"])} ${num(d - 1, names)}) % 1009)`,
    () => `pos(${num(d - 1, names)})`,
    () => `(if ${num(d - 1, names)} > ${num(d - 1, names)} then ${num(d - 1, names)} else ${num(d - 1, names)})`,
    () => (below(6) === 0 ? `bits.int(${num(d - 1, names)})` : `(${num(d - 1, names)} / ${pick(["2", "3", num(d - 1, names)])})`),
  ])());
  const ends: Record<string, number> = {};
  for (let i = 0; i < RANDOM; i++) {
    const lines = ["g0(n, k) => if n <= 0 then {n: 0, m: k, t: 0} else", `  {n: n, m: ${num(2, ["n", "k"])}, t: g0(n - 1, ${num(1, ["n", "k"])})}`,
      "g1(n, k) =>", `  r = g1(n - 1, ${num(1, ["k"])})`, `  z = ${num(2, ["n", "k"])}`, `  if n <= 0 then {n: 0, m: z, t: 0} else {n: n, m: ${num(2, ["r.m", "z", "n"])}, t: ${pick(["r", "g0(n - 1, z)"])}}`,
      `over(k, l) => if l.n <= 0 then l else {n: l.n, m: ${num(2, ["l.m", "k", "l.n"])}, t: ${pick(["over(k, l.t)", "over(l.m, l.t)", "l.t"])}}`,
      `sum(l) => if l.n <= 0 then ${num(1, ["l.m"])} else (${num(1, ["l.m", "l.n"])} + sum(l.t)) % 1009`,
      `loop(l, a, b) => if l.n <= 0 then a else loop(l.t, (a + ${num(1, ["l.m", "a"])}) % 1009, ${pick(["l", "b"])})`];
    const lists: string[] = [];
    for (let j = 0; j < 6; j++) {
      const l = lists.length === 0 || below(3) === 0 ? `${pick(["g0", "g1"])}(${3 + below(12)}, ${below(9)})` : pick(lists);
      if (below(2) === 0 || lists.length === 0) {
        lines.push(`l${j} = ${below(2) === 0 ? l : `over(${below(9)}, ${l})`}`);
        lists.push(`l${j}`);
      }
      lines.push(`say(${pick([`sum(${l})`, `loop(${l}, 1, 0)`, `${pick(lists)}.t.m`, `sum(over(${below(9)}, ${l}))`])})`);
    }
    const text = program(DEFS + lines.join("\n"));
    try {
      const first = await ran(text, "machine");
      // Where a program is refuted, compiled code may count other claims than the machine (CLAUDE.md, "Open"): only what it did is compared.
      if (first.did.how.kind === "refuted") {
        for (const variant of ["compiled", "late", "deep"] as const) assert.deepEqual((await ran(text, variant)).did, first.did, variant);
        ends.refuted = (ends.refuted ?? 0) + 1;
        continue;
      }
      const r = await same(text, 3);
      ends[r.end.kind] = (ends[r.end.kind] ?? 0) + 1;
    } catch (e) {
      throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
    }
  }
  console.log(JSON.stringify(ends));
  assert.ok((ends.completed ?? 0) >= RANDOM / 4);
});
