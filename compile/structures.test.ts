// What performs an effect, or waits, and is put in a structure or handed to a function that is a value (EFFECTS.md, "In structures and functions that are values"):
// compiled code reads it as the machine does, once and in the machine's order.

import assert from "node:assert/strict";
import { test } from "node:test";
import { chance, claimsDiffer, ran, same, type Variant } from "./support.js";

const HEAD = "capability output\ncapability timer\nsay(n) => output.write(int.text(n))\nw(n, a) => if n == 0 then a else w(n - 1, (a * 7 + n) % 1009)\ntold(x) =>\n  say(x)\n  x\n";
const loop = (body: string): string => `go(i, a) => if i == 0 then a else\n${body}\nsay(go(60, 1))`;
/** Runs it all ways, on the reference kernel too. `asked`: compiled code is to be asked for calls at most so often, which it is for each turn that goes to the machine. */
async function agree(what: string, text: string, asked = Infinity) {
  const r = await same(HEAD + text, 200);
  const other = await ran(HEAD + text, "reference", 300_000);
  if (other.did.how.kind !== "limit") assert.deepEqual([other.did.lines, other.did.how.kind], [r.lines, r.end.kind], `${what}, on the reference kernel`);
  assert.ok(r.entered.asked <= asked, `${what}: asked for ${r.entered.asked} calls, left ${JSON.stringify(r.left)}`);
  return r;
}

test("what performs in an entry, or is handed to a function that is a value, stays in compiled code", async () => {
  for (const [what, text] of [
    ["an entry", loop("    r = {x: told(i), y: w(20, i)}\n    go(i - 1, (a + r.x + r.y) % 1009)")],
    ["an entry a function reads", "sum(r) => r.x + r.y\n" + loop("    go(i - 1, (a + sum({x: told(i), y: w(20, i)})) % 1009)")],
    ["entries of a list", "run(l, i) => if i == 0 then 0 else l[i - 1] + run(l, i - 1)\n" + loop("    go(i - 1, (a + run([told(i), told(1), w(20, i)], 3)) % 1009)")],
    ["handed to a function that is a value", "via(f, x) => f(x)\n" + loop("    go(i - 1, (a + via((x) => x + w(20, x), told(i))) % 1009)")],
    ["a fold", "fold(n, a, f) => if n == 0 then a else fold(n - 1, f(a, n), f)\nsay(fold(60, 1, (a, x) => told((a + w(20, x)) % 1009)))"],
    ["what a function that steps is given", "step(s, x) => {n: (s.n + x) % 1009, k: s.k + 1}\ngo(i, s) => if i == 0 then s.n + s.k else go(i - 1, step(s, told(w(20, i))))\nsay(go(60, {n: 1, k: 0}))"],
    ["an entry in a function handed over", "via(f, x) => f(x)\nrun(l, i) => if i == 0 then 0 else l[i - 1] + run(l, i - 1)\nk(x) => run([told(x), w(20, x)], 2)\n" + loop("    go(i - 1, (a + via(k, i)) % 1009)")],
    ["a function a loop hands on, which performs", "go(g, i, a) => if i == 0 then a else go(g, i - 1, (a + g(i)) % 1009)\nsay(go(told, 60, 1))"],
    ["one that puts what performs in a list", "sum(l, i) => if i == 0 then 0 else l[i - 1] + sum(l, i - 1)\nk(x) => sum([told(x), w(20, x)], 2)\ngo(g, i, a) => if i == 0 then a else go(g, i - 1, (a + g(sum([told(i), 3], 2))) % 1009)\nsay(go(k, 60, 1))"],
    ["one in a structure", "sum(l, i) => if i == 0 then 0 else l[i - 1] + sum(l, i - 1)\ngo(o, i, a) => if i == 0 then a else go(o, i - 1, (a + o.k(i)) % 1009)\nsay(go({k: (x) => sum([told(x), w(20, x)], 2)}, 60, 1))"],
    ["an entry in functions made anew", "via(f, x) => f(x)\nsum(l, i) => if i == 0 then 0 else l[i - 1] + sum(l, i - 1)\nmk(n) => (x) => sum([told(x + n), w(20, x)], 2)\nrun(l, i) => if i == 0 then 0 else via(l[i - 1], i) + run(l, i - 1)\nsay(run([mk(1), mk(2), mk(3), mk(4), mk(5), mk(6), mk(7), mk(8)], 8))"],
  ] as const) {
    const { left } = await agree(what, text, what === "an entry in functions made anew" ? 40 : 8);
    assert.deepEqual(Object.keys(left).filter((why) => why.includes("performs an effect in a value")), [], what);
  }
});

