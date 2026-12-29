// What compiled code has put off is given back put off, for the machine to work out if it needs it (`putOff` in
// index.ts; EFFECTS.md, step 4). Whole programs do as on the machine: also where such a value would refuse, or never end.

import assert from "node:assert/strict";
import { test } from "node:test";
import { program, ran, same } from "./support.js";

const SAY = "say(n) => output.write(int.text(n))\n";
const PUT_OFF = "its answer has an entry put off";
async function given(text: string, least = 1) {
  const r = await same(program(SAY + text), 2);
  assert.ok(r.answered >= least && r.left[PUT_OFF] === undefined, `${text}: ${r.answered} answered. ${JSON.stringify([r.not, r.left])}`);
  return r;
}

test("an entry that nothing has read is given back put off, with what it reads", async () => {
  for (const [text, lines] of [
    ["spin(n) => spin(n + 1)\nbox(n) => {a: n, b: spin(n), c: 1 / 0}\nsay(box(1).a)", ["1"]],
    ["f(x) => if x > 5 then x else f(x + 1)\nbox(n, m) => {a: n, b: f(n * m)}\nb = box(2, 7)\nsay(b.a)\nsay(b.b)\nsay(b.b)", ["2", "14", "14"]],
    // Names of the block, one of them in another; a function of the block; a name of the block around.
    ["f(x) => if x > 5 then x else f(x + 1)\nbox(n) =>\n  a = f(n)\n  b = f(a + 1)\n  g(x) => f(x + b)\n  {p: g(1), q: b, r: a, s: [f(a), g(a)]}\nx = box(3)\nsay(x.p)\nsay(x.s[1])\nsay(x.q + x.r)", undefined],
    ["f(x) => if x > 5 then x else f(x + 1)\nbox(n) =>\n  a = f(n)\n  go(i) =>\n    c = f(i + a)\n    if i > 3 then {p: f(c), q: c, r: f(a)} else go(i + 1)\n  go(n)\nx = box(1)\nsay(x.p + x.q + x.r)", undefined],
    // A name that a function of its own block reads, which the name reads too.
    ["box(n) =>\n  s = {head: n, tail: g(n)}\n  g(x) => if x > 100 then s else g(x + n)\n  s\nx = box(7)\nsay(x.tail.tail.tail.head)", ["7"]],
    // In a loop, each turn with names of its own.
    ["f(x) => if x > 5 then x else f(x + 1)\ngo(i, l) =>\n  a = f(i * 2)\n  if i == 0 then l else go(i - 1, put(l, [], {x: f(a + i), y: a}))\nl = go(6, [])\nsay(l[0].x)\nsay(l[5].x + l[5].y)\nsay(l[3].y)", undefined],
    ["f(x) => if x > 5 then x else f(x + 1)\ngo(i, a, b) => if i == 0 then {a: a, b: b} else go(i - 1, f(b), f(a + i))\nr = go(9, 1, 2)\nsay(r.a)\nsay(r.b)", undefined],
    // Read by a call after it, whole and in part.
    ["f(x) => if x > 5 then x else f(x + 1)\nmk(n) => {a: f(n), b: {c: f(n + 1), d: f(n + 9)}}\nsum(t) => t.a + t.b.c\nx = mk(3)\nsay(sum(x))\nsay(sum(x) + x.b.d)", undefined],
    // One put off by a function handed over, or made at a run.
    ["f(x) => if x > 5 then x else f(x + 1)\nmap2(g, a, b) => [g(a), g(b)]\nx = map2(f, 1, 8)\nsay(x[1])\ny = map2((v) => {k: f(v)}, 1, 2)\nsay(y[1].k)", undefined],
    ["f(x) => if x > 5 then x else f(x + 1)\nmk(k) => (v) => {k: f(v + k), j: k}\nh = mk(4)\nsay(h(1).k)\nsay(h(9).k)\nsay(h(9).j)", undefined],
    // Floats, texts and whole integers beyond 2^53.
    ["f(x) => if x > 5 then x else f(x + 1)\nh(x) => if float.gt(x, 9.0) then x else h(float.add(x, 1.5))\nbox(n, x, t) => {a: f(n * 9007199254740993), b: h(x), c: if n > 0 then t ++ int.text(f(n)) else t}\nr = box(1, 0.25, \"t\")\nsay(r.a)\noutput.write(float.text(r.b))\noutput.write(r.c)", undefined],
  ] as const) {
    const r = await given(text);
    if (lines !== undefined) assert.deepEqual(r.lines, lines, text);
  }
});

