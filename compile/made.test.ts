// A function made in compiled code is given back as it was written, with what it reads, and the machine makes it again
// (`functionGiven` in index.ts; EFFECTS.md, "Values still put off"). Whole programs do as on the machine.

import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, program, ran, same } from "./support.js";

const DEFS = "say(n) => output.write(int.text(n))\nup(x) => if x > 5 then x else up(x + 2)\npos(x) =>\n  claim(x > 0)\n  x\nspin(n) => spin(n + 1)\n";
const NOT_TAKEN = "it refuses, or was given what compiled code does not take";
const given = async (text: string) => {
  const r = await same(program(DEFS + text), 3);
  assert.ok(r.answered >= 1, `${text}: ${JSON.stringify([r.not, r.left])}`);
  return r;
};

for (const [what, text, lines] of [
  ["as the answer", "adder(k, i) => if i == 0 then (x) => x + k else adder(k + 1, i - 1)\nf = adder(1, 9)\nsay(f(1))\nsay(f(2))", "11,12"],
  ["in entries", "box(n) => {a: n, f: (x) => up(x + n), g: [(x, y) => x * y - n]}\nb = box(up(3))\nsay(b.f(1))\ng = b.g[0]\nsay(g(3, 4) + b.a)", "8,12"],
  ["one that reads nothing", "box(n) => if up(n) > 2 then {a: n, f: (x) => x * 3} else {a: 0, f: up}\nsay(box(1).f(4))\nsay(box(9).f(5))", "12,15"],
  ["one that calls itself", "f(n) =>\n  go(i) => if i <= 0 then n else go(i - 1) + 1\n  {go: go, two: [go, go], n: up(n)}\nx = f(4)\nsay(x.go(6))\nh = x.two[1]\nsay(h(3) + x.n)", "10,13"],
  ["those of a block, that read its names and each other", "f(n) =>\n  a = pos(n * 2)\n  b = up(a)\n  g(x) => pos(x + b)\n  h(x) => g(x) + a\n  if b > 3 then {g: g, h: h, a: a} else {g: h, h: g, a: 0}\nx = f(4)\nsay(x.g(6))\nsay(x.h(3) + x.a)\ny = f(1)\nsay(y.g(6))", "14,27,12"],
  ["one made in one made there", "add(a) => (b) => (c) => a * 100 + b * 10 + c\nf = add(1)\ng = f(2)\nsay(g(3))\nsay(g(4))\nm(i) => if i == 0 then add(up(1)) else m(i - 1)\nh = m(5)\nk = h(1)\nsay(k(1))", "123,124,711"],
  ["as the state of a loop, each around the last", "step(i, f) => if i % 10 == 0 then f else step(i - 1, (x) => f(x) + i)\ngo(i, f) =>\n  g = step(i, f)\n  say(g(1))\n  if i < 10 then 0 else go(i - 7, g)\ngo(55, (x) => x)", "266,622,663,793,961,961,997,1018"],
  ["one that makes the structure it stands in", "point(x, y) => {x: x, y: y, moved: (d) => point(x + d, y), norm: () => up(x * x + y * y)}\np = point(1, 2)\nq = p.moved(4)\nr = q.moved(1)\nsay(r.x)\nn = r.norm\nsay(n())", "6,40"],
  ["as the state of a loop that writes", "go(i, f) =>\n  if i % 20 == 0 then say(f(i)) else 0\n  if i == 0 then f else go(i - 1, (x) => x + i)\nh = go(65, up)\nsay(h(2))", "121,81,41,1,3"],
  ["some made there and some handed over", "pick(c, f, g) => if c > 0 then {f: f, g: g, h: (x) => f(g(x))} else pick(c + 1, g, f)\nr = pick(0 - 3, up, (x) => x * 2)\nh = r.h\nsay(h(4))\ng = r.g\nsay(g(1))", "8,2"],
  ["many in a list", "fs(i, l) => if i == 0 then l else fs(i - 1, put(l, [], (x) => x * i))\nl = fs(8, [])\nsum(l, i, a) => if i == count(l) then a else sum(l, i + 1, a + call(l[i], i))\ncall(f, x) => f(x)\nsay(sum(l, 0, 0))", "84"],
] as const) test(`functions made in compiled code are given back: ${what}`, async () => {
  const r = await given(text);
  assert.deepEqual([r.lines.join(), r.end.kind, r.left[NOT_TAKEN]], [lines, "completed", undefined], JSON.stringify(r.left));
});