test("each is performed when it is first read, once, and not where nothing reads it", async () => {
  for (const [what, text, lines] of [
    ["read twice, in another order", "f(n) =>\n  r = {x: told(n), y: told(n + 1), z: told(n + 2)}\n  r.y + r.x + r.y\nsay(f(1))\nsay(f(5))", ["2", "1", "5", "6", "5", "17"]],
    ["read by two", "g(r) => r.x + 1\nf(n) =>\n  r = {x: told(n), y: 1}\n  g(r) * g(r)\nsay(f(1))", ["1", "4"]],
    ["in one inside another", "f(n) =>\n  r = {x: {x: told(n), y: told(8)}, y: 1}\n  s = r.x\n  r.y + s.x + r.x.x\nsay(f(1))", ["1", "3"]],
    ["handed on, and read after a line", "f(g, n) => g(told(n), told(n + 1))\nh(x, y) =>\n  say(100)\n  y - x\nsay(f(h, 1))\nsay(f((x, y) => x, 5))", ["100", "2", "1", "1", "5", "5"]],
    ["given back, and read by the machine", "f(n) => {x: told(n), y: told(n + 1)}\nr = f(1)\nsay(r.y)\nsay(r.y + r.x)", ["2", "2", "1", "3"]],
  ] as const) assert.deepEqual((await agree(what, text)).lines, lines, what);
});

test("nothing beside such a value that refuses, ends in a claim or is read sooner moves to the other side of it", async () => {
  const via = "via(g, n) => g(told(n), n)\nf(g, n) => if n == 0 then 0 else via(g, n) + f(g, n - 1)\n";
  for (const [what, text, lines] of [
    ["a refusal read before an entry", "h(p, q) => q - p\nf(n) => if n == 0 then 0 else\n  r = {x: told(n), y: 3}\n  h(r.x + 1, 1 / (n - 1)) + f(n - 1)\nsay(f(3))", ["3", "2"]],
    ["a refusal read before an entry the machine put off", "h(p, q) => q - p\nf(n, r) => if n == 0 then 0 else h(r.x + 1, 1 / (n - 1)) + f(n - 1, r)\nsay(f(1, {x: told(5), y: 1}))", []],
    ["entries the machine put off, named in one order and read in the other", "f(n, r, s) => if n == 0 then 0 else\n  a = r.x + 1\n  b = s.x + 2\n  b - a + f(n - 1, s, r)\nsay(f(3, {x: told(5)}, {x: told(6)}))", ["6", "5", "4"]],
    ["a refusal read before a parameter", `k(p, n) => (1 / (n - 1)) - p\n${via}say(f(k, 3))`, ["3", "2"]],
    ["a claim before a parameter", `k(p, n) =>\n  claim(n > 1)\n  p\n${via}say(f(k, 3))`, ["3", "2"]],
    ["a refusal in a function of the block", "via(g, n) => g(told(n), n)\nf(n) =>\n  k(p, m) => (1 / (m - 1)) - p + n\n  if n == 0 then 0 else via(k, n) + f(n - 1)\nsay(f(3))", ["3", "2"]],
    ["two handed over, named in one order and read in the other", "k(p, q) =>\n  a = p + 1\n  b = q + 1\n  b - a\nvia(g, n) => g(told(n), told(n + 10))\nf(g, n) => if n == 0 then 0 else via(g, n) + f(g, n - 1)\nsay(f(k, 2))", ["12", "2", "11", "1", "20"]],
    ["the same in a function of the block", "via(g, n) => g(told(n), told(n + 10))\nf(n) =>\n  k(x, y) =>\n    a = x + n\n    b = y + n\n    b - a\n  if n == 0 then 0 else via(k, n) + f(n - 1)\nsay(f(2))", ["12", "2", "11", "1", "20"]],
  ] as const) assert.deepEqual((await agree(what, text)).lines, lines, what);
});