test("a claim in what is put off is decided once, where it is needed, and rests on what its values do", async () => {
  const pos = "pos(n) =>\n  claim(n > 0)\n  n\n";
  for (const text of [
    "box(n) => {a: n, b: pos(n)}\nx = box(3)\nsay(x.a)\nsay(x.b)\nsay(x.b)",
    "box(n) => {a: n, b: pos(n)}\nsay(box(0 - 3).a)",
    // Two that read one name: its claim is decided once.
    "box(n) =>\n  a = pos(n)\n  {p: pos(a + 1), q: pos(a + 2), r: a}\nx = box(3)\nsay(x.p)\nsay(x.q)\nsay(x.r)",
    "box(n) =>\n  a = pos(n)\n  g(x) => pos(x + a)\n  {p: g(1), q: [g(2), a], r: if n > 1 then a else 0}\nx = box(3)\nsay(x.p)\nsay(x.q[0] + x.q[1])\nsay(x.r)",
    // One worked out in compiled code, and one not.
    "box(n) =>\n  a = pos(n * 3)\n  b = pos(n - 1)\n  if a > 4 then {p: pos(a), q: pos(b)} else {p: b, q: pos(a)}\nx = box(3)\ny = box(1)\nsay(x.p + x.q)\nsay(y.q)",
    "f(i, a) =>\n  if i % 5 == 0 then say(a) else 0\n  if i == 0 then {a: pos(a), b: pos(0)} else f(i - 1, a + 1)\nx = f(20, 7)\nsay(x.a)",
  ]) await given(pos + text);
  // One reader has worked the name out, and the other is put off: the claim still rests on what the name does.
  await given(`up(x) => if x > 5 then x else up(x + 2)\n${pos}f(n) =>\n  v = up(9 / n)\n  l = {p: up(v), q: pos(v)}\n  if l.p > 3 then l else {p: 0, q: 0}\nx = f(1)\nsay(x.q)`);
  const assumed = await same(program(`${SAY}${pos}x =\n  assume(1 == 1)\n  7\nbox(n) => {a: pos(n), b: 1}\ny = box(x)\nz = box(4)\nsay(y.b)\nsay(y.a)\nsay(z.a)`));
  assert.ok(assumed.claims.some((c) => c.assumed > 0) && assumed.claims.some((c) => c.decided > 0));
});

test("a name that is put off and read in more than one place is one value, of its own kind", async () => {
  const up = "up(x) => if x > 5 then x else up(x + 2)\npos(x) =>\n  claim(x > 0)\n  x\nspin(n) => spin(n + 1)\n";
  const fl = "h(x) => if float.gt(x, 9.0) then x else h(float.add(x, 1.5))\nfspin(x) => if float.lt(x, 0.0) then x else fspin(float.add(x, 1.0))\nshow(x) => output.write(float.text(x))\n";
  // It reads a function that reads it.
  const round = await given(`${up}f(n) =>\n  t = g(n)\n  g(x) => if x > 100 then {v: x, t: t} else g(x + n)\n  {a: n, b: t}\nx = f(7)\nsay(x.a)\nsay(x.b.t.t.v)`);
  assert.deepEqual([round.lines, round.left["the host's stack ran out"]], [["7", "105"], undefined]);
  // A float, 10.0, whose bits must not become those of 10: worked out for one reader and not read yet by the other; and one that never ends.
  await given(`${up}${fl}f(x) =>\n  v = h(float.add(x, 1.5))\n  l = {p: h(v), q: h(float.sub(v, 7.0))}\n  if float.gt(l.p, 3.0) then l else {p: x, q: x}\nx = f(1.0)\nshow(x.q)\nshow(x.p)`);
  assert.deepEqual((await given(`${up}${fl}f(n) =>\n  v = fspin(int.float(n))\n  w = float.add(v, 1.0)\n  {a: n, b: w, c: v}\nsay(f(3).a)`)).lines, ["3"]);
  // Read by what is left after a line, and by a value put off that goes into it: its claim is decided once.
  await given(`${up}f(n) =>\n  a = pos(n * 3)\n  l = [up(a), a]\n  say(count(l))\n  a + l[0] + l[1]\ng(i, n) => if i == 0 then f(n) else g(i - 1, n + 1)\nsay(g(9, 1))`);
  // A value of the program that nothing has read yet.
  assert.deepEqual((await given(`${up}C = up(3)\nD = spin(1)\nf(i, n) => if i == 0 then {a: n, b: C, c: D} else f(i - 1, n + 1)\nx = f(9, 1)\nsay(x.a)\nsay(x.b)`)).lines, ["10", "7"]);
});

