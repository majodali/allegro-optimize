# Copied from Allegro

These files are copied unchanged from `majodali/allegro` at commit
`0961dd8630b464c9acfb8bfe6305433d36aaacd8` (2026-12-28), in the same layout. Copy more only when a step needs it,
from the same commit, and list it here. Note here any copied file we change. Until 2026-12-28 the pin was
`e3f8088e` (2026-12-17); `REPIN.md` tells of the move.

**Changed here**, so that the machine can ask something else to answer a call (about 270 lines):

- `next/kernel/machine-enter.ts` is ours: Allegro has no such file. It holds what may answer, what the machine lends it (two of these make a structure or a function that is put off, and the function a name is bound to, in the place of its evaluation), and how it is asked. A value that was given back put off is asked for in the same way (`PutOff`, `askedFor`; `machine-evaluation.ts` does so).
- `next/kernel/machine.ts`: `machineWith` makes a machine that asks. `createMachine` gives the machine as Allegro has it, which
  never hands a call over.
- `next/kernel/machine-state.ts`, `machine-tasks.ts`, `machine-evaluation.ts` and `machine-observer.ts`: where a call is handed over, and the
  counts of open attempts, of what happened, and of steps for nothing.
- `next/kernel/hash.ts` (2026-12-29): the same SHA-256, about six times as fast. It keeps to signed 32-bit integers, and takes no array apart in its loops.
- `next/kernel/core.ts`: `moduleDigest` keeps the digest of a module's function (2026-12-29). The key of each claim decided in a module holds it, and it was worked out from all of the module each time. Not kept where
  the module holds a cell or a value put off. Both this and the last are proposed to Allegro (`proposals/README.md`), whose own kernel tests all pass with them.
- `next/kernel/machine-evaluation.ts` and `machine-state.ts`: looking ahead, a value that is still not known is not worked out again while nothing has moved (`lookedOver`, 2026-12-29). Also
  proposed to Allegro (`proposals/README.md`, 1). Here it counts too, as something that moved, a value put off that compiled code has worked out. `oracle/kernel.ts` is not mended.
- `next/kernel/machine-evaluation.ts`, `machine-observer.ts`, `machine-state.ts`, `interface.ts`, `next/launch/output.ts` and `next/launch/report.ts`: effects are performed for compiled code, kept and compared (`effect`, 2026-12-29; structures too since 2026-12-30, `sameData`), and `atOnce` says of one that it answers at once.
- `next/kernel/interface.ts`, `machine-observer.ts` and `next/launch/launcher.ts`: `waitsFor`, so that the launcher does not go through all that waits at each answer (2026-12-29). Proposed to Allegro (`proposals/README.md`, 5).
- `next/launch/clock.ts` (2026-12-30): the virtual clock keeps open waits in a heap, and does not go through all of them at each answer. The order is the same. Proposed to Allegro (`proposals/README.md`, 5).
- `next/kernel/machine-evaluation.ts`: a value given back put off that was begun, and waits, goes on from there and is not asked for again from its start (2026-12-29).
- `next/kernel/values.ts` and `machine-evaluation.ts` (2026-12-30): any value put off, and not only one given back so, may have been worked out by compiled code since (`worked` on `Lazy`), and is put in when it is next read.
- `next/kernel/machine-evaluation.ts`: whoever reads a value that was begun before is told what it rests on already, and not only for values given back put off (2027-01-02). On the machine alone no program was found where that makes a difference.
- `next/kernel/machine-evaluation.ts`: an argument that was worked out while another was waited for is taken with what it rests on (`over`, 2027-01-02). Proposed to Allegro (`proposals/README.md`, 8). `oracle/kernel.ts` is not mended.
- `next/kernel/machine-tasks.ts`, `machine-evaluation.ts` and `machine-state.ts`: looking ahead while something waits, a value that is being worked out above is not taken for one that needs itself (`stopping`, 2026-12-31). Proposed to Allegro (`proposals/README.md`, 7).
- `next/kernel/core.ts`: `decidedElsewhere` counts the claims compiled code decides.
- `next/kernel/core.ts` and `values.ts`: the rule each metadata field is registered with is kept in `RULES`, for the compiler to
  read. The kernel itself does not use it.
- `next/corpus/allegretto.ts`: `readStandard` throws, because the engine that reads the standard
  language is not copied. So the programs of milestone 4 (`m4/`) are not copied either.

**From the old pin:** `oracle/kernel.ts` is Allegro's reference kernel, `next/kernel/kernel.ts` at `e3f8088e`, with only its imports
changed. Allegro has retired it. Tests alone use it here, as a second opinion beside the machine. It uses `core.ts` and `values.ts` too, so
it tells nothing of a fault in those. When a later pin breaks it, drop it; do not mend it.

- `LICENSE`
- `next/bootstrap/allegretto-grammar.ts`
- `next/bootstrap/driver.ts`
- `next/bootstrap/emit.ts`
- `next/bootstrap/grammar2/base-grammar.ts`
- `next/bootstrap/grammar2/engine.ts`
- `next/bootstrap/grammar2/types.ts`
- `next/bootstrap/literal.ts`
- `next/bootstrap/reader.ts`
- `next/corpus/allegretto.ts`
- `next/corpus/allegretto/README.md`, and the programs under `m1/`, `m2/` and `m3/`
- `next/corpus/speed/parser.alg`
- `next/corpus/speed/programs.ts`
- `next/corpus/speed/typed.alg`
- `next/kernel/core.ts`
- `next/kernel/create.ts`
- `next/kernel/hash.ts`
- `next/kernel/interface.ts`
- `next/kernel/machine.ts`
- `next/kernel/machine-evaluation.ts`
- `next/kernel/machine-observer.ts`
- `next/kernel/machine-rules.ts`
- `next/kernel/machine-specializer.ts`
- `next/kernel/machine-state.ts`
- `next/kernel/machine-tasks.ts`
- `next/kernel/saved-program.ts`
- `next/kernel/values.ts`
- `next/kernel/walk.ts`
- `next/launch/checks.ts`
- `next/launch/clock.ts`
- `next/launch/files.ts`
- `next/launch/http.ts`
- `next/launch/language.ts`
- `next/launch/launcher.ts`
- `next/launch/node-files.ts`
- `next/launch/output.ts`
- `next/launch/report.ts`
- `next/launch/scripted-transport.ts`
- `next/launch/timer.ts`
- `next/prims/hashes.ts`
- `next/prims/index.ts`
- `next/tools/configuration.ts`
