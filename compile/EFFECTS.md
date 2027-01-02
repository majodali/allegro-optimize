# Effects and compiled code

**Status, 2026-12-29: compiled code performs most effects itself** ("Performing effects in compiled code"). For the others, and before that, it gives back what is left: all four steps of that were built by 2026-12-28, as the user decided that day ("Decided", at the end). What was measured is under "What it brings" and "Values still put off".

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
- **Splitting it by hand did not help then.** The pure part gives a structure with an entry nothing has read,
  which went to the machine. Since step 4 it is answered.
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
   rest may read it. A name of a block that may perform is bound as it was written. Anything else made in compiled code and
   still put off goes in put off (below).
5. **Claims and steps** of the pure part are told to the machine as for any answer. Those of the rest are counted by the machine.
6. **When to enter.** A call that takes fewer than 3 steps before the rest is given back is as one that comes to nothing: the function is left alone
   for a while. With 8, loops that write at each 2nd to 7th turn lost what they gain with 3. A function that comes to an effect before anything else is not compiled.

## Values still put off

What compiled code has put off, and nothing has read, is given back so: in the entries of an answer, in what a field holds, and in the values a
rest reads. `partLeft` in `lower.ts` finds what a part reads, and `putOff` in `index.ts` makes the kernel's value.

1. **It goes back as written**, in a scope with what it reads. Who evaluates it if anything needs it is told below.
2. **Once for all that read it.** A name that two parts read goes into both as one value. So it is worked out once, and its claims are counted once.
3. **What was worked out by then goes in as its value, with what it rests on.** That holds for a name too, whoever worked it out. Leaving that out gave right answers and lines, but a
   claim that did not name all it rests on. A program made at random showed it.
4. **Nothing is added to a function for this.** A part may read what its function has anyway. Where that is not enough, the machine evaluates the call, as before.
5. **Very short calls are left alone** (`MACHINE.md`, "When to compile and enter", rule 6).

**A function made in compiled code goes back in the same way** (`functionGiven` in `index.ts`, 2026-12-29), as an answer, in an entry or in what is put off: as it was written, with what it reads, and the machine makes it again. It is one
function in an answer, however often it stands there. One that carries a field still sends the call to the machine. Such calls were the machine's from start to end before.

### Who works it out later

Since 2026-12-29 such a value (`PutOff` in `machine-enter.ts`) also holds its part as a function of what it reads (`closedPart` in `lower.ts`), and what that is given. So it can be compiled, and answered as a call is:

- **Where compiled code needs it**, it calls that function in the same run (`workedOut` in `index.ts`), and does not start again. Before, the machine worked out one layer, and all began again for the next.
- **Where the machine needs it**, it asks for it as for a call. Not where only primitives are applied, to what waits for no call and is the end of no long chain (8 links): the machine does that sooner itself (`askedFor`).
- **What a call worked out counts once that call is told**, and not before. A call that comes to nothing lets go of all of it (`letGo`), so that no claim is counted twice or lost. Then each value is put in as the machine
  would hold it when someone next asks for it.
- **A constant of compiled code does not do this.** It is kept for all calls, also where the one that made it comes to nothing, so the machine works out what it reads.

Whole programs, the best of a few runs, one computer (2026-12-29), as a share of the machine's time:

| Program | Before | Now |
|---|---|---|
| `len(mk(20000))` | 1.03 | 0.15 |
| the same list summed in a loop | 1.03 | 0.04 |
| mapped, then summed | 1.09 | 0.03 |
| mapped, kept in part, then summed, 10,000 | 1.30 | 0.06 |
| gone through twice, 10,000 | 0.67 | 0.30 |
| an endless stream, read at 5,000 and then 6,000 | 1.31 | 0.26 |
| each structure's entries read the one before, 5,000 | 1.07 | 0.40 |
| `len(mk(20))` | 1.40 | 1.38 |

The last takes 6 ms where the machine takes 5: that is the time to compile.

### What giving back gained

Whole programs, compiled against the machine, medians of 7 runs (3 for the first), on one quiet computer (2026-12-28). Less than 1 is faster.

| Program | Before step 4 | With it |
|---|---|---|
| the loop split off by hand, 20,000 turns, a line at each 1,000th | 1.00 | 0.62 |
| 4,000 structures of three entries, one of them read | 1.14 to 1.19 | 0.64 to 0.67 |
| a list as the state of a loop that writes now and then, 200 turns | 1.35 | 0.83 to 0.98 |
| a stream read by a loop that writes at each turn | 0.10 | 0.09 |

- **The loop split by hand gained less than it could.** Its sum is handed over as `r.acc`. That did not count as worked out, so 1,000 additions piled up as values put off, and
  the machine worked them out at the line. Since 2026-12-29 an entry read in a structure that is worked out is at hand (`entryRead` in `index.ts`): 0.50 before and 0.04 with it,
  in one run of each, and 0.49 and 0.06 where the entries are read by place.
- **So is arithmetic on what is worked out** (`computed` in `index.ts`), done by the primitive's own code: where `r.acc + 1`, `(r.acc * 7 + r.i) % 1000003` or, for floats, `float.mul(r.acc, 0.5)`
  is handed on, the loop took 0.40 to 0.51, and takes 0.06. What a primitive refuses, as a division by zero, stays the machine's to tell. What a function gives is at hand there only in compiled code (`README.md`, "Functions handed over").