test("what a field holds goes back put off as an entry does", async () => {
  const fields = "nothing(on) => []\nmark = register(`mark, nothing)\nheld(x) => carried(x, `mark, 0)\nup(x) => if x > 5 then x else up(x + 2)\nspin(n) => spin(n + 1)\npos(x) =>\n  claim(x > 0)\n  x\nsay(mark(1, 1) + 0)\n";
  const one = await given(`${fields}f(i, n) => if i == 0 then mark(n, up(n)) else f(i - 1, n + 1)\nx = f(9, 1)\nsay(x)\nsay(held(x))\nsay(held(x))`);
  assert.deepEqual(one.lines, ["1", "10", "10", "10"]);
  const inside = await given(`${fields}f(i, n) => if i == 0 then {a: mark(up(n), pos(n + 1)), b: mark([n], spin(n))} else f(i - 1, n + 1)\nx = f(9, 1)\nsay(x.b[0])\nsay(x.a)\nsay(held(x.a))`);
  assert.deepEqual(inside.lines, ["1", "10", "10", "11"]);
});

test("a refutation and an endless sum in what is put off are met only where it is read", async () => {
  const text = "spin(n) => spin(n + 1)\nbox(n) =>\n  a = n * 2\n  {a: a, b: 1 / (n - n), c: spin(a)}\nx = box(4)\nsay(x.a)\n";
  assert.deepEqual((await given(`${text}say(x.b)`)).end.kind, "refuted");
  for (const variant of ["machine", "compiled", "late"] as const) {
    const r = await ran(program(`${SAY}${text}say(x.c)`), variant, 20_000);
    assert.deepEqual([r.did.lines, r.did.how.kind], [["8"], "limit"], variant);
  }
});

test("an entry that is worked out is at hand where it is handed over as read, and what is made of it does not pile up", async () => {
  // The state of each round is read from what the last one gave. The machine makes each call of `pure`, which does not need `acc`.
  const loop = (made: string, i: string, acc: string, first = "go(1999, 0)") =>
    `pure(i, acc) => if i % 200 == 0 then ${made} else pure(i - 1, acc + i)\ngo(i, acc) =>\n  r = pure(i, acc)\n  say(${acc})\n  if ${i} == 0 then 0 else go(${i} - 1, ${acc})\n${first}`;
  for (const text of [
    loop("{i: i, acc: acc + i * 2}", "r.i", "r.acc"),
    loop("[i, acc + i * 2]", "r[0]", "r[1]"),
    loop("{i: i, acc: acc + i * 2}", "r.i", "r.acc").replace("r.acc)\ngo(1999", "(r.acc * 7 + r.i) % 1003 - 1)\ngo(1999"),
    loop("{i: i, acc: acc + i * 2}", "r.i", "r.acc").replace("r.acc)\ngo(1999", "0 - r.acc / 3)\ngo(1999"),
    // Floats, whose kind nothing tells until they are added.
    "pure(i, acc) => if i % 200 == 0 then {i: i, acc: float.add(acc, 0.5)} else pure(i - 1, float.add(acc, 1.5))\ngo(i, acc) =>\n  r = pure(i, acc)\n  output.write(float.text(r.acc))\n  if r.i == 0 then 0 else go(r.i - 1, float.mul(r.acc, 0.5))\ngo(1999, 0.25)",
    loop("{i: i, s: {l: [acc + i * 2, 1]}}", "r.i", "r.s.l[0]"),
    // Handed on through a parameter.
    "pure(i, acc) => if i % 200 == 0 then {i: i, acc: acc + i * 2} else pure(i - 1, acc + i)\ngo(r) =>\n  say(r.acc)\n  if r.i == 0 then 0 else go(pure(r.i - 1, r.acc))\ngo(pure(1999, 0))",
  ]) {
    const { share } = await given(text);
    // A step for each turn is 0.16 of them, and 0.29 where the machine adds up.
    assert.ok(share < 0.2, `${text}: ${share} of the machine's steps`);
  }
});

