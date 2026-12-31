# The compiler

Steps 2 and 3 of the plan: a pure function over integers, floats, truths, texts, symbols,
structures and functions, and over values that carry metadata fields, compiled to JavaScript.

```ts
const c = compile(kernel, f);        // a composed function, as written or as `specialize` made it
if (c.ok) c.call([a, b]);            // the answer, and which way it was worked out
else c.reason;                       // why it stays on the machine
```

| File | What it does |
|---|---|
| `ir.ts` | the form compiled from, every name resolved |
| `lower.ts` | from the kernel's function to that form, or the reason it is out of scope |
| `infer.ts` | what each function surely needs, what is put off, and how each value is held |
| `emit-js.ts` | from that form to JavaScript |
| `runtime-js.ts` | what the JavaScript stands on, and how values are held |
| `index.ts` | compiles and calls |
| `instances.ts` | what the functions made in one body differ in, so that they are compiled once |
| `enter.ts` | the kernel variant `compiled`: the machine, with compiled code answering the calls it can (`MACHINE.md`) |

## How a call is answered

1. On JavaScript numbers. Each integer operation checks that its answer is held exactly.
2. Where one is not, again on BigInt, wrapped to 64 bits.
3. Where the host's stack runs out, again as code for deep recursion (below).
4. Where the function refuses, on the machine, whose answer stands.

## What is evaluated when

- What an expression surely needs is worked out first.
- Any other argument, binding or entry is put off and worked out at most once, when first needed.
  Where its parts are already at hand it is worked out at once, so that what is put off does not pile up.
- What follows a claim is not started before the claim holds.
- A call of itself as a function's value is a loop.
- What a function reads of the functions around it, their parameters and names, is handed to it as more
  parameters. So an inner function that is called by name is called as any other, and an inner loop is a
  loop. One used as a value reads them when it is called.
- A function made by a call before holds what that call was given. What of that is still put off is read
  in the scope it was written in, and worked out at most once.

- `apply` with its list written out is the call it stands for. With a list worked out at a run, the entries
  with no key are handed over as they are, evaluated or not.

## Values that carry fields

- Where its kind is open, a value that carries fields is held as a `Carrying`: the value, and what it
  carries. What is held as a plain number, float, truth or text carries nothing.
- So a parameter is held plainly only where that loses nothing: either all that is done with it is work
  by primitives, which hand no field on, or nothing handed to it can carry a field.
- What a field holds is put off, and worked out at most once, when first read.
- A function that neither writes nor reads fields is compiled as if there were none. Handed a value that
  carries some, it is compiled once more, for such values.
- What was handed over and is answered as it was goes back as the kernel's own value. So does a type
  bound to a name. A typed answer may therefore hold a type with functions in it.
- Only a field whose rule gives nothing is compiled. Both fields of the standard language, `type` and
  `error`, have that rule. Any other is the machine's. The kernel copy keeps each field's rule where the
  compiler can read it.
- A field must be registered before a function that writes it is compiled: its writer is found by its name.

## Structures with many keys

- One with up to 16 keys (`MANY` in `runtime-js.ts`) is an object with a property for each. Putting an entry in copies it.
- One with more is a `Table`: tables share their entries, and their keys, as lists do. So an entry goes in at the end without a copy, unless
  another has been added there already. One put in place of another copies the entries, and is charged for it as on the machine.
- Reading an entry by name takes about 10 ns from a table, and 5 from a small one. Each place that reads a name remembers where it was.

## Deep recursion

The host's stack is about 1 MB, which takes some 10,000 calls. A call that does not fit runs again (2026-12-29), as code that is compiled only then:

- **A second text of the same functions, made of generators.** Each yields the calls it makes, and what is put off that it needs. `drive` in
  `runtime-js.ts` works those out in turn, and keeps what waits in a list. Functions that neither call themselves nor read anything that
  may be put off, nor call one that does, stay as they are.
- **It counts the same steps**, and the claims and values are the same. What was done until the stack ran out is done twice, and counted so.
- **The two kinds of code may call each other.** What is put off has both forms, and so has a function as a value.
- **An answer may go deeper than the stack too**, as a list does: what stands inside is then given back first (`given` in `index.ts`).

It is slower than plain code, by about 15 times where calls do nothing else, and much faster than the machine:

