# Moving to today's Allegro

**Status, 2026-12-28: a draft for the user to decide on.** Nothing here has changed. The whole move was tried in a
throwaway copy, and the figures are from that. The decisions asked for are at the end.

**Pinned now:** `e3f8088e` (2026-12-17). **Proposed:** `0961dd86` (2026-12-28).

## Recommended

Move now. It is small, and it was tried: every check of ours passes there. Keep the retired reference kernel here, for
tests alone. Propose the compiler to Allegro later and whole, once two questions about steps are ruled.

## What changed in Allegro

- **The reference kernel is gone**, and with it kernel variants, `createKernelOf` and the setting `kernel`. The ruling now is
  "A kernel is identified by hash, and there is one".
- **`machine.ts` is six parts over one state record**: `machine-state`, `-tasks`, `-evaluation`, `-rules`, `-specializer` and
  `-observer`. What it does is meant to be the same, step for step.
- **`src/` is gone.** The three files of the first parser that are still needed are in `next/bootstrap/grammar2/`.
- **Our two findings were taken up.** B-225 is mended there by our patch, with our case as a test. The refutation that
  `specialize` may lose is filed as B-232, with no mend known.
- **Allegro waits for an answer from here.** B-233 holds back the splitting of `createCore` until it is decided whether this
  compiler comes over (decision 4).

Of the 209 files copied here, 9 are gone there, 28 differ, 32 programs differ in their comments alone, and 140 are the same.

## What has to be ported

Tried with a script that put our changes into the new files. They are about 230 lines.

| Ours, in `machine.ts` now | Goes to |
|---|---|
| `Enter`, `Lent`, `Needed`, `OpenedCall`, `TakenOver`; `entered`, `openedGen`, `enteredGen` | a new file, `machine-enter.ts`: 157 lines, two thirds of the port |
| `enter`, `attempts`, `happened`, `withoutEffects`, `wasted`, the variant's name | `machine-state.ts` |
| counting open attempts and waits | `machine-tasks.ts`, 5 places |
| the call handed over; effects and claims noted | `machine-evaluation.ts` |
| clearing the counts at each evaluation | `machine-observer.ts`, 1 line |
| `machineWith` | `machine.ts` |
| the patch for B-225 | nothing: Allegro has it |
| `decidedElsewhere`, `RULES` | `core.ts` and `values.ts`, as now |

- **`createKernelOf` becomes ours**, in a small file under `compile/`, so `create.ts` is copied unchanged.
- **The compiler itself does not change.** Only imports of `createKernelOf` do, in the tests, the timings and the survey.
- **`compile/m4.sh`** gets the new pin and the longer list of kernel files.

## What the trial showed

| Check, on the new base | Result |
|---|---|
| Our tests | 122 of 122 |
| `m4`, by the machine, the reference and compiled code | all agree; 1,916 and 2,048 answers, as now |
| Allegro's tests of the kernel, launcher, primitives and bootstrap, nothing handed over | 694 of 694 |
| `npm run bench` | compiled code as fast as now, within noise |

Not tried: planting faults in the ported lines (step 5).

## Testing without the reference kernel

It is used in four test files, `compile/support.ts` and `m4.sh`, as a second opinion beside the machine.

- **Recommended: keep our copy of it, frozen at the old pin, outside `next/`.** It ran on the new `core.ts` and `values.ts` with
  no line changed, and agreed on everything. Allegro dropped it for falling behind and for running tests twice. Neither
  costs us much: it need only cover what we compile.
- **Its limit:** it shares `core.ts` and `values.ts` with the machine, so it cannot catch a fault in those.
- **Its end:** when a later pin breaks it, or changes what a program means, drop it. Do not mend it.
- **The other way** is to compare with the machine and with what each corpus program states. That is simpler, but a fault
  that our hooks put in the machine could then agree with itself.

## Proposing the compiler to Allegro

One kernel means it cannot go over as a variant: it would be **part of the one kernel**, answering by default, under the
kernel's one hash. So I ran Allegro's own tests that way in the trial copy.

| Allegro's tests, compiled code answering by default | Result |
|---|---|
| Kernel, launcher, primitives, bootstrap | 693 of 694 |
| Extensions (`next/ext`) | 13 fail; the machine alone passes them |

**No answer was wrong.** All 14 failures are about steps (or how deep calls stand), and they are the two questions to rule on first:

1. **Compiled code counts fewer steps than the machine** (13 failures). Allegro measures its specializer by steps, so those tests
   would have to ask for the machine alone, or the counts would have to be made equal.
2. **It may also count more** (1 failure). A long text is charged when it is joined, not when it is read. A text doubled 20 times
   takes 40 steps on the machine, and compiled it ends at a limit of 1,000. This is so on the old pin too. `compile/MACHINE.md` says how
   joined texts are charged, but also that what fits a budget on the machine fits it here, which is wrong for such texts.

Two more things speak for waiting:

- **More to trust.** The compiler is 2,850 lines, beside about 5,300 in the machine's files. Allegro trusts its kernel and little else.
- **Little gain there yet.** Of the 1.5 s that `types.alg` takes, evaluating it is 15 ms (`compile/EFFECTS.md`). Compiled code
  helps programs that compute much, and Allegro's corpus has few of those.

**What not to propose:** the hooks alone. With nothing to use them they are dead code, which Allegro has just finished removing.

## Steps

Each ends with the whole suite and `m4` passing, and is a commit of its own.

1. **Prepare on the old pin:** `createKernelOf` moves to `compile/`, and the reference kernel out of `next/`.
2. **Copy** the files at the new pin, drop `src/`, and port the hooks. These cannot be apart: nothing runs between them.
3. **`m4.sh`** takes the new pin. The first run makes its records again, in about 2 minutes.
4. **Papers:** `UPSTREAM.md`, `CLAUDE.md`, `PLAN.md`, `compile/README.md` and `compile/MACHINE.md`, with the statement above put right. `survey/b225.patch` goes, and
   `survey/b225.ts` stays as a check.
5. **Faults:** one planted in each ported place, to see that a test catches it, beside an unfaulted copy.

As the trial has run, this is one session's work. Waiting makes it dearer: Allegro changed the kernel's layout twice in
these eleven days.

## To decide

1. **Move to `0961dd86` now?** Recommended: yes, before the next feature, so that it is not ported twice.
2. **Keep the reference kernel here for tests?** Recommended: yes, frozen.
3. **Propose the compiler to Allegro now?** Recommended: not yet. First rule on the two questions about steps.
4. **What to answer on B-233?** Recommended: "Not yet decided; split `createCore` whenever it suits." Our changes to `core.ts` are
   about 24 lines, so a split costs us little. You would pass this on: nothing here writes to Allegro.