test("a claim in a function given back rests on what the function reads", async () => {
  for (const text of [
    // What it reads was worked out by a division, by itself or in a name of the block, for another reader or for none.
    "f(n) =>\n  a = up(9 / n)\n  if a > 3 then {g: (x) => pos(x + a), a: a} else {g: (x) => pos(x), a: a}\nr = f(1)\ng = r.g\nsay(g(1))",
    "f(n) =>\n  a = up(9 / n)\n  {g: (x) => pos(x + a), h: (x) => pos(x - a), a: a}\nr = f(1)\ng = r.g\nh = r.h\nsay(g(1) + h(30))\nsay(r.a)",
    // A claim in the name is counted once, whoever reads it.
    "f(n) =>\n  a = pos(n * 3)\n  {g: (x) => x + a, h: (x) => x * a, a: pos(a + 1)}\nr = f(2)\ng = r.g\nh = r.h\nsay(g(1) + g(2) + h(2))\nsay(r.a)",
    "x =\n  assume(1 == 1)\n  7\nf(n) => {g: (y) => pos(y + n), a: 1}\nk = f(x)\ng = k.g\nsay(g(1))\nk2 = f(3)\ng2 = k2.g\nsay(g2(1))",
  ]) await given(text);
});

test("what a function given back would refute, or never end, is met only where it is called and needs it", async () => {
  const text = "f(n) =>\n  z = 1 / (n - n)\n  w = spin(n)\n  {a: up(n), b: (x) => x + z, c: (x) => pos(0 - x), d: (x) => if x > 0 then x else w}\nr = f(1)\nsay(r.a)\nd = r.d\nsay(d(4))\n";
  assert.deepEqual((await given(text)).lines, ["7", "4"]);
  for (const call of ["b", "c"]) assert.equal((await given(`${text}g = r.${call}\nsay(g(2))`)).end.kind, "refuted", call);
  for (const variant of ["machine", "compiled", "late"] as const) assert.deepEqual((await ran(program(`${DEFS}${text}say(d(0))`), variant, 20_000)).did.how.kind, "limit", variant);
});

test("a function given back reads whole integers, floats, texts and structures as they are", async () => {
  await given("f(n, x, t) =>\n  big = n * 9007199254740993\n  y = float.add(x, 1.5)\n  s = {l: [n, big], t: t ++ \"!\"}\n  if float.gt(y, 0.0) then {a: (k) => big + k, b: (k) => float.mul(y, k), c: (k) => s.t ++ k, d: (k) => s.l[1] + s.l[0] + k} else {a: up}\nr = f(3, 2.5, \"t\")\na = r.a\nb = r.b\nc = r.c\nd = r.d\nsay(a(1))\noutput.write(float.text(b(2.5)))\noutput.write(c(\"?\"))\nsay(d(2))");
});

test("one that carries a field is still the machine's", async () => {
  const r = await same(program(`${DEFS}nothing(on) => []\nmark = register(\`mark, nothing)\nsay(mark(1, 1) + 0)\nf(i, n) => if i == 0 then {g: mark((x) => x + n, n)} else f(i - 1, n + 1)\nr = f(9, 1)\ng = r.g\nsay(g(2))\nsay(carried(g, \`mark, 0))`), 3);
  assert.deepEqual(r.lines, ["1", "12", "10"]);
});

test("what is written once and stands in several turns of a loop is read in the turn it stands in", async () => {
  for (const [what, text, lines] of [
    ["a structure", "go(n, s) => if n <= 0 then s.f(1) else go(n - 1, {f: (y) => s.f(y) + n, a: n})\nsay(go(5, {f: (x) => x + 1, a: 0}))", "17"],
    ["a name", "m(n, x, f, s) =>\n  if n <= 0 then s else\n    v = n\n    m(n - 1, pos(n), (u) => pos(v), {f: 1, l: [(z) => call(f, v), up]})\ncall(g, x) => g(x)\nr = m(5, 7, up, 1)\nsay(call(r.l[0], 8))", "2"],
    ["a name for what was handed over", "m(n, x, f, s) =>\n  if n <= 0 then s else\n    h(y) => call(f, y)\n    v = x\n    m(n - 1, 1, (y) => 1, {f: f, l: [(z) => call(h, z) + v, 1]})\ncall(g, x) => g(x)\na(n, x, f) => m(1, up(x), f, 1)\nr = a(2, 10, up)\nsay(call(r.f, 3))\nq = m(1, 3, r.l[0], r)\nsay(call(q.l[0], 3))", "7,20"],
  ]) assert.deepEqual([(await given(text)).lines.join(), what], [lines, what]);
});

// ---- Programs made at random --------------------------------------------------

