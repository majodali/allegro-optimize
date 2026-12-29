# allegro-optimize

An experimental offshoot of Allegro (`majodali/allegro`), by its designer: Allegro's kernel made much
faster by compiling Allegretto functions, specialized or as written, to JavaScript first, and to Wasm
later only where that pays.

Read `PLAN.md` for the decisions and steps, `compile/README.md` for how the compiler works and what is
checked, `survey/README.md` for what `specialize` leaves, `UPSTREAM.md` for what is copied, and `proposals/README.md` for what is proposed to Allegro.

## Commands

Node 22, after `npm ci`.

- `npm run typecheck`
- `npm test`: the whole suite, about 2 minutes on four cores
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
- Effects are performed by the machine for now. Whether compiled code should run them itself is to be looked at again later. No line may be lost
  that the machine writes, and loops that write at each turn may run at about the machine's speed (2026-12-28).
- No Wasm now (2026-12-29): the parser, typed programs and `m4` spend no step in functions it suits (`survey/WASM.md`). The kernel's SHA-256 was made faster instead.
- When to compile and enter a function was to be measured, with the first call for a start. It since was
  (`compile/MACHINE.md`, "When to compile and enter").
- So far the user has approved each step, and each commit, before it was made.

## Where it stands (2026-12-29)

Sessions in the cloud work on a branch `claude/...`, not on `main`; look there for what is newest. Steps
1 to 4 of the plan are done. The machine can now call compiled code itself, as the kernel variant `compiled`
(`compile/enter.ts`); `machine` stays the default. 190 of 190 tests pass, and every corpus and `m4` program does
what it states on the new variant. Whole programs run about 20 to 200 times faster where compiled code can answer
the outermost calls, and about 3 to 35 times where recursion is too deep for the host's stack: that runs again as code made of generators (`compile/README.md`, "Deep recursion"). Where it can only answer small
calls they may be up to 40% slower.

Claims are counted there as on the machine, and a budget of steps ends compiled code too. The tests compare both.
Without a budget, a program that does not end runs on.

All steps of `compile/MACHINE.md` are done. Functions made in a body are compiled once for all that are made of one as
written (`compile/instances.ts`). Compiling is paid for by calls, and a call open on the machine may be taken over once it is
paid for (`compile/MACHINE.md`, "When to compile and enter").

Effects stay the machine's. A function that may perform one is compiled up to it, and gives back what is left of its body for the machine to go on with
(`compile/EFFECTS.md`). A loop that writes at 1 turn in 100 takes about a tenth of the machine's time. One that writes at each turn is 5 to 8% slower than on the machine.

What compiled code has put off, and nothing has read, goes back put off (`compile/EFFECTS.md`, "Values still put off"). So does a function made in compiled code. If anything needs such a value later, compiled code
works it out again, whether compiled code or the machine asks (same file, "Who works it out later"): `len(mk(20000))` took as long as on the machine, and takes about a seventh.

**Proposed next, not yet agreed:**

Nothing at present. All steps of `PLAN.md` are done or decided. What Allegro may carry over is written up in `proposals/README.md`, with patches (2026-12-29).

**Open:**

- A loop whose first state is what a call gives still piles up its sums: about 0.8 of the machine's time (`compile/EFFECTS.md`, the table of loops with a structure as their state).
- A function made by a call, and handed over as written, as `fold(add(k), n, 0)`, still piles up, and so does a fold inside a fold: 0.12 to 0.16 of the machine's time, where others take 0.03. The first took 0.03 to 0.05 before code for deep recursion (`compile/README.md`, "Deep recursion").
- Every kernel, Allegro's own among them, may take a number of steps that doubles with each name to look over what is after a refutation, or after a claim that waits. `proposals/README.md` (1) has programs that show it, and a patch for Allegro. The copy here is not mended.
- A line that calls a function which writes only sometimes, and a call that is handed a function which writes, are still the machine's.
- Programs with fields have no timing. Figures from two computers do not compare.
- A few specialized random programs over fields, and one over data, are refused with "it reads a parameter
  of a function that is not in it". That is safe, as the machine answers, but the cause is not known.
- Where a program is refuted, compiled code may count another claim as the one the refutation reached, or miss one.
  Lines and reasons are the same. Seen in 3 of 1,544 random programs, and in one of about 480 that build what they do not work out: a claim counted 4 times, and 3 on the machine.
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
- `createCompiling(0)` compiles every function at its first call. The tests use it, to try the hand-over in as many places
  as may be; the default waits (`compile/enter.ts`).
- Do not print a corpus argument in full: some are endless streams.
- In Allegretto, a lambda cannot have an indented body, and `use`, `none` and `is` cannot be names.