test("an entry handed over as read keeps what it rests on, and is nothing where it is not one", async () => {
  const defs = "nothing(on) => []\nof_first(on) => if count(on.args) == 0 then [] else on.args[0]\nmark = register(`mark, nothing)\nunit = register(`unit, of_first)\nheld(x) => carried(x, `mark, 0)\nunit_of(x) => carried(x, `unit, 0)\nup(x) => if x > 5 then x else up(x + 2)\npos(x) =>\n  claim(x > 0)\n  x\nspin(n) => spin(n + 1)\nsay(mark(1, 1) + unit(1, 1))\nf(i, x) => if i == 0 then {a: pos(x + 1), b: x} else f(i - 1, x)\n// What is made of x is worked out at once where x is at hand.\nmore(i, x) => if i == 0 then {b: x + 1, c: x} else more(i - 1, x)\n";
  for (const [text, least] of [
    // What the entry rests on is what the claim does: a division, and an assumption.
    ["r = {a: up(9 / 2), b: up(40 / 9)}\nsay(r.a)\ny = f(3, r.a)\nsay(y.a)\nsay(y.b)\nclaim(more(3, r.a).b > 1)\nsay(more(3, r.b).b)", 1],
    ["r = {a: up(assumed(9)), b: 1}\nassumed(x) =>\n  assume(x == 9)\n  x\nsay(r.a)\ny = f(3, r.a)\nsay(y.b)\nsay(y.a)\nclaim(more(3, r.a).b > 1)", 0],
    // What a structure carries, and what its entry does.
    ["r = unit({a: mark(up(1), 4), b: 2}, 3)\nsay(r.a)\ny = f(3, r.a)\nsay(held(y.b))\nsay(unit_of(y.b))\nsay(y.a)\nz = more(3, r.a)\nsay(z.b)\nsay(held(z.c) + unit_of(z.b))", 0],
    ["r = mark({a: mark(up(1), 4), b: 2}, 5)\nsay(r.a)\ny = f(3, r.a)\nsay(held(y.b))\nsay(held(r))\nsay(y.a)\nz = more(3, r.a)\nsay(z.b)\nsay(held(z.c) + unit_of(z.b))", 1],
    ["r = {a: mark(up(1), 4), b: 2}\nsay(r.a)\ny = f(3, r.a)\nsay(held(y.b))\nsay(y.a)", 0],
    // An entry that is not there, or never ends, is met only where it is needed.
    ["r = {a: up(1), b: spin(1)}\nsay(r.a)\nfirst(i, x, y) => if i == 0 then x else first(i - 1, x, y)\nsay(first(4, r.a, r.b))\nsay(first(4, r.a, r.c))\nsay(first(4, r.a, r[2]))\nsay(first(4, r.a, r[0 - 1]))", 4],
    ["r = {a: up(1), b: 2}\nsay(r.a)\nsay(f(3, r.c).a)", 0],
    // Another primitive that takes a structure and a place, and a list whose entries a longer one shares.
    ["g(i, x) => if i == 0 then {b: if x == `x then 1 else 0} else g(i - 1, x)\nr = {x: up(1), b: 2}\nsay(r.x)\nsay(g(3, key(r, 0)).b)", 1],
    ["a = put(put([], [], up(1)), [], 3)\nb = put(a, [], up(2))\nsay(count(a) + b[2] + a[0])\nsay(more(3, b[2]).b)\nsay(more(3, a[2]).b)", 1],
    ["r = [up(1), 2]\nsay(r[0])\nsay(f(3, r[2]).b)", 0],
  ] as const) await given(defs + text, least);
});

