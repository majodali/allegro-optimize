// What is after a refutation, or after a claim that waits, is looked over in steps that do not double with each name (UPSTREAM.md).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { emitTimed } from "../next/corpus/speed/programs.js";
import { launch } from "../next/launch/launcher.js";
import { output } from "../next/launch/output.js";
import { shipped } from "../next/prims/index.js";
import { kernelOf, type Variant } from "./support.js";

const read = (name: string): string => readFileSync(new URL(`../proposals/look-ahead/${name}`, import.meta.url), "utf8");
const late = { late: { bits: Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1) } };
async function run(text: string, variant: Variant, more: object = {}) {
  const { lines, end } = await launch({
    createKernel: () => kernelOf(variant),
    program: emitTimed(text).program,
    configuration: { ceiling: text.includes("capability output") ? ["output"] : [], steps: 20_000, ...more },
    target: { capabilities: [output], primitives: shipped },
  });
  return { lines, kind: end.kind, reason: (end as { reason?: string }).reason, steps: (end as { steps?: number }).steps ?? 0 };
}

for (const variant of ["machine", "compiled", "late", "deep"] as const) test(`looking ahead works out a value that is still not known once: ${variant}`, async () => {
  const refuted = await run(read("refuted.alg"), variant);
  assert.deepEqual([refuted.kind, refuted.reason], ["refuted", "division by zero"]);
  assert.ok(refuted.steps < 100, `${refuted.steps} steps`);
  const waiting = await run(read("waiting.alg"), variant, { later: [late] });
  // f(1) is 2, doubled 16 times, and 1 more.
  assert.deepEqual([waiting.kind, waiting.lines], ["completed", ["131073"]]);
  assert.ok(waiting.steps < 200, `${waiting.steps} steps`);
});

test("a line after a refutation is decided though a first look at what it reads left that open", async () => {
  // The first look at y opens one call of f and leaves the other. Only the second gets to 2: a value is not to be passed over for having been looked at.
  const text = "f(x) => x + 1\ny = f(f(0))\n1 / 0\ny * 1\n(if y > f(y) then 1 else 0)\n";
  const { result } = await launch({
    createKernel: () => kernelOf("machine"),
    program: emitTimed(text).program,
    configuration: { ceiling: [], steps: 20_000 },
    target: { capabilities: [output], primitives: shipped },
  });
  const outcomes = result!.claims.map((c) => [c.at?.start.line, c.decided, c.refuted, c.waiting]);
  assert.deepEqual(outcomes, [[3, 0, 1, 0], [4, 0, 0, 1], [5, 1, 0, 0]], "as before the kernel was mended");
});