| Whole programs | Machine | Compiled code, before | Now |
|---|---|---|---|
| a sum 30,000 calls deep | 365 ms | 280 to 320 ms | 11 ms |
| a sum 900,000 calls deep | 16.8 s, 3.3 GB | | 0.43 s, 0.27 GB |
| a fold from the right, 20,000 | 397 ms | 755 ms | 70 ms |
| 20,000 deep, with a small `fib` at each | 2,391 ms | 383 ms | 40 ms |
| typed squares, 4,096 | 464 to 597 ms | 384 ms | 84 ms |
| typed letters, 16,384 | 1,112 to 1,271 ms | 1,186 ms | 434 ms |

A list given back with its tail put off, and then gone through by another function, as in `len(mk(20000))`, is worked out by compiled code too: `EFFECTS.md`, "Values still put off".

## Left to the machine

- **More than 2,000,000 calls waiting for others** (`DEEPEST` in `runtime-js.ts`). The machine takes about 3.7 KB for each, and so has no room for them either.
- **What refuses**, so that the machine gives the reason.
- **A part of a text that is not whole bytes**, and an answer that holds a function made in compiled code that carries a field, or that cannot be given back as written.
  A function that was handed over goes back as itself.

## Not compiled

Effects that may wait, `then` around those, and cells: a function that comes to one is compiled around it, and the machine does the waiting (`EFFECTS.md`, "Values that wait"). Effects that answer at once are performed in compiled code where the machine calls it. In a function that may perform or wait, anything else that is not compiled
is left to the machine too, and the rest of the function is compiled. In others, not compiled at all are modules and keys, fields with another rule, the outcome
of a claim used as a value, a binding that reads itself other than through a
function, and the primitive `bits.int`. Nor a function nested too deep for the
compiler, which goes through it on the host's stack: a sum of 1,500 terms written out is.

## Functions handed over

A function given as an argument, or in a structure, is compiled when it is first called, and called as
it is: all the code compiled for one kernel stands on one runtime for each way of holding an integer
(`runtime-js.ts`), and numbers symbols alike, so values pass between functions compiled apart without
being changed. Each function is compiled once for code that meets fields and once for code that does not.

- It is compiled as a function used as a value: an argument it may not need is handed over unevaluated.
- Where it meets fields and what called it does not, the call is compiled again for fields.
- Where it is not compiled, the call goes to the machine, which is told why (`what it was handed is not compiled: ...`).
- Answered as it was, it goes back as the kernel's own function.
- **A primitive is a value too**, handed over or written: it is compiled as a function that calls it (`callingOf` in
  `lower.ts`), and goes back as the primitive. The machine refutes a field written on one, and so compiled code refuses it.
  One that is not compiled, or that performs an effect which may wait, is not called in compiled code: the machine goes on from the last place before it.
- **What a call of one gives does not pile up.** In `fold(f, i - 1, f(acc, i))`, `f` may not need what it is given, so
  its call is put off, and after some thousand turns the host's stack ran out. A function that only does a little work that can
  neither refuse nor go on for long also has `now` (`runtime-js.ts`): it gives its value from arguments that
  are at hand, and otherwise the call is put off as before. What the machine hands over counts as at hand where it is worked
  out and is bits, a symbol or a function without fields.
- **So does a function made in compiled code** (2026-12-29): what it reads of the functions around it is looked at when it is called (`near` in `emit-js.ts`). `now` may make a structure, where all its entries are at hand, and
  call others, or itself: of a conditional only the branch taken is worked out, and after 256 calls for one value it is not at hand. That is 16 where it does not pay: at each place in the code the calls of values that were
  found are gained, and where 256 did not do they are lost. One is gained for each value asked for, so 256 are tried again now and then (`first` and `next` in `runtime-js.ts`). Such steps are not counted.
  A call of a known function that is put off is worked out early in the same way, so entries of a loop's state as `{n: id(s.n + 1)}` no longer pile up.

  | Whole programs, 20,000 turns, compiled against the machine | Before | Now |
  |---|---|---|
  | a fold whose function reads a parameter, or is made by another | 0.03 to 0.05 | 0.02 to 0.04 |
  | a name of its block, an entry, a list | 1.05 to 1.23 | 0.02 to 0.04 |
  | makes a structure | 0.81 | 0.02 to 0.03 |
  | calls another function, or two put together, `f(g(x))` | 0.66 to 0.67 | 0.02 to 0.04 |
  | folds itself, 1 to 100 turns each time | 0.36 | 0.02 to 0.04 |
  | is made by a call and handed over as written, `fold(add(k), ..)`, or two put together | 0.03 to 0.05 | 0.03 to 0.04 |

  For the last two it needs that a function is made early too (`madeEarly` in `emit-js.ts`): where all it reads is at hand, and of the kind it is read as. With code for deep recursion (below) but
  without that they took 0.11 to 0.17.

  3,000 functions made and handed over take 5 ms, and took 80 to 105.

