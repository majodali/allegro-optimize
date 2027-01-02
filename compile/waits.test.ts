// Programs that wait, for a timer or a request (EFFECTS.md, "Values that wait"): compiled code does what stands around a wait, and each effect is
// asked for once and in the machine's order, whatever goes on meanwhile.

import assert from "node:assert/strict";
import { test } from "node:test";
import { emitTimed } from "../next/corpus/speed/programs.js";
import { virtualClock } from "../next/launch/clock.js";
import { http } from "../next/launch/http.js";
import { launch } from "../next/launch/launcher.js";
import { output } from "../next/launch/output.js";
import { timer } from "../next/launch/timer.js";
import { shipped } from "../next/prims/index.js";
import { chance, claimsDiffer, kernelOf, ran, same, type Variant } from "./support.js";

const HEAD = "capability output\ncapability timer\ncapability http\nsay(n) => output.write(int.text(n))\nw(n, a) => if n == 0 then a else w(n - 1, (a * 7 + n) % 1009)\nspin(n) => if n == 0 then 0 else spin(n - 1)\nask(n) => http.request({method: \"GET\", url: \"https://example.org/\" ++ int.text(n)})\n";
/** Runs it all ways, on the reference kernel too, and gives how it went. `share`: compiled code is to take at most this share of the machine's steps. */
async function agree(text: string, share = 1.2, spare = 200) {
  const r = await same(HEAD + text, spare);
  const other = await ran(HEAD + text, "reference", 300_000);
  // It evaluates on the host's stack, which long recursion does not fit, and may take twice the steps for each value in a chain.
  if (other.did.how.kind !== "limit") assert.deepEqual([other.did.lines, other.did.how.kind, other.did.asked], [r.lines, r.end.kind, r.asked], "the reference kernel");
  assert.ok(r.share <= share, `${r.share} of the machine's steps:\n${text}`);
  return r;
}

test("what is done with a value that waits is compiled", async () => {
  const long = await agree("say(w(3000, timer.wait(1)))", 0.4);
  assert.deepEqual(long.asked, ["wait 1"]);
  await agree("go(i, a) => if i == 0 then a else\n    t = timer.wait(i)\n    go(i - 1, w(100, a + t))\nsay(go(30, 1))", 0.25);
  await agree("go(i, a) => if a == 5000 then a else if i == 0 then a else\n    t = timer.wait(i)\n    go(i - 1, w(100, a + t))\nsay(go(30, 1))", 0.25);
  await agree("go(i, a) => if i == 0 then a else\n    r = ask(i)\n    go(i - 1, (a + r.status + w(40, r.status)) % 10007)\nsay(go(20, 1))", 0.5);
  await agree("go(i) => if i == 0 then 0 else (timer.wait(i) * 3 + w(30, i)) % 1009 + go(i - 1)\nsay(go(40))", 0.4);
});

test("one that waits now and then is compiled where it does not", async () => {
  await agree("go(i, a) => if i == 0 then a else\n    t = if i % 100 == 0 then timer.wait(i) else w(5, i)\n    go(i - 1, (a * 7 + t) % 1009)\nsay(go(500, 1))", 0.4);
  await agree("go(i, a) => if i == 0 then a else\n    t = if i % 40 == 0 then timer.wait(i) else i\n    say(i)\n    go(i - 1, (a * 7 + t) % 1009)\nsay(go(200, 1))", 0.6);
});

test("what the machine starts, finds or writes while something waits comes where it comes there", async () => {
  for (const [what, text] of [
    ["both parts of a sum are started", "f(a, b) => a + b\nsay(f(timer.wait(5) + timer.wait(3), ask(1).status + timer.wait(2)))"],
    ["and each of a call's", "f(a, b) => w(5, b) - w(5, a)\nsay(f(timer.wait(5), timer.wait(3)))"],
    ["and each entry of a list compared", "f(a, b) => if a == b then 1 else 2\nsay(f([timer.wait(5), timer.wait(3)], [ask(1).status, 2]))"],
    ["what follows a line is written before that", "f(a) =>\n  say(w(5, a))\n  say(1)\n  2\nsay(f(timer.wait(4)))"],
    ["but not what is sequenced", "f(a) =>\n  x <- say(w(5, a))\n  say(1)\n  2\nsay(f(timer.wait(4)))"],
    ["a claim that waits holds what follows it", "f(a) =>\n  claim(a > 3)\n  say(1)\n  a\nsay(f(timer.wait(4)))\nsay(9)"],
    ["and is given on as one", "c(a) => claim(a > 3)\nf(a) => a\ng(a) =>\n  f(c(a))\n  say(1)\n  a\nsay(g(timer.wait(4)))\nsay(9)"],
    ["also as what is needed of a call", "p(a, n) => if n == 0 then a else p(a, n - 1)\ng(a) =>\n  p(claim(a > 3), 4)\n  say(1)\n  a\nsay(g(timer.wait(4)))\nsay(9)"],
    ["what refuses beside a value that waits refuses at once", "f(a, b) => w(5, a) + 7 / b\nsay(1)\nsay(f(timer.wait(4), 0))\nsay(timer.wait(1))"],
    ["and after it, where that is needed first", "f(a, b) => if w(5, a) > 3 then 7 / b else 1\nsay(1)\nsay(f(timer.wait(4), 0))\nsay(timer.wait(1))"],
    ["what refuses after a claim that waits is found ahead", "f(a, b) =>\n  claim(a > 3)\n  7 / b\nsay(1)\nsay(f(timer.wait(4), 0))\nsay(timer.wait(1))"],
    ["and what is written meanwhile is written", "f(a) => w(50, a) * 2 + a\ntick(n) => if n == 0 then 0 else then(say(timer.wait(1)), tick(n - 1))\ntick(5)\nsay(f(timer.wait(3)))\nsay(f(timer.wait(9)))"],
    ["a value that waits and is read by two is asked for once", "f(a) => w(9, a)\nx = timer.wait(5) + told(3)\ntold(n) =>\n  say(n)\n  n\nsay(f(x))\nsay(f(x + 1))\nf(x)"],
    ["effects in what is needed are performed once", "told(x) =>\n  say(x)\n  timer.wait(x)\nf(a, n) => if n == 0 then w(9, a) else f(a, n - 1)\nsay(f(told(3), 5) + f(told(2), 5))"],
    ["a request that fails is refuted where it is", "f(a) => w(5, a)\nsay(1)\nsay(f(timer.wait(0 - 4)))\nsay(2)"],
    ["what waits in a list is read out of it", "f(l) => w(9, l[1]) + l[0]\nsay(f([timer.wait(2), timer.wait(3) + 1]))"],
    ["and in a function handed over", "twice(g, n) => if n == 0 then 0 else g(n) + twice(g, n - 1)\nk(t) => twice((x) => x + w(5, t), 6)\nsay(k(timer.wait(4)))\nsay(twice(timer.wait, 6))"],
    ["what nothing reads is not waited for", "f(a, b) => w(9, b)\nsay(f(timer.wait(1000), 2))"],
    ["and what waits for ever is told so", "f(a) => w(9, a) + spin(9)\ninput x\nsay(1)\nsay(f(x))"],
  ] as const) {
    try {
      await agree(text, 1.5);
    } catch (e) {
      throw new Error(`${what}: ${(e as Error).message}`, { cause: e });
    }
  }
});

test("a value that waits and was put in a list holds up nothing that the machine starts", async () => {
  const r = await agree("told(x) =>\n  say(x)\n  x\nf(n, a, b) =>\n  if n <= 0 then told(b) else\n    x1 <- [b, a][0]\n    ((f(n - 1, x1, timer.wait(0)) - told(n)) % 1009)\nsay(f(3, 5, 1))", 1.5);
  assert.deepEqual(r.lines, ["1", "2", "3", "0", "-6"]);
});

test("what was put off and performed something goes on after a wait from there, and not from its start", async () => {
  await agree("via(f, x) => f(x)\nf(n, a, b) =>\n    v = w(9, b)\n    via((x) => x + b, (if 8 > (if v > 8 then 1 else n) then timer.wait(b) else b))\nsay(f(2, 19, 12))", 1.5);
  const r = await agree("f(n, a, b) =>\n    say(n)\n    x <- [8, timer.wait(3)][1]\n    (if timer.wait(8) < 3 then a else timer.wait(n))\ng(n, a, b) =>\n    v = f(n - 1, n, a)\n    w(11, f(n - 1, a, v))\nsay(g(3, 0, 16))", 1.5);
  assert.deepEqual([r.lines, r.asked], [["2", "409"], ["wait 3", "wait 8", "wait 2"]]);
});