- **Functions given back:** a loop with a function in its state that writes at each 100th of 8,000 turns took 1.40, and takes 0.87. Of 1,500 calls that work 200 turns and give a function, compiled code did the work before too, as a call of its own: 0.03 before and after.
- **A structure as the state of a loop** (2026-12-29), as in `mk(i - 1, {n: s.n + 1, f: s.n})`, piled up until the host's stack ran out, each time the call was tried. 8,000 turns took 1.4 to 2.2. Three things changed:
  - A structure handed over counts as at hand. Where it is still put off as it was written, or under a name nothing has read, the machine makes it (`literal` in `machine-enter.ts`), as it does itself: that evaluates no entry, and takes no step.
  - Division counts as arithmetic there, but by zero. A sum too large for a number is worked out as a whole integer, where it was put off.
  - What does pile up is given back one after another (`finished` in `index.ts`), and not each inside the last, so its length does not matter.

  | The state, 8,000 turns | Before | Now |
  |---|---|---|
  | sums, conditionals, texts, floats, lists, structures in it (9 programs) | 1.48 to 2.15 | 0.03 to 0.06 |
  | with a function that reads the last state | 1.65 | 0.26 |
  | the same, and a line written at each 100th | 0.91 | 0.63 |
  | the first state holds or is what a call gives | 1.84 to 1.97 | 0.71 to 0.83, and since 0.03 to 0.04 |
  | each entry is what a call gives, `{n: id(s.n + 1)}` | 1.66 | 0.03 to 0.05 |

  In the row before the last the machine is to call a function first, which it does not do before that is needed, as it may refuse or never end. Compiled code now tries it in few steps (`README.md`, "Functions handed over"). The last row is since calls are worked out early (`README.md`, "Functions handed over").
- `npm run bench` and the loops that write are as before, within what two runs differ.

## Not chosen for now

- **Generators that yield at an effect or a cell** (`PLAN.md`, "Cells"). They have the same trouble, and slow the pure turns too.

## Performing effects in compiled code

**Status, 2026-12-29: built**, for effects that answer at once, wherever they stand. For the others (`timer`, `http`) see "Values that wait". What stands above is still how it goes
where compiled code cannot perform. The user's aim (2026-12-29): most programs run entirely compiled, as on
other platforms, so an obstacle is worked around, with a new feature where it takes one.

### How nothing is done twice, or lost

After an effect a run may still come to nothing: a refutation, an integer too large for a number, the stack, an argument to ask for. Then the call starts again, or the machine evaluates it. So:

1. **The machine performs each effect and keeps it, with what it gave** (`effect` in `machine-evaluation.ts`, `Lent.perform`).
2. **Whoever evaluates the call again meets the same effects in the same order**, and is handed what each gave. It performs none of them. This is so for
   another run of compiled code and for the machine alike, and wherever the effect stands: below calls that wait, in an argument, in a value.
3. **They are let go of** once the call is answered. A call that performs more than 4,096 gives what is left of its body back to the machine after an effect
   (`relief` in `ir.ts`), which goes on with it and calls compiled code again. So a loop without end keeps no more than that. Where the loop's value is not the call's own (`1 + go(n)`), it goes back
   after 65,536: the machine meets them again, and the loop inside is then a call of its own.

### What guards against mistakes

- **Each effect met again is compared** with the one kept: which it is, and what it was given. Where they differ, the run ends with a fault that names both, before anything is performed. So
  it does where one is left that the machine never comes to.
- **An effect that was begun and did not come back is not begun again**: that too is a fault, as no one knows whether it was performed. So that the host's stack does not run out
  in the midst of one, there is a look whether 300 calls more fit on it before each.
- **`createChecking()`** (`enter.ts`) makes a kernel in which the machine evaluates again every call that was answered with effects, and compares each. **`createStumbling()`** (`support.ts`) gives a run
  up after every third effect. The tests run each program that writes in both.
- What none of these sees in an ordinary run: compiled code that performs in another order than the machine, in a call that is answered. The tests and the checking kernel are there for that.

### How the order is kept

- **Compiled in two ways** (`loud` in `lower.ts`). A function that reaches an effect is compiled as code that may perform. Another is compiled as before; if it is handed one that performs, the call is
  run again, before anything was performed, as code that may.
- **In code that may perform** (`infer.ts`): nothing that is needed only after an effect is worked out before it. What performs is evaluated where it is needed and not before. A call of a function that is a value is taken to perform.
- **What is put in a structure, or handed to a function that is a value**, is at first taken for pure by whoever reads it. If it performs, the call is run again as code that takes nothing for pure ("In structures and functions that are values", below).
- **Only what is said to answer at once** is performed so: `atOnce` in the declaration of a primitive, which `output.write` has.

### What it brings

Whole programs of 4,000 turns (1,000 in the third row), median of five runs, on one cloud computer.

| Program | Machine | Before | Now |
|---|---|---|---|
| each turn only writes | 143 ms | 145 ms | 31 ms |
| each turn writes, after arithmetic in the body | 256 ms | 267 ms | 31 ms |
| each turn writes, after 100 steps in a function of its own | 1,973 ms | 53 ms | 17 ms |
| each entry of a list is handed to a function that writes | 206 ms | 205 ms | 107 ms |
| a line calls a function that writes at 1 turn in 100 | 161 ms | 173 ms | 10 ms |
| a function handed over that writes is called at 1 turn in 100 | 48 ms | 52 ms | 8 ms |
| a line of the body writes at 1 turn in 100 | 139 ms | 10 ms | 7 ms |

An effect takes about 10 microseconds in a long loop. In the fourth row about 40 ms go into making the list.

### What still goes to the machine, and a way around each

None of these is built or tried. In a loop that does one of them at each turn, only that goes to the machine: such loops took 0.1 to 0.4 of its time when they were measured on 2026-12-30.

- **The wait itself**, always (see "Values that wait"). What is around it is compiled.
- **A value that performs, put in a structure or handed to a function that is a value, in a call that meets fields.** Without fields it is compiled ("In structures and functions that are values").
- **An argument the machine has put off that may perform**, where the machine has something else to do meanwhile: then it evaluates the call. Else it works the argument out and asks again.
- **An effect given a function.** One given a structure is compiled ("What an effect is given").
- **A claim's outcome that is put in a structure, kept by a function, or given back.** One that is only looked into is compiled ("The outcome of a claim").
- **`attempt`, and a run that is observed or sliced.** No Allegretto text can write `attempt`.
- **The statements of a program itself.** The machine goes through them once, and calls compiled code from there. In the small programs of the corpus that is over half of all steps, but each is done once, and to compile it takes longer.