- **What a loop starts from may be what a call gives** (2026-12-29). In `fold(f, n, g(x))` nothing says that `g(x)` is needed: it may refuse, or never end. While it was put off, so was all that was made of it, turn after turn. Now it is
  tried when something is first to be made of it (`attempt` in `runtime-js.ts` and `index.ts`), and stays put off where it refuses, decides a claim, needs the machine or takes too long. So does each value put off that a later turn reads.
  - **How long.** Half of the steps to spare. Those are 262,144 at first, and grow by one for each four taken otherwise. Each value is tried once, and what reads one that was not to be had is not had either. Since 2026-12-31 each value on the way there is marked too, and what is made of one is not tried (`EFFECTS.md`, "Loops that wait and then call").
  - **These steps are not counted**, nor is a long text joined there. So a program may count some 262,144 steps fewer than it takes, and a quarter of what it counts. A budget still ends one that goes on.
  - **A call the machine hands over put off** is tried too, by the compiled code of what it calls (`calledHere`), three times at most. The machine lends the function where its name was not read yet (`named` in `machine-enter.ts`).

  | Whole programs, 10,000 turns, compiled against the machine | Before | Now |
  |---|---|---|
  | a fold in a function that starts from a call, or a name for one | 0.14 to 0.18 | 0.03 to 0.04 |
  | a structure as the state, in a function | 0.12 to 0.14 | 0.03 to 0.04 |
  | the same, where the machine calls the loop | 0.85 to 0.87 | 0.03 |
  | a state in the middle that is what a call gives | 0.87 | 0.03 |
  | an entry that never ends or refuses, and is not needed | 0.27 to 0.31 | 0.37 to 0.38 |

## Not yet

- **Without a budget a function that does not end runs on**, and so may one the machine refuses: where one part refuses
  and another does not end, the order may differ. With one, that ends at its limit (`MACHINE.md`).
- **Claims may be said to rest on more than they do.** On the variant `compiled` they are counted as the machine counts
  them, but what they rest on is one list for the whole call (`MACHINE.md`).
- **No observer** is told of the claims compiled code decides, and the answer does not record them.

## Checked

`npm test`, against the machine and the reference kernel: operations at their edges, the surveyed
programs, 400 random programs over numbers, 300 over data and 600 functions over fields, as written and specialized,
and functions handed over (`functions.test.ts`). The
larger surveyed inputs, and the specialized random programs, are compared with the machine only.

`corpus.test.ts` uses Allegro's corpus, the 145 programs of `m1`, `m2` and `m3`:

- Every program is run with its calls recorded, and each function called is compiled and called again
  with what it was given (the first 20 calls of each). Of 314 functions, 244 are compiled. The other
  70 perform effects or order them, use a claim's outcome as a value, or hold a private key.
- A call answered by the machine must have a known reason: it refuses, it was handed what is not
  compiled, the answer holds a function, or an argument waits or carries the outcome of a claim. 10 calls
  are handed what is not compiled: a function that writes output.
- 33 programs that only write lines are compiled whole, before the machine has run them, and give the lines
  they state.

The three programs of `m4` are in the standard language, whose engine is not copied. `m4.sh` runs them
in a copy of Allegro, each in a process of its own, against both kernels: every answer agreed. Of 148 functions, 140 are compiled.
Compiled code answers 1,916 of the calls made on the machine kernel and 2,048 of those on the reference
kernel. The machine answers 294 and 109: some refuse, some, then, gave a function made in
them, and some are handed what is not compiled (140 and 105 of them). Of the 8
not compiled, three write output, three use `then`, which orders effects, and 2 call a module. All of the 140 and 105 are
handed a function that writes output.
The reason given for a function is only the first one met.

14 more were refused as too large until it was asked why. They were not: a type of the standard language holds methods that
read types, itself among them, and `equal(Int)`, once worked out, was compiled again at each place it was
met from, over 300 times. A function, or a value put off, that leaves no parameter and no name open is the same
wherever it stands, and is now compiled once (`openIn` in `lower.ts`). Those 14 have about 5,000 parts, where 20,000 is the limit.
Which constants may decide a claim is now worked out once for all of them too. Together that took the compiling done by
the variant `compiled` in `types.alg` from 1.0 to 0.3 s in a process just started. Run again in the same process, the program takes
1.8 to 2.2 s where it took 2.5 to 2.9. The machine alone takes 1.6 to 2.0: these programs are still too short to gain.

