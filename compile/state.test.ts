// Loops whose state is a structure, with entries that nothing needs before the end (EFFECTS.md, "Values still put off").

import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, program, ran, same } from "./support.js";

const DEFS = "say(n) => output.write(int.text(n))\nid(x) => if x > 0 then x else 0 - x\nup(x) => if x > 5 then x else up(x + 2)\npos(x) =>\n  claim(x > 0 - 1000000)\n  x\n";
const TOO_DEEP = "the host's stack ran out";
const loop = (body: string, first: string, end: string, turns = 6000): string => program(`${DEFS}mk(i, s) => if i == 0 then s else mk(i - 1, ${body})\nr = mk(${turns}, ${first})\n${end}`);

test("an entry of the state that is worked out from the last one does not pile up", async () => {
  for (const [body, first, end = "say(r.n)"] of [
    ["{n: s.n + 1, f: s.n}", "{n: 0, f: 1}"],
    ["{n: s.t.a + 1, t: {a: (s.t.a + s.n) % 1000}}", "{n: 0, t: {a: 1}}"],
    ["[s[1], (s[0] + s[1]) % 1000]", "[0, 1]", "say(r[0])"],
    ["{n: (s.n + i) / 2, f: s.n % 7}", "{n: 0, f: 1}", "say(r.n + r.f)"],
    ["{n: if s.n > 500 then 0 else s.n + 1, k: s.k}", "{n: 0, k: 3}", "say(r.n + r.k)"],
    ["{n: s.n * 3 + 1, k: 1}", "{n: 0, k: 3}"],
    ["{n: float.add(s.n, 0.5)}", "{n: 0.0}", "output.write(float.text(r.n))"],
    ["put(s, `n, s.n + 1)", "{n: 0, k: 3}"],
  ]) {
    const r = await same(loop(body, first, end), 3);
    assert.deepEqual([r.end.kind, r.left[TOO_DEEP]], ["completed", undefined], body);
    // Nothing of it is left to the machine, which takes some 10 steps a turn.
    assert.ok(r.share < 0.2, `${body}: ${r.share}`);
  }
  // The same where the first state is a name nothing has read.
  const named = await same(program(`${DEFS}z = {n: 0, m: 1}\ny = z\nmk(i, s) => if i == 0 then s else mk(i - 1, {n: s.m, m: (s.n + s.m) % 1000})\nr = mk(6000, y)\nsay(r.n)`), 3);
  assert.ok(named.share < 0.2, String(named.share));
});

test("what does pile up is given back, however much it is", async () => {
  for (const [body, first, end] of [
    ["{n: s.n + 1, k: 1}", "{n: id(3), k: 1}", "say(r.n)"],
    ["{n: id(s.n + 1), k: s.n}", "{n: 0, k: 1}", "say(r.n + r.k)"],
    ["{n: s.n + 1, f: (x) => x + s.n}", "{n: 0, f: (x) => x}", "f = r.f\nsay(f(1))"],
    ["{n: pos(s.n + 1), k: s.k}", "{n: 0, k: pos(3)}", "say(r.k)\nsay(r.n)"],
  ]) {
    const r = await same(loop(body, first, end), 3);
    assert.deepEqual([r.end.kind, r.left[TOO_DEEP]], ["completed", undefined], body);
  }
});

test("a structure handed over as it was written is made once, and its entries are worked out where they are needed", async () => {
  for (const [body, first, end, kind = "completed"] of [
    // Read in compiled code and after it, a claim in an entry is counted once.
    ["{n: s.n, k: if i == 5 then s.n else s.k}", "z", "say(r.k)\nsay(z.n)\nsay(r.n)"],
    ["{n: s.n + 1, k: s.k}", "z", "say(r.k)\nsay(r.n + z.n)"],
    // What refuses, or never ends, is met only where it is read.
    ["{n: s.n + 1, k: s.k + 1}", "{n: 1, k: 1 / 0}", "say(r.n)"],
    ["{n: s.n + 1, k: s.k + 1}", "{n: 1, k: 1 / 0}", "say(r.n)\nsay(r.k)", "refuted"],
    ["{n: s.n + 1, k: 7 % s.k}", "{n: 1, k: 0}", "say(r.n)"],
    ["{n: s.n + 1, k: 7 / s.k}", "{n: 1, k: 0}", "say(r.n)\nsay(r.k)", "refuted"],
    ["{n: s.n + 1, k: s.k}", "{n: 1, k: w}", "say(r.n)"],
    ["{n: s.n + 1, k: s.k}", "u", "say(1)"],
  ]) {
    const r = await same(loop(body, first, `${end}\nz = {n: pos(up(1)), k: pos(4)}\nw = q\nq = w\nu = v\nv = u`, 60), 3);
    assert.equal(r.end.kind, kind, `${body} ${first}`);
  }
});

