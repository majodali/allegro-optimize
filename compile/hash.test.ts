// The kernel's SHA-256 as it is written here, and the digests of modules it keeps (UPSTREAM.md).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { sha256, sha256Text } from "../next/kernel/hash.js";
import type { Value } from "../next/kernel/interface.js";
import { Bits, Expr, Fn, Lazy, Param, ScopeV, Struct, type V } from "../next/kernel/values.js";
import { createKernelOf } from "./kernels.js";
import { chance } from "./support.js";

const theirs = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

test("the hash gives the standard's digests, and those of the host, at every length around a block", () => {
  assert.equal(sha256Text(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Text("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(sha256Text("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"), "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  const below = chance(20261229);
  for (const n of [...Array(300).keys(), 1_000, 4_095, 65_536, 1_000_003]) {
    const bytes = Uint8Array.from({ length: n }, () => below(256));
    assert.equal(sha256(bytes), theirs(bytes), `${n} bytes`);
    // Part of a longer one, as it stands in its buffer.
    if (n > 8) assert.equal(sha256(bytes.subarray(3, n - 2)), theirs(bytes.subarray(3, n - 2)), `${n - 5} bytes of ${n}`);
  }
  assert.equal(sha256Text("é→𝄞"), theirs(new TextEncoder().encode("é→𝄞")));
});

/** A function that claims `held`, and what else it holds; and its claim. */
const claiming = (k: ReturnType<typeof createKernelOf>, held: V, other: V): { f: Fn; claim: Expr } => {
  const claim = new Expr(k.kernelPrimitive("claim") as unknown as V, [held]);
  return { claim, f: new Fn([new Param("x")], new Struct([[null, claim], [null, other]])) };
};
const bits = (n: number): Bits => new Bits(Uint8Array.of(n), 8);

test("the key of a claim is the same however often it is asked, and tells modules and declarations apart", () => {
  const k = createKernelOf("machine");
  const key = ({ f, claim }: { f: Fn; claim: Expr }, role?: "input" | "module", of = k): string =>
    of.claimKey(claim as unknown as Value, f as unknown as Value, [], role === undefined ? undefined : [{ role, name: "x" }]);
  const [a, b, c] = [claiming(k, bits(1), bits(2)), claiming(k, bits(1), bits(3)), claiming(k, bits(1), bits(2))];
  const [ka, kb] = [key(a), key(b)];
  assert.notEqual(ka, kb);
  assert.deepEqual([key(a), key(b), key(c)], [ka, kb, ka]);
  const [input, module] = [key(a, "input"), key(a, "module")];
  assert.equal(new Set([ka, input, module]).size, 3);
  assert.deepEqual([key(a, "input"), key(a)], [input, ka]);
  // The reference kernel keeps nothing.
  const other = createKernelOf("reference");
  assert.equal(key(claiming(other, bits(1), bits(2)), undefined, other), ka);
});

test("the digest of a module is not kept where what it holds may still change", () => {
  const k = createKernelOf("machine");
  const later = new Lazy(bits(2), new ScopeV(undefined));
  const { f, claim } = claiming(k, bits(1), new Struct([[null, later]]));
  const key = (): string => k.claimKey(claim as unknown as Value, f as unknown as Value, []);
  const before = key();
  later.value = bits(3);
  const after = key();
  assert.notEqual(after, before);
  const plain = claiming(k, bits(1), new Struct([[null, bits(3)]]));
  assert.equal(after, k.claimKey(plain.claim as unknown as Value, plain.f as unknown as Value, []));
});
