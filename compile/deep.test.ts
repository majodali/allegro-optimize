// Recursion deeper than the host's stack goes: it runs again as code made of generators, which keep what waits in
// a list. All other tests run that code too, for calls of any depth (`deep` in support.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { program, ran, same } from "./support.js";

const DEFS = "say(n) => output.write(int.text(n))\nfr(f, n, z) => if n == 0 then z else f(n, fr(f, n - 1, z))\ndown(x) => if x <= 0 then 0 else down(x - 1) + 1\nmk(n, l) => if n == 0 then l else mk(n - 1, {n: n, t: l})\nEnd = {n: 0, t: 0}\nadd(l, a) => if l.n == 0 then a else add(l.t, a + l.n)\n";
const N = 14_000;
const NEEDS = "an argument it needs may perform an effect or wait";

test("recursion deeper than the host's stack is answered", async () => {
  for (const [what, text, lines] of [
    ["a sum", `say(down(${N}))`, `${N}`],
    ["two that call each other", `ev(n) => if n == 0 then 1 else 1 + od(n - 1)\nod(n) => if n == 0 then 0 else 2 + ev(n - 1)\nsay(ev(${N}))`],
    ["twice at each turn", `d(n) => if n == 0 then 0 else (down(n % 5) + d(n - 1)) % 1009\nsay(d(${N}))`],
    ["what is handed over calls on", `say(fr((a, b) => (a + b) % 1009, ${N}, 0))`],
    ["made in compiled code", `go(k) => fr((a, b) => (a + b * k) % 1009, ${N}, 0)\nsay(go(3))`],
    ["one made by another", `add3(k) => (a, b) => (a + b + k) % 1009\nsay(fr(add3(3), ${N}, 0))`],
    ["a primitive handed over", `say(fr(int.add, ${N}, 0))`],
    ["what is put off, in names", `f(n) =>\n  x = f(n - 1)\n  y = x + n\n  if n == 0 then 0 else (if n % 3 == 0 then x else y) % 1009\nsay(f(${N}))`],
    ["a float", `f(n) =>\n  x = float.add(f(n - 1), 0.5)\n  if n == 0 then 0.0 else (if n % 2 == 0 then x else float.mul(x, 1.0))\noutput.write(float.text(f(${N})))`, `${N / 2}`],
    ["a structure at each turn", `f(n) =>\n  r = f(n - 1)\n  if n == 0 then {a: 0, b: 1} else {a: (r.b + 1) % 1009, b: (r.a + r.b) % 1009}\ngo(n) => f(n).a + 0\nsay(go(${N}))`],
    ["an entry read twice at each turn", `f(n) =>\n  r = f(n - 1)\n  if n == 0 then {a: 1} else {a: (down(20) + r.a + r.a) % 1009}\ngo(n) => f(n).a + 0\nsay(go(3000))`],
    ["a structure built and gone through", `go(n) => down(n % 7) + add(f(mk(n, End)), 0)\nf(l) => if l.n == 0 then l else {n: l.n * 2, t: f(l.t)}\nsay(go(${N}))`],
    ["entries by place, and spread", `f(l) => if l[0] == 0 then 0 else (l[1] + f([l[0] - 1, l[1]])) % 1009\ng(a, b) => if a == 0 then b else 1 + apply(g, [a - 1, b])\nsay(f([${N}, 7]))\nsay(g(${N}, 5))`],
    ["a text", `f(n) => if n == 0 then "" else f(n - 1) ++ "ab"\nsay(bits.length(f(${N})))`, `${16 * N}`],
    ["whole integers", `f(n) => if n == 0 then 9007199254740991 else (f(n - 1) * 3 + n) % 9223372036854775807\nsay(f(${N}))`],
    ["claims", `f(n) =>\n  claim(n >= 0)\n  if n == 0 then 0 else 1 + f(n - 1)\nsay(f(${N}))`],
    ["what another may write", `f(n) => if n == 0 then 0 else 1 + f(n - 1)\ngo(n) =>\n  x = f(n)\n  if x > 0 then output.write(int.text(x)) else output.write("none")\ngo(${N})`],
  ] as [string, string, string?][]) {
    const r = await same(program(DEFS + text), 3);
    assert.equal(r.end.kind, "completed", what);
    if (lines !== undefined) assert.deepEqual(r.lines, [lines], what);
    assert.deepEqual(Object.keys(r.left).filter((x) => x !== NEEDS), [], what);
    // What fitted the host's stack is done twice.
    assert.ok(r.share < 0.6, `${what}: ${r.share}`);
  }
});

test("what is refuted at the bottom is told as the machine tells it", async () => {
  for (const text of [`f(n) => if n == 0 then 1 / 0 else 1 + f(n - 1)\nsay(f(${N}))`, `f(n) =>\n  claim(n > 0)\n  1 + f(n - 1)\nsay(f(${N}))`, `f(n) => if n == 0 then "ab" else 1 + f(n - 1)\nsay(f(${N}))`,
    "go(k) => fr((a, b) => if a == 5 then b + k else b + 1, 9, 0) + fr((x) => x + k, 9, 0)\nsay(go(1))"])
    assert.equal((await same(program(DEFS + text), 3)).end.kind, "refuted", text);
});

test("an answer that goes deeper than the host's stack is given back", async () => {
  const text = (then: string) => program(`${DEFS}l = mk(${N}, End)\n${then}`);
  assert.deepEqual((await same(text("say(l.t.t.n)\nsay(add(l, 0))"), 3)).lines, ["3", String((N * (N + 1)) / 2)]);
  // Two that share what stands in them, in fields and lists.
  const shared = `pair(n, a) => if n == 0 then a else pair(n - 1, {n: n, t: a, u: [a]})\nlen(p, i) => if p.n == 0 then i else len(p.u[0], i + 1)\np = pair(${N}, End)\nsay(len(p, 0))\nsay(p.u[0].t.n)`;
  assert.deepEqual((await same(program(DEFS + shared), 3)).lines, [String(N), "3"]);
});

test("a budget ends deep recursion", async () => {
  const text = program(`${DEFS}e(n) => 1 + e(n + 1)\nsay(e(0))`);
  const [alone, calling] = [await ran(text, "machine", 100_000), await ran(text, "compiled", 100_000)];
  assert.deepEqual(calling.did.how.kind, alone.did.how.kind);
  assert.deepEqual(calling.did.lines, []);
});