### What an effect is given

**Built 2026-12-30.** `report.message` takes a structure, and it and `report.status` were not said to answer at once, so each went to the machine. Now both are (`atOnce`), and compiled code hands over structures. All that stands in one is worked out before the effect is performed, each entry in full before
the next, as on the machine: any may write a line, refuse or wait. The machine still keeps each effect with what it was given, and compares: `sameData` in `machine-evaluation.ts` now goes through structures that are deep, or stand in many places, and through the outcome of a claim.

### The outcome of a claim

**Built 2026-12-30.** `positive(n) => claim(n > 0)` gives the outcome of the claim. That is `true`, and also tells how the claim came out, which a host can ask for (`outcomeOf`) and a description shows. Compiled code holds plain `true`, so it would lose that.
Now `outcomeLeaves` (`infer.ts`) follows where an outcome may come to, through names, parameters, branches and what functions give. Where all that read it look at its content alone, it is compiled. Where it may come to an answer, a structure or a function, the function stays on the machine, as before.

Milliseconds for 500 turns, plain JavaScript, medians of three processes with five rounds each, on one cloud computer:

| Each turn | Machine | Compiled, before | Now |
|---|---|---|---|
| reports a text | 131 | 33 | 7 |
| reports a structure | 139 | 38 | 10 |
| reports a status | 127 | 31 | 7 |
| calls a function that gives a claim | 127 | 31 | 5 |
| joins two claims with `&&` | 127 | 32 | 6 |
| makes a request (not changed) | 165 | 66 | 67 |

### Two slow cases found on the way

Both were there before, had nothing to do with the above, and are mended:

- **A structure that stands in an answer in many places** (`d(n, r) => ... d(n - 1, [r, r])`) was given back once for each place, but for code for deep recursion. That doubled with each level: 2 s at 19 levels, and 8 ms on the machine. Now it is given back once (`had` in `index.ts`).
- **A list read step by step after a wait** was gone through from its start for each step: each value of the chain was tried, and came to nothing for want of the list itself, which the machine had not worked out. That is now noted (`lacks` in `index.ts`). A list of 1,000, read twice between waits, took 2.7 s, and takes 0.2 s, against 0.1 to 0.16 s on the machine.

### In structures and functions that are values

**Built 2026-12-30.** `{x: told(i), y: 1}.x` performs where the entry is read, and in `via(f, told(i))` it is `f` that decides when. Who reads such a value is not known where it is made, so code that may perform took entries and
arguments of that kind for pure, and gave the call back when one was not.

Now there is a third way to compile a function, **wary** (`wary` in `lower.ts`): reading any entry may perform, and so may each parameter of a function used as a value. The rules for order are the same as for all that performs.
`HUSH.told` in `runtime-js.ts` notes that a run came to nothing in such a value. The call is then run again as wary code (`answered` in `index.ts`), and from then on starts so. Effects performed before are met again, and their
answers taken. All code of a run is wary or none is, as functions and structures are shared within it. Only programs that need it pay for it.

A name of a function that nothing has looked up yet is now looked up where compiled code needs it (`takenNew`). It was taken for a value that may perform if the function does, and a loop that hands on such a function went back and forth with the machine at
each turn.

Whole programs of 500 turns, median of five runs, on one cloud computer. The last three wait at each turn, all others write a line.

| Program | Machine | Before | Now |
|---|---|---|---|
| an entry performs, and is read | 211 ms | 86 ms | 18 ms |
| a function reads that entry | 189 ms | 60 ms | 16 ms |
| entries of a list perform | 208 ms | 122 ms | 16 ms |
| what performs is handed to a function that is a value | 172 ms | 83 ms | 19 ms |
| a fold with a function that writes | 179 ms | 365 ms | 28 ms |
| what performs is given to a function that steps | 176 ms | 107 ms | 24 ms |
| a loop hands on a function that writes, and does no more | 25 ms | 28 ms | 11 ms |
| a loop hands on a function that puts what writes in a list | 216 ms | 91 ms | 16 ms |
| an entry waits | 197 ms | 80 ms | 63 ms |
| what waits is handed to a function that is a value | 491 ms | 120 ms | 114 ms |
| a record made of a response | 199 ms | 77 ms | 75 ms |

**Two faults were found on the way,** both in what was there before:

- **A line was written up to three times.** To see whether a value is worth working out, compiled code may look into a call the machine has put off (`calledHere`), and makes values of its arguments for that. Where one performed, the machine was
  asked for that copy, and performed it at each look. Now a call is not looked into if anything it reaches may perform (`reach.ts`), and the machine is never asked to wait for a copy. Each of the two is enough for that program.
- **A line came too late.** A function handed over held a name that may perform, and gave it back as a value worked out. The machine went on to what stands after it.

### What is checked

`structures.test.ts` has the programs above, both faults, and programs made at random that put what writes and waits in structures, lists and functions. About 4,300 more such programs,
half of them with waits, were run in three ways each: lines, waits and ends were the machine's in all. In one the report of claims differed (below).
Of 22 faults planted, 11 are caught. Of the other 11, two each take away one of the two guards against copies, of which one is enough. The rest only cost time, or changed nothing that a test shows.

**Not the same as on the machine:** a claim may not be told to rest on a wait that was only started within it, and that it does not need: `x <- (z => z)(v)` where `v` waits and nothing reads `x`. It was so before. The claim is decided the same.

`performs.test.ts`, and `effects.test.ts` with its programs made at random, each run both ways. About 1,200 such programs agreed with the machine in lines, their order, claims and how they end.
Of 22 faults planted, 19 are caught, seven of them by tests added for it, and one of those tests found a loop that fell back to the machine for no reason. Of the other three, two take away safeguards (the look for room on the stack, and the end at 65,536 effects), and
one leaves out a part of the comparison that only a second kind of effect could show.