88 faults were put into the compiler on purpose, 45 of them in what handles fields and 12 in what
handles functions handed over. Tests were added for those that got past at first, and all but five are
now caught; the 12 were caught at once. Those five change what happens in
cases that neither the tests nor the corpus were found to reach: which of two scopes is looked in first
for what was put off (two), a value whose field reads a parameter around it, a structure inside something
put off, and a name hidden by another of the same name.

17 more were put into what handles `symbol`, `apply` and `text.starts`. Five got past at first; tests were
added, and all are caught. Of 21 in what handles the other primitives on texts, one got past and was then
caught, and one changes no answer.

The machine calling compiled code (`enter.test.ts`): every corpus program and the three of `m4` do what they
state on the variant `compiled`, and so does each function, written by hand or at random, that the other tests
compare. Of 29 faults put into the hand-over, 23 are caught. The other six change no answer that was found: five
only cost time, and one leaves a name to be looked up later.

Claims are compared too, with their counts, outcomes, reasons and what they rest on. Of 38 faults put into what
counts them, 30 are caught. The other eight change no answer and no claim that was found: they are in safeguards, or in
what other code does as well, or make the list of what a claim may rest on longer.

Steps are compared as well: none of these programs or functions takes more than on the machine, unless it is refuted. Of 31
faults put into what counts them, 28 are caught. The other three matter to budgets above 2^30 steps, to
when compiled code is given up after calls that rest on a sample, and to a step for each constant.

Of 27 faults put into what tells whether a part reads anything around it, and which constants may decide a claim, 17 are caught, two of
them by tests added for it. Of the other ten, five only cost time or lift a limit. The other five matter only to a value
put off, or one that carries a field, with a parameter around it still open. Over all the tests that was met 6 times, and
none of them told the fault.

When a function is entered, and what is kept from one call to the next: of 32 faults, 25 are caught. The other seven change no
answer and no claim that was found: three only cost time or make a list longer, and four are in safeguards, for what
is known in another way as well.

Functions made in a body and compiled as one: of 27 faults, 15 are caught. Six of the others only cost time or change nothing, and six are in
safeguards for what was not found to happen. Beside the tests, a throwaway script made 719 programs at random that make
functions in a body and hand them about: compiled code answered about 50,000 of their calls, with the same lines and claims as the
machine alone. 1,544 others, most of which refute, had the same lines and refutations too. In three of those, a claim that a refutation
ended was counted another way: which one it reaches first may differ. That was so before.

Primitives as values, and what is worked out early because it is at hand: of 26 faults, 16 are caught, six of them by tests added for
it. The other ten change no answer: they cost time, or leave more to the machine. 450 programs made at random hand small functions and
primitives about, with arguments that refuse and are not all needed; 4,500 more, by a throwaway script, agreed too.

The hook in the machine, when it was moved to Allegro's new files (`REPIN.md`): of 38 faults, one or more in each changed place, 33 are caught, four of them by
tests added for it. Of the other five, one lets more work come to nothing. Four take away safeguards that no program was found to need: what an effect or a wait
does to a call that is open, a refuted argument, and the counts cleared at the start of an evaluation.

Structures with many keys: of 22 faults, 17 are caught, two of them by tests added for it. Of the other five one changes nothing, and four only cost
time or a step. The whole suite also passed with the limit set to 1 key, so that nearly every structure with keys is a table.

Effects given back (`effects.test.ts`, `EFFECTS.md`): of 39 faults, 25 are caught, five of them by tests added for it. Of the other 14, seven only make the
compiler refuse a function, or compile one in vain. Seven are safeguards, or change nothing that is told: one is checked a second time, and three are about claims that specializing
left to wait, for which no program was found. About 900 more programs that write, made at random, agreed with both kernels.

Values that wait (`waits.test.ts`, `EFFECTS.md`): of 30 faults, 14 are caught.

What performs in structures and functions that are values (`structures.test.ts`, `EFFECTS.md`): of 22 faults, 11 are caught.