test("what is written beside a value that waits comes where the machine writes it", async () => {
  // `tick` writes at each step of the clock, and so shows when the other lines come.
  const TICK = "tick(n) => if n == 0 then 0 else then(say(timer.wait(1) + n), tick(n - 1))\n";
  for (const text of [
    "t(a) =>\n  x <- say(100)\n  w(5, a)\nf(a, b) => if b == 0 then t(a) else t(a) * 2 + f(a, b - 1)\nsay(f(timer.wait(4), 2) + tick(6))\nsay(f(timer.wait(3), 2))",
    "t(a, n) =>\n  claim(n > 0)\n  claim(w(5, a) < 0)\n  1\nf(a, b) => t(a, b) * 2 + t(a, b + 1)\nsay(f(timer.wait(4), 2) + tick(6))",
    "q(c, d) => if d > 2 then c else 1\nj(a) =>\n  claim(a > 3)\n  7\nr = q(timer.wait(5), 5)\ng(a) =>\n  q(j(a), 5)\n  say(1)\n  a\nx <- say(r)\nsay(g(timer.wait(4)) + tick(6))",
    "told(x) =>\n  say(x)\n  x\npair(a, b) => {a: a, b: [b, a]}\np = pair(told(3) + timer.wait(2), told(4))\nsay(p.a + tick(4))\nsay(p.a + p.b[1])\nsay(p.b[0] + p.b[0])",
    "go(n) => if n == 0 then 0 else then(say(http.request({method: \"GET\", url: \"https://e.org/\" ++ int.text(timer.wait(n)), body: int.text(timer.wait(n + 1))}).status), go(n - 1))\ngo(3)\ntick(2)",
  ]) await agree(TICK + text, 1.5);
});

test("the time for a value made of many that waited grows with their number, and no faster", async () => {
  // Whether one may wait was once looked for at the far end of the chain they make.
  const took = async (n: number): Promise<number> => {
    const from = performance.now();
    const r = await ran(`${HEAD}one(i) =>\n  t = timer.wait(i)\n  (t * 7 + 3) % 1009\ngo(i, a) => if i == 0 then a else go(i - 1, (one(i) + w(20, a)) % 1009)\nsay(go(${n}, 1))`, "compiled");
    assert.equal(r.did.lines.length, 1);
    return performance.now() - from;
  };
  await took(300);
  const [few, many] = [await took(300), await took(2400)];
  assert.ok(many < 20 * few + 200, `${many} ms, and ${few} ms for an eighth`);
});

test("the launcher ends where an answer is a fault, and past inputs that stay open", { timeout: 20_000 }, async () => {
  const under = (text: string) => launch({
    createKernel: () => kernelOf("machine"),
    program: emitTimed(`capability output\ncapability timer\ncapability http\nsay(n) => output.write(int.text(n))\n${text}`).program,
    configuration: { ceiling: ["output", "timer", "http"] },
    // No answer that can be: a fault of the target.
    target: { capabilities: [output, timer(virtualClock().clock), http(async () => undefined as never)], primitives: shipped },
  });
  const failed = await under("say(http.request({method: \"GET\", url: \"https://e.org/\", headers: []}).status)");
  assert.equal(failed.end.kind, "fault", JSON.stringify(failed.end));
  // The answers come among cells that nothing fills yet: none of those may be forgotten.
  const open = await under("input a\ninput b\nsay(timer.wait(1) + 1)\nsay(a + b + timer.wait(2) + timer.wait(4) + timer.wait(6))");
  assert.deepEqual([open.lines, open.end.kind], [["2"], "waiting"]);
  assert.match(JSON.stringify(open.end), /input\(s\) a, b/);
});

test("the first of two that come is taken", async () => {
  // What the claim of the line rests on is not compared: the machine names what the one that lost had begun with too.
  const text = `${HEAD}f(a, b) => first(w(20, a), w(3, b))\nsay(f(timer.wait(9), timer.wait(4)))\nsay(f(timer.wait(4), timer.wait(9)))`;
  const alone = await ran(text, "machine");
  assert.equal(alone.did.lines.length, 2);
  for (const v of ["compiled", "late", "deep", "checking", "stumbling"] satisfies Variant[]) assert.deepEqual((await ran(text, v)).did, alone.did, v);
});

test("what was put off and waits is gone through once, however long a chain it makes", async () => {
  // Each time from its start it would take some 20 million turns.
  const chain = await ran(`${HEAD}go(i, a) => if i == 0 then a else\n    t = timer.wait(i)\n    b = (a * 7 + t) % 1009\n    go(i - 1, (b * 3 + b) % 1009)\nsay(go(400, 1))`, "compiled");
  assert.ok(chain.steps < 8000, `${chain.steps} steps`);
  assert.ok(chain.entered!.asked < 4000, `${chain.entered!.asked} calls`);
});

test("the machine holds the values of a long chain that wait, and none between them", async () => {
  const r = await agree("go(i, a) => if i == 0 then a else\n    t = if i % 100 == 0 then timer.wait(i) else i\n    go(i - 1, (a * 7 + t) % 1009)\nsay(go(2000, 1))", 0.2);
  assert.ok(r.asked.length === 20 && r.entered.asked < 150, `${r.entered.asked} calls`);
  const lines = await agree("go(i, a) => if i == 0 then a else\n    t = if i % 100 == 0 then timer.wait(i) else i\n    say(i)\n    go(i - 1, (a * 7 + t) % 1009)\nsay(go(2000, 1))", 0.25);
  assert.ok(lines.entered.asked < 400, `${lines.entered.asked} calls`);
  // Nor does compiled code ask for what is no more than itself once it is there.
  const small = await ran(`${HEAD}go(i) => if i == 0 then 0 else\n    t = timer.wait(5)\n    say(t + i)\n    go(i - 1)\ngo(1000)`, "compiled");
  assert.ok(small.entered!.needed < 100, `${small.entered!.needed} calls`);
});

test("what stands beside a chain of values that waits is found when the machine finds it", async () => {
  const tick = "tick(n) => if n == 0 then 0 else then(say(timer.wait(1)), tick(n - 1))\ntick(30)\n";
  for (const [what, beside, value = "(a * 7 + t) % 1009"] of [
    ["another wait", "if i % 40 == 3 then timer.wait(i % 5) else i"],
    ["a refusal", "if i == 77 then 1 / 0 else i"],
    ["a refusal deep in a function", "if i == 77 then w(3, 1 / 0) else w(3, i)"],
    ["a refusal in a choice that is not made yet", "i", "(if a > 500 then a else 7 / (i - 77 - a * 0)) % 1009"],
    ["a refusal in a function given it", "i", "h(a, i) % 1009"],
    ["a refusal beside the first of two uses", "if i == 77 then 1 / 0 else i", "((a + t) + a * 2) % 1009"],
    ["a refusal before it", "if i == 77 then 1 / 0 else i", "(t + a * 7) % 1009"],
    ["a refusal and a wait in one sum", "if i == 77 then timer.wait(3) + 1 / 0 else i"],
    ["one that is not needed", "if i == 77 then 1 / 0 else i", "(if i == 77 then a else a + t) % 1009"],
    ["one that may turn out not to be needed", "if i == 77 then 1 / 0 else i", "(if a < 2000 then a + 1 else a + t) % 1009"],
    ["a claim that is refuted", "sure(i)"],
    ["a line", "if i % 40 == 3 then told(i) else i"],
    ["a line and a wait", "if i % 40 == 3 then told(timer.wait(told(2))) else i"],
    ["much work", "if i % 40 == 3 then w(300, i) else i"],
    ["the same value again", "a", "(a * 7 + t * a + t) % 1009"],
    ["what waits further on too", "a * 2 + timer.wait(i % 3)", "(a * 7 + t) % 1009"],
    ["an entry of a list", "[i, a, timer.wait(2)]", "(a * 7 + t[i % 3]) % 1009"],
  ] as const) {
    try {
      await agree(`${tick}told(x) =>\n  say(x)\n  x\nsure(i) =>\n  claim(i != 77)\n  i\nh(x, j) => x + 7 / (j - 77)\ngo(i, a) => if i == 0 then a else\n    t = ${beside}\n    go(i - 1, ${value})\nsay(go(150, timer.wait(20)))`, 1.5, 600);
    } catch (e) {
      throw new Error(`${what}: ${(e as Error).message}`, { cause: e });
    }
  }
});