## Values that wait

**Status, 2026-12-29: built.** A program that waits, for `timer` or `http`, has compiled code do what stands around each wait. The machine stays the only one that waits, starts what waits, and decides what goes on when an
answer comes.

### Why no continuation

The first thought was code made of generators, that waits in its midst and goes on. Then there would be two that order what is performed. So compiled code never holds a wait. It does one of these:

1. **It stops before it.** Where the rest of a body may be left to the machine there is a place to stop (`stop` in `ir.ts`): before each line, condition or value that may perform or wait. A run that comes to a wait is run again up to the
   last such place, or up to where what waits was put off. The effects it meets again are taken from those kept. There the machine gets what is left, and calls compiled code again.
2. **It names the one value it waits for,** and is asked again once that is there. Only where the machine would do nothing else for this call meanwhile, and nothing was performed or claimed in it. `around` (`infer.ts`) tells, for each argument, whether something
   else stands beside it that could be started, refuse or not end. The code counts those while it runs (`HOLD`).
3. **It hands it on, put off,** where nothing needs it yet.

Two things more were needed:

- **What is not compiled stands in the way of nothing else** (`late` in `ir.ts`). In a function that may perform or wait it is a place where only the machine goes on; the rest is compiled.
- **A function is compiled for which of its parameters wait** (`waiting` in `lower.ts`), once it was given one that does. At most 16 ways.

### What it brings

Milliseconds for whole programs of 1,000 turns (500 in the second), waits taking no time. Medians of three rounds, "before" and "now" in turns, on one cloud computer.

| Program | Machine | Before | Now |
|---|---|---|---|
| a request, then work on its answer | 1,254 | 1,225 | 283 |
| a wait, then 100 steps in a function | 1,312 | 1,370 | 280 |
| a function waits, and another works 20 steps | 1,127 | 1,495 | 205 |
| 500 waits open at once | 146 | 156 | 63 |
| a wait and nothing else | 67 | 82 | 72 |

Loops that do next to nothing at each turn, on 2026-12-30: "before" is without the step after this table ("Long chains"). Here with 2,000 turns (20,000 in the second row, 4,000 in the third), medians of three.

| Program | Machine | Before | Now |
|---|---|---|---|
| a wait, then a line | 240 | 321 | 249 |
| 1 turn in 100 waits, the value is needed at the end | 1,141 | 2,066 | 632 |
| the same, with a line at each turn | 310 | 373 | 235 |
| each turn waits, and does a few steps in its body | 264 | 772 | 409 |

The last lost by about half. What became of that: "Loops that wait at each turn", below.

### Long chains

A loop that adds up what is needed only at the end makes a chain of values put off, each made of the one before. The machine held each of them apart while it waited, and compiled code went through all of them to the same wait each time it was asked. Now:

- **What came to a wait is not tried again before that is there** (`blocked` in `index.ts`). In code for deep recursion each value on the way is told, from the inside out.
- **The machine is asked for the value furthest down that all above need alone**, and does not hold those between. In the second row that is 1 in 100.
- **A probe tells whether a value needs the one below it alone** (`asProbe` in `infer.ts`). It is the same function, but what stands beside that value is worked out first. If it still ends at the same value, nothing else is in the way. If it ends at a wait, a refusal, a claim or
  an effect, the machine evaluates the value itself, and finds that when it always did. A function is probed only where primitives and choices alone stand between its value and what it waits for.
- **A call that waited, and calls nothing once that is there, counts as one that comes to nothing** (`enter.ts`): the machine does it sooner than it asks.

The machine column is lower than before in some rows, as the launcher no longer goes through all that waits at each answer (`proposals/README.md`, 5).

### Loops that wait at each turn

2026-12-30. Much of what the last row above shows was no loss of compiled code:

- **The clock of the tests went through all open waits at each answer** (`virtualClock` in `next/launch/clock.ts`), and all waits of such a loop are open at once. With 20,000 turns that was two thirds of the compiled run, and two fifths of the machine's. It now keeps them in a heap, and answers in
  the same order. A real timer never cost that.
- `tsx`, which runs the TypeScript here, wraps each function that is made, and compiled code makes more of them. The figures below are of plain JavaScript.

What was compiled code's own: the first time it was asked for the value at the end, it went down the whole chain, though each value on the way needs a wait. Now what surely stops a value is looked for before it is run (`stopsAt` in `index.ts`, `surelyMeets` in `infer.ts`): it waits itself, or it
surely needs something it was given that waits. And the machine no longer asks for a wait by itself, with nothing to work out for it.

Compiled code's share of the machine's time, medians of three processes with five rounds each, both with a collection of garbage before each round. "Before" has the old clock too. Such figures vary by about 0.1 from one try to the next.

| Each turn | 2,000 turns, before | now | 8,000 turns, before | now |
|---|---|---|---|---|
| adds a wait | 1.20 | 1.03 | 1.17 | 1.08 |
| waits for as long as the last answer says | 1.10 | 1.10 | 1.19 | 1.15 |
| waits, and does a few steps with three names | 1.16 | 1.19 | 1.05 | 0.95 |
| waits, and writes a line | 1.10 | 1.12 | 1.12 | 1.14 |

**So they still take up to about a fifth longer than on the machine, and not half.** Only the first is clearly better by the change to compiled code. With 300 turns the share is up to about 1.4, most of that the time to compile, some 5 to 25 ms. The machine has a few steps to do between two waits, and there is little to win.

Tried, and not kept: to ask less often for values that turn out small (fewer questions and no less time, and calls elsewhere were left to the machine), and to give a name that one value alone reads along with that value, so that the machine holds one value a turn and not three (half the questions, and slower with 8,000 turns).

### Loops that wait and then call

2026-12-31. A loop whose turns wait and then call a function that does some work took 1.1 to 1.5 times as long as on the machine, though such work is what compiled code is for. Two causes, both mended:

