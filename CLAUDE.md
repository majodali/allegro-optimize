# allegro-optimize

An experimental offshoot of Allegro (`majodali/allegro`), by its designer: Allegro's kernel made much
faster by compiling Allegretto functions, specialized or as written, to JavaScript first, and to Wasm
later only where that pays.

Read `PLAN.md` for the decisions and steps, `compile/README.md` for how the compiler works and what is
checked, `survey/README.md` for what `specialize` leaves, `UPSTREAM.md` for what is copied, and `proposals/README.md` for what is proposed to Allegro.

## Commands

Node 22, after `npm ci`.

- `npm run typecheck`
- `npm test`: the whole suite, about 2 and a half minutes on four cores
- `bash compile/m4.sh [Allegro path or URL]`: the check on the standard language's programs (`m4`), about
  35 s, and 3 minutes the first time, for records it then keeps in `dist/`. It clones Allegro at the pinned
  commit (from GitHub if no path is given) and only reads it.
- `npm run bench`: timings. Only valid on a quiet computer.
- `npm run survey`: writes to `survey/made/`, which git ignores

## Decided by the user

- This is an experimental prototype, to show a benefit. It need not stay close to Allegro's `main`. The Allegro project carries over
  what it wants by hand.
- Copy from Allegro only what is needed, always from the pinned commit `0961dd86`, and list it in
  `UPSTREAM.md` with any change made to it.
- Allegro itself stays untouched: work here has only read it.
- First scope: pure functions, no cells, arguments that can be evaluated eagerly. Lazy arguments,
  effects and cells are to be discussed before work on them starts (lazy arguments and effects since were: see below).
- The first goals are the specialized parser and typed programs.
- Step counts were ignored until the system worked. A worker thread comes later, for large functions only.
- Compiled code may count fewer steps than the machine, and evaluates arguments lazily. It is a third kernel
  variant. What proves good goes to Allegro as proposals; nothing is merged back directly.
- **The goal is that most programs run entirely compiled** (2026-12-29): on other platforms everything is, and Allegro is to come close. So for each obstacle to compiling, assume there is a way
  around that gives up no functionality, also where it takes a new feature: continuations, more said about an effect, effects as monads, undoing and redoing them. What comes of it is a proposal, and things may be tried freely. The kernel's hook may change.
- What could lose a line or write it twice needs something that guards against it (2026-12-29). No line may be lost that the machine writes (2026-12-28).
- No Wasm now (2026-12-29): the parser, typed programs and `m4` spend no step in functions it suits (`survey/WASM.md`). The kernel's SHA-256 was made faster instead.
- When to compile and enter a function was to be measured, with the first call for a start. It since was
  (`compile/MACHINE.md`, "When to compile and enter").
- So far the user has approved each step, and each commit, before it was made.

## Where it stands (2027-01-01)

Sessions in the cloud work on a branch `claude/...`, not on `main`; look there for what is newest. Steps
1 to 4 of the plan are done. The machine can now call compiled code itself, as the kernel variant `compiled`
(`compile/enter.ts`); `machine` stays the default. 268 of 268 tests pass, and every corpus and `m4` program does
what it states on the new variant. Whole programs run about 20 to 200 times faster where compiled code can answer
the outermost calls, and about 3 to 35 times where recursion is too deep for the host's stack: that runs again as code made of generators (`compile/README.md`, "Deep recursion"). Where it can only answer small
calls they may be up to 40% slower.

Claims are counted there as on the machine, and a budget of steps ends compiled code too. The tests compare both.
Without a budget, a program that does not end runs on.

All steps of `compile/MACHINE.md` are done. Functions made in a body are compiled once for all that are made of one as
written (`compile/instances.ts`). Compiling is paid for by calls, and a call open on the machine may be taken over once it is
paid for (`compile/MACHINE.md`, "When to compile and enter"). All that compiling costs is counted, and a function that does not pay for it is left to the machine for a while (2026-12-30, same place, rules 7 to 9).