/** Functions that make functions, keep them in structures, hand them on and call them. All that is called takes one number. */
function making(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  interface Vars { readonly ints: readonly string[]; readonly fns: readonly string[] }
  const int = (v: Vars, deep: number): string => {
    if (deep <= 0 || below(4) === 0) return below(4) === 0 ? pick(["1", "2", "9"]) : pick(v.ints);
    const e = (): string => int(v, deep - 1);
    const how = below(16);
    if (how === 0) return `(${e()} / ${e()})`;
    if (how < 4) return `up(${e()})`;
    if (how < 6) return `pos(${e()})`;
    if (how < 10 && v.fns.length > 0) return `call(${pick(v.fns)}, ${e()})`;
    if (how < 12) return `(if ${e()} > ${e()} then ${e()} else ${e()})`;
    return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 101)`;
  };
  const fn = (v: Vars, deep: number, y: string): string => {
    const how = below(6);
    if (how < 2 && v.fns.length > 0) return pick(v.fns);
    if (how === 2) return `twice(${deep > 0 ? fn(v, deep - 1, `${y}y`) : "up"})`;
    return `((${y}) => ${int({ ...v, ints: [...v.ints, y] }, 2)})`;
  };
  const names = ["m0", "m1", "m2"];
  const body = (): string => {
    let v: Vars = { ints: ["n", "x"], fns: ["f", "s.f", "up"] };
    const lines = [`  if n <= 0 then ${pick(["s", "{f: f, a: x, l: [f]}", "{f: (y) => f(y) + x, a: x, l: [s.f]}"])} else`];
    for (let i = below(5); i > 0; i--) {
      if (below(2) === 0) {
        lines.push(`    v${i} = ${int(v, 2)}`);
        v = { ...v, ints: [...v.ints, `v${i}`] };
      } else {
        // One that may call itself, by a number that goes down.
        lines.push(`    h${i}(y) => ${below(3) === 0 ? `if y <= 0 then ${int(v, 1)} else h${i}(y - 7) + 1` : int({ ...v, ints: [...v.ints, "y"] }, 2)}`);
        v = { ...v, fns: [...v.fns, `h${i}`] };
      }
    }
    const made = `{f: ${fn(v, 1, "y")}, a: ${int(v, 2)}, l: [${fn(v, 1, "z")}, ${fn(v, 0, "w")}]}`;
    lines.push(`    ${below(2) === 0 ? `${pick(names)}(n - 1, ${int(v, 1)}, ${fn(v, 1, "u")}, ${made})` : made}`);
    return lines.join("\n");
  };
  const uses = names.flatMap((m, i) => [
    `r${i} = ${m}(${1 + below(5)}, ${below(12)}, ${i === 0 ? "up" : pick([`r${below(i)}.f`, `r${below(i)}.l[0]`, "up"])}, ${i === 0 ? "first" : `r${below(i)}`})`,
    ...Array.from({ length: 1 + below(3) }, () => `say(${pick([`call(r${i}.f, ${below(9)})`, `call(r${i}.l[0], ${below(9)})`, `r${i}.a`, `call(twice(r${i}.f), 3)`])})`),
  ]);
  return `${DEFS.replace("x > 0)", "x > 0 - 1000)")}call(g, x) => g(x)\ntwice(g) => (x) => g(g(x))\nfirst = {f: (x) => x + 1, a: 3, l: [up]}\n${names.map((m) => `${m}(n, x, f, s) =>\n${body()}`).join("\n")}\n${uses.join("\n")}`;
}
const RANDOM = Number(process.env.MAKING ?? 40);
const SEED = Number(process.env.SEED ?? 20261230);
for (const part of [0, 1]) test(`programs that make functions and hand them on, made at random, do what they do on both kernels (${part + 1})`, async () => {
  const below = chance(SEED + 1000 * part);
  const [ends, left]: Record<string, number>[] = [{}, {}];
  let [answered, lines] = [0, 0];
  for (let i = 0; i < RANDOM; i++) {
    const text = program(making(below));
    try {
      const first = await ran(text, "machine", 20_000);
      const { kind } = first.did.how;
      ends[kind] = (ends[kind] ?? 0) + 1;
      // One that is refuted may spend all of it too: what is after a refutation is looked over, in any number of steps (proposals/README.md, 1).
      if (kind === "limit" || first.steps >= 20_000) continue;
      // Where a program is refuted, compiled code may count other claims than the machine (CLAUDE.md, "Open").
      if (kind === "refuted") {
        for (const variant of ["compiled", "late", "reference"] as const) assert.deepEqual((await ran(text, variant)).did, first.did, variant);
        continue;
      }
      const r = await same(text, 6);
      assert.deepEqual((await ran(text, "reference")).did.lines, r.lines);
      [answered, lines] = [answered + r.answered, lines + r.lines.length];
      for (const [why, n] of Object.entries(r.left)) left[why] = (left[why] ?? 0) + n;
    } catch (e) {
      throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
    }
  }
  console.log(`${lines} lines, ${answered} calls answered, ends ${JSON.stringify(ends)}, left ${JSON.stringify(left)}`);
  assert.ok(answered >= RANDOM && lines >= RANDOM / 2);
});