test("a loop that waits at each turn costs the machine a question or two a turn, and no way down its chain", async () => {
  const loops = {
    "a wait in the sum": "    go(i - 1, (a + timer.wait(i)) % 1009)",
    "one wait after the other": "    t = timer.wait(a % 5)\n    go(i - 1, (a * 7 + t) % 1009)",
    "names between": "    t = timer.wait(i)\n    b = (a * 7 + t) % 1009\n    c = if b > 500 then b - 3 else b * 2 + t\n    go(i - 1, (c * 3 + b) % 1009)",
  };
  for (const [what, body] of Object.entries(loops)) {
    const text = `${HEAD}go(i, a) => if i == 0 then a else\n${body}\nsay(go(1500, 1))`;
    const [r, alone] = [await ran(text, "compiled"), await ran(text, "machine")];
    assert.deepEqual(r.did, alone.did, what);
    // `c` and `b` wait for the same: the machine goes on with both in an order of its own, so it is not told that the wait is all there is. That is one more question.
    assert.ok(r.entered!.asked < (what === "names between" ? 4600 : 1600), `${what}: ${r.entered!.asked} calls`);
    // Whoever goes down 1,500 values finds the host's stack too small.
    assert.equal(r.deepened, 0, what);
  }
});

test("names between a wait and what is needed at the end are what they are on the machine", async () => {
  const tail = "    go(i - 1, ";
  for (const [what, body] of [
    ["one that two read", `    b = (a * 7 + t) % 1009\n${tail}(b + 1) % 1009, (e0 + b * 2) % 1009)`],
    ["one that reads another", `    b = (a * 7 + t) % 1009\n    c = if b > 500 then b - 3 else b * 2 + t\n${tail}(c * 3 + b) % 1009, e0)`],
    ["one that two values read, one of them through another", `    b = (a * 7 + t) % 1009\n    c = b * 2\n${tail}(c + 1) % 1009, (e0 + b) % 1009)`],
    ["one read by a line too", `    b = (a * 7 + t) % 1009\n    if i % 5 == 0 then say(b) else 0\n${tail}(b * 3) % 1009, e0)`],
    ["one of much work", `    b = w(30, a + t)\n${tail}(b * 3 + b) % 1009, e0)`],
    ["one that decides a claim", `    b = sure(a + t)\n${tail}(b * 3 + b) % 1009, e0)`],
    ["one that writes", `    b = told(a + t)\n${tail}(b * 3 + b) % 1009, e0)`],
    ["one that is refused, and not needed", `    b = 1 / 0\n${tail}(if a < 5000 then a + t else b) % 1009, e0)`],
    ["one that is refused in the end", `    b = 100 / (i - 3)\n${tail}(a + t + b) % 1009, e0)`],
    ["one that a function in the value reads", `    b = a + t\n    f = x => x + b\n${tail}(f(2) + b) % 1009, e0)`],
    ["a function that has a name of its own like it", `    b = a + t\n${tail}(((b) => b * 2)(b + 1) + b) % 1009, e0)`],
    ["one that is another name", `    b = a\n    c = b\n${tail}(c * 2 + t) % 1009, e0)`],
    ["one that reads a value of the program", `    b = a + base\n${tail}(b * 2 + t) % 1009, e0)`],
    ["one with the name of a value of the program", `    top = a + base\n${tail}(top * 2 + t) % 1009, e0)`],
    ["one that writes, and two read", `    b = told(a + t)\n${tail}(b * 3 + 1) % 1009, (e0 + b) % 1009)`],
    ["one that decides a claim, and two read", `    b = sure(a + t)\n${tail}(b * 3 + 1) % 1009, (e0 + b) % 1009)`],
    ["one in a structure", `    b = a + t\n${tail}{x: b, y: 1}.x % 1009, e0)`],
  ] as const) {
    for (const wait of ["timer.wait(i % 4)", "if i % 7 == 0 then timer.wait(i % 4) else i"]) {
      try {
        await agree(`base = w(5, 3)\ntop = 77\ntold(x) =>\n  say(x)\n  x\nsure(x) =>\n  claim(x >= 0)\n  x\ngo(i, a, e0) => if i == 0 then a + e0 else\n    t = ${wait}\n${body}\nsay(go(40, 1, 2))`, 1.5, 600);
      } catch (e) {
        throw new Error(`${what}, ${wait}: ${(e as Error).message}`, { cause: e });
      }
    }
  }
});

test("the clock that runs no real time answers in the order the waits fall due, and those due together as they were asked", async () => {
  const below = chance(7);
  const { clock, now, pending } = virtualClock();
  const [open, came]: [{ at: bigint; n: number }[], number[]] = [[], []];
  let n = 0;
  await new Promise<void>((done) => {
    const ask = (): void => {
      const it = { at: now() + BigInt(below(20)), n: n++ };
      open.push(it);
      clock(it.at - now(), () => {
        const [next] = open.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.n - b.n));
        assert.deepEqual([it, now()], [next, it.at]);
        came.push(it.n);
        open.shift();
        for (let more = below(3); more > 0 && n < 600; more--) ask();
        assert.equal(pending(), open.length);
        if (open.length === 0) done();
      });
    };
    for (let i = 0; i < 200; i++) ask();
  });
  assert.equal(came.length, n);
});

test("many that wait at once cost each the same", async () => {
  // The launcher once went through all of them at each answer.
  const took = async (n: number): Promise<number> => {
    const from = performance.now();
    const r = await ran(`${HEAD}one(i) =>\n  x <- say(timer.wait(i))\n  i\ngo(i) => if i == 0 then 0 else\n    one(i)\n    go(i - 1)\ngo(${n})`, "machine");
    assert.equal(r.did.lines.length, n);
    return performance.now() - from;
  };
  await took(500);
  const [few, many] = [await took(500), await took(4000)];
  assert.ok(many < 30 * few + 200, `${many} ms, and ${few} ms for an eighth`);
});