- **Compiled code was taken not to pay, and left to the machine.** All calls of such a loop are open before the first is answered, and each was charged as a loss when it came to its wait. A call that needs what waits now owes what it cost only when it is asked again, or comes to nothing (`asking` in `enter.ts`).
  That holds for waits alone: a call that needs what the machine merely has not worked out yet is charged at once, as before.
- **Each turn tried all the turns before it.** A value put off is tried early, so that a loop does not pile up (`attempt`). Here that ends at a wait, and only the value tried was marked. Now each value on the way is (`inVain`, `allHard` in `runtime-js.ts`), and one made of a marked value is marked from the start
  (`late`). That took time with the square of the turns, up to the limit there is to such tries, some 100 ms.

Each turn waits, then calls a function of 20 turns, once or twice. Compiled code's share of the machine's time, plain JavaScript:

| | 200 turns, before | now | 1,000 turns, before | now |
|---|---|---|---|---|
| one call | 1.51 | 0.33 | 1.08 to 1.12 | 0.25 to 0.29 |
| two, one after the other | 1.37 | 0.35 | 1.11 to 1.17 | 0.26 to 0.27 |

Of 10 faults planted, a control beside them, 6 were caught. The others cost time alone: a call that waited and is not charged at all, two that mark a value on the way less or more often, and one that takes a try short of steps for one in vain. About 2,500 random programs did what they do on the machine, one claim count apart, and 2,400 made to refuse in many places differ just where they did before.

### Lists that are read with a wait

2026-12-31. A list that is built, and then read by a loop whose state waits, as in `rd(xs, n, timer.wait(3))`, took 1.4 to 2.7 times as long as on the machine. Four causes, all mended:

- **Compiled code could not say that the wait was all a loop needs.** A changed copy of a function (`asProbe` in `infer.ts`) works out all else first, and tells. It went through primitives and choices alone. Now it goes through calls too, each function changed for the one parameter that waits, so for loops and for functions that call themselves.
  Not where one of them waits or performs itself.
- **It stopped where the read ended, not where it began.** What each turn had made of the wait then went to the machine by itself. A function whose probe can tell says where it begins (`STOP.into`), and the run stops there: the read is asked for by itself, and gone through once.
- **The probe did not fit on the host's stack** at some 6,000 entries. It then runs again as code for deep recursion (`deepProbe`).
- **A name for a structure was taken to wait for what the structure holds**, as `o` in `rd(o.a, n, o.b)` with a wait in `o.b`. All that rested on `o` counted as waiting, and each turn became a question: 697 for a list of 700, and now 5.

Compiled code's share of the machine's time, plain JavaScript, best of 6 rounds in two processes, before and after in turns, for 1,200 entries:

| | one wait, before | now | in a loop that waits, before | now | held by such a loop, before | now | the wait in a structure, before | now |
|---|---|---|---|---|---|---|---|---|
| built from its end | 1.54 | 0.35 | 1.02 | 0.41 | 0.83 | 0.28 | 1.13 | 0.35 |
| built as it is read | 2.68 | 0.44 | 1.17 | 0.47 | 1.04 | 0.34 | 1.51 | 0.48 |
| endless | 2.38 | 0.48 | 1.35 | 0.37 | 1.49 | 0.36 | 1.43 | 0.51 |
| entries by place | 1.49 | 0.23 | 0.97 | 0.35 | 1.12 | 0.28 | 1.33 | 0.21 |
| a text | 1.53 | 0.14 | 0.95 | 0.25 | 1.17 | 0.22 | 0.81 | 0.36 |

For 6,000 entries it is 0.23 to 0.49, and was 0.46 to 2.06. For 300 it is mostly 0.3 to 1.0, where compiling takes most of the time. The parser and the typed program take as long as before.

**Still slower than on the machine**, all at 300 entries (functions put together by another were too, and are treated under "Chains of functions" below): folds with few turns (up to 3.3, some 20 to 40 ms in all), small trees that are looked up (up to 2.2), and a list handed to a function that is a value (up to 4.3 for one built from its end).

What was tried and dropped: `mayPerform` (`reach.ts`) going through only the entry that is read, and not the whole structure. It brought nothing beside the fourth change, and its first form did not end on two random programs of the suite. One of them, cut down, is now a test of its own.

Of 16 faults planted, a control beside them, 9 were caught. The others concern when a probe is tried and what it tells. Five of them were run on about 1,150 random programs each as well, and changed no line, error or wait. About 5,500 random programs did what they do on the machine, a few claim counts apart in ones that are refuted;
2,400 made to refuse in many places differ about as often as before.

### Shapes that were slow

2026-12-30. Some 27 ways of building a value were each tried in 13 places among waits, lines and claims, to find what is slower than on the machine. Four shapes took time that grew with the square of their length, and each is mended:

- **Functions made around one another**, as in `mk(n - 1, (x) => f((x + n) % 1009))`: each was compiled with all it holds. No more than 8 functions made of one as written are now compiled in (`handedIn` in `lower.ts`). The next is handed over when the code runs, and compiled by itself.
- **A long text that stands in each value of a chain** was turned into the kernel's bits each time. It is now done once in an answer (`textGiven` in `index.ts`), but not where values may carry fields.
- **A value nothing has read yet, beside one that waits**: each link of the chain was found out in a question of its own. The machine is now asked for the value nothing has read first (`needsOnly`, and `lacks`), and the rest is gone through once.
- **A call that goes far and then comes to a wait** counts for more (`enter.ts`): the next ones wait longer before they are tried.

Milliseconds for 1,200 links, plain JavaScript, the typical best of 5 rounds in each of three processes, before and after in turns:

