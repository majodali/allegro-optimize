# The machine calling compiled code

**Status, 2026-12-24:** the user accepted the design. All five steps
are built: `enter.ts`, `enter.test.ts`, and the hook in `next/kernel/machine-enter.ts`.

## Aim

When the machine evaluates a call of a composed function, it may let compiled code answer. Before,
only a host could, and no program got faster. Lines printed, refutations and the order of
effects must stay as they are.

Timings of whole programs are in `README.md`, under "Measured".

## Where the machine hands over

One place: `machine-evaluation.ts`, where a call of a composed function opens its body in a run
(`if (fn instanceof Fn)`, then `if (!m.ahead)`). The machine evaluates the call itself, as now, when:

- it evaluates ahead of a run: a check, or `specialize`;
- an observer listens, since compiled code tells it nothing;
- the call has a slice, since compiled code cannot pause. The launcher uses none;
- it is inside an `attempt` (decision 1);
- the function is a module, or is not compiled.

## Rules for one call

1. **An argument put off is handed over as it is.** If compiled code needs it, it stops and names it, the
   machine works it out, and the call starts again. That is safe because the code is pure and the machine
   keeps the argument's value. After 200 restarts, or once they no longer pay, the machine takes the call over.
2. **Working out that argument may perform nothing and wait for nothing.** Compiled code asks for one argument at
   a time, where the machine starts all that a primitive takes: `m3/wait-all.alg` came out in another order.
   - First `enter.ts` looks whether an effect or an unfilled cell can be reached from the argument. If so, the
     machine evaluates the call at once.
   - **Unless it would do nothing else until it has that value** (2026-12-29). Then it works it out, performs and waits, and asks the call again: `EFFECTS.md`, "Values that wait".
   - What that misses, the machine stops at the effect or the wait, and evaluates the call itself. This
     repeats work, and did so for whole programs before there was a look first: a line
     `output.write(show(...))` is itself an argument, and was worked out twice.
3. **An entry that is still put off, and was made there, goes back put off** (2026-12-28). It may never
   end, or be refuted: in `box(n) => {a: n, b: spin(n)}`, working out `b` hung. It goes back as it was written, in a scope that holds what it reads,
   and is worked out if anything needs it, by compiled code where that pays (2026-12-29). So there is nothing to fall back from. Details are in `EFFECTS.md`, "Values still put off".
   Before, the machine evaluated the whole call. It still does where the part reads what its function does not have at hand.
   **What may perform an effect is not answered but given back**, for the machine to go on with (2026-12-28, `EFFECTS.md`).
4. **What was handed in goes back as the same value**, still put off if it was. Without this, halving was no
   faster than on the machine.
5. **A refutation, a stack that runs out, or anything not compiled:** the machine evaluates the call, so reasons
   and places stay exact. The function is then left alone for a while: see below.

## When to compile and enter

Measured on 2026-12-24 (step 4). Times are of whole programs through the launcher.

**What crosses is kept.** The largest cost was no matter of policy: each call, and each new start of one, made the structures it was handed
again. Now a structure and a long text are made once, and kept with the kernel's (`Kept` in
`index.ts`). With it is kept what its entries rest on, whichever call read them, so a later claim may be said to rest on more
than its own call read. An entry that rests on an assumption, a sample or a limit is never kept.

**The policy** (`enter.ts`):

1. **A function that may call itself, directly or through others, is compiled at its first call, where that can be paid for** (rule 7). Entering late is bad: the outermost call
   is then on the machine, and thousands of small ones cross. A parser of 16 terms entered at the ninth call took 700 ms,
   and 80 ms entered at the first. Before structures were kept it was 3.4 s.
2. **Any other is compiled at its ninth call.** Compiling takes 0.3 to 2 ms, and about 5 ms for the first in a process, which a few calls
   do not earn back. On the corpus this compiles 29 functions and not 172, in 31 ms and not 101. From 4 to 32 calls made no
   difference that shows.
3. **A function whose call comes to nothing is left alone for a while:** for 1 call, then 2, 4 and so on, until one is
   answered. Before, it was left for good after three.
4. **Where the host's stack ran out, for no longer than a sixteenth of the steps that fitted.** Each call the machine goes on to make needs
   less of the stack, so one of the next fits, and answers all the rest at once. Since 2026-12-29 this is only for calls too deep for code for deep recursion too (`README.md`, "Deep recursion").
5. **A pause holds for calls already open.** In a deep recursion thousands of calls wait for an argument when the first of
   them comes to nothing. They are not started again.
6. **A call starts again only while that pays:** while the steps done for nothing in it are no more than 200, and 8 times those of its last start. An endless
   stream restarted 600 times before.
   A call that takes fewer than 3 steps and gives back something put off counts as one that comes to nothing (rule 3): the machine does so little sooner
   itself. Without this an endless stream of 3,000 terms took 72 to 75 ms, and 59 to 63 ms before such answers were given.
