# Effects and compiled code

**Status, 2026-12-28: steps 1 to 3 are built**, as the user decided that day ("Decided", at the end). Step 4 is not. What was measured is under "What it brings".

## Aim

A function that may perform an effect was not compiled at all, even where most of its turns are pure. It now runs
compiled up to the effect. Lines printed, their order, refutations and waits must stay as on the machine.

## What was at stake, before it was built

Measured on a cloud computer through the launcher, median of three runs after one, except `m4`: one run after three.

| Program | Machine | Compiled code, today |
|---|---|---|
| 500 turns, each 100 pure steps in a function of its own, then a line | 450 ms | 22 ms |
| 50,000 turns in a function that writes at 1 turn in 1,000 | 561 ms | 580 ms |
| The same, its pure turns split off by hand | 613 ms | 674 ms |
| 5,000 turns, each only writes a line | 136 ms | 111 ms |

- **Where the pure work stands in a function of its own, nothing is missing.** What `PLAN.md` says comes first, the machine
  performing effects and calling compiled pure parts between them, is what happens now.
- **What is missing is the pure part inside a function that also writes**: the second row.
- **Splitting it by hand does not help today.** The pure part then gives a structure with an entry nothing has read,
  which goes to the machine (`MACHINE.md`, rule 3; item 1 of what `CLAUDE.md` proposes).
- **`m4` gains nothing from effects.** Of the 1.5 s `types.alg` takes, the machine evaluates for 15 ms; for `logical.alg` it is 14 ms of
  2.6 s. The rest is reading the program and making modules. Compiled code made that part slower: 216 and 147 ms, mostly
  compiling. Since 2026-12-28 it compiles less there (`MACHINE.md`, "When to compile and enter", rule 7).

## Giving back what is left

Compiled code never performs an effect. It runs the pure part of a call, and where it comes to something that may
perform, it answers with **the part of the body that is left**, with the values it has come to put in. The machine evaluates
that in place of the call, as it does any answer.

```
go(i, acc) => if i == 0 then output.write(int.text(acc))
              else if i % 1000 == 0 then tell(i, acc)
              else go(i - 1, acc + i)
```

Compiled, `go(49999, 0)` goes round in JavaScript until `i` is 49,000, and answers `tell(49000, ...)`. The machine writes the line, and
calls `go(48999, ...)`, which is compiled again.

**Tried** with a stand-in written by hand for these programs, on the kernel as it is:

| Program | Machine | Stand-in |
|---|---|---|
| writes at 1 turn in 1,000 | 576 ms | 12 ms |
| each turn writes | 118 ms | 150 ms |

Lines and ends were the same, also where what was given back was refuted by a division or a claim, and where other lines followed. Not
tried: waits (`timer`, `http`), fields, and functions with names of their own.

### What it brings

Whole programs of 4,000 turns, compiled against the machine, median of nine runs (2026-12-28). Less than 1 is faster.

| A line is written at every ... turn | 1st | 2nd | 3rd | 5th | 10th | 100th | 1,000th |
|---|---|---|---|---|---|---|---|
| in a line of the body, `if i % n == 0 then output.write(...) else 0` | 1.07 | 0.86 | 0.62 | 0.42 | 0.25 | 0.08 | 0.07 |
| in a branch, by a function that then calls the loop | 1.08 | 0.83 | 0.67 | 0.50 | 0.32 | 0.14 | 0.10 |
| in a line, with more arithmetic at each turn | 1.05 | 0.84 | 0.51 | 0.30 | 0.17 | 0.05 | 0.03 |

- With 100,000 turns, and a line at each 1,000th, it is 1,050 ms and 14 to 18 ms.
- Where each turn writes, compiled code is asked in vain. That cost 3 to 5% before, and 5 to 8% now, so about 3% more: within the 5% agreed.
- Programs without effects run as before.
- Not timed: the corpus and `m4`.

### Why this way