test("arithmetic on what is worked out is at hand where it is handed over, and is what the machine makes of it", async () => {
  const defs = "nothing(on) => []\nof_first(on) => if count(on.args) == 0 then [] else on.args[0]\nmark = register(`mark, nothing)\nunit = register(`unit, of_first)\nunit_of(x) => carried(x, `unit, 0)\nheld(x) => carried(x, `mark, 0)\nup(x) => if x > 5 then x else up(x + 2)\nspin(n) => spin(n + 1)\nsay(mark(1, 1) + unit(1, 1))\nmore(i, x) => if i == 0 then {b: x + 1, c: x} else more(i - 1, x)\nfirst(i, x, y) => if i == 0 then x else first(i - 1, x, y)\nkept(i, x, y) => if i == 0 then {b: x, c: y + 1} else kept(i - 1, x, y)\nr = {a: up(1), b: up(20), z: up(6) - 6}\nsay(r.a + r.b + r.z)\n";
  for (const text of [
    // Each operation, and what wraps.
    "say(more(3, r.a * r.b - 3).b)\nsay(more(3, (r.a + r.b) / 4).b)\nsay(more(3, (0 - r.b) % 6).b)\nsay(more(3, int.neg(r.a)).b)",
    "say(more(3, r.a * 9223372036854775807).b)\nsay(more(3, r.b + 9223372036854775807).b)\nsay(more(3, r.b * 4503599627370497).b)",
    // What a claim rests on: the primitives of the argument too.
    "claim(more(3, r.a * r.b).b > 1)\nclaim(more(3, r.b / 3).b > 1)\nclaim(more(3, int.neg(r.b)).b < 1)",
    // A field that a rule hands on, and one that none does.
    "q = {a: unit(up(1), 3), b: mark(up(1), 4)}\nsay(q.a + q.b)\nx = more(3, q.a + 1)\nsay(unit_of(x.b) * 10 + unit_of(x.c))\nsay(x.b)\ny = more(3, q.b + 1)\nsay(held(y.c))\nsay(y.b)",
    // What refuses, or is no arithmetic, or never ends is met only where it is needed.
    "say(first(4, r.a, r.b / r.z))\nsay(first(4, r.a, r.b % r.z))\nsay(first(4, r.a, r + 1))\nsay(first(4, r.a, \"text\" + 1))\nsay(first(4, r.a, spin(1) + 1))\nk = kept(4, r.a, r.b / r.z)\nsay(k.b)",
  ]) await given(defs + text);
  for (const wrong of ["int.add(r.a)", "int.add(r.a, 1, 2)", "r.b / r.z", "r + 1", "\"text\" + 1"]) assert.equal((await same(program(`${SAY}${defs}say(kept(4, r.a, ${wrong}).c)`), 2)).end.kind, "refuted", wrong);
  // The same where nothing needs it: the call is answered.
  for (const wrong of ["int.add(r.a)", "r.b / r.z", "r + 1", "spin(1) + 1"]) assert.equal((await given(`${defs}say(kept(4, r.a, ${wrong}).b)`)).end.kind, "completed", wrong);
  // What is not a number, too.
  await given("add(i, x) => if i == 0 then {b: x, c: i} else add(i - 1, float.add(x, 1.5))\nr = add(3, float.div(0.0, 0.0))\nsay(r.c)\ny = add(3, float.sub(r.b, 1.0))\noutput.write(float.text(y.b))");
  // A sum that nothing needs is handed on 1,500 times: each call looks a little way into it, and no further.
  const chain = await given("f(x, i) => {b: i, c: x + 1}\ngo(i, x) =>\n  say(f(x, i).b)\n  if i == 0 then say(x) else go(i - 1, x + 1)\ngo(1500, 5)", 0);
  assert.equal(chain.lines.at(-1), "1505");
});

// ---- Programs made at random --------------------------------------------------