7. **Compiling is paid for by calls** (2026-12-28). A function costs the size of all it reaches, as that is compiled with it: about 8 to 12
   microseconds for each part, whatever the program. The kernel starts with a credit of 3,000 and earns 2 for each call the machine
   asks about, which takes 11 to 37 microseconds there. What cannot be paid for is the machine's, and is looked at again once the
   credit is a quarter larger. So what is compiled for nothing stays in proportion to the work done.
   Since 2026-12-30 all of it is counted. What a call made before was given belongs to the size: a function that held 1,200 others was priced at 21 parts, and compiling it went through 13,000. And a function that a run comes to is
   charged for (`charge`). It is compiled whatever it costs, as the run would else come to nothing, but what comes next waits for the credit.
8. **A function that does not pay is left to the machine for a while** (2026-12-30, `pays`): for 64 calls, then 128 and so on. A call answered counts for the steps it took. To ask costs one step, to set up one more function made of one as written another,
   and what is done for nothing a sixth of its steps, with the values gone through on the way down a chain. One that owes 64 steps is left alone, and one that has made good for what it owes begins anew. One call owes 16 at most: a long run
   to the first wait is often what makes the next one pay, and without that lists read by a call that calls itself took three to ten times as long. It is counted in steps, and not by a clock, so that two runs of a program do the same.
   One step is about what the machine does in 10 to 25 microseconds, and a tiny call of compiled code took 25, half of that to set up and to ask twice.
   A call that needs what waits is charged when it is asked again (2026-12-31): in a loop that waits, all are open before the first is answered.
9. **A function made in a body that applies primitives alone, and fewer than 32 parts of them, is not entered** (2026-12-30, `small`), as `(x) => (x * 3 + n) % 1009`: each one made is set up anew, which takes more than the machine does for it. Compiled code that calls one still compiles it in.
   One that calls another is not small: it may go down a chain. **A function that was made and holds another that was made is entered at its first call** (2027-01-01, `holdsMade`), and costs what it is as written (`EFFECTS.md`, "Chains of functions").
   And a function too large for the credit is sized again once the credit has doubled, and not after a quarter more.

Tried and left out: a rule for functions whose answers take next to no work (about 5% on two programs, nothing on
the others), and handing over entries that are worked out as they are, not put off (nothing that shows).

**What rule 7 changed.** In `m4` twelve functions of 2,000 to 3,200 were compiled, at 15 to 50 ms each, and most of them called one to five times
for less than 1 ms. Time evaluating, in ms, each in a process of its own, for the first run and the median of three after it:

| Program | Machine | Before | Now |
|---|---|---|---|
| `types.alg` | 28, 15 | 438, 296 | 103, 50 |
| `objects.alg` | 29, 17 | 354, 208 | 97, 58 |
| `logical.alg` | 37, 19 | 267, 212 | 140, 88 |

As many calls are answered as before (113, 92 and 178). The bench did not change by more than runs differ.

**The first credit matters less since open calls are taken over** (below). Without that a program that is one call of a large function
could not be entered later: the parser, of size 999, took 1,800 ms for 64 terms where the credit began at 200, and 1,440 ms on the machine.

**What is left:**

- **A large program that is one call** starts on the machine, until its calls have paid for it. So it takes longer than if it were
  compiled at once: the parser 185 ms and not 51, where the credit begins at 200.
- A program in which compiled code can only answer small calls is somewhat slower than on the machine: up to 40% for letters in a
  new process, where the host has not settled (in the bench, which leaves out the first run, it is faster), and
  up to 17% for 3,000 functions made and handed over that each add once.
- A short program in a new process may take 2 to 13 ms longer, for compiling.

### Taking over an open call

A call that cannot be paid for when it is made is evaluated by the machine, in a frame of its own. At each later call the
compiler looks whether one of these open calls can be paid for by now, the outermost first. If so, compiled code runs that call from its start.

- **Only an answer changes anything.** The machine's work inside the call is then dropped, down to its frame, and the answer takes the call's
  place. If no answer comes, the machine goes on where it was. It is tried again after twice as many calls, six times at most.
- **Only where nothing happened that would show if done twice** since the call was opened: no effect, no claim decided, nothing that waits. So a
  large function that decides claims on its way is not taken over.
- **Steps the machine took inside it are not charged**, as for other work that comes to nothing. They count towards the limit on such work.
- **What the machine worked out of the call's arguments, and of values of the program, is kept.**
- **One frame for each function as written**, however often it calls itself, so a long loop does not grow. The frame does not hold what the first turn was given.

| Parser, credit beginning at 200 | Machine | Without it | With it |
|---|---|---|---|
| 16 terms | 405 ms | 513 ms | 130 ms |
| 64 terms | 1,336 ms | 1,836 ms | 185 ms |

With the credit as it is, 3,000, the bench and `m4` did not change by more than runs differ: nothing there is both that large and that long.

**Checked** by running the programs of `enter.test.ts`, the corpus and the random functions once more with calls begun on the machine and taken
over soon (`createLate` in `support.ts`). Of 19 faults 14 are caught. Of the other five, three cost time only. Two take away the look for effects and
for waits, and change no answer that was found: compiled code asks for a value that is still being worked out, and so gives none. They stay as safeguards.