/** Functions that call one another, `n` falling at each call, which write, wait and ask in every place where that may stand. */
function waiting(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  const names = ["f0", "f1", "f2"];
  type Vars = readonly string[];
  const small = (vars: Vars): string => pick([...vars, ...vars, "0", "1", "3", "8"]);
  const late = (vars: Vars): string => pick([`timer.wait(ms(${small(vars)}))`, `timer.wait(${below(9)})`, `ask(${small(vars)}).status`, `told(${small(vars)})`, `(if ${small(vars)} > ${below(9)} then timer.wait(${below(9)}) else ${small(vars)})`]);
  const value = (vars: Vars, deep: number): string => {
    if (deep <= 0) return below(6) === 0 ? late(vars) : small(vars);
    const e = (): string => value(vars, deep - 1);
    switch (below(13)) {
      case 0: return below(3) === 0 ? `(${e()} / ${e()})` : e();
      case 1: return `(if ${e()} ${pick(["<", ">", "=="])} ${e()} then ${e()} else ${e()})`;
      case 2: return `w(${3 + below(9)}, ${e()})`;
      case 3: return `mix(${e()}, ${e()})`;
      case 4: return `[${e()}, ${e()}][${below(2)}]`;
      case 5: case 6: return `${pick(names)}(n - 1, ${e()}, ${e()})`;
      case 7: return late(vars);
      case 8: return `via(${pick(["ms", "(x) => x + b", "(x) => told(x) + a"])}, ${e()})`;
      default: return `((${e()} ${pick(["+", "-", "*"])} ${e()}) % 1009)`;
    }
  };
  const body = (): string => {
    const vars = ["n", "a", "b"];
    const lines = [`  if n <= 0 then ${pick(["a", "told(b)", "(a + 1) % 1009"])} else`];
    for (let i = below(5); i > 0; i--) {
      const how = below(12);
      if (how < 5) {
        lines.push(`    v${i} = ${value(vars, 2)}`);
        vars.push(`v${i}`);
      } else if (how < 7) {
        lines.push(`    x${i} <- ${value(vars, 1)}`);
        vars.push(`x${i}`);
      } else if (how === 7) lines.push(`    claim(${value(vars, 1)} != ${5003 + below(3)})`);
      else lines.push(`    say(${value(vars, 1)})`);
    }
    lines.push(`    ${value(vars, 2)}`);
    return lines.join("\n");
  };
  return `${HEAD}told(x) =>\n  say(x)\n  x\nms(x) => if x < 0 then (0 - x) % 50 else x % 50\nmix(x, y) => if x > y then x - y else mix(y + 3, x)\nvia(f, x) => f(x)\n${names.map((f) => `${f}(n, a, b) =>\n${body()}`).join("\n")}\n${names.map((f) => `say(${f}(${1 + below(3)}, ${below(20)}, ${below(20)}))`).join("\n")}`;
}
/** Loops of many turns, that add up what is only needed at the end, or now and then: a long chain of values put off, with a wait, a refusal or a claim beside some of them. */
function chaining(below: (n: number) => number): string {
  const pick = <X>(xs: readonly X[]): X => xs[below(xs.length)];
  const turns = 20 + below(130);
  const some = (): string => pick([`i % ${2 + below(40)} == ${below(2)}`, `i == ${1 + below(turns)}`, "a > 900", `w(3, i) < ${below(300)}`]);
  const beside = (): string => pick([
    `if ${some()} then timer.wait(i % ${1 + below(9)}) else i`, `if ${some()} then timer.wait(${below(4)}) else i`, `if ${some()} then ask(i).status else w(3, i)`, `one(i)`,
    `if ${some()} then timer.wait(2) + timer.wait(1) else i`, "timer.wait(i % 5)", "i", "w(4, i)", `if ${some()} then w(3, timer.wait(3)) else 2`, `if ${some()} then told(i) else i`,
    ...(below(3) === 0 ? [`1000 / (i - ${below(turns * 2)})`, `if ${some()} then 1 / 0 else i`, `sure(i, ${below(4) === 0 ? below(turns) : 0})`, `if ${some()} then spin(400) else 1`] : []),
  ]);
  const small = (vars: readonly string[]): string => pick([...vars, "a", "i", "3"]);
  const next = (vars: readonly string[]): string => pick([`(a * 7 + ${small(vars)}) % 1009`, `(${small(vars)} + a) % 1009`, `if a > 500 then a - ${small(vars)} else (a * 2 + ${small(vars)}) % 1009`, `(if ${small(vars)} > 40 then a else a + ${small(vars)}) % 1009`,
    `mix(a, ${small(vars)}) % 1009`, `(w(3, a) - ${small(vars)}) % 1009`, `[a, ${small(vars)}][0] + 1`, `(a + a * ${small(vars)}) % 1009`, `[a + 1, ${small(vars)}][i % 2]`]);
  const loop = (name: string): string => {
    const vars: string[] = [];
    const lines: string[] = [];
    for (let j = 1 + below(3); j > 0; j--) {
      lines.push(`    v${j} = ${below(3) === 0 ? next(vars) : beside()}`);
      vars.push(`v${j}`);
    }
    if (below(3) === 0) lines.push(`    say(${pick(["i", `if i % ${3 + below(30)} == 0 then ${small(vars)} else i`])})`);
    return `${name}(i, a) => if i == 0 then a else\n${lines.join("\n")}\n    ${name}(i - 1, ${next(vars)})`;
  };
  return `${HEAD}told(x) =>\n  say(x)\n  x\nmix(x, y) => if x > y then x - y else mix(y + 3, x)\none(i) =>\n  t = timer.wait(i % 7)\n  t * 3 + 1\nsure(i, n) =>\n  claim(i != n)\n  i\n${loop("f")}\n${loop("g")}\nsay(f(${turns}, 1))\nsay(g(${turns}, ${pick(["2", `f(${1 + below(20)}, 3)`, "timer.wait(3)"])}))`;
}
const RANDOM = Number(process.env.WAITING ?? 40);
const SEED = Number(process.env.SEED ?? 20261229);
for (const [part, what, made] of [[0, "programs that wait", waiting], [1, "other programs that wait", waiting], [2, "long chains of values that wait", chaining]] as const) test(`${what}, made at random, do what they do on both kernels`, async () => {
  const below = chance(SEED + part);
  const ends: Record<string, number> = {};
  let [lines, asked, done, differ, runs, otherWay] = [0, 0, 0, 0, 0, 0];
  type Did = { readonly lines: readonly string[]; readonly how: { readonly kind: string }; readonly asked: readonly string[] };
  const sorted = (did: Did) => [[...did.lines].sort(), did.how.kind, [...did.asked].sort()];
  for (let i = 0; i < RANDOM; i++) {
    const text = made(below);
    const alone = await ran(text, "machine", 200_000);
    // What does not end soon is left out.
    if (alone.did.how.kind === "limit") continue;
    try {
      const other = (await ran(text, "reference", 200_000)).did;
      // The two kernels do not write what waits apart from one another in one order always: that is Allegro's (proposals/README.md).
      // It may find a refutation sooner than the machine, and then writes less. It evaluates on the host's stack, which a long chain may not fit.
      if (alone.did.how.kind === "completed" && other.how.kind !== "limit") assert.deepEqual(sorted(other), sorted(alone.did), "reference");
      for (const v of ["compiled", "late", "deep", "checking", "stumbling"] satisfies Variant[]) {
        const { did } = await ran(text, v);
        // Where one answer lets two parts go on that have nothing to do with one another, compiled code may ask for what they wait for in another order. Lines are written in that of one of the kernels.
        const written = (d: Did) => JSON.stringify([d.lines, d.how]);
        runs++;
        if (JSON.stringify(did) !== JSON.stringify(alone.did)) otherWay++;
        assert.deepEqual([...did.asked].sort(), [...alone.did.asked].sort(), v);
        if (written(did) !== written(other)) assert.deepEqual([did.lines, did.how], [alone.did.lines, alone.did.how], v);
      }
    } catch (e) {
      if (process.env.ALL === undefined) throw new Error(`program ${i}:\n${text}\n${(e as Error).message}`, { cause: e });
      console.log(`program ${i}:\n${text}\n${(e as Error).message}`);
      differ++;
    }
    done++;
    lines += alone.did.lines.length;
    asked += alone.did.asked.length;
    ends[alone.did.how.kind] = (ends[alone.did.how.kind] ?? 0) + 1;
  }
  console.log(`${done} programs, ${lines} lines, ${asked} waits and requests, ${otherWay} of ${runs} runs in another order than on the machine, ends ${JSON.stringify(ends)}`);
  assert.equal(differ, 0);
  assert.ok(otherWay <= runs / 50);
  assert.ok(done >= RANDOM / 2 && lines >= RANDOM * 2 && asked >= RANDOM);
});

test("a list read after a wait, step by step, is not gone through from its start for each step", async () => {
  const text = (n: number): string => `${HEAD}l(n, a) => if n == 0 then a else l(n - 1, {v: n, next: a})\nc(s, n, k) => if k == 0 then n else c(s.next, n + s.v % 3, k - 1)\nx = l(${n}, {})\noutput.write(int.text(c(x, timer.wait(3), ${n})))`;
  await same(text(60), 200);
  const time = async (variant: "machine" | "compiled"): Promise<number> => {
    const from = performance.now();
    assert.equal((await ran(text(3_000), variant)).did.lines.length, 1);
    return performance.now() - from;
  };
  await time("compiled");
  // It took about 60 times as long as on the machine, and takes about twice as long.
  const [alone, calling] = [await time("machine"), await time("compiled")];
  assert.ok(calling < 12 * alone, `${calling} ms, and ${alone} ms on the machine alone`);
});

test("a structure nothing has read yet, beside a chain of values that wait, is asked for first, and then the wait alone", async () => {
  const read = "rd(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (z + s.v) % 1009)\n";
  for (const [what, make] of [
    ["one built from its end", "mk(n, a) => if n == 0 then a else mk(n - 1, {v: n, next: a})\nx = mk(400, {})"],
    ["one built as it is read", "mk(n) => if n == 0 then {} else {v: n, next: mk(n - 1)}\nx = mk(400)"],
    ["one without end", "mk(n) => {v: n, next: mk(n + 1)}\nx = mk(1)"],
  ] as const) {
    const r = await agree(`${make}\n${read}say(rd(x, 400, timer.wait(3)))\nsay(rd(x, 400, 1))`, 1.5, 1500);
    assert.equal(r.end.kind, "completed", what);
    // It was asked about each entry once or twice, and answered next to none.
    const { asked } = (await ran(`${HEAD}${make}\n${read}say(rd(x, 400, timer.wait(3)))`, "compiled")).entered!;
    assert.ok(asked < 100, `${what}: ${asked} questions`);
  }
  // What is wrong with it is found when the machine finds it: at once, and not after the wait.
  for (const text of [
    `mk(n) => if n == 0 then {} else {v: 9 / (n - 5), next: mk(n - 1)}\n${read}say(1)\nsay(rd(mk(40), 40, timer.wait(3)))\nsay(timer.wait(1))`,
    `mk(n, a) => if n == 0 then a else mk(n - 1, {v: 9 / (n - 5), next: a})\n${read}say(1)\nsay(rd(mk(40, {}), 39, timer.wait(3)))\nsay(timer.wait(1))`,
    `told(n) =>\n  say(n)\n  n\nmk(n) => if n == 0 then {} else {v: told(n), next: mk(n - 1)}\n${read}say(rd(mk(12), 12, timer.wait(3)))\nsay(timer.wait(1))`,
    `mk(n) => if n == 0 then {} else {v: timer.wait(n), next: mk(n - 1)}\n${read}say(rd(mk(12), 12, timer.wait(3)))\nsay(timer.wait(1))`,
    `ok(n) =>\n  claim(n > 0)\n  n\nmk(n) => if n == 0 then {} else {v: ok(n), next: mk(n - 1)}\n${read}say(rd(mk(12), 12, timer.wait(3)))\nsay(timer.wait(1))`,
  ]) await agree(text, 3);
});

