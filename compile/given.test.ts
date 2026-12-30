// Effects given a structure, and claims whose outcome is used as a value (EFFECTS.md, "What an effect is given" and "The outcome of a claim").

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Value } from "../next/kernel/interface.js";
import { createCompiling, enteredBy } from "./enter.js";
import { compile } from "./index.js";
import { createKernelOf } from "./kernels.js";
import { createDeep, exported, ran, same, shown } from "./support.js";

const HEAD = "capability output\ncapability report\ncapability timer\nsay(n) => output.write(int.text(n))\nw(n, a) => if n == 0 then a else w(n - 1, (a * 7 + n) % 1009)\ntold(x) =>\n  say(x)\n  x\nwarn(t, l) => report.message({level: `warning, text: t, line: l})\n";
const loop = (body: string): string => `go(i, a) => if i == 0 then a else\n${body}\nsay(go(60, 1))`;
/** `asked`: compiled code is to be asked for calls at most so often, which it is for each turn that goes to the machine. */
async function agree(what: string, text: string, asked = Infinity) {
  const r = await same(HEAD + text, 200);
  const other = await ran(HEAD + text, "reference", 300_000);
  if (other.did.how.kind !== "limit") assert.deepEqual([other.did.lines, other.did.asked, other.did.how.kind], [r.lines, r.asked, r.end.kind], `${what}, on the reference kernel`);
  assert.ok(r.entered.asked <= asked, `${what}: asked for ${r.entered.asked} calls, left ${JSON.stringify(r.left)}`);
  return r;
}

test("compiled code hands an effect a structure itself", async () => {
  for (const [what, text, times] of [
    ["a text", loop("    report.message(int.text(w(20, i)))\n    go(i - 1, a + 1)"), 60],
    ["a status", loop("    report.status(w(20, i) % 300)\n    go(i - 1, a + 1)"), 0],
    ["a structure", loop("    report.message({level: `error, text: int.text(w(20, i)), file: \"a.alg\", line: i, column: a})\n    go(i - 1, a + 1)"), 60],
    ["one a function makes", loop("    warn(int.text(i), w(20, i))\n    say(i)\n    go(i - 1, a + 1)"), 60],
    ["one the loop hands on", "go(i, m) => if i == 0 then 0 else\n    report.message(m)\n    go(i - 1, {level: `note, text: m.text ++ \"a\", line: i})\nsay(go(60, {level: `note, text: \"\"}))", 60],
    ["what is no message", loop("    report.message({level: `fatal, text: {x: [i, {y: a}]}})\n    report.message([])\n    go(i - 1, a + 1)"), 120],
  ] as const) {
    const { asked } = await agree(what, text, 8);
    assert.ok(asked.filter((x) => x.startsWith("message")).length >= times, what);
  }
});

test("what stands in it is worked out in full first, each entry before the next", async () => {
  const f = (m: string, after = "say(9)"): string => `f(n) =>\n  report.message(${m})\n  ${after}\nf(1)\nf(5)`;
  for (const [what, text, lines] of [
    ["entries that perform", f("{level: `note, text: int.text(told(n)), line: told(n + 1)}"), ["1", "2", "9", "5", "6", "9"]],
    ["one inside another before the next", f("{level: `note, text: {x: told(n), y: [told(n + 1)]}, line: told(n + 2)}"), ["1", "2", "3", "9", "5", "6", "7", "9"]],
    ["a structure that stands in it twice", "f(n) =>\n  r = {x: told(n)}\n  report.message([r, told(n + 1), r])\n  say(9)\nf(1)", ["1", "2", "9"]],
    ["an entry that refuses after one that performs", f("{level: `note, text: int.text(told(n)), line: 1 / (n - 1)}"), ["1"]],
    ["one that refuses before one that performs", f("{level: `note, line: 1 / (n - 1), text: int.text(told(n))}"), []],
    ["one that performs and is refuted by a claim", "g(n) =>\n  claim(n > 4)\n  told(n)\n" + f("{level: `note, text: int.text(told(n + 7)), line: g(n)}"), ["8"]],
    ["one that waits between two that perform", f("{level: `note, text: int.text(told(n)), line: timer.wait(3), column: told(n + 1)}"), undefined],
    ["a function in it", f("{level: `note, text: (x) => x + n}"), undefined],
  ] as const) {
    const r = await agree(what, text);
    if (lines !== undefined) assert.deepEqual(r.lines, lines, what);
  }
  const shared = (n: number): string => `d(n, r) => if n == 0 then r else d(n - 1, [r, r])\ng(n) =>\n  report.message(d(n, "a"))\n  say(told(n) + timer.wait(n))\n  say(1)\ng(${n})`;
  await agree("one that is shared", shared(6));
  // Were each place of it worked out by itself, this would not end. On the machine alone it does not.
  for (const variant of ["compiled", "deep"] as const) assert.equal((await ran(`${HEAD}${shared(60)}`.replace("say(told(n) + timer.wait(n))", "say(told(n))"), variant)).did.lines.length, 3);
  await agree("one 3,000 deep", "d(n, r) => if n == 0 then r else d(n - 1, [r])\ng(n) =>\n  report.message(d(n, \"a\"))\n  say(told(n) + timer.wait(n))\ng(3000)");
});