test("a call the machine has put off is looked into only where nothing in it performs", async () => {
  // Compiled code made its own copy of `told(13)` each time it looked, and each was performed.
  const f = "f(n, s) => if n <= 0 then s.y else f(n - 1, (if 1 > 3 then 1 else s))\n";
  for (const [what, text, lines] of [
    ["an argument of it", `${f}mk(p, q) => {x: p, y: q}\nf(2, mk(1, told(13)))`, ["13"]],
    ["what it calls", `${f}mk(q) => {x: 1, y: told(q)}\nf(2, mk(13))`, ["13"]],
    ["read by the machine too", `${f}mk(p, q) => {x: p, y: q}\ng(s) => f(2, s) + s.y\nsay(g(mk(1, told(13))))`, ["13", "26"]],
  ] as const) assert.deepEqual((await agree(what, text)).lines, lines, what);
});

test("a name that a function handed over reads, and that may perform, is not given back as worked out", async () => {
  // The machine took `v` for a value it has, and went on to what stands after it.
  const r = await agree("a name", "f(n) =>\n  v = told(3)\n  say(timer.wait(1))\n  ((z) => told(v))(1) + told(5)\nf(1)");
  assert.deepEqual(r.lines, ["1", "3", "3", "5"]);
});

/** Functions that call one another, and put what writes, and what waits where `waits`, in structures and lists, and hand it to functions that are values. */
function structured(below: (n: number) => number, waits: boolean): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  type Vars = { readonly n: readonly string[]; readonly r: readonly string[]; readonly l: readonly string[]; readonly f: readonly string[] };
  const small = (v: Vars): string => pick([...v.n, ...v.n, "1", "3", String(below(12))]);
  const num = (v: Vars, d: number): string => {
    const e = (): string => num(v, d - 1);
    if (d <= 0) return below(3) === 0 ? `told(${small(v)})` : small(v);
    switch (below(16)) {
      case 0: return `told(${e()})`;
      case 1: case 2: return `${rec(v, d - 1)}.${pick(["x", "y"])}`;
      case 3: return `${list(v, d - 1)}[${below(2)}]`;
      case 4: return `${list(v, d - 1)}[(if ${e()} > ${below(9)} then 1 else 0)]`;
      case 5: case 6: return `${fun(v, d - 1)}(${e()})`;
      case 7: return `(if ${e()} ${pick(["<", ">", "=="])} ${e()} then ${e()} else ${e()})`;
      case 8: return below(12) > 0 ? e() : `(if ${pick([() => `${rec(v, d - 1)} == ${rec(v, d - 1)}`, () => `${list(v, d - 1)} == ${list(v, d - 1)}`])()} then ${e()} else ${e()})`;
      case 9: return `sum(${rec(v, d - 1)})`;
      case 10: return `twice(${fun(v, d - 1)}, ${e()})`;
      case 11: return `each(${1 + below(3)}, ${fun(v, d - 1)})`;
      case 12: return below(9) === 0 ? `(${e()} / ${e()})` : `w(${below(9)}, ${e()})`;
      case 13: return waits ? `timer.wait(ms(${e()}))` : e();
      default: return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 1009)`;
    }
  };
  const rec = (v: Vars, d: number): string => {
    if (d <= 0 && v.r.length > 0) return pick(v.r);
    switch (below(8)) {
      case 0: return `swap(${d <= 0 ? `{x: ${small(v)}, y: 2}` : rec(v, d - 1)})`;
      case 1: return `mk(${num(v, d - 1)}, ${num(v, d - 1)})`;
      case 2: if (v.r.length > 0) return pick(v.r);
      case 3: return d <= 0 ? `{x: ${small(v)}, y: told(${small(v)})}` : `{x: ${num(v, d - 1)}, y: ${rec(v, d - 1)}.x, z: ${num(v, d - 1)}}`;
      case 4: return d <= 0 ? `mk(2, ${small(v)})` : `(if ${num(v, d - 1)} > ${below(9)} then ${rec(v, d - 1)} else ${rec(v, d - 1)})`;
      default: return `{x: ${num(v, d - 1)}, y: ${num(v, d - 1)}}`;
    }
  };
  const list = (v: Vars, d: number): string => (v.l.length > 0 && below(3) === 0 ? pick(v.l) : `[${num(v, d - 1)}, ${num(v, d - 1)}]`);
  const fun = (v: Vars, d: number): string => {
    if (v.f.length > 0 && below(3) === 0) return pick(v.f);
    switch (below(6)) {
      case 0: return "told";
      case 1: return `adder(${num(v, d - 1)})`;
      case 2: return `{f: ${d <= 0 ? "told" : fun(v, d - 1)}, x: ${num(v, d - 1)}}.f`;
      default: return `((z) => ${num({ ...v, n: [...v.n, "z", "z"] }, d - 1)})`;
    }
  };
  const body = (): string => {
    let v: Vars = { n: ["n", "a", "b"], r: ["s"], l: [], f: [] };
    const lines = [`  if n <= 0 then ${num(v, 1)} else`];
    for (let i = 1 + below(5); i > 0; i--) switch (below(9)) {
      case 0: lines.push(`    v${i} = ${num(v, 2)}`); v = { ...v, n: [...v.n, `v${i}`] }; break;
      case 1: lines.push(`    x${i} <- ${num(v, 1)}`); v = { ...v, n: [...v.n, `x${i}`] }; break;
      case 2: case 3: lines.push(`    r${i} = ${rec(v, 2)}`); v = { ...v, r: [...v.r, `r${i}`] }; break;
      case 4: lines.push(`    l${i} = ${list(v, 2)}`); v = { ...v, l: [...v.l, `l${i}`] }; break;
      case 5: lines.push(`    g${i} = ${fun(v, 1)}`); v = { ...v, f: [...v.f, `g${i}`] }; break;
      case 6: lines.push(`    claim(${num(v, 1)} != ${5003 + below(3)})`); break;
      default: lines.push(`    say(${num(v, 2)})`);
    }
    lines.push(`    ${pick([() => `${pick(["f0", "f1"])}(n - 1, ${num(v, 1)}, ${num(v, 1)}, ${rec(v, 1)})`, () => `${num(v, 2)} + ${pick(["f0", "f1"])}(n - 1, ${num(v, 1)}, b, ${rec(v, 1)})`, () => num(v, 2)])()}`);
    return lines.join("\n");
  };
  return `${HEAD}ms(x) => if x < 0 then (0 - x) % 50 else x % 50\nmk(p, q) => {x: p, y: q}\nswap(s) => {x: s.y, y: s.x}\nsum(s) => s.x + s.y\ntwice(f, x) => f(f(x))\nadder(k) => (x) => x + k\neach(n, f) => if n == 0 then 0 else\n    f(n)\n    each(n - 1, f)\n${["f0", "f1"].map((f) => `${f}(n, a, b, s) =>\n${body()}`).join("\n")}\n${["f0", "f1"].map((f) => `say(${f}(${1 + below(4)}, ${below(20)}, ${below(20)}, {x: ${below(9)}, y: told(${below(9)})}))`).join("\n")}`;
}

const RANDOM = Number(process.env.STRUCTURED ?? 60);
const SEED = Number(process.env.SEED ?? 20261230);
for (const [part, what, waits] of [[0, "write", false], [1, "write and wait", true]] as const) test(`programs made at random that ${what} from inside structures and functions do what they do on both kernels`, async () => {
  const below = chance(SEED + part);
  let [done, lines, whole] = [0, 0, 0];
  for (let i = 0; i < RANDOM; i++) {
    const text = structured(below, waits);
    const alone = await ran(text, "machine", 100_000);
    if (alone.did.how.kind === "limit") continue;
    const other = (await ran(text, "reference", 200_000)).did;
    if (alone.did.how.kind === "completed" && other.how.kind !== "limit") assert.deepEqual([...other.lines].sort(), [...alone.did.lines].sort(), `reference, program ${i}:\n${text}`);
    for (const v of ["compiled", "late", "deep", "checking", "stumbling"] satisfies Variant[]) {
      const { did, claims } = await ran(text, v);
      // Where parts go on side by side, lines come in the order of one of the kernels (waits.test.ts).
      if (!waits || JSON.stringify([did.lines, did.how]) !== JSON.stringify([other.lines, other.how])) assert.deepEqual([did.lines, did.how], [alone.did.lines, alone.did.how], `${v}, program ${i}:\n${text}`);
      assert.deepEqual([...did.asked].sort(), [...alone.did.asked].sort(), `${v}, program ${i}:\n${text}`);
      if (did.how.kind === "completed") assert.deepEqual(claimsDiffer(alone.claims, claims), [], `${v}, program ${i}:\n${text}`);
    }
    done++;
    lines += alone.did.lines.length;
    if (alone.did.how.kind === "completed") whole++;
  }
  console.log(`${done} programs, ${whole} of them to their end, ${lines} lines`);
  assert.ok(done >= RANDOM / 2 && whole >= done / 2 && lines >= RANDOM * 5);
});