| Program | Machine | Before | Now |
|---|---|---|---|
| functions around one another, called | 27 | 135 | 44 |
| the same, given what waits | 41 | 1,400 | 100 |
| functions put together by another, `comp(f, g)` | 35 | 98 | 58 |
| the same, given what waits | 70 | 4,000 | 250 |
| lists made by a call that calls itself, given what waits | 58 | 120 | 115 |

At 600 links: a text built and read around a wait took 2.9 times as long as the machine and takes 1.1; lists held by a loop that waits took 1.6 to 2.1 times as long, and take 0.7 to 1.3. That is one try, and such figures vary.

**What was left of that, looked into the same day.** Functions made and used once were not slow because each was compiled: all but the first share their code, at some 4 microseconds each. The time went to looking over all that the outermost holds before compiling it, for one call. That was not priced (`MACHINE.md`, "When to
compile and enter", rules 7 and 8). Two more things were found on the way:

- **Now and then a list took 2 to 4 s, and not 0.1 to 0.2**, since the change above: where the chain just fitted the host's stack, each probe found no room, that was taken for "nothing found", and each value above went all the way down again. Such a run now begins again as code for deep recursion.
  The best of a few rounds, as in the table, does not show such a thing.
- **A function that is made, and stands in the body of another, escaped the limit of 8.** 1,200 were compiled as one, in 5 s. And what leaves nothing open is now looked over once, and not by each compilation (`shut` in `lower.ts`).

| 1,200 links, medians of 3 processes | Machine | Before | Now |
|---|---|---|---|
| functions around one another, called | 26 | 37 | 27 |
| the same, given what waits | 39 | 94 | 43 |
| functions put together by another | 34 | 64 | 63 |
| the same, given what waits | 70 | 237 | 89 |
| the same, held by a loop that waits | 252 | 462 | 514 |
| lists made by a call that calls itself, given what waits | 58 | 125 | 97 |
| endless lists, given what waits | 49 | 165 | 99 |

Over all 324 shapes and places that both answered, with 600 links, 37 took more than 1.25 times as long as the machine, and 45 before. The parser and the typed program take as long as before.

**Functions put together by another, `comp(f, g)`,** were looked into next (2026-12-30). Three things took the time:

- **A loop that waits went through its chains three times for nothing**: until the host's stack was full, then as code for deep recursion, then as `wary` code. Only then did it stop where it could have at first. Where something already waited that was taken for pure, so that what comes of the code is not used, it now stops there at once (`answered` in `index.ts`), on the first turn alone.
  Doing so wherever the stack is full was tried, and made a loop with a wait now and then 1.7 times slower: going deep is what finds the values that wait there.
- **Small functions were entered one by one** (`MACHINE.md`, "When to compile and enter", rule 9), and what was too large sized again and again.
- **All that was handed over was held on to until the next call**, 2,400 functions here, which the collector then moved about.

| 1,200 links, medians of 3 processes | Machine | Before | Now |
|---|---|---|---|
| called once | 35 | 60 | 46 |
| given what waits | 84 | 90 | 95 |
| made and called in a loop that waits | 326 | 526 | 404 |
| held by a loop that waits | 278 | 541 | 319 |
| functions around one another, made and called in a loop that waits | 223 | 312 | 224 |

What is left is what it takes to hand each function over for one call. The other shapes, the parser and the typed program take as long as before.

These still took longer than on the machine then, and mostly no longer do ("Chains of functions", below).

### Chains of functions

2027-01-01. A chain of functions made by functions, as `comp(f, g) => (x) => f(g(x))` makes, was built by compiled code, handed back, and then called link by link by the machine: 2,405 questions for 1,200 links. Now it takes 5, and 5 beside a wait, at any length. Six causes:

- **A small function was left to the machine, and a chain priced as if each link were compiled.** One that was made and holds another that was made (`holdsMade`) is now entered at its first call, and costs what it is as written: what it holds is handed over to it.
- **A function that went back to the machine came in again as the machine's own**, which then had to be taken apart. What compiled code made, it now makes again itself (`closed` in `lower.ts`, for functions too; `takenNew`). That takes a third of the time of a chain away. The machine still makes such a function itself where it needs it (`askedFor`).
- **Compiled code could not say that only the wait is missing** where it calls a function that is a value: which one it is shows at the run alone. It is now asked for its own probe there (`probedCode`), where just one thing it is given waits.
- **It went through the chain up to four times to find that**: as it was, handing the wait on, for deep recursion, and as `wary` code. A function that performs nothing is now checked right after the first run.
- **Code for deep recursion was given functions of the ordinary kind**, and so ran out of the host's stack too. What counts is which code is run, and not which one asks (`goesDeep`).
- **Each link wrapped what it was handed once more** (`hushed`), and 4,000 wrappings did not fit on the host's stack. Once is enough.

Compiled code's share of the machine's time, plain JavaScript, middle of 6 rounds, the lower of two processes, before and after in turns:

| | 60 links, before | now | 300, before | now | 1,200, before | now |
|---|---|---|---|---|---|---|
| made around the last, called once | 1.49 | 1.20 | 0.78 | 0.65 | 0.86 | 0.60 |
| the same, given what waits | 3.12 | 1.31 | 0.76 | 0.98 | 0.86 | 1.18 |
| put together by another, called once | 1.86 | 1.31 | 0.97 | 1.03 | 1.13 | 0.83 |
| the same, called twice | 1.85 | 1.35 | 1.78 | 1.07 | 1.20 | 0.83 |
| the same, given what waits | 4.42 | 1.80 | 1.29 | 1.41 | 1.13 | 0.73 |
| the same, made and called in a loop that waits | 3.61 | 2.05 | 1.86 | 0.67 | 1.28 | 0.70 |
| the same, held by a loop that waits | 3.62 | 3.43 | 2.02 | 0.87 | 1.06 | 0.71 |
| with links that call one more function, called once | 2.27 | 1.45 | 2.38 | 1.01 | 1.28 | 0.79 |
| the same, given what waits | 3.65 | 1.97 | 1.55 | 1.18 | 1.02 | 0.70 |

Folds with a function that is a value gain too: one that is held by a loop that waits took 331 questions, and takes 17. The parser and the typed program take as long as before, and so do some 340 other shapes.

**Still longer than on the machine**: 60 links or fewer, 1.2 to 2.3 times and once 3.4, which is some 2 to 10 ms in all for compiling. Some chains beside a wait take up to 1.4 times as long, as they are gone through twice, once to find the wait and once for the answer. One of these got slower: functions made around the last, given what waits.

Of 23 faults planted, a control beside them, 15 were caught, one of them only by a test written for it: a function that is a value and is given the same wait twice refuses for the machine's reason. The other 8 cost time at most, as far as could be seen: two are known to, and six were run on about 580 random programs each, and changed no line, error or wait. About 700 random programs with chains, on seven variants, and about 4,900 others did what they do on the machine, a few claim counts apart in ones that are refuted; those
made to refuse in many places differ as often as before, about 1 in 100.

**A claim was reported without a primitive it rests on** (mended 2027-01-02, older than this section). `o = {a: mk(2), b: timer.wait(2)}` with `mk` as above makes its functions in the first line that uses them, which reads `int.sub`. They go back put off, as functions do, but their value rests on that. The
machine told whoever read such a value only what came after, so a claim in a second line that uses `o.a` was told without `int.sub`. It now tells all of it (`lazyGen` in `machine-evaluation.ts`). Compiled code that reads such a value itself does too (`unsettled` in `index.ts`): no program was found that shows that one alone.
It was seen only where every function is compiled at its first call, and not with the default policy. What was left out could as well have been an assumption.

### Which claims are told

Random programs that claim in most places, two thirds of them refuted, showed five things (2027-01-02). Of about 990 such programs, 143 runs on four variants told other claims than the machine before, and 9 after the first was mended.

- **Compiled code asked for a value too early** (mended). To find whether a call needs a wait alone, a probe works out all that stands beside it, the outermost turn of a loop first. What it met that only the machine could work out was then asked for ahead: in
  a list read beside a wait that was the last entry, which the machine comes to last, or never where an entry before it is refuted. A value that may claim is no longer asked for so (`mayClaim` in `reach.ts`). Lists whose entries claim take no longer for it.
- **What an argument rests on was lost** (mended, and Allegro's fault too: `proposals/README.md`, 8). Where two arguments of a primitive wait, each is worked out by itself. One that was done while the other was waited for was taken without what it rests on. Compiled code waits where the machine hands a wait on, and so met
  this far more often: in 160 of 540 small programs `f(timer.wait(1)) + g(timer.wait(1))`. On the machine alone a claim that rests on an assumption was told as decided. A yardstick that needs no other kernel: with a plain function in the place of `timer.wait`, a program rests on no more than with it. Of 1,959 programs 48 did on the machine as it was, and none of 1,938 now.
- **A correct program was refuted** (mended, since the step "Chains of functions"): "a call on something that is not a function". A function that compiled code made, and was given back, was handed on as a value that is done and holds another that is done, where the machine looks only one deep (`worked` in `index.ts`). Seen only where calls are taken over early.
- **The machine looks over what follows a refutation, and what follows a claim that waits**, to find another refutation, and counts the claims it meets. It leaves calls of functions it has already opened there. Where compiled code has worked a function's answer out, there is no call to leave, and it comes further; or it has passed a part
  already, and there is less to look over. So a claim that is evaluated 4 times was counted 7 times by the machine and 6 times with compiled code, in a program that completes. All that is told is so, and no line, no wait and no end changes. This is left as it is: how far such a look goes is laid down nowhere. That nothing else is behind what is left was tried: with the
  claims met in such a look left out on both sides, refutations apart, none of some 1,040 programs differed on those seeds.
- **The reference kernel** loses what an argument rests on more often than the machine did. It is not mended.

### Which refusal is told

2026-12-31. Where several parts refuse once what they wait for is there, the machine gives the reason of the one it goes on with first, and that is often not the first as written. Compiled code gave another where **two things a call is given wait for the same**, as in `rt(t, k - 1, z + bits.length(bits.slice(t, ...)))`, with `t` an entry of a structure: it found that the value was all the call needed,
so the machine waited for that alone and then went through the call in order. `needsOnly` now says so only where what waits is needed itself, and nothing beside it waits for the same. That costs such a loop a third question at each turn where all is compiled at once, and no time that could be measured as programs run.

Programs made at random so that many parts refuse, about two in three of them refuted, showed two more things:

- **A correct program was refuted**, with "a value that needs itself to be known": `then(w(2, v), 100 / v)` where `v` waits. That is a fault of the machine, which compiled code met more often. It is mended (`stopping` in `machine-state.ts`), and proposed to Allegro (`proposals/README.md`, 7).
- **About 1 in 100 of them still differ**, all refuted on both: another reason, a wait that was not asked for, or a line that is written before the refutation or is not. Small ones do not. Seen where calls stand in one another around what waits: most likely compiled code waits for the value itself where the machine waits for one part after another, so another part comes first. In what order such parts go on is laid down nowhere (`proposals/README.md`, 6).

### What guards against a line lost or written twice

- What guards effects that answer at once does so here (above): each is kept with its answer, met again and compared.
- A value is waited for on behalf of a call only where nothing was performed in it. Taking that away writes lines at another time, and a test catches it.
- **Only the machine asks for a wait or a request.** A value that was begun goes on from where it waits, and is never asked for from its start: once it was, and a request was made twice. Random programs found that, before it was
  pushed, and tests hold it.

- **What stands in a value is the machine's own, or is put in its place** (2026-12-30). Programs made at random, with chains whose entries write, wait and claim, showed two mistakes that were there before: a wait was asked for twice, and claims were counted twice. A request
  could have been made twice. Lines were lost too, but only seen in `checking`, where the machine evaluates each call again to compare: 4 of the 8 answers that were looked at. In both compiled code had made a structure that the machine then made again, each with entries of its own. Now:
  - A value of the program with an entry that waits, performs or claims is read as the machine holds it (`isLate` in `lower.ts`), also where that is inside a structure or a function.
  - What compiled code made of a call the machine had put off (`calledHere`) takes the place of that call once the run is told, when the machine next asks for it (`worked` in `values.ts`). It keeps nothing of a run that is not told.

### A line that was written twice

Found and mended 2027-01-02, and there since structures may hold what performs (2026-12-30), also with the default policy:

```
g(i) =>
  m = {x: told(i)}
  v = m.x
  {x: v, y: m.x}.y + v
```

A name that is evaluated where it is first needed is a function in the code that is made, and so is `m`. The one for `v` made the structure `m` without looking whether it was there, as the code that does look is left out where nothing made before it could have. But such a function runs at any time, also after what is made
later: then there were two structures, and the entry of each wrote its line, or counted its claim. It now always looks (`inLater` in `emit-js.ts`). The checking kernel caught it with a fault. One of some 15,000 random programs had shown it, so one was written for names and entries that name one another: on the code before it tells claims counted twice in 6 of 1,570 runs, and now none of some 9,200 writes a line
twice or loses one.

### The order after an answer

Where one answer lets two parts go on that have nothing to do with one another, compiled code may go on with the other first. In about 1 of 200 random programs the next waits or requests of such parts are then asked for in another order than on the machine: two requests that do not
depend on each other may reach a server the other way round. Each is still asked for once. On the machine that order rests on how many steps lie between each part and the answer, and so on nothing a program says. Lines too: nearly all came in the order of the machine or of the reference kernel, and the tests take no other, but in one of about 2,300 programs (2027-01-02) some lines came in the order of the one and some in that of the other. None is lost or written twice. The two kernels differ so in about 2% of such programs without any compiled code (`proposals/README.md`, 6).

### What is checked

`waits.test.ts`: programs that wait in each place, with lines, requests, ends and claims compared with the machine, and with the reference kernel. More than 7,000 programs made at random while it was built, 2,000 of them on the code as it is now, which write, wait, ask and call one another, each run on the machine and in five ways of
compiled code (as it is, taken over late, as code for deep recursion, checked, and given up after every third effect).

Of 30 faults planted, 14 are caught, four of them by tests added for it. Of the other 16, seven only cost time or lead to a run that the machine takes over. The rest take away safeguards for which no program was found, among them that a claim decided in a run keeps it from waiting, and that
a value which is the call's own is waited for as that (`passed`).

Chains of structures, functions and texts whose elements write, wait, claim or refuse (2026-12-30): some 1,500 programs made at random on the code as it is now, and 1,570 of the kind before, each in the same five ways: the machine's lines, requests and order in all. The commit before
differed in 21 answers of about 750 such programs. Claims are counted otherwise in 1 to 5 runs of some 180 programs, only where the program is refuted. Of 16 faults planted, 7 are caught; the other nine cost time only, or take away safeguards for which no program was found.

Long chains (2026-12-30): loops of 20 to 150 turns made at random, with a wait, a refusal, a claim, a line or much work beside the values of the chain: more than 3,500 programs, each in the same five ways, all with the machine's lines, asks and their order. In two of 500 a refuted claim was counted more than once, as
before this step. Of 21 faults planted, 13 are caught, one of them as it takes too long. The other eight take away safeguards for which no program was found, also not among 500 made at random for each: among them which expressions a probe may stand in, and what a probe or a try that failed leaves counted. The reference kernel has no room for most
such chains, and they are compared with the machine alone.

Loops that wait at each turn (2026-12-30): about 1,000 more loops made at random and 5,600 programs with structures, with the machine's lines and asks in all. In seven of these and those of the way there a claim was counted otherwise than on the machine, and in all seven the code before this step did the same.
Of the faults planted in what is left of the step, a control beside them, those that take the early stop from the host's stack, that do not look through names, that ask for each wait, and that turn round the order of the clock are caught. Those that stop too soon or not in code for deep recursion are not: they cost time alone, as the machine then works the value out.

What an effect is given, and outcomes (2026-12-30, `given.test.ts`, `performs.test.ts`): about 5,000 programs made at random that report, claim, write, wait and refuse, each run five ways, did what they do on the machine, claims included. Of 17 faults planted, a control beside them, 16 were caught.
The other showed a rule that was not needed, and is gone: no effect sees how a claim came out.

## Steps

1. **Done:** the rest of a body given back, where the function is a plain loop.
2. **Done:** blocks with names, `then`, waits. A function handed over that performs still sends the whole call to the machine.
3. **Done:** when to enter, measured.
4. **Done:** values still put off, given back as such. This also answers rule 3 of `MACHINE.md`, and so the row "split off by hand".

## What is checked

`effects.test.ts`: lines, ends, claims and steps are compared with the machine, with a budget too, and with calls taken over while open. Endless
sums and refutations stand after a line, for rule 3. 120 programs made at random write in every place where that may be written, and give the same lines on
the reference kernel. The faults planted are in `README.md`.

`off.test.ts` does the same for what goes back put off: names shared by several parts, or that read themselves through a function, loops, functions made at a run, and entries that
refuse or never end. Its 100 random programs build structures of what they do not work out. `made.test.ts` does it for functions given back, and `state.test.ts` for loops with a structure as their state. One that does not end is stopped, and what it wrote is compared.

A program may take a step more than on the machine where compiled code asks for an argument that is not read there first. That was so before.

## Decided by the user, 2026-12-28

1. **Giving back what is left** is the way, with no effect performed in compiled code. **To be looked at again later:** whether compiled code
   should perform effects itself. For now they are best left to the machine.
2. It is worth doing now.
3. A program that does not end may not write fewer lines than on the machine. Hence rule 3.
4. Loops that write at each turn may run at about the machine's speed, at most 5% slower than before.