test("a chain of functions each made around the last is compiled one by one, and not each with all it holds", async () => {
  const mk = "mk(n, f) => if n == 0 then f else mk(n - 1, (x) => f((x * 3 + n) % 1009))\n";
  const comp = "comp(f, g) => (x) => f(g(x))\nmk(n, f) => if n == 0 then f else mk(n - 1, comp((x) => (x * 3 + n) % 1009, f))\n";
  // More than are compiled into what holds them, and fewer.
  for (const n of [5, 9, 40]) for (const make of [mk, comp]) for (const body of [
    "f = mk(N, (x) => x)\nsay(f(1))\nsay(f(2))",
    "f = mk(N, (x) => x)\nsay(f(timer.wait(3)))\nsay(f(timer.wait(1)))",
    "f = mk(N, (x) => 9 / (x - x))\nsay(1)\nsay(f(timer.wait(3)))",
    "told(x) =>\n  say(x)\n  x\nf = mk(N, told)\nsay(f(4) + f(timer.wait(2)))",
    "ok(x) =>\n  claim(x > 0 - 1)\n  x\nf = mk(N, ok)\nsay(f(4) + f(timer.wait(2)))",
    "no(x) =>\n  claim(x < 0)\n  x\nf = mk(N, no)\nsay(3)\nsay(f(4))",
    "o = {f: mk(N, (x) => x + timer.wait(2)), l: [mk(N, (x) => x)]}\ng = o.l[0]\nh = o.f\nsay(g(3) + h(4))",
    "go(i, a) => if i == 0 then a else\n    f = mk(N, (x) => x + i)\n    go(i - 1, f(a + timer.wait(i)))\nsay(go(4, 1))",
  ]) await agree(make + body.replaceAll("N", String(n)), 3, 1500);
  const text = `${HEAD}${mk}f = mk(1600, (x) => x)\nsay(f(timer.wait(3)))`;
  const time = async (variant: Variant, what = text): Promise<number> => {
    const from = performance.now();
    assert.equal((await ran(what, variant)).did.lines.length, 1);
    return performance.now() - from;
  };
  await time("compiled");
  // It took about 40 times as long as on the machine, and takes two to three times as long.
  const [alone, calling] = [await time("machine"), await time("compiled")];
  assert.ok(calling < 12 * alone, `${calling} ms, and ${alone} ms on the machine alone`);
  // So it is where one that is made stands in the body of another: 18 times as long, and about 5 times.
  const held = `${HEAD}${comp}go(s, i, a) => if i == 0 then a else\n    t = timer.wait(i)\n    go(s, i - 1, s((a + t) % 1009))\nsay(go(mk(1200, (x) => x), 4, 0))`;
  const [apart, over] = [await time("machine", held), await time("late", held)];
  assert.ok(over < 11 * apart, `${over} ms, and ${apart} on the machine alone`);
});

test("a long text that stands in each value of a chain goes back as it is", async () => {
  const long = "mk(n, a) => if n == 0 then a else mk(n - 1, a ++ \"abc\")\nrd(t, k, z) => if k == 0 then z else rd(t, k - 1, (z + bits.length(bits.slice(t, k * 8 - 8, k * 8)) * k) % 1009)\n";
  await agree(`${long}t = mk(60, "")\nsay(rd(t, 60, timer.wait(3)))\noutput.write(t)`, 1.5, 1500);
  await agree(`${long}go(i, a, t) => if i == 0 then {a: a, t: t, u: [t, t ++ "x"]} else go(i - 1, rd(t, 9, (a + timer.wait(i)) % 1009), t ++ "z")\nr = go(6, 1, mk(40, ""))\nsay(r.a)\noutput.write(r.t)\noutput.write(r.u[1])\noutput.write(r.u[0])`, 1.5, 1500);
});

test("what stands in a structure that several read is performed once, and its claims are counted once", async () => {
  const defs = `told(x) =>\n  say(x)\n  x\nok(x) =>\n  claim(x > 0 - 9)\n  x\nvia(f, x) => f(x)\nrd(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (z * 3 + s.v) % 1009)\n`;
  const list = "mk(n) => if n == 0 then {} else {v: ACT, next: mk(n - 1)}\nx = mk(N)\n";
  for (const act of ["timer.wait(n % 4)", "told(n)", "ok(n)", "if n % 6 == 0 then told(n) else n"]) for (const n of [2, 4, 9]) for (const [what, text] of [
    // Read as a value of the program, compiled code had one of its own beside the machine's.
    ["by two functions that are values", `${list}say(via((q) => rd(q, N, timer.wait(2)), x) + via((q) => rd(x, N, q), timer.wait(4)))`],
    ["once before a wait, and once after", `${list}say(rd(x, N, timer.wait(2)) + via((q) => rd(x, N, q), timer.wait(4)))`],
    ["at one line after another", `${list}say(rd(x, N, timer.wait(2)))\nsay(via((q) => rd(x, N, q), 1))\nsay(rd(x, N, 1))`],
    // Tried as what a loop starts from, it was made there and again on the machine.
    ["through another structure", `mk(n) => {v: ACT, next: mk(n + 1)}\no = {a: mk(1), b: timer.wait(4)}\ng(o) => rd(o.a, N, o.b)\nsay(g(o))\nsay(g({a: o.a, b: timer.wait(2)}))`],
    // What of a value only some turns need, and another reads as a value of the program.
    ["by one that needs it at some turns", `${list}rz(s, k, z) => if k == 0 then z else rz(s.next, k - 1, if z % 5 == 0 then z + 1 else (z * 3 + s.v) % 1009)\nsay(via((q) => rz(q, N, timer.wait(2)), x) + via((q) => rz(x, N, q), timer.wait(4)))`],
    ["of an endless one, at each turn of a loop that writes", `mk(n) => {v: ACT, next: mk(n + 1)}\ngo(s, i, a) => if i == 0 then a else\n    t = told(i)\n    go(s, i - 1, rd(s, 3, (a + t) % 1009))\nsay(go(mk(1), 4, 0))`],
    ["at each turn of a loop", `${list}go(s, i, a) => if i == 0 then a else\n    t = told(i)\n    go(s, i - 1, rd(s, N, (a + t) % 1009))\nsay(go(x, 4, 0))`],
    ["made at each turn", `mk(n, a) => if n == 0 then a else mk(n - 1, {v: ACT, next: a})\ngo(i, a) => if i == 0 then a else\n    s = mk(N, {})\n    t = timer.wait(i)\n    go(i - 1, rd(s, N, (a + t) % 1009))\nsay(go(3, 0))`],
    ["in functions made around each other", `comp(f, g) => (x) => f(g(x))\nmk(n, f) => if n == 0 then f else mk(n - 1, comp((x) => (x + (ACT)) % 1009, f))\no = {a: mk(N, (x) => ok(x)), b: ok(timer.wait(2))}\ng(o) => via(o.a, o.b)\nsay(g(o))\nsay(g({a: o.a, b: ok(timer.wait(2))}))`],
  ] as const) try {
    await agree(defs + text.replaceAll("ACT", act).replace(/\bN\b/g, String(n)), 3, 1500);
  } catch (e) {
    throw new Error(`${what}, ${act}, ${n}: ${(e as Error).message}`, { cause: e });
  }
});

test("where a probe finds the host's stack full, the run begins again as code for deep recursion", async () => {
  // Else each value above went all the way down again, for its own probe to find the same: 2 to 4 s for 1,200 of them, for what else took 0.1 s, and only now and then, as it rests on what the host did before.
  const read = `${HEAD}mk(n) => {v: n, next: mk(n + 1)}\nx = mk(1)\nrd(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (z + s.v) % 1009)\n`;
  // Read once, the outermost probe tells, as code for deep recursion where there is no room. In a loop, one further in finds none.
  for (const [text, again] of [[`${read}say(rd(x, 40, timer.wait(3)))`, 0], [`${read}go(i, a) => if i == 0 then a else go(i - 1, rd(x, 40, (a + timer.wait(i)) % 1009))\nsay(go(3, 0))`, 1]] as const) {
    const [alone, crowded, roomy] = [await ran(text, "machine"), await ran(text, "crowded"), await ran(text, "compiled")];
    assert.deepEqual([crowded.did, crowded.deepened, roomy.deepened, crowded.entered!.asked], [alone.did, again, 0, roomy.entered!.asked]);
  }
});

test("a loop that waits, and goes far into what waits only at its end, goes through that once to find the wait and once for the answer", async () => {
  // It went through each of four chains three times, for nothing: as it was, as code for deep recursion, and as code that takes nothing for pure. Each run that does not fit on the host's stack is run again once.
  const text = `${HEAD}comp(f, g) => (x) => f(g(x))\nmk(n, f) => if n == 0 then f else mk(n - 1, comp((x) => (x * 3 + n) % 1009, f))\ngo(i, a) => if i == 0 then a else\n    s = mk(3000, (x) => x)\n    t = timer.wait(i)\n    go(i - 1, s((a + t) % 1009))\nsay(go(4, 0))`;
  const [alone, calling] = [await ran(text, "machine"), await ran(text, "usual")];
  assert.deepEqual(calling.did, alone.did);
  assert.ok(calling.deepened <= 8 && calling.entered!.asked < 30, JSON.stringify([calling.deepened, calling.entered]));
});

