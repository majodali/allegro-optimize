// Runs the programs beside this file with an Allegro checkout's own command, cut to fewer sums, and prints the steps of each.
//
//   node proposals/look-ahead/repro.mjs <path of an Allegro checkout, after npm ci>

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const allegro = process.argv[2];
if (allegro === undefined) throw new Error("give the path of an Allegro checkout");
const SUMS = [4, 8, 12, 16];
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
/** The same program with only the first sums. */
const cut = (text, n) => text.replace(/^x(\d+) = x\d+ \+ x\d+\n/gm, (line, i) => (Number(i) > n ? "" : line)).replaceAll("f(x16)", `f(x${n})`);
const [refuted, waiting] = [read("refuted.alg"), read("waiting.alg")];
const programs = [
  ["refuted.alg", refuted, []],
  ["the same, with 1 / 1 for 1 / 0", refuted.replace("\n1 / 0\n", "\n1 / 1\n"), []],
  ["the same, x0 from another function", refuted.replace("x0 = f(1)", "g(x) => x + 1\nx0 = g(1)"), []],
  ["waiting.alg", waiting, ["--later", "late=1"]],
  ["the same, with late there from the start", waiting, ["--input", "late=1"]],
];
const dir = mkdtempSync(path.join(tmpdir(), "look-ahead-"));
try {
  for (const language of ["allegretto", "standard"]) {
    console.log(`\n${language.padEnd(42)}${SUMS.map((n) => `${n} sums`.padStart(10)).join("")}`);
    for (const [name, text, flags] of programs) {
      // The standard language hands every text its output, and declares no input this way.
      if (language === "standard" && text.includes("input late")) continue;
      const steps = SUMS.map((n) => {
        const [file, result] = [path.join(dir, "program.alg"), path.join(dir, "result.json")];
        writeFileSync(file, cut(text, n));
        rmSync(result, { force: true });
        try {
          execFileSync("npx", ["tsx", "next/launch/allegro.ts", "run", file, "--language", language, ...flags, "--result", result], { cwd: allegro, stdio: "ignore", timeout: 60_000 });
        } catch {
          // A refuted program ends with exit code 1, and has written its result.
        }
        const { end } = JSON.parse(readFileSync(result, "utf8"));
        return `${end.steps ?? end.kind}`.padStart(10);
      });
      console.log(name.padEnd(42) + steps.join(""));
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