- **Starting again stays safe.** Compiled code may start a call again, on whole integers, for fields, or for an argument, and may leave it to
  the machine. All that rests on nothing having been performed, which stays true.
- **Order and waits stay the machine's.** `also`, `then` and `<-`, tasks, and an answer that comes later are all in the part given
  back. The three `m4` functions with `then` need no case of their own.
- **The kernel hardly changes.** Its hook takes an answer that is a part to evaluate in a scope (`Remaining` in `machine-enter.ts`), and it tells which claims wait.

## Rules, as built

"rest" in `ir.ts` is the part given back. `lower.ts` finds it (`tail`, `sequel`, `restOf`).

1. **Where it stops.** The body is followed along what is its value: the branch taken, a claim that holds, a call as the value, the
   body of a block. The first part there that may perform is given back whole. In `1 + go(i - 1)` that is all of it.
   - **A line of the body that performs only in one branch** (`if i % 100 == 0 then say(i) else 0`) is gone past in the other. Such a line stands in a
     claim that its value is no failure, so that claim is put around the branch, and still counts as the one written. It keeps resting on the test.
   - What follows a line is compiled once. So a line with more than one branch that performs nothing is given back whole, with what follows it.
   - A line that calls a function which only sometimes writes is given back at each turn.
2. **What may perform** is found when compiling: an effectful primitive, `then`, or an unfilled cell that is reached, whether or not evaluating comes to it. A
   function handed over is known only at a run: where it performs and is called, the whole call goes to the machine, as before.
   `then` performs nothing where its first part does not, and is gone past there.
3. **An effect is a barrier.** What is needed only after it is not worked out before it. What the effect itself surely needs is: `output.write(int.text(a))` needs `a`.
4. **Values put in.** What was handed over goes back as it was. What was worked out goes in as its value, with what it rests on, since claims in the
   rest may read it. A name of a block that is not worked out by then is bound as it was written. If anything else is made in compiled code and
   still put off, the machine evaluates the call: nothing was performed yet.
5. **Claims and steps** of the pure part are told to the machine as for any answer. Those of the rest are counted by the machine.
6. **When to enter.** A call that takes fewer than 3 steps before the rest is given back is as one that comes to nothing: the function is left alone
   for a while. With 8, loops that write at each 2nd to 7th turn lost what they gain with 3. A function that comes to an effect before anything else is not compiled.

## Not chosen for now

- **Performing effects in compiled code.** To be looked at again (see "Decided"). It would help where nearly every turn writes. But after the first effect nothing may start again, so
  integers that grow too large, a refutation, the host's stack running out and arguments that must be asked for would each need a way to go on from the middle.
  Order against tasks that wait would have to be built a second time.
- **Generators that yield at an effect or a cell** (`PLAN.md`, "Cells"). They have the same trouble, and slow the pure turns too.

## Steps

1. **Done:** the rest of a body given back, where the function is a plain loop.
2. **Done:** blocks with names, `then`, waits. A function handed over that performs still sends the whole call to the machine.
3. **Done:** when to enter, measured.
4. **Not begun:** values still put off, given back as such. This also answers rule 3 of `MACHINE.md`, and so the row "split off by hand".

## What is checked

`effects.test.ts`: lines, ends, claims and steps are compared with the machine, with a budget too, and with calls taken over while open. Endless
sums and refutations stand after a line, for rule 3. 120 programs made at random write in every place where that may be written, and give the same lines on
the reference kernel. The faults planted are in `README.md`.

A program may take a step more than on the machine where compiled code asks for an argument that is not read there first. That was so before.

## Decided by the user, 2026-12-28

1. **Giving back what is left** is the way, with no effect performed in compiled code. **To be looked at again later:** whether compiled code
   should perform effects itself. For now they are best left to the machine.
2. It is worth doing now.
3. A program that does not end may not write fewer lines than on the machine. Hence rule 3.
4. Loops that write at each turn may run at about the machine's speed, at most 5% slower than before.