Values given back put off (`off.test.ts`, `EFFECTS.md`): of 23 faults, 18 are caught, five of them by tests added for it. Of the other five, three take away safeguards or change nothing, one is
checked a second time, and one only makes compiled code be left alone more often. Before that a program made at random found a mistake: a claim that did not name all it rests on. After it
was mended, about 1,300 more such programs agreed on lines, ends and claims.

An entry read in a structure that is worked out counts as at hand (`entryRead` in `index.ts`), whether by name, by place or one in another, up to eight reads deep and in structures of up to 16 entries.
Of 14 faults, 7 are caught, one of them by a test changed for it. Two of the others cost time only, on programs not found. Five take away safeguards no program was found to need: a field a rule may hand on, a key that is
private, an entry that is no value, a primitive other than `get`, and what a bare name rests on, whose case was then removed. 800 random programs that hand entries on agreed.

Arithmetic on what is worked out counts as at hand too (`computed`), by the primitive's own code, and 64 bits handed over are read as a float where a float is added (`floatIn` in `runtime-js.ts`). Of 16 faults,
9 are caught, and a test was added for a call with the wrong number of arguments, a tenth. Of the other six, one was no fault and is now how it works, one was in code since removed, and four repeat another check or save time only. 800 random programs that
hand sums on agreed on lines and ends. Claims agreed but for one program that is refuted, where the version before counted the same; since then the claims of refuted programs are not compared there.

Functions made in compiled code and given back (`functionGiven`, `made.test.ts`): of 10 faults, 5 are caught. One was in a lookup that was not needed and is gone. Of the other four, one only makes a function twice, which nothing
can tell, and three are safeguards for which no program that needs them was found: what an answer holds is not kept for a later call where a function was made in it, and values put off and values with fields are told apart by where they stand.
720 random programs agreed after the last fix.

**A wrong answer was found by these programs, and it was there before them** (2026-12-29). A structure, or a name of a block, was compiled once for each place it is *written*. In a loop that hands on functions made on the
machine, the same words stand in several scopes with other values, so a function could read `v` of another turn: 1 for 2, or a loop without end. Now it is once for each place it *stands* (`standing` in `lower.ts`).

Loops with a structure as their state (`state.test.ts`): of 14 faults, 12 are caught, two of them by tests added for it. The other two take away a limit that saves time, and a check that is made again when the structure is taken. 480 random loops agreed,
and 240 programs of the two random tests above.

Deep recursion (`deep.test.ts`): 17 kinds of recursion, each 3,000 to 14,000 calls deep, and answers as deep. Besides that, `same` in `support.ts` runs every program of the tests as code for deep
recursion from the start, and so does a test of the corpus. Of 16 faults 12 are caught, five of them as they run without end. Of the others one works a value out twice, one takes the
stack where a list would do for values in fields, and two are safeguards. 440 random programs with other seeds agreed, and 120 that write.

Values given back put off and needed later (`putoff.test.ts`): of 22 faults, 16 are caught, four of them by tests added for it. Of the other six, two would take the same part for a function of other names, which nothing
was found to do. The other four are about claims and what they rest on, where a constant reads such a value or it turns out to be another one that is still put off: no program was found that needs them. The random programs found three mistakes while this was made, each about a claim: counted
twice or not at all, or not naming all it rests on. Some 1,400 random programs with other seeds agreed after that, 120 of them programs that write.

Folds (`fold.test.ts`): of 14 faults, 11 are caught, four of them by tests added for it. The other three only cost time. 320 random folds agreed, and 400 programs of the three random tests above.

Functions made early, and more calls for one value (2026-12-29): of 22 faults, 13 are caught, three of them by tests added for it. Six of the others only cost time. One changed nothing, and what it was in is gone. One is a
safeguard, about patterns that are not a number, and one compiles code for deep recursion twice. 480 random folds with other seeds agreed, and 360 programs of the three random tests above. A function handed over was compiled several times when its first calls stood in each other, up to the point where it was refused
for that: now it is compiled once.

What a loop starts from, tried in few steps (`start.test.ts`, 2026-12-29): of 26 faults, 11 are caught, three of them by tests added for it. Of the other 15, 12 only cost time, or send a call to the machine or start it again in vain. Three are safeguards: a constant tries
nothing, and the machine lends no function while it is observed, nor one whose name was read. 720 random programs of this kind with other seeds agreed, with their claims, and 560 of the four random tests above.

