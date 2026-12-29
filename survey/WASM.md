# Wasm: is it worth adding?

For step 5 of `PLAN.md`: "profile the result; add Wasm only for functions where integer or byte work dominates". Measured 2026-12-29 at `d32d6ae`, Node 22, one cloud
computer. **Decided the same day: no Wasm now, and the hash made faster instead** (section 4). Sections 1 to 3 are from before that.

## 1. How much faster it is

`survey/wasm.ts` makes Wasm of functions of numbers alone, from the same form the JavaScript is made of. It counts the same steps, stops for what is refused, and wraps at 64 bits. It is no part of
the compiler. All answers are those of the machine. `npx tsx survey/wasm.ts`, medians once settled, from the kernel's values and back:

| Program | Compiled now | Held as | Wasm | Times |
|---|---|---|---|---|
| a sum in a loop, 100,000 | 0.65 ms | numbers | 0.05 ms | 13 |
| a product kept below 2^53, 100,000 | 2.1 ms | numbers | 0.46 ms | 4.6 |
| floats, 100,000 | 0.57 ms | numbers | 0.18 ms | 3.2 |
| bytes of a text, 100,000 counted | 0.52 ms | numbers | 0.22 ms | 2.4 |
| division, collatz to 3,000 | 1.1 ms | numbers | 0.56 ms | 1.9 |
| fib(25), calls | 1.0 ms | numbers | 0.9 to 1.3 ms | about 1 |
| a hash that wraps at 2^64, 100,000 | 5.7 ms | BigInt | 0.12 ms | 46 |
| a sum past 2^53, 100,000 | 1.7 ms | BigInt | 0.06 ms | 30 |

- **It pays most where integers pass 2^53**, which are BigInt now. Wasm has 64-bit integers, so it needs no second version either.
- **Small calls from JavaScript cost more**: 100,000 took 4.2 ms, and 1.0 ms to a JavaScript function, as each integer crosses as a BigInt.
- **Deep recursion is not solved by it**: the host's stack took 20,000 calls in Wasm, and not 30,000.

## 2. How much of the work could use it

Each step that compiled code takes was counted by what its function, and all it calls, holds:

| | Steps | Numbers alone |
|---|---|---|
| parser, 64 terms | 109,677 | 0% |
| typed halving, squares and letters | 156,446 | 0% |
| the standard language's programs (`m4`) | 28,216 | 0% |
| the corpus (`m1` to `m3`) | 17,430 | 77%, all of it in calls too small to matter |
| loops and sums made for `npm run bench` | | 100% |

The rest is structures, arguments put off, functions as values, and texts made or compared. None of it was a function that only reads the bytes of a text. So both goals, the parser and typed programs, gain nothing.

Where a program is numbers alone, little is left to gain: of the 5.6 ms that the loop of 100,000 turns takes as a whole program, a fifth is spent in compiled code.

## 3. Where the time goes instead

Whole programs with compiled code, a profile of many runs in one process:

| Program | All | Compiled code | The machine and launching | of that, SHA-256 | Compiling |
|---|---|---|---|---|---|
| parser, 64 terms | 60 ms | 38% | 36% | 13 ms | 11% |
| typed halving, 8,192 | 60 ms | 27% | 52% | 21 ms | 7% |
| typed squares, 2,048 | 74 ms | 27% | 46% | 23 ms | 7% |
| typed letters, 2,048 | 108 ms | 21% | 42% | 23 ms | 6% |
| four short lines | 7.5 ms | 5% | 73% | 3 ms | 4% |

**The largest single cost is `next/kernel/hash.ts`**, Allegro's SHA-256 for what a function or module is known by. It is written in JavaScript as it must run in a browser and answer at once. This is byte work, so
it was tried in Wasm too (1.7 KB, made from C), in JavaScript that keeps to 32-bit integers, and in Node's own, which a browser lacks, as a bound:

| | As it is | JavaScript, 32-bit | Wasm | Node's own |
|---|---|---|---|---|
| 1 MiB | 33 to 34 ms | 6.4 ms | 5.1 ms | 0.7 ms |
| parser, 64 terms, whole program | 51 to 60 ms | 42 ms | 40 ms | 38 ms |
| typed halving | 50 to 54 ms | 37 ms | 34 ms | 28 ms |
| typed squares | 56 ms | 42 ms | 36 ms | 32 ms |
| typed letters | 76 to 78 ms | 62 ms | 52 ms | 50 ms |
| four short lines | 5.6 to 5.9 ms | 3.4 ms | 2.8 ms | 2.1 ms |

And most of it is done again: of the 2,503 texts hashed for the typed programs 212 differ, and of the parser's 1,457, 461. The machine alone hashes too, so Allegro itself would gain the same milliseconds.

## 4. The hash, since

Written in JavaScript that keeps to 32-bit integers, and with the digest of a module kept (`UPSTREAM.md`): each claim decided in a module is known by that digest, and
went through the whole module again. Medians of runs in one process, two of each:

| Whole program, with compiled code | Before | Now | Before, with Node's own hash |
|---|---|---|---|
| parser, 64 terms | 49 to 51 ms | 39 to 40 ms | 36 to 38 ms |
| typed halving, 8,192 | 53 to 54 ms | 24 to 26 ms | 28 to 31 ms |
| typed squares, 2,048 | 50 to 56 ms | 29 ms | 32 to 36 ms |
| typed letters, 2,048 | 68 to 76 ms | 48 ms | 50 to 52 ms |
| loop, 100,000 turns | 4.9 ms | 3.5 to 3.7 ms | 3.3 to 3.8 ms |
| four short lines | 5.4 to 5.5 ms | 2.3 to 2.4 ms | 2.0 to 3.1 ms |

1 MiB takes 5.5 ms, and took 33. The first run in a process gains about as many milliseconds, but for the parser's, where two runs differ by more than that.

## What was proposed

1. **No Wasm in the compiler now.** It would be a third form of the code, beside plain JavaScript and generators, with its own hand-over, claims and tests, for programs that are not the goal.
2. **Instead, make the hash faster in JavaScript**, and see whether a digest can be kept and not worked out again. The first is about 15 lines in one copied file, and a proposal for Allegro.
3. **If integers past 2^53 matter, first the cheap step:** writing `BigInt.asIntN` in place of the call of `W` took the hash loop from 5.7 to 2.5 ms.
4. **What would change this:** real programs that spend their time in loops of numbers alone, above all with integers past 2^53, as hashes, random numbers or codecs do. `survey/wasm.ts` is then the start.

Not measured: structures held in Wasm's own collected memory (WasmGC). That is the only way it could reach the parser and typed programs, and would mean the whole runtime again, not an emitter beside it.
