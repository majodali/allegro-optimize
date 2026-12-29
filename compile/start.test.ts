// Loops whose first state, or a later one, is what a call gives. Nothing says that it is needed, so it is tried in few
// steps (`attempt` in runtime-js.ts and in index.ts), and stays put off where they do not do, or it refuses or decides a claim.

import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, program, ran, same } from "./support.js";

const DEFS = `say(n) => output.write(int.text(n))
fold(f, i, acc) => if i == 0 then acc else fold(f, i - 1, f(acc, i))
loop(i, s) => if i == 0 then s else loop(i - 1, {n: s.n + i, m: s.m + 1})
start(k) => if k == 0 then {n: 1, m: 2} else start(k - 1)
down(x) => if x <= 0 then 0 else down(x - 1) + 1
long(n) => if n == 0 then 0 else long(n - 1)
spin(n) => spin(n + 1)
pos(x) =>
  claim(x > 0 - 1000000)
  x
`;
const NEEDS = "an argument it needs may perform an effect or wait";
const T = 6000;

test("a loop does not pile up on what a call gives", async () => {
  for (const [what, text, lines] of [
    ["called in compiled code", `go(k) => loop(${T}, start(k)).n\nsay(go(400))`, "18003001"],
    ["called on the machine", `say(loop(${T}, start(400)).n)`, "18003001"],
    ["an entry", `mk(k) => {n: down(k), m: 0}\nsay(loop(${T}, mk(400)).n)`, "18003400"],
    ["a list", `st(k) => if k == 0 then [1, 2] else st(k - 1)\nlp(i, s) => if i == 0 then s else lp(i - 1, [s[0] + i, s[1] + 1])\nsay(lp(${T}, st(400))[0])`, "18003001"],
    ["a fold", `go(k) => fold((a, i) => a + i * k, ${T}, down(k))\nsay(go(400))`],
    ["a fold on the machine", `say(fold((a, i) => a + i * 3, ${T}, down(400)))`],
    ["a name", `go(k) =>\n  z = down(k)\n  fold((a, i) => a + i * k, ${T}, z)\nsay(go(400))`],
    ["what a parameter calls", `go(k, j) => loop(${T}, start(k + j))\nsay(go(200, 200).n)`, "18003001"],
    ["a later state", `lp(i, s) => if i == 0 then s else lp(i - 1, if i % 1000 == 0 then {n: s.n + down(400), m: 0} else {n: s.n + i, m: s.m + 1})\nsay(lp(${T}, {n: 1, m: 1}).n)`],
    ["a call given what another gives", `say(loop(${T}, start(down(down(300)))).n)`, "18003001"],
    ["a whole integer", `go(k) => fold((a, i) => (a * 3 + i) % 9223372036854775807, ${T}, down(k) + 9007199254740991)\nsay(go(400))`],
  ] as [string, string, string?][]) {
    const r = await same(program(DEFS + text), 3);
    assert.equal(r.end.kind, "completed", what);
    if (lines !== undefined) assert.equal(r.lines.join(), lines, what);
    assert.equal(r.deepened, 0, `${what}: it did not fit on the host's stack`);
    // What piles up and goes back so is the machine's to add up.
    assert.ok(r.share < 0.3, `${what}: ${r.share}`);
    assert.deepEqual(Object.keys(r.left).filter((x) => x !== NEEDS), [], what);
  }
});

test("what is tried and not needed changes nothing", async () => {
  for (const [what, text, end = "completed"] of [
    ["never ends", "say(loop(200, {n: 1, m: spin(1)}).n)"],
    ["refuses", "say(loop(200, {n: 1, m: 1 / 0}).n)"],
    ["refuses in a call", "bad(k) => if k == 0 then 1 / 0 else bad(k - 1)\nsay(loop(200, {n: 1, m: bad(300)}).n)"],
    ["refuses, and is needed", "bad(k) => if k == 0 then 1 / 0 else bad(k - 1)\nsay(loop(200, {n: 1, m: bad(300)}).m)", "refuted"],
    ["decides a claim", "say(loop(200, {n: 1, m: pos(5)}).n)"],
    ["decides a claim, and is needed", "say(loop(200, {n: 1, m: pos(5)}).m)"],
    ["decides a claim late, and is needed", "cl(k) => if k == 0 then pos(5) else cl(k - 1)\ngo(k) => fold((a, i) => a + i, 200, cl(k))\nsay(go(300))\nsay(go(301))"],
    ["an entry decides one", "mk(k) => if k == 0 then {n: 1, m: pos(2)} else mk(k - 1)\nq = mk(300)\nsay(loop(100, q).n)\nsay(loop(100, q).m)\nsay(q.m)"],
    ["no turn", "say(fold((a, i) => a + i, 0, down(300)))\nsay(loop(0, {n: 1, m: spin(1)}).n)"],
    ["takes long, and is needed", "say(fold((a, i) => a + i, 300, long(300000)))"],
    ["is read by two", "q = start(300)\nsay(loop(50, q).n)\nsay(loop(60, q).m + q.n)"],
    ["too many arguments", "say(fold((a, i) => a + i, 100, down(3, 4)))", "refuted"],
    ["too many arguments, not needed", "say(loop(100, {n: 1, m: down(3, 4)}).n)"],
    ["whole integers, and is not needed", "say(loop(200, {n: 1, m: down(3) + 9007199254740991 * 3}).n)"],
    ["goes deeper than the stack, and is not needed", "say(loop(200, {n: 1, m: down(100000)}).n)"],
    ["what writes", "say(fold((a, i) => a + i, 100, (if down(300) == 300 then 5 else 6)))\nw(x) =>\n  output.write(\"w\")\n  x\nr = w(down(300))\nsay(4)"],
  ] as [string, string, string?][]) {
    const r = await same(program(DEFS + text), 6);
    assert.equal(r.end.kind, end, what);
    // What refuses there does not send the call that tries it to the machine.
    if (end === "completed") assert.deepEqual(Object.keys(r.left).filter((x) => x !== NEEDS), [], what);
    if (what.endsWith("not needed") || what.startsWith("never")) assert.equal(r.deepened, 0, what);
  }
});