Two things about the other kernels showed in random programs. The reference kernel has a limit of its own to how deep it goes, so it is not compared there. And every kernel took
a number of steps that doubled at each turn to look over what is written after a refutation, or after a claim that waits. The machine here is mended (`UPSTREAM.md`; `look-ahead.test.ts`), and the reference kernel is not. (Until 2026-12-29 this said that a refuted value is
worked out again by each that reads it. That was wrong: `proposals/README.md`, 1.) The random tests still leave out a refuted program that spends its budget.

## Measured

`npm run bench`, 2026-12-20, Node 22, with nothing beside it: the second of two runs, which agree
within about 20%. Measured before `key`, `put`, `spelling` and
functions that read those around them were compiled. Of the code for these programs, only the parser's
has changed since: 16 values are now kept as constants.

| Program | Machine | Compiled as written | Compiled specialized |
|---|---|---|---|
| loop, 100,000 turns | 1,231 ms | 0.41 ms, 2,989x | 0.41 ms, 2,984x |
| parser, 64 terms | 1,230 ms | 3.6 ms, 337x | 4.4 ms, 278x |
| typed squares, 4,096 | 369 ms | stack runs out | 0.14 ms, 2,617x |
| typed letters, 4,096 | 251 ms | stack runs out | stack runs out |
| typed halving, 16,384 | 1,583 ms | 2.4 ms, 656x | 2.4 ms, 661x |

These are times once the host has settled, and leave out compiling. Compiling the parser took
about 5 ms as written; specializing and compiling it took about 135 ms.

Again on 2026-12-22, on another computer (a cloud one, its machine kernel about 1.5 times slower), at
`16ccc1a`, `a18b708` and `062dba0`: functions that read those around them, fields and the shared runtime
cost nothing that shows. The loop stayed about 3,000x, and the parser, in four rounds of 400 calls at each,
took 7.3, 7.4 and 7.8 ms, less than one round differs from the next. With `symbol`, `apply`
and the primitives on texts added, the parser took the same time as at `062dba0`.

Whole programs through the launcher, from making the kernel to the last line, compiling included. `npm run bench`
on a cloud computer, 2026-12-24, before the policy for when to enter (`MACHINE.md`) and with it, the last of two runs:

| Program | Machine | Compiled code, before | Compiled code, now |
|---|---|---|---|
| loop, 100,000 turns | 1,340 ms | 5.5 ms | 6.4 ms |
| parser, 64 terms | 1,516 ms | 61 ms | 67 ms |
| typed halving, 8,192 | 1,147 ms | 64 ms | 52 ms |
| typed squares, 2,048 | 261 ms | 409 ms | 60 ms |
| typed letters, 2,048 | 180 ms | 235 ms | 140 ms |
| a sum 30,000 calls deep | 410 ms | 456 ms | 320 ms |
| 3,000 terms of an endless stream | 67 ms | 325 ms | 76 ms |
| four short lines | 4.8 ms | 7.6 ms | 5.6 ms |
| 3,000 functions made and handed over | 99 ms | 134 ms | 125 ms |

The two runs differ by up to a quarter, and squares by half (117 and 60 ms). The machine took 5 to 30% longer in the run
beside the column "before". Squares, letters and the sum are too deep for the host's stack: the machine makes the first
calls, and how many decides the time.

The same day, before functions made in a body were compiled as one (`MACHINE.md`) and after, the first of two runs, on programs that
make them where the machine evaluates:

| Program | Machine | Compiled code, before | Compiled code, now |
|---|---|---|---|
| 300 functions made, each called 200 times | 1,223 ms | 1,282 ms | 33 ms |
| 300 functions made that call themselves 200 times | 689 ms | 796 ms | 55 ms |
| 3,000 functions made and handed over | 110 ms | 133 ms | 123 ms |

The machine's times are from the run beside the column "before". The other programs did not change by more than two runs differ.

On 2026-12-28, before structures with many keys shared their entries, and after:

| Program | Machine | Compiled code, before | Compiled code, now |
|---|---|---|---|
| a structure grown to 6,000 keys | 106 ms | 1,624 ms | 30 ms |

Before, each entry put in copied all there were, and was not counted as steps. The parser did not change by more than runs differ.

On 2026-12-26, before primitives were values and what is at hand was worked out early, and after:

| Program | Machine | Compiled code, before | Compiled code, now |
|---|---|---|---|
| `fold(int.add, 100000, 0)` | 1,930 ms | 2,255 ms | 18 ms |
| `fold((a, b) => a + b, 100000, 0)` | 2,514 ms | 3,890 ms | 18 ms |

The other programs did not change by more than two runs differ.