test("where several refuse once what they all wait for is there, the machine's reason is given", async () => {
  // Compiled code said that the value was all the call needed. So it was, but the machine starts both sides of each sum, and goes on with them in an order of its own.
  const reads = "rt(t, k, z) => if k == 0 then z else rt(t, k - 1, (z + bits.length(bits.slice(t, k * 8 - 8, k * 8)) * k) % 1009)\nmk(n, a) => if n == 0 then a else mk(n - 1, a ++ int.text(timer.wait(n % 4)))\n";
  for (const call of ["o = {a: mk(20, \"\"), b: 1}\ng(o) => rt(o.a, 12, o.b)\nsay(g(o))", "g(a, b) => rt(a, 12, b)\nsay(g(mk(20, \"\"), 1))", "x = mk(20, \"\")\nsay(rt(x, 12, bits.length(x)))"]) {
    const alone = await ran(`${HEAD}${reads}${call}`, "machine");
    assert.equal(alone.did.how.kind, "refuted");
    for (const variant of ["compiled", "deep", "late", "usual"] as const) assert.deepEqual((await ran(`${HEAD}${reads}${call}`, variant)).did, alone.did, `${variant}: ${call}`);
  }
});

test("what follows may read the value that the first part of `then` is still working out", async () => {
  // While the first waits, the machine looks ahead at the second. It took a value in the midst of being worked out for one that needs itself, and refuted a correct program. Compiled code asks for such values more often.
  const v = "v = 3 + timer.wait(1)\n";
  for (const [text, lines] of [
    [`${v}say(then(v, 100 / v))`, ["25"]],
    [`f(v) => then(w(2, w(3, v)), 100 / v) + 100 / v\n${v}say(f(v))`, ["50"]],
    [`rs(v, k, z) => if k == 0 then z else rs(v, k - 1, then(w(2, v), v) + 1)\n${v}say(rs(v, 2, 0))`, ["5"]],
    [`${v}u = then(v, timer.wait(v))\nsay(then(u, then(then(u, v), u + v)))`, ["8"]],
    // One that does need itself has no value still.
    ["n = then(timer.wait(1), n + 1)\nsay(n)", []],
    ["v = timer.wait(1) + 3\nn = then(v, n + v)\nsay(n)", []],
    ["n = then(3 + timer.wait(1), m)\nm = n + 1\nsay(then(m, n))", []],
  ] as const) for (const variant of ["machine", "reference", "compiled", "deep", "late", "usual"] as const) {
    const { did } = await ran(HEAD + text, variant);
    assert.deepEqual([did.lines, did.how.kind], [lines, lines.length > 0 ? "completed" : "refuted"], `${variant}: ${text}`);
    if (lines.length === 0) assert.match((did.how as { reason?: string }).reason ?? "", /needs itself/);
  }
});

test("work on what waits, turn after turn, is not left to the machine, nor tried again and again before it is there", async () => {
  for (const [what, body, turn] of [
    ["a call", "    go(i - 1, w(20, a + t))", 3],
    ["two, one after the other", "    b = w(20, a + t)\n    c = w(20, b + t)\n    go(i - 1, (c * 3 + b) % 1009)", 6],
    ["one in the other", "    go(i - 1, w(20, w(20, a + t)))", 4],
    ["one that two read", "    b = w(20, a + t)\n    go(i - 1, (b * 3 + b) % 1009)", 4],
  ] as const) {
    const text = (n: number): string => `${HEAD}go(i, a) => if i == 0 then a else\n    t = timer.wait(i)\n${body}\nsay(go(${n}, 1))`;
    await same(text(30), 200);
    const alone = await ran(text(300), "machine");
    // All calls are open before the first is answered. What they cost was taken for a loss, and the machine then asked about 20 times for each call at each turn.
    const usual = await ran(text(300), "usual");
    assert.deepEqual(usual.did, alone.did, what);
    assert.ok(usual.entered!.asked < 300 * turn + 50, `${what}: ${usual.entered!.asked} questions`);
    // Each turn tried all turns before it, to the last step it may.
    for (const variant of ["compiled", "deep"] as const) {
      const { did, tried } = await ran(text(300), variant);
      assert.deepEqual(did, alone.did, `${what}, ${variant}`);
      assert.ok(tried[0] < 300 * 8 && tried[1] < 300 * 200, `${what}, ${variant}: ${tried[0]} tries, ${tried[1]} steps`);
    }
  }
});

test("a list read with one wait, or with a sum of two, is gone through a few times in full, and not handed to the machine turn by turn", async () => {
  const lists = {
    "built from its end": ["mk(n, a) => if n == 0 then a else mk(n - 1, {v: n, next: a})", "mk(N, {})", "rd(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (z + s.v) % 1009)"],
    "built as it is read": ["mk(n) => if n == 0 then {} else {v: n, next: mk(n - 1)}", "mk(N)", "rd(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (z + s.v) % 1009)"],
    "entries by place": ["mk(n, a) => if n == 0 then a else mk(n - 1, put(a, [], n))", "mk(N, [])", "rd(l, k, z) => if k == 0 then z else rd(l, k - 1, (z + l[k - 1]) % 1009)"],
    "a text": ["mk(n, a) => if n == 0 then a else mk(n - 1, a ++ \"ab\")", "mk(N, \"\")", "rd(t, k, z) => if k == 0 then z else rd(t, k - 1, (z + bits.length(bits.slice(t, k * 8 - 8, k * 8))) % 1009)"],
    "read by two in turns": ["mk(n) => if n == 0 then {} else {v: n, next: mk(n - 1)}", "mk(N)", "rd(s, k, z) => if k == 0 then z else rb(s.next, k - 1, (z + s.v) % 1009)\nrb(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (s.v * 3 + z) % 1009)"],
  };
  // Before, what each turn made of the wait went to the machine by itself. `asks`: so often it asks compiled code at most. `steps`: the machine's own, as a share of what it takes alone.
  for (const [what, [make, made, read]] of Object.entries(lists)) for (const [where, body, asks, steps] of [
    ["one wait", `x = ${made}\nsay(rd(x, N, timer.wait(3)))`, 4, 0.145],
    ["an entry", `o = {a: ${made}, b: timer.wait(2)}\ng(o) => rd(o.a, N, o.b)\nsay(g(o))`, 5, 0.145],
    ["an entry, once worked out and once not", `o = {a: ${made}, b: 7}\nf(o) => rd(o.a, N, o.b)\nsay(f(o))\nsay(f({a: o.a, b: timer.wait(1)}))`, 8, 0.135],
    ["a sum of two, of a list held by the loop", `go(s, i, a) => if i == 0 then a else\n    t = timer.wait(i)\n    go(s, i - 1, rd(s, N, (a + t) % 1009))\nsay(go(${made}, 4, 0))`, 13, 0.125],
    ["a sum of two, turn after turn", `go(i, a) => if i == 0 then a else\n    s = ${made}\n    t = timer.wait(i)\n    go(i - 1, rd(s, N, (a + t) % 1009))\nsay(go(4, 0))`, 15, 0.095],
  ] as const) {
    const text = (n: number): string => `${HEAD}${make}\n${read}\n${body}`.replace(/\bN\b/g, String(n));
    await same(text(40), 400);
    const [alone, calling] = [await ran(text(700), "machine"), await ran(text(700), "compiled")];
    assert.deepEqual(calling.did, alone.did, `${what}, ${where}`);
    const e = calling.entered!;
    // Two functions that call each other take a few more.
    const [most, share] = what === "read by two in turns" ? [asks + 3, steps + 0.045] : [asks, steps];
    assert.ok(e.asked <= most, `${what}, ${where}: ${e.asked} questions`);
    assert.ok(calling.steps < alone.steps * share, `${what}, ${where}: ${calling.steps} steps, and ${alone.steps} on the machine alone`);
  }
  // A chain this long does not fit on the host's stack.
  const long = `${HEAD}mk(n) => if n == 0 then {} else {v: n, next: mk(n - 1)}\nx = mk(9000)\nrd(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (z + s.v) % 1009)\nsay(rd(x, 9000, timer.wait(3)))`;
  const [alone, calling] = [await ran(long, "machine"), await ran(long, "compiled")];
  assert.deepEqual(calling.did, alone.did);
  assert.ok(calling.entered!.asked <= 6, `${calling.entered!.asked} questions`);
});