test("a sum that nothing needs and that is too large for a number is worked out as a whole integer", async () => {
  const r = await same(loop("{n: s.n + s.m, m: s.n * 2 + 1}", "{n: 1, m: 1}", "say(r.n)", 5000), 3);
  assert.ok(r.share < 0.2, String(r.share));
  // It wraps as on the machine, which a comparison tells.
  const wrapped = await same(loop("{n: s.n * 3 + 1, k: if s.n > 0 then s.k + 1 else s.k}", "{n: 1, k: 0}", "say(r.k)\nsay(r.n)", 200), 3);
  assert.ok(wrapped.share < 0.25, String(wrapped.share));
});

test("a division by zero that nothing needs leaves the call to compiled code", async () => {
  const r = await same(loop("{n: s.n + 1, k: 7 / s.z, z: s.z}", "{n: 1, k: 1, z: 0}", "say(r.n)", 300), 3);
  assert.deepEqual([r.end.kind, Object.keys(r.left)], ["completed", ["an argument it needs may perform an effect or wait"]]);
  assert.ok(r.share < 0.5, String(r.share));
});

// ---- Programs made at random --------------------------------------------------

/** A loop with a state of its own shape. It is built, handed on, read now and then, and read at the end. */
function stateful(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  const reads = ["s.a", "s.b", "s.t.c", "s.t.d", "s.l[0]", "s.l[1]"];
  const int = (deep: number, own: readonly string[]): string => {
    if (deep <= 0 || below(4) === 0) return below(5) === 0 ? pick(["0", "1", "7"]) : pick(own);
    const e = (): string => int(deep - 1, own);
    const how = below(14);
    if (how < 2) return `(${e()} ${pick(["/", "%"])} ${below(3) === 0 ? e() : pick(["3", "10"])})`;
    if (how === 2) return `${pick(["id", "up", "pos"])}(${e()} % 50)`;
    if (how < 5) return `(if ${e()} > ${e()} then ${e()} else ${e()})`;
    if (how === 5) return `call(s.f, ${e()} % 50)`;
    return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 1009)`;
  };
  const state = (own: readonly string[], deep: number, inner: boolean): string => {
    const f = below(4) === 0 ? `(y) => ${int(1, [...own.filter((x) => !inner || x !== "s.f"), "y"])}` : inner ? "s.f" : "id";
    return `{a: ${int(deep, own)}, b: ${int(deep, own)}, t: ${inner && below(4) === 0 ? "s.t" : `{c: ${int(deep, own)}, d: ${int(1, own)}}`}, l: ${inner && below(4) === 0 ? "s.l" : `[${int(deep, own)}, ${int(1, own)}]`}, f: ${f}}`;
  };
  const first = state(["2", "5"], below(3), false).replaceAll("s.f", "id");
  const body = `mk(i, s) =>\n${below(3) === 0 ? `  if i % 25 == 0 then say(${pick(reads)}) else 0\n` : ""}  if i == 0 then s else mk(i - 1, ${below(4) === 0 ? `if ${int(1, ["i", ...reads])} > 5 then s else ` : ""}${state(["i", ...reads], 2, true)})`;
  const end = Array.from({ length: 1 + below(3) }, () => `say(${pick(reads).replace("s.", "r.")})`).join("\n");
  return `${DEFS}call(g, x) => g(x)\n${body}\n${below(2) === 0 ? `z = ${first}\nr = mk(${1 + below(90)}, z)\nsay(z.a)` : `r = mk(${1 + below(90)}, ${first})`}\n${end}`;
}
const RANDOM = Number(process.env.STATE ?? 40);
const SEED = Number(process.env.SEED ?? 20261231);
for (const part of [0, 1]) test(`loops with a structure as their state, made at random, do what they do on both kernels (${part + 1})`, async () => {
  const below = chance(SEED + 1000 * part);
  const ends: Record<string, number> = {};
  let [answered, lines, compared] = [0, 0, 0];
  for (let i = 0; i < RANDOM; i++) {
    const text = program(stateful(below));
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
      // The reference kernel has a limit of its own to how deep it goes.
      const reference = await ran(text, "reference");
      if (reference.did.how.kind !== "limit") (compared++, assert.deepEqual(reference.did.lines, r.lines));
      [answered, lines] = [answered + r.answered, lines + r.lines.length];
    } catch (e) {
      throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
    }
  }
  console.log(`${lines} lines, ${answered} calls answered, ends ${JSON.stringify(ends)}`);
  assert.ok(answered >= RANDOM / 2 && lines >= RANDOM / 2 && compared >= RANDOM / 4);
});
