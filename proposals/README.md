# Proposals to Allegro

What this experiment found that Allegro could use, for that project to carry over by hand. Each patch is against Allegro's `main`
at `7e0a11e8` (2026-12-29), holds its own tests, and applies alone or with the others:

```bash
git apply <this repository>/proposals/look-ahead.patch
```

| | What | Kind | Where | Size |
|---|---|---|---|---|
| 1 | Looking ahead takes steps that double with each name | fault | `look-ahead.patch` | about 40 lines and a test |
| 2 | Each claim hashes its whole module again | speed | `module-digest.patch` | about 20 lines and two tests |
| 3 | SHA-256 in 32-bit integers | speed | `hash.patch` | one file and a test |
| 4 | Compiled code as a third kernel variant | a design to rule on | this repository | large |
| 5 | The launcher goes through everything that waits, for each answer | speed | no patch yet: `waitsFor` in this repository | about 60 lines |
| 6 | In what order independent parts go on after an answer is written nowhere | a question | | |
| 7 | A correct program is refuted: a value that waits is taken for one that needs itself | fault | `then-waits.patch` | about 10 lines and a test |
| 8 | A claim that rests on an assumption is told as decided | fault | `task-rests.patch` | about 10 lines and a test |

1 to 3, 5, 7 and 8 are independent of the compiler. The order proposed is 8, 7, 1, 2, 3, 5; 4 needs a plan of its own.

**Checked, with patches 1 to 3 in:** Allegro's own suite gives 1,530 passed, its 10 `TODO` tests failing as expected, and one failure that is not the patches':
`next/tools/measure.test.ts` needs the package `ts-compiler`, which was not installed here, and fails so without them too. The records made with patch 1 are the same, byte for byte.

## 1. Looking ahead takes steps that double with each name

### Correction

`CLAUDE.md` here said that "every kernel works a refuted value out again for each that reads it". **That was wrong**, which may be why it could not be
reproduced. A refuted value is kept, and reading it again costs nothing. What is worked out again is what the kernel looks over *after* a refutation, and it need not be refuted.
A refutation is not needed either: a claim that waits does the same to a program with nothing wrong in it.

### To see it

`look-ahead/refuted.alg`, with 16 sums:

```
f(x) => x + 1
x0 = f(1)
x1 = x0 + x0
x2 = x1 + x1
...
x16 = x15 + x15
1 / 0
f(x16)
```

This runs it and its variations through an Allegro checkout's own command, in about 15 seconds:

```bash
node proposals/look-ahead/repro.mjs <path of an Allegro checkout, after npm ci>
```

Steps on `main`, and with the patch:

| Allegretto | 4 sums | 8 | 12 | 16 | 16, patched |
|---|---|---|---|---|---|
| `refuted.alg` | 50 | 530 | 8,210 | 131,090 | 36 |
| with `1 / 1` for `1 / 0` | 25 | 29 | 33 | 37 | 37 |
| `x0` from another function | 25 | 29 | 33 | 37 | 37 |
| `waiting.alg`, whose claim waits for a late input | 70 | 554 | 8,238 | 131,122 | 68 |
| the same, with the input there from the start | 27 | 31 | 35 | 39 | 39 |

With 24 sums, `refuted.alg` did not end in 60 seconds, at the pin `0961dd86` and on `main`. Without a budget of steps that is a hang.

**All of these are needed**, so a program that is only near it shows nothing:

