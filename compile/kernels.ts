// The kernels the checks and timings compare, by name.

import type { Kernel } from "../next/kernel/interface.js";
import { createMachine } from "../next/kernel/machine.js";
import { createKernel as createReference } from "../oracle/kernel.js";
import { createCompiling } from "./enter.js";

const kernels = {
  /** Allegro's kernel. */
  machine: createMachine,
  /** Allegro's reference kernel, which it has since retired: a second opinion, for tests alone (UPSTREAM.md). */
  reference: createReference,
  /** The machine, with compiled code answering the calls it can. */
  compiled: createCompiling,
};

export const createKernelOf = (name: keyof typeof kernels): Kernel => kernels[name]();