### Functions made in a body

A function made in a body is a new one at each call of that body. Before, four of each as written were compiled when the
machine called them, and 16 when they were handed over, and all after them went to the machine. Now the first is
compiled by itself, and all after it as one (`instances.ts`):

- The machine makes one by putting the call's arguments in place of its parameters, and tying its names to the call's scope.
  So it differs from the function as written in those places alone. What stands there becomes more parameters of one function,
  which is compiled once. Each is handed its own, still put off where they are. The kernel is not changed for this.
- What its own values rest on is kept with each, as with a structure. A claim in it is counted as the one written, as the machine does.
- The first is compiled by itself, as many are made only once, and what is known of its values makes better code.
- One with a primitive among its own values is compiled so too, since primitives are values in compiled code.
- **What it costs:** one of the block that calls itself by its name, or another function of the block, calls what it was handed, and not
  a function known when it was compiled. That is slower than in the first, and far faster than the machine.

## Steps

On the variant `compiled` a budget of steps ends compiled code too. Compiled code counts a step for each function
entered and each turn of a loop, and the machine adds them to its own when the call is answered.

- **Fewer than on the machine**, which counts each operation: the loop of 100,000 turns takes 100,017 steps, and 500,019 on
  the machine. So a program that fits its budget there fits it here. The tests check that no program and no function they
  run takes more. There are two exceptions. A call that is refuted may take a step or two more, as compiled
  code may ask for an argument that the machine, met by the refutation first, leaves. And a long text joined and never read
  may take many more ("Work on bits", below).
- **When the steps run out, the evaluation ends at its limit.** The machine does not try the call again. So a program
  in which one part refuses and another does not end may end at its limit where the machine finds the refutation.
- **Work that is not answered is not charged**, as the machine does it again and counts it: a call started again for an
  argument, or given up. Once such steps are as many as the whole budget, compiled code is asked no more in that
  evaluation. So the work done is at most about three times the budget.
- **Work on bits.** Comparing texts of one length costs a step for each 64 bits, and copying a list one for each 64 entries, as on the
  machine. The machine charges a joined text when it is read, which compiled code cannot see. So a text of more
  than 1,024 bytes is charged when it is joined, a step for each 64 bytes of the shorter part. So a program that joins long texts and reads little of
  them may end at a limit that it keeps to on the machine: a text of 1,024 bytes doubled 20 times takes 40 steps there, and compiled it
  passes 1,000. A long text that is
  grown and read at each turn costs less than the work it is.
- **What it costs in time:** about 5% on the bare loop, and nothing that shows for the parser, halving or whole programs.

A host that calls compiled code itself may give it a budget too.

## Claims

A result lists how often each claim was decided, and what it rests on. The variant `compiled` lists the same claims
with the same counts, outcomes and reasons as the machine. The tests compare them on every corpus program, on every program of
`enter.test.ts`, and on the functions of the other tests called through `same` (`claimsDiffer` in `support.ts`).

- **Counts.** Compiled code counts each claim that holds, by where it is written. The machine adds the counts
  only when the call is answered: a call that starts again, or is given up, leaves none.
- **A value of the program that decides a claim is not evaluated in compiled code.** It is evaluated once for all, so its
  claims would be lost with a call that is given up, or counted twice where the machine reads it too. The
  machine works it out, as it does an argument. One written inside a function is evaluated at each call.
- **What a claim rests on** is one list for the whole call, of what it *may* rest on (decision 3): every primitive in
  the functions compiled together and in those handed over, and what the values read rested on. The answer rests on
  the same list, for the machine's own claims.
- **A call goes to the machine if that list holds an assumption, a sample or a limit.** Those make a claim weaker
  than decided, or keep its evidence from being stored, and the list does not say which claims they reach. A program that takes much on
  trust gains less from compiled code.

## Steps to build it

1. **Done:** the hand-over with rules 1 to 5, as a kernel variant of its own, `compiled`.
2. **Done:** claims: counts, what they may rest on, and a corpus comparison that includes them.
3. **Done:** steps and the budget.
4. **Done:** a measured policy for when to enter, including short programs.
5. **Done** with each step (`README.md`, under what is checked): checks: planted faults for the new parts, and `m4` with claims compared.

Not included: effects performed or cells awaited in compiled code, compiling
specialized functions during a run, and Wasm.

## Decided by the user, 2026-12-23

1. Compiled code may count fewer steps than the machine: a budget is a safety measure, not a precise one.
   Inside an `attempt` the machine evaluates alone.
2. Compiled functions evaluate arguments lazily, as in rules 1 and 2. To be reviewed if it proves slow.
3. A list of the primitives a claim may rest on is enough.
4. This is a third kernel variant. What proves good goes to Allegro as proposals; nothing is merged back directly.
5. For now a function is entered at its first call. When to enter needs measuring. (Since measured: "When to compile and enter".)