function chance(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 8) % n;
  };
}
/** Functions that build structures of what they do not work out, and others that read parts of them. */
function lazily(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  type Vars = { readonly ints: readonly string[]; readonly boxes: readonly string[] };
  const int = (v: Vars, deep: number): string => {
    if (deep <= 0 || below(5) === 0) return below(5) === 0 ? pick(["0", "1", "2", "9"]) : pick(v.ints);
    const e = (): string => int(v, deep - 1);
    const how = below(20);
    if (how === 0) return `(${e()} / ${e()})`;
    if (how < 6) return `up(${e()})`;
    if (how < 9) return `pos(${e()})`;
    if (how < 12 && v.boxes.length > 0) return `${pick(v.boxes)}.${pick(["a", "b"])}`;
    if (how < 14) return `(if ${e()} > ${e()} then ${e()} else ${e()})`;
    if (how === 14) return "spin(1)";
    return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 101)`;
  };
  const box = (v: Vars, deep: number, calls: readonly string[]): string => {
    const how = below(10);
    if (how < 3 && v.boxes.length > 0) return pick([...v.boxes, `${pick(v.boxes)}.t`]);
    if (how < 6 && calls.length > 0) return `${pick(calls)}(n - 1, ${int(v, 1)}, ${deep > 0 ? box(v, deep - 1, calls) : pick([...v.boxes, "nil"])})`;
    if (how === 6) return `(if ${int(v, 1)} > ${int(v, 1)} then ${box(v, deep - 1, calls)} else ${box(v, deep - 1, calls)})`;
    return `{a: ${int(v, 2)}, b: ${int(v, 2)}, t: ${deep > 0 ? box(v, deep - 1, calls) : pick([...v.boxes, "nil"])}}`;
  };
  const names = ["f0", "f1", "f2"];
  const body = (): string => {
    let v: Vars = { ints: ["n", "x"], boxes: ["s"] };
    const lines = [`  if n <= 0 then ${pick(["s", "{a: x, b: up(x), t: s}"])} else`];
    for (let i = below(6); i > 0; i--) {
      const how = below(8);
      if (how < 4) lines.push(`    v${i} = ${int(v, 2)}`);
      else if (how < 6) lines.push(`    c${i} = ${box(v, 1, names)}`);
      else {
        lines.push(`    h${i}(y) => ${int({ ...v, ints: [...v.ints, "y"] }, 2)}`);
        lines.push(`    v${i} = h${i}(${int(v, 1)})`);
      }
      v = how < 4 || how >= 6 ? { ...v, ints: [...v.ints, `v${i}`] } : { ...v, boxes: [...v.boxes, `c${i}`] };
    }
    return [...lines, `    ${box(v, 2, names)}`].join("\n");
  };
  const reads = ["a", "b", "t.a", "t.b", "t.t.a", "t.t.b", "t.t.t.b"];
  // What one gave is handed to the next as read, worked out by then or not.
  const sum = (i: number): string => {
    const e = `r${below(i)}.${pick(reads)}`;
    return below(2) === 0 ? e : `(${e} ${pick(["+", "-", "*", "/", "%"])} ${below(2) === 0 ? below(4) : `r${below(i)}.${pick(reads)}`})`;
  };
  const from = (i: number): string => (i === 0 || below(3) === 0 ? `${below(12)}, nil` : `${sum(i)}, ${pick([`r${below(i)}`, `r${below(i)}.t`, "nil"])}`);
  const uses = names.flatMap((f, i) => [`r${i} = ${f}(${1 + below(4)}, ${from(i)})`, ...Array.from({ length: 1 + below(3) }, () => (below(3) === 0 ? `say(two(r${i}))` : `say(r${i}.${pick(reads)})`))]);
  return `${SAY}spin(n) => spin(n + 1)\nup(x) => if x > 5 then x else up(x + 2)\npos(x) =>\n  claim(x > 0 - 1000)\n  x\nnil = {a: 1, b: 2, t: {a: 3, b: 4, t: {a: 5, b: 6, t: {a: 7, b: 8, t: 0}}}}\ntwo(s) => s.a + s.t.a\n${names.map((f) => `${f}(n, x, s) =>\n${body()}`).join("\n")}\n${uses.join("\n")}`;
}
const RANDOM = Number(process.env.LAZILY ?? 50);
const SEED = Number(process.env.SEED ?? 20261229);
for (const part of [0, 1]) test(`programs that build what they do not work out, made at random, do what they do on both kernels (${part + 1})`, async () => {
  const below = chance(SEED + 1000 * part);
  const ends: Record<string, number> = {};
  const left: Record<string, number> = {};
  let [answered, lines] = [0, 0];
  for (let i = 0; i < RANDOM; i++) {
    const text = program(lazily(below));
    try {
      // One that would not end is stopped, on each after another number of steps: what it wrote until then is compared.
      const first = await ran(text, "machine", 5_000);
      if (first.did.how.kind === "limit") {
        for (const variant of ["compiled", "late"] as const) {
          const r = await ran(text, variant, 20_000);
          assert.deepEqual([r.did.lines, r.did.how.kind], [first.did.lines, "limit"], variant);
        }
        ends.limit = (ends.limit ?? 0) + 1;
        continue;
      }
      // Where a program is refuted, compiled code may count other claims than the machine (CLAUDE.md, "Open"): only what it did is compared.
      if (first.did.how.kind === "refuted") {
        for (const variant of ["compiled", "late", "reference"] as const) assert.deepEqual((await ran(text, variant)).did, first.did, variant);
        ends.refuted = (ends.refuted ?? 0) + 1;
        continue;
      }
      const r = await same(text, 4);
      assert.deepEqual((await ran(text, "reference")).did.lines, r.lines);
      answered += r.answered;
      lines += r.lines.length;
      ends[r.end.kind] = (ends[r.end.kind] ?? 0) + 1;
      for (const [why, n] of Object.entries(r.left)) left[why] = (left[why] ?? 0) + n;
    } catch (e) {
      throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
    }
  }
  console.log(`${lines} lines, ${answered} calls answered, ends ${JSON.stringify(ends)}, left ${JSON.stringify(left)}`);
  assert.ok(answered >= RANDOM && lines >= RANDOM);
});