test("trying takes only so many steps, and a budget still ends what goes on", async () => {
  // Each turn puts off a call that takes long and that nothing needs: were each tried to its end, it would take 200,000,000 steps.
  const text = program(`${DEFS}lp(i, s) => if i == 0 then s else lp(i - 1, {n: s.n + i, m: s.m + long(100000)})\nsay(lp(2000, {n: 1, m: 1}).n)`);
  const began = performance.now();
  assert.deepEqual((await ran(text, "compiled")).did.lines, ["2001001"]);
  assert.ok(performance.now() - began < 1_500);
  const on = program(`${DEFS}out(i, a) => out(i + 1, a + long(400))\nsay(out(1, 0))`);
  for (const variant of ["compiled", "late", "deep"] as const) assert.equal((await ran(on, variant, 50_000)).did.how.kind, "limit", variant);
});

// ---- Programs made at random --------------------------------------------------

/** Loops that start from what calls give: some are not needed, refuse, decide claims, take long or never end. */
function starting(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  const num = (deep: number, own: readonly string[]): string => {
    if (deep <= 0 || below(5) === 0) return below(3) === 0 ? String(below(9)) : pick(own);
    const e = (): string => num(deep - 1, own);
    const how = below(16);
    if (how < 3) return `${pick(["down", "clm", "pos", "div"])}(${e()} % ${pick([5, 40, 300])})`;
    if (how === 3) return `fold((a, i) => (a + i * ${pick(own)}) % 1009, ${below(30)}, ${e()})`;
    if (how === 4) return `lp${below(2)}(${below(30)}, ${state(deep - 1, own)}).${pick(["n", "m"])}`;
    if (how === 5) return `(if ${e()} > ${e()} then ${e()} else ${e()})`;
    if (how === 6 && below(4) === 0) return `(if ${e()} < 0 then spin(1) else ${e()})`;
    return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 1009)`;
  };
  const state = (deep: number, own: readonly string[]): string => {
    const e = (): string => num(deep - 1, own);
    return pick([() => `{n: ${e()}, m: ${e()}}`, () => `mk(${e()} % ${pick([4, 200])}, ${e()})`, () => `mk(${e()} % 9, ${e()})`, () => `lp0(${below(9)}, ${deep > 0 ? state(deep - 1, own) : "{n: 1, m: 2}"})`])();
  };
  const step = (): string => `{n: ${num(2, ["s.n", "s.m", "i"])}, m: ${num(2, ["s.n", "s.m", "i"])}}`;
  const tops = Array.from({ length: 2 + below(3) }, (_, i) => `q${i} = ${below(3) === 0 ? `${state(2, ["3", "7"])}.n` : num(3, ["2", "5", ...(i > 0 ? [`q${i - 1}`] : [])])}`);
  return `${DEFS}div(x) => 100 / x
clm(x) =>
  claim(x != 13)
  if x == 0 then 7 else clm(x - 1)
mk(k, x) => if k <= 0 then {n: x, m: down(x % 50)} else mk(k - 1, x)
lp0(i, s) => if i == 0 then s else lp0(i - 1, {n: (s.n + i) % 1009, m: s.m + 1})
lp1(i, s) => if i == 0 then s else lp1(i - 1, ${step()})
go(k, m) => ${num(3, ["k", "m"])}
${tops.join("\n")}
say(go(${below(9)}, ${below(60)}))
say(go(q0, 3))
say(q${tops.length - 1})`;
}
const RANDOM = Number(process.env.START ?? 40);
const SEED = Number(process.env.SEED ?? 20270201);
for (const part of [0, 1]) test(`loops that start from what calls give, made at random, do what they do on both kernels (${part + 1})`, async () => {
  const below = chance(SEED + 1000 * part);
  const ends: Record<string, number> = {};
  let [answered, lines, claims] = [0, 0, 0];
  for (let i = 0; i < RANDOM; i++) {
    const text = program(starting(below));
    try {
      const first = await ran(text, "machine", 60_000);
      const { kind } = first.did.how;
      ends[kind] = (ends[kind] ?? 0) + 1;
      if (kind === "limit" || first.steps >= 60_000) continue;
      // Where a program is refuted, compiled code may count other claims than the machine (CLAUDE.md, "Open").
      if (kind === "refuted") {
        for (const variant of ["compiled", "late", "deep"] as const) assert.deepEqual((await ran(text, variant)).did, first.did, variant);
        continue;
      }
      const r = await same(text, 6);
      const reference = await ran(text, "reference");
      if (reference.did.how.kind !== "limit") assert.deepEqual(reference.did.lines, r.lines);
      [answered, lines, claims] = [answered + r.answered, lines + r.lines.length, claims + r.claims.length];
    } catch (e) {
      throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
    }
  }
  console.log(`${lines} lines, ${answered} calls answered, ${claims} claims, ends ${JSON.stringify(ends)}`);
  assert.ok(answered >= RANDOM / 2 && lines >= RANDOM / 2);
});