Compiled code performs effects that answer at once (`output.write`) itself, wherever they stand (2026-12-29, `compile/EFFECTS.md`, "Performing effects in compiled code"). The machine keeps each with its answer, so that a run that comes to
nothing performs none again, and compares them. A loop that writes at each turn takes about a fifth of the machine's time or less.

In programs that wait (`timer`, `http`) compiled code does what stands around each wait (2026-12-29, `compile/EFFECTS.md`, "Values that wait"). Only the machine waits: compiled code stops before one, or names the value it waits for and is asked again. Work of some size between waits takes about a
fifth to a third of the machine's time, also in functions called there (2026-12-31, same file, "Loops that wait and then call"). Loops that do next to nothing at each turn take about as long as on the machine, or down to half (2026-12-30, same file, "Long chains"): the machine holds only the values of a chain that wait. Where each turn waits they still take up to about 1.2 times as long (same file, "Loops that wait at each turn"): much of what was thought lost was the tests' own clock.

A list that is built and then read with a wait takes a fifth to a half of the machine's time, and took up to 2.7 times as long (2026-12-31, same file, "Lists that are read with a wait").

Chains of functions made by functions (`comp(f, g)`) are entered at their outermost link, also beside a wait: 5 questions at any length, and 2,405 before for 1,200 links. They take 0.6 to 0.8 of the machine's time at that length, and took up to 1.5 times as long (2027-01-01, same file, "Chains of functions").

What performs or waits inside a structure, or is handed to a function that is a value, stays in compiled code too (2026-12-30, same file, "In structures and functions that are values"): such programs that write take about a tenth of the machine's time. A call that meets one is run again as `wary` code,
which takes no entry and no parameter for pure.

Compiled code also hands an effect a structure (`report.message`), and compiles claims whose outcome is a value that is only looked into, as in `positive(n) => claim(n > 0)` (2026-12-30, same file, "What an effect is given" and "The outcome of a claim"): about a twentieth of the machine's time.

Shapes that took time with the square of their length (functions made around one another, long texts in a chain, unread values beside a wait) no longer do (2026-12-30, same file, "Shapes that were slow"). A wait asked for twice and claims counted twice, both older, were found and mended with them.

The machine refuted a correct program where the second part of `then` reads a value that the first is still working out and that waits (2026-12-31). It is mended here, and is Allegro's fault too: `proposals/README.md` (7) has a patch.

What compiled code has put off, and nothing has read, goes back put off (`compile/EFFECTS.md`, "Values still put off"). So does a function made in compiled code. If anything needs such a value later, compiled code
works it out again, whether compiled code or the machine asks (same file, "Who works it out later"): `len(mk(20000))` took as long as on the machine, and takes about a seventh.

A claim could be told as decided that rests on an assumption, where two arguments of a primitive wait (2027-01-02). It is mended here, and is Allegro's fault too: `proposals/README.md` (8) has a patch. A correct program that was refuted since the step before, where calls are taken over early, is mended as well (`compile/EFFECTS.md`, "Which claims are told").

A line could be written twice where an entry of a structure performs and is read both by a name and by itself (since 2026-12-30). It is mended (2027-01-02, `compile/EFFECTS.md`, "A line that was written twice").

**Proposed next, not yet agreed:**

What still goes to the machine: `compile/EFFECTS.md`, "What still goes to the machine". Apart from that, all steps of `PLAN.md` are done or decided. What Allegro may carry over is written up in `proposals/README.md`, with patches (2026-12-29).

**Open:**