test("functions put together by another are gone through in full, used once or beside a wait, and not handed to the machine link by link", async () => {
  const chains = {
    "made around the last": ["mk(n, f) => if n == 0 then f else mk(n - 1, (x) => f((x + n) % 1009))", "mk(N, (x) => x)", "rd(f, z) => f(z)"],
    "put together by another": ["comp(f, g) => (x) => f(g(x))\nmk(n, f) => if n == 0 then f else mk(n - 1, comp((x) => (x * 3 + n) % 1009, f))", "mk(N, (x) => x)", "rd(f, z) => f(z)"],
    "that call one more": ["inc(x) => x + 1\ncomp(f, g) => (x) => f(g(x))\nmk(n, f) => if n == 0 then f else mk(n - 1, comp((x) => inc(x * 3 + n) % 1009, f))", "mk(N, (x) => x)", "rd(f, z) => f(z)"],
    "in structures": ["comp(o, g) => {f: (x) => o.f(g(x))}\nmk(n, o) => if n == 0 then o else mk(n - 1, comp(o, (x) => (x * 3 + n) % 1009))", "mk(N, {f: (x) => x})", "rd(o, z) => o.f(z)"],
  };
  for (const [what, [make, made, read]] of Object.entries(chains)) for (const [where, body, asks] of [
    ["used once", `say(rd(${made}, 1))`, 5],
    ["used twice", `f = ${made}\nsay(rd(f, 1))\nsay(rd(f, 2))`, 9],
    ["one wait", `f = ${made}\nsay(rd(f, timer.wait(3)))`, 5],
    ["a sum of two, turn after turn", `go(i, a) => if i == 0 then a else\n    f = ${made}\n    t = timer.wait(i)\n    go(i - 1, rd(f, (a + t) % 1009))\nsay(go(4, 0))`, 19],
  ] as const) {
    const text = (n: number): string => `${HEAD}${make}\n${read}\n${body}`.replace(/\bN\b/g, String(n));
    await same(text(12), 400);
    for (const variant of ["compiled", "usual"] as const) for (const n of [60, 1500]) {
      const [alone, calling] = [await ran(text(n), "machine"), await ran(text(n), variant)];
      assert.deepEqual(calling.did, alone.did, `${what}, ${where}`);
      assert.ok(calling.entered!.asked <= asks, `${what}, ${where}, ${variant}: ${calling.entered!.asked} questions for ${n}`);
      assert.ok(calling.steps < alone.steps / 2, `${what}, ${where}, ${variant}: ${calling.steps} steps for ${n}, and ${alone.steps} on the machine alone`);
    }
  }
});

test("a function that is a value, and is given a wait more than once or is waited for itself, refuses for the machine's reason", async () => {
  const fs = ["(a, b) => 100 / (a - 3) + bits.length(bits.slice(\"a\", b, 20))", "(a, b) => bits.length(bits.slice(\"a\", b, 20)) + 100 / (a - 3)", "(a, b) => w(20, a) + 100 / (b - 3)", "(a, b) => if b == 3 then 100 / (a - 3) else a", "(a, b) => then(say(a), 100 / (b - 3))", "(a, b) => claim(a + b < 3)"];
  for (const f of fs) for (const call of ["say(via(F, timer.wait(3)))", "via(F, timer.wait(3))", "say(via(if timer.wait(3) == 3 then F else (a, b) => a, 3))", "x = timer.wait(3)\nsay(via(F, x) + via((a, b) => 7 / (a - b), x))", "x = timer.wait(3)\nsay(one(via, F, x))"]) {
    const text = `${HEAD}via(f, x) => f(x, x + 0)\none(v, f, x) => v((a, b) => f(a, b), x)\n${call.replace("F", f)}`;
    const alone = await ran(text, "machine");
    for (const variant of ["compiled", "deep", "late", "usual", "crowded"] as const) assert.deepEqual((await ran(text, variant)).did, alone.did, `${variant}: ${call} ${f}`);
  }
});

test("a claim rests on what a function that is used again was made with, also where it went back put off", async () => {
  // `int.sub` is read only where the functions are made, by the first line that uses them.
  const head = `${HEAD}comp(f, g) => (x) => f(g(x))\nap(f, x) => f(x)\nmk(n) => if n == 0 then (x) => 7 else comp((x) => x + x, mk(n - 1))\ng(o) => ap(o.a, o.b)\n`;
  for (const n of [1, 2, 9]) for (const body of [
    `o = {a: mk(${n}), b: timer.wait(2)}\nsay(g(o))\nsay(g({a: o.a, b: 1}))`,
    `o = {a: mk(${n}), b: 2}\nsay(g(o))\nsay(g({a: o.a, b: 1}))\nsay(g({a: o.a, b: timer.wait(1)}))`,
    `f = mk(${n})\nsay(ap(f, timer.wait(1)))\nsay(ap(f, 1))\nsay(f(2))`,
    `h(n) => {f: mk(n), v: n}\nu(o, z) => o.f(z)\no = h(${n})\nsay(o.v)\nsay(u(o, 1))\nsay(u(o, 2))\nsay(u(o, timer.wait(1)))`,
    `pick(n) => if n - 2 == 0 then (x) => x else (x) => then(x, x)\nh(n) => {f: pick(n), v: n}\nu(o, z) => o.f(z)\no = h(${n})\nsay(o.v)\nsay(u(o, 1))\nsay(u(o, 2))\nsay(u(o, timer.wait(1)))`,
    `f = mk(${n})\nh = comp(f, f)\nsay(ap(h, timer.wait(1)))\nsay(ap(comp(h, f), 1))\nsay(ap(f, 3))`,
  ]) {
    const alone = await ran(head + body, "machine");
    for (const variant of ["compiled", "deep", "late", "usual", "checking", "stumbling", "crowded"] as const) {
      const it = await ran(head + body, variant);
      assert.deepEqual(it.did, alone.did, `${variant}: ${body}`);
      assert.deepEqual(claimsDiffer(alone.claims, it.claims), [], `${variant}: ${body}`);
    }
  }
});

test("a function that compiled code made and was given back is handed on as that function", async () => {
  // The machine took it for something else, and refuted the program: 20 and more, where it took calls over that were open.
  const head = `${HEAD}told(x) =>\n  say(x)\n  x\nboth(f, g) => (x) => (f(x) + g(x)) % 1009\nap(f, x) => f(x)\nvia(f, x) => f(x)\nmk(n, f) => if n == 0 then f else mk(n - 1, both(f, (x) => 9 / (x - 2)))\n`;
  for (const n of [1, 8, 20, 30, 60]) for (const [a, b] of [["ap(q, 1)", "told(4)"], ["ap(q, 1)", "timer.wait(4)"], ["q(1)", "told(4)"]]) {
    const body = `x = mk(${n}, (x) => 7)\nsay(via((q) => ${a}, x) + via((q) => ap(x, q), ${b}))\nsay(ap(x, 1))`;
    const alone = await ran(head + body, "machine");
    assert.equal(alone.did.how.kind, "completed");
    for (const variant of ["compiled", "deep", "late", "usual", "checking", "stumbling"] as const) {
      const it = await ran(head + body, variant);
      assert.deepEqual(it.did, alone.did, `${variant}: ${body}`);
      assert.deepEqual(claimsDiffer(alone.claims, it.claims), [], `${variant}: ${body}`);
    }
  }
});

test("what an argument rests on is told also where it was worked out while another was waited for", async () => {
  const head = `${HEAD}as(x) =>\n  assume(x > 0)\n  x\nok(x) => claim(x > 0)\nf(z) => z * 2\ng(k, z) => if k == 0 then z else g(k - 1, z)\n`;
  const names = (claims: readonly { readonly restsOn: readonly unknown[] }[]): Set<string> => new Set(claims.flatMap((c) => c.restsOn.map((r) => { const { kind, name } = r as { kind: string; name?: string }; return name ?? kind; })));
  for (const [t1, t2] of [[1, 2], [2, 1], [1, 1]]) for (const [body, rests] of [
    [`ok(f(timer.wait(${t1})) + g(1, timer.wait(${t2})))`, "int.mul"],
    [`ok((timer.wait(${t1}) * 2) + (timer.wait(${t2}) + 1))`, "int.mul"],
    [`say(f(timer.wait(${t1})) + g(5, timer.wait(${t2})))`, "int.mul"],
    [`ok((if timer.wait(${t1}) > 0 then as(2) else 1) + (if timer.wait(${t2}) > 0 then 1 else 2))`, "assumption"],
  ]) for (const variant of ["machine", "compiled", "deep", "late", "usual", "checking"] as const) {
    const it = await ran(head + body, variant);
    assert.equal(it.did.how.kind, "completed");
    assert.ok(names(it.claims).has(rests), `${variant}: ${body} does not rest on ${rests}`);
    // The claim in `ok` is no stronger than what it rests on.
    if (rests === "assumption") assert.ok(it.claims.every((c) => c.decided === 0), `${variant}: ${body} is told as decided`);
  }
});