- Something refuted, or a claim that waits, and after it a call of a function `f`.
- What that call is given rests on *another call of the same* `f`.
- Between the two, names (or entries of a loop's state) that each read the one before more than once.
- **Allegretto.** The same text in the standard language took 299 steps at every size. Whether another text there does show it is not known.

### Why

- After a refutation the kernel looks over what follows, to report more refutations (`lookAheadGen`, `next/kernel/machine-evaluation.ts`). While a claim waits it does so too (`aheadOf`).
- Looking ahead, a call of a function that is being opened is left a call (`leftAsCall`), so that a loop ends.
- So inside `f(x16)`, `x0 = f(1)` stays a call. `x0` is not known, and neither is any sum that rests on it.
- `lazyGen` marks a value `done` only where it is known. Specializing, one that is not is noted in `m.finals`. Looking ahead has no such note, so each read of `x15` works it out again, and each of those reads `x14` twice.

### The patch

While looking ahead, a value that was worked out and is still not known is noted, with the functions being opened then. It is not worked out again unless something has moved since: a value came to be known,
a function was opened, or one that was being opened no longer is.

The first try had no such condition, and was wrong: a second look can get further, as the first may have opened a call. Answers stayed the same, but in 102 of 3,000 random programs a claim's record did not: some claims that are decided came out as waiting.
This shows it: on `main` the last line is decided, and with the first try it came out as waiting.

```
f(x) => x + 1
y = f(f(0))
1 / 0
y * 1
(if y > f(y) then 1 else 0)
```

With the condition, 3,000 random programs and 2,400 more that wait on two late inputs gave the same lines, the same end, and the same record of every claim, as without the patch. One listed what it rests on in another order.
None took more steps. This was compared on the kernel at the pin, with the same patch.

What is left may still grow with the square of the names, where functions are opened on the way: 2,631 steps for 40 names.

## 2. Each claim hashes its whole module again

The key of a claim's outcome holds the identity of its module (`claimKey`, `identityOf`, `next/kernel/core.ts`). That is worked out from all of the module, for each claim. So the time grows with the square of
the claims written in a module. The patch keeps the digest of a module's function.

A module of `n` lines `a = f(i)`, each with a `claim`, on Allegro's `main` and its own kernel, the median of three runs in one process:

| Claims written | `main` | with 2 | with 3 alone | with both |
|---|---|---|---|---|
| 50 | 262 ms | 27 ms | 112 ms | 23 ms |
| 100 | 965 ms | 58 ms | 409 ms | 41 ms |
| 200 | 3,673 ms | 148 ms | 1,559 ms | 126 ms |

- Every digest, identity and key stays as it was.
- The digest is not kept where the module holds a cell or a value put off, as its content may be another later. A test holds that.
- What grows with the square still: each key looks for its claim from the start of the module (`enclosing`), and hashes the claim's own part.

## 3. SHA-256 in 32-bit integers

`next/kernel/hash.ts` mixes signed and unsigned numbers, so the host leaves integers for floating point. The patch keeps to signed 32-bit integers, takes no array apart in the loops, and makes no copy of what
it is given. It is plain JavaScript still, synchronous, and runs in a browser.

| | `main` | patched |
|---|---|---|
| 1 MiB | 27 to 33 ms | 13 to 16 ms at first, 5.5 once the host has settled |
| 1,000 texts of 150 bytes | 11.4 ms | 2.9 ms |

Running a small text in the standard language by the command took 5.5 s before and 5.2 s after 2 and 3, over two rounds of three runs: little of that time is hashing.

## 4. Compiled code as a third kernel variant

The machine hands a call to JavaScript compiled from the function as written, or as `specialize` made it, and goes on itself wherever that refuses. Lines, ends and claims are compared with the machine's on
the whole corpus, on the `m4` programs, and on random programs.

- **What it brings:** whole programs run about 20 to 200 times faster where compiled code answers the outermost calls, and 3 to 35 where recursion is deep (`compile/README.md`, "Measured").
- **What it costs:** a program whose calls are all small may be up to 40% slower. The compiler is about 3,760 lines (`compile/`, without tests). In the kernel it needs `machine-enter.ts` and about 270 lines of hooks (`UPSTREAM.md`).
- **Effects:** those that answer at once are performed in compiled code. Those that wait stay the machine's, and compiled code goes on from them (`compile/EFFECTS.md`).

To be ruled on before any of it is carried over:

1. **Steps.** Compiled code may count fewer steps than the machine. So a budget ends a program at another place, and two kernels' counts do not agree.
2. **Claims of a refuted program.** They may be counted otherwise than on the machine, in about 1 of 500 random programs. Lines and reasons are the same.
3. **What a claim rests on.** Compiled code names what a claim may rest on, and so perhaps more.
4. **Whether the hooks are wanted without the compiler.** They let anything answer a call, and `createMachine` never uses them.

## 5. The launcher goes through everything that waits, for each answer

To see whether to go on waiting, `launcher.ts` asks the kernel for all cells that anything waits for (`kernel.waiting()`), and makes a list of all their promises, each time an answer comes. With `n` operations open
that is `n` times `n`. So it is on the machine, with no compiled code at all.

```
capability output
capability timer
go(i) => if i == 0 then 0 else (timer.wait(i) % 1009) + go(i - 1)
output.write(int.text(go(2000)))
```

| | Before | After |
|---|---|---|
| 2,000 operations open at once | 2,339 ms | 136 ms |
| waits one after another, each added to what is not needed yet | 2,221 ms | 73 ms |

The machine alone, timed here at the pin `0961dd86`, on one cloud computer.

**What was done here:** `waitsFor(cell or test)` in `interface.ts` and `machine-observer.ts` says whether anything waits for such a cell, and stops at the first. The launcher is told by an answer that it came, instead of
making a list of promises for all. 200 random programs that wait gave the same lines, requests and ends as before.

**The virtual clock does the same** (`next/launch/clock.ts`, 2026-12-30): for each answer it goes through all open waits for the one due first. With 20,000 open the machine took 5.9 s, and takes 3.9 s with a heap in its place. That is a clock for tests, so programs
in use gain nothing. The file here differs from Allegro's in that alone and can be copied. A test compares its order with that of a sorted list (`compile/waits.test.ts`).

**To hand an effect a structure takes time that doubles with each level**, where each level holds the one below it twice (found 2026-12-30): `report.message(d(20, "a"))` with `d(n, r) => if n == 0 then r else d(n - 1, [r, r])` takes about 0.5 s, and four times that for two levels more. Seen by timing; where the time goes was not
looked into, and there is no patch.

## 6. In what order independent parts go on after an answer

Where one answer lets two parts go on that have nothing to do with one another, the machine and the former reference kernel (`oracle/kernel.ts` here) may take them up in another order. Then they ask for the next waits, or write lines, in
another order. In about 2% of random programs that wait they did. They may also find a refutation sooner or later than each other, and so one writes a line that the other does not.

Nothing in the corpus shows which is meant. If the order is to be a promise, it needs a rule and a program that holds it; if not, a word that programs must not rest on it. Compiled code here gives the machine's order in all but about 1 of 200
such programs.

## 7. A correct program is refuted: a value that waits is taken for one that needs itself

Found 2026-12-31, at the pin `0961dd86`, with no compiled code. `then-waits/then-waits.alg`:

```
input late
v = 3 + late
then(v, 100 / v)
```

From an Allegro checkout, with the path of that file:

- `npx tsx next/launch/allegro.ts run <file> --language allegretto --input late=1` completes.
- the same with `--later late=1` is refuted: "a value that needs itself to be known".

So the outcome rests on when an answer comes, which "The same program and the same information give the same result" rules out. The former reference kernel completes both.

**Why.** While the first part of `then` waits, the second is looked at ahead (`onSuspend` in `thenGen`). `suspend` in `machine-tasks.ts` calls that before it moves the frames above into a task. The value those frames are working out is busy and has no task yet, and so is taken for one that needs itself. Where a primitive takes the value,
as in `then(v + 1, 100 / v)`, it already has a task of its own and all is well, which may be why it was not seen.

**The patch** says, while the hook runs, which values the frames above it are working out: those wait. A value that does need itself, as `n = then(late, n + 1)`, is worked out by a frame below, and is refuted as before. All 310 of the kernel's tests pass with it, and the one it adds fails without it. So do they on `7e0a11e8` with the other three patches in (314). The other tests of Allegro were not run.

## 8. A claim that rests on an assumption is told as decided

Found 2027-01-02, at the pin `0961dd86`, with no compiled code:

```
capability timer
as(x) =>
  assume(x > 0)
  x
ok(x) => claim(x > 0)
ok((if timer.wait(1) > 0 then as(2) else 1) + (if timer.wait(2) > 0 then 1 else 2))
```

The claim in `ok` rests on the assumption in `as`, and is told as decided. With the two waits the other way round it is told as assumed. In the same way a report leaves out primitives, capabilities and limits.

**Why.** Each argument of a primitive that waits goes on as a task of its own, and what it rests on is kept with its value. The last one is waited for in place. Where the first is done by then, `all` and `allGen` in `machine-evaluation.ts` take its value as it is, without evaluating it, and so nobody hands on what it rests on.

**The patch** hands it on there. All 310 of the kernel's tests pass with it on `7e0a11e8`, and the one it adds fails without it; with the other four patches in, 315. The other tests of Allegro were not run. Of 1,959 random programs that wait and complete, 48 left something out on the machine before, and none of 1,938 after.