test("a claim whose outcome is a value is decided in compiled code, as often as on the machine", async () => {
  for (const [what, text, claims] of [
    ["a helper that claims", "ok(x) => claim(w(20, x) >= 0)\n" + loop("    ok(i)\n    go(i - 1, a + 1)"), 60],
    ["one of two claims", "ok(x) =>\n  claim(x > 0)\n  claim(w(20, x) >= 0)\n" + loop("    ok(i)\n    go(i - 1, a + 1)"), 120],
    ["under a condition", "ok(x) => if x > 5 then claim(w(20, x) >= 0) else {}\n" + loop("    ok(i)\n    go(i - 1, a + 1)"), 55],
    ["claims joined", loop("    claim(w(20, i) >= 0) && claim(i > 0)\n    go(i - 1, a + 1)"), 120],
    ["read twice, and decided once", loop("    c = claim(w(20, i) >= 0)\n    go(i - 1, if c && c then a + 1 else a)"), 60],
    ["not read", loop("    c = claim(i < 0)\n    go(i - 1, a + 1)"), 0],
    ["a claim of a claim", loop("    claim(claim(w(20, i) >= 0))\n    go(i - 1, a + 1)"), 120],
    ["looked into", loop("    c = claim(i > 0)\n    go(i - 1, if c == true && c != false then a + 1 else 0)"), 60],
    ["handed down two functions", "h(c, x) => if c then x else 0\ng(c, x) => h(c, x + 1)\n" + loop("    go(i - 1, g(claim(i > 0), a))"), 60],
  ] as const) {
    const r = await agree(what, text, 8);
    const decided = r.claims.reduce((n, c) => n + c.decided, 0);
    assert.ok(decided >= claims, `${what}: ${decided} decided`);
  }
  for (const [what, text] of [
    ["one that does not hold", "ok(x) => claim(x > 3)\n" + loop("    say(i)\n    ok(i)\n    go(i - 1, a + 1)")],
    ["one that refuses", "ok(x) => claim(1 / (x - 3) < 9)\n" + loop("    say(i)\n    ok(i)\n    go(i - 1, a + 1)")],
    ["one that writes", "ok(x) => claim(told(x) > 3)\n" + loop("    ok(i)\n    go(i - 1, a + 1)")],
    ["what an effect is given", "ok(x) => claim(x > 0)\n" + loop("    report.status(ok(i))\n    c = ok(i)\n    report.message(c)\n    say(i)\n    go(i - 1, a + 1)")],
    ["the same, handed over by the machine", "ok(x) => claim(x > 0)\nf(c, n) =>\n  report.message(c)\n  report.message({level: c, text: [c]})\n  say(n)\n  timer.wait(n) + w(20, n)\nd = ok(1)\nsay(f(d, 5))\nsay(f(d, 6))"],
    ["one that waits", "ok(x) => claim(timer.wait(x) > -1)\n" + loop("    ok(i)\n    go(i - 1, a + 1)")],
  ] as const) await agree(what, text);
});

test("how a claim came out is not lost where it can be seen", () => {
  const text = `ok(x) => claim(x > 0)
id(c) => c
pick(c, d, x) => if x > 5 then c else d
hold(c) => {c: c, n: 1}
export direct(x) => ok(x)
export named(x) =>
  c = ok(x)
  if c then c else c
export passed(x) => id(pick(ok(x), 7, 6))
export entry(x) => hold(ok(x)).c
export entries(x) => {a: 1, c: ok(x)}
export deep(x) => [[id(ok(x))]]
export off(x) =>
  c = ok(x)
  {a: x, r: if c then c else 0}
export made(x) =>
  c = ok(x)
  (y) => if y > 0 then c else 0
export joined(x) => ok(x) && ok(x + 1)
run(f, x) => f(x)
export by(x) => run((y) => ok(y), x)
export kept(x) =>
  c = ok(x)
  run((y) => c, x)
export given(f, x) => f(ok(x))
`;
  /** How each value found in it came out: entries are gone into, and what is put off is worked out. */
  const outcomes = (k: ReturnType<typeof createKernelOf>, v: Value): unknown => {
    const x = k.current(k.evaluate(v).value);
    const o = k.outcomeOf(x);
    if (o !== undefined) return [o, shown(k, x, false)];
    if (k.kind(x) === "structure") return k.entriesOf(x).map(([, e]) => outcomes(k, e));
    return k.kind(x) as string === "function" ? "function" : shown(k, x, false);
  };
  const all = (k: ReturnType<typeof createKernelOf>): unknown[] => {
    const fs = exported(k, text);
    const one = k.bits(Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1));
    return [...fs].map(([name, f]) => {
      const args = name === "given" ? [fs.get("direct")!, one].map((a, i) => (i === 0 ? exported(k, "export id(x) => x\n").get("id")! : a)) : [one];
      const r = k.expression(f, args);
      return [name, outcomes(k, name === "made" ? k.expression(r, [one]) : r)];
    });
  };
  const want = all(createKernelOf("machine"));
  assert.ok(JSON.stringify(want).split('"decided"').length > 9, JSON.stringify(want));
  for (const k of [createCompiling(0), createDeep()]) {
    assert.deepEqual(all(k), want);
    assert.ok(enteredBy(k) !== undefined);
  }
  const k = createKernelOf("machine");
  const c = compile(k, exported(k, text).get("direct")!);
  assert.equal(c.ok, false);
});

test("a structure that stands in an answer in very many places is given back once", async () => {
  for (const [what, make] of [["a list", "[r, r]"], ["one with keys", "{a: r, b: [r], n: n}"]]) {
    const r = await agree(what, `d(n, r) => if n == 0 then r else d(n - 1, ${make})\ngo(r, n) => if n == 0 then bits.length(r) else go(r[0], n - 1)\nx = d(60, "a")\nsay(go(x, 60))`);
    assert.deepEqual(r.lines, ["8"], what);
  }
});