test("where a program is refuted beside a wait, the claims told are those the machine came to", async () => {
  // Each part claims. The machine comes to them in turn, and to none after the one that is not true: no later one is to be asked for ahead.
  const head = `${HEAD}no(x) =>\n  claim(x != 7)\n  x\nrd(s, k, z) => if k == 0 then z else rd(s.next, k - 1, (z + s.v) % 1009)\nmk(n, a) => if n == 0 then a else mk(n - 1, {v: no(n), next: a})\nup(n) => {v: no(n), next: up(n + 1)}\n`;
  for (const n of [8, 9, 14, 30]) for (const body of [
    `x = mk(${n}, {})\nsay(rd(x, ${n}, timer.wait(1)))`,
    `x = up(1)\nsay(rd(x, ${n}, timer.wait(1)))\nsay(rd(x, ${n}, 1))`,
    `o = {a: mk(${n}, {}), b: timer.wait(1)}\ng(o) => rd(o.a, ${n}, o.b)\nsay(g(o))`,
    `go(s, i, a) => if i == 0 then a else\n    t = timer.wait(i)\n    go(s, i - 1, rd(s, ${n}, (a + t) % 1009))\nsay(go(mk(${n}, {}), 4, 0))`,
  ]) {
    const alone = await ran(head + body, "machine");
    assert.equal(alone.did.how.kind, "refuted");
    for (const variant of ["compiled", "deep", "late", "usual", "checking"] as const) {
      const it = await ran(head + body, variant);
      assert.deepEqual(it.did, alone.did, `${variant}: ${body}`);
      assert.deepEqual(claimsDiffer(alone.claims, it.claims), [], `${variant}: ${body}`);
    }
  }
});

test("what stands in a chain of functions comes when it does on the machine", async () => {
  const head = "told(x) =>\n  say(x)\n  x\nok(x) =>\n  claim(x > 0 - 9)\n  x\nno(x) =>\n  claim(x != 3)\n  x\ncomp(f, g) => (x) => f(g(x))\n";
  for (const link of ["(x * 3 + n) % 1009", "told(x)", "ok(x)", "no(x)", "x + 100 / (n - 2)", "x + 100 / (x - 4)", "x + timer.wait(n)", "then(told(n), x)", "then(x, n)", "n", "if n == 2 then 5 else x", "if x == 3 then told(x) else x + 1", "x + x", "timer.wait(x)", "x.v"])
    for (const put of ["comp((x) => LINK, f)", "comp(f, (x) => LINK)", "(x) => f(x) + LINK"]) await agree(`${head}mk(n, f) => if n == 0 then f else mk(n - 1, ${put.replace("LINK", link)})\nf = mk(4, (x) => x)\nsay(5)\nsay(f(timer.wait(3)))\nsay(f(1))\nsay(timer.wait(1))`, 3);
});

test("what stands beside a value that waits, in a loop or in what it calls, comes when it does on the machine", async () => {
  const x = "l(n) => if n == 0 then {v: 0, next: {}} else {v: n, next: l(n - 1)}\ntold(x) =>\n  say(x)\n  x\nok(x) =>\n  claim(x > 0 - 9)\n  x\nno(x) =>\n  claim(x != 3)\n  x\nh(b, z) => (z * 2 + b) % 1009\n";
  for (const each of [
    "(z + 100 / (k - 2)) % 1009", "(z + told(s.v)) % 1009", "(z + ok(s.v)) % 1009", "(z + no(s.v)) % 1009", "(z + timer.wait(k)) % 1009", "(z + s.w) % 1009", "(z + 9 / (z - 3)) % 1009", "h(100 / (k - 2), z)", "h(told(k), z)", "h(k, told(z))",
    "h(s.v, h(k, z))", "h(z, z)", "(if k == 2 then 5 else z)", "(if z > 20 then z - 20 else z + s.v)", "told(z)", "no(z)", "z",
  ]) for (const end of ["z", "z + 1 / (k - 0)", "7"]) await agree(`${x}rd(s, k, z) => if k == 0 then ${end} else rd(s.next, k - 1, ${each})\nsay(5)\nsay(rd(l(5), 4, timer.wait(3)))\nsay(timer.wait(1))`, 3);
  for (const read of [
    "rd(s, k, z) => if k == 0 then z else (rd(s.next, k - 1, z) + s.v) % 1009", "rd(s, k, z) => if k == 0 then z else (told(s.v) + rd(s.next, k - 1, z)) % 1009", "rd(s, k, z) => if k == 0 then z else (rd(s.next, k - 1, z) + 100 / (k - 2)) % 1009",
    "rd(s, k, z) => if k == 0 then z else (rd(s.next, k - 1, z) + rd(s.next, k - 1, 1)) % 1009", "rd(s, k, z) => if k == 0 then z else (rd(s.next, k - 1, z) + rd(s.next, k - 1, z)) % 1009",
    "rd(s, k, z) =>\n  q(i, a) => if i == 0 then a else q(i - 1, (a + s.v) % 1009)\n  if k == 0 then z else rd(s.next, k - 1, q(3, z))",
    "rd(s, k, z) => if k == 0 then z else rc(s.next, k - 1, (z + s.v) % 1009)\nrc(s, k, z) => if k == 0 then z + 100 / (k - 0) else rd(s.next, k - 1, z * 3 % 1009)",
  ]) await agree(`${x}${read}\nsay(5)\nsay(rd(l(5), 4, timer.wait(3)))\nsay(rd(l(5), 3, timer.wait(1) + timer.wait(2)))`, 3);
});

test("a structure that holds what waits is looked into for the entry that is read, and what that entry does is not missed", async () => {
  const x = "told(x) =>\n  say(x)\n  x\nrd(k, z, y) => if k == 0 then z + y else rd(k - 1, (z * 3 + k) % 1009, y)\n";
  for (const o of ["{a: 5, b: timer.wait(2)}", "{a: timer.wait(1), b: 5}", "{a: told(5), b: timer.wait(2)}", "{a: timer.wait(1), b: timer.wait(2)}", "{a: {a: told(4), b: 1}.a, b: {a: timer.wait(3), b: 2}.b}"]) {
    for (const read of ["o.a", "q.a", "p.o.a", "p.o.b", "l[0]", "l[1]", "ch(3, o).a", "ch(3, o).b"]) {
      await agree(`${x}ch(n, o) => if n == 0 then o else ch(n - 1, {a: o.a + 1, b: o.b + o.b})\no = ${o}\nq = o\np = {o: q, w: timer.wait(1)}\nl = [o.a, o.b]\nsay(7)\nsay(rd(5, ${read}, 1))\nsay(rd(5, 1, ${read}))\nsay(o.b)`, 5);
    }
  }
  for (const f of ["{a: x, b: y}.a", "{a: x, b: y}.b", "{a: {c: x}, b: y}.a.c", "h({a: x, b: y}, 1)", "h({a: y, b: x + 0}, 1)"]) for (const [p, q] of [["told(5)", "timer.wait(2)"], ["timer.wait(2)", "told(5)"], ["told(5)", "1"], ["1", "timer.wait(2)"]]) {
    await agree(`${x}h(o, n) => o.a + n\ng(x, y) => rd(5, 1, ${f})\nto(n, z) => if n == 0 then z else to(n - 1, z)\nsay(7)\nr = g(${p}, ${q})\nsay(r + 1)\nsay(to(4, r))\nsay(g(${q}, ${p}))`, 5);
  }
  // Each reads two entries of the one before, and each of those both of its own. Gone through at each, that would take without end.
  const chain = (n: number): string => `ch(n, s) => if n == 0 then s else ch(n - 1, {a: (s.a + s.b) % 1009, b: (s.b * 3 + s.a) % 1009, w: s.w})\nr = ch(${n}, {a: 1, b: 2, w: timer.wait(1)})\nsay(r.a)\nsay(r.w)\nsay(r.b)`;
  for (const n of [5, 60, 400]) await agree(chain(n), 3);
  // This one took without end, taken over from the machine, when `mayPerform` (reach.ts) was tried with only the entry that is read gone through, and each as often as it is read.
  await agree(`mk(i, s) => if i == 0 then s else mk(i - 1, {a: (s.a + s.t.d) * 7 % 1009, b: (if (if s.l[1] > 1 then s.t.d else s.l[0]) > (s.a + i) % 1009 then s.l[1] * 1 % 1009 else (s.t.d - s.l[0]) % 1009), t: {c: s.b, d: (i - s.a) % 1009}, l: [(i * s.b * s.a) % 1009, 7]})
r = mk(74, {a: 7, b: 7, t: {c: 2, d: 5}, l: [2, 0]})\nsay(r.l[1])\nsay(r.t.c)`, 5);
});