- The machine, and the reference kernel, take time that doubles with each level to hand an effect a structure whose parts stand in it twice (`proposals/README.md`, 5). Not mended here.
- A loop still piles up where its first state takes more than about 130,000 steps, or decides a claim (`compile/README.md`, "Functions handed over"). An entry of its state that is never needed and refuses or does not end piles up too: about 0.4 of the machine's time.
- Allegro's own kernel, and the reference kernel here, may take a number of steps that doubles with each name to look over what is after a refutation, or after a claim that waits. The machine here is mended (2026-12-29); `proposals/README.md` (1) has a patch for Allegro.
- After one answer, compiled code may ask for what two parts wait for next, that have nothing to do with one another, in another order than the machine (about 1 in 200 random programs that wait), and now and then write their lines so.
- What performs and is put in a structure, or handed to a function that is a value, still sends the call back to the machine where the call meets fields.
- Chains of 60 functions or fewer that are put together by another (`comp(f, g)`) take 1.2 to 2.3 times as long as on the machine, and once 3.4, some 2 to 10 ms in all; longer ones beside a wait up to 1.4 times (`compile/EFFECTS.md`, "Chains of functions").
- Folds with few turns, small trees that are looked up, and a list handed to a function that is a value may take 1.2 to 4 times as long beside a wait, some 10 to 80 ms (`compile/EFFECTS.md`, "Lists that are read with a wait").
- The report of a claim may leave out a wait that was started, or a line that was written, within it and that it does not need (1 in about 4,300 random programs; `compile/EFFECTS.md`, "In structures and functions that are values").
- Timings: `tsx` makes compiled code look slower, as it wraps each function made. Turn the files into plain JavaScript first, and repeat: a ratio varies by about 0.1.
- Programs with fields have no timing. Figures from two computers do not compare.
- A few specialized random programs over fields, and one over data, are refused with "it reads a parameter
  of a function that is not in it". That is safe, as the machine answers, but the cause is not known.
- Claims may be counted some more or fewer times than on the machine alone, mostly in programs that are refuted: after a refutation, or a claim that waits, the machine looks over what follows and counts what it meets, and how far it comes rests on what compiled code has
  worked out already. About 1 in 130 random programs made to be refuted. None seen was untrue (`compile/EFFECTS.md`, "Which claims are told").
- A list whose entries claim takes up to 1.8 times as long as on the machine beside a wait, some 50 to 70 ms for 1,200 entries.
- Where many parts refuse after a wait, compiled code may give another's reason, or write a line before the refutation that the machine does not write, or leave out one that it does. Only seen in programs that both refute: about 1 in 100 made at random to refuse in many places (2026-12-31), and none of 2,400
  others. In what order such parts go on is not laid down (`compile/EFFECTS.md`, "Which refusal is told").
- `specialize` may lose a refutation (`survey/refusal.ts`). It is Allegro's B-232, being worked on there.
- A long text that is joined and not read costs more steps compiled than on the machine (`compile/MACHINE.md`, "Work on bits").

## Worth knowing

- A field must be registered before a function that writes it is compiled.
- A new feature is checked against both kernels, on the corpus, and by planting faults in the compiler to
  see that a test catches each. Start that from a passing suite: from a failing one every fault looks
  caught. Give each run a time limit, as a fault may make compiled code run for ever. The runner was a
  throwaway script and is not kept. Run an unfaulted copy beside them, and end the whole process group of a run
  that is stopped: test processes left behind slowed the rest until everything timed out, and so looked caught.
- `createLate()` (`compile/support.ts`) begins calls on the machine and takes them over soon. The tests use both.
- `createDeep()` (`compile/support.ts`) runs every call as code for deep recursion from the start. A change to `emit-js.ts` must hold for both kinds of code, and `same` tries both.
- Look at every round of a timing, not only the best or the middle one: one round in nine took 20 times as long, and no figure showed it.
- `createCompiling(0)` compiles every function at its first call, and leaves none alone for not paying. The tests use it, to try the hand-over in as many places
  as may be; the default waits (`compile/enter.ts`), and is the tests' variant `usual`.
- Do not print a corpus argument in full: some are endless streams.
- In Allegretto, a lambda cannot have an indented body, and `use`, `none` and `is` cannot be names.
