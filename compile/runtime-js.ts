// What compiled JavaScript stands on, as text: it is put before the functions, in each way of
// holding an integer. A value of kind "any" is held as
//   an integer   a number, or a BigInt in the exact way      a truth     a boolean
//   a float      a Float                                     a symbol    the kernel's own object
//   a text       a string, one character from 0 to 255 a byte
//   a structure  a Structure, its entries by property,       a function  a Code
//                or a Table where it has many
// 64 bits may be held in any of three ways: as an integer, a float or a text of eight bytes. What
// takes "any" treats the three alike, so it never matters which of them was made.

export type Mode = "numbers" | "bigint";
/** A structure with more keys than this is held as a Table. */
export const MANY = 16;
/** So many calls may wait for others in code for deep recursion: more than the machine has room for. After that the call is the machine's. */
export const DEEPEST = 2_000_000;

/** How many calls may be made to work one value out early: many where that has paid, and few where it has not. */
const [MANY_CALLS, FEW] = [256, 16];

/** After so many effects in one call, it stops where it next may ("stop" in ir.ts), and the machine forgets them. */
const RELIEF = 4096;

const COMMON = `const { INEXACT, REFUSE, Sym, kinds, property, properties, spelling, symbolNamed, isPrimitive, atHand, tally, TOO_LONG, stopped, HUSH, SAID, STOP, HOLD, LATE, blocks } = HOST;
// The steps left (Fuel, in index.ts). Work on bits costs one for each 64, as on the machine.
const FUEL = HOST.fuel;
function charge(bits) { if (bits >= 64) FUEL.spend(Math.floor(bits / 64)); }
function X() { throw INEXACT; }
function R() { throw REFUSE; }
// Counts a claim that holds, by its number.
function T(n) {
  if (FUEL.trying) throw TOO_LONG;
  const c = tally.get(n);
  tally.set(n, c === undefined ? 1 : c + 1);
}

// What is evaluated when first needed. \`from\`: what the kernel handed over, where it did; \`looked\`: whether it is at hand was asked; \`hard\`: it was tried, and is not.
// \`d\`: in code for deep recursion, a generator function that does what \`f\` does.
class Thunk { constructor(f, d) { this.f = f; this.v = undefined; this.from = undefined; this.looked = false; this.hard = false; this.d = d; this.stays = false; this.quiet = false; } }
// The value of an entry, which takes its place. Not where that is this call's alone (\`stays\`): the next is to work it out again.
function entry(o, name, t) {
  const v = force(t);
  if (!t.stays) o[name] = v;
  return v;
}
function force(t) {
  if (t.v === undefined) { t.v = FUEL.trying ? tryIt(t) : t.f(); t.f = null; t.d = undefined; }
  return t.v;
}
function tryIt(t) {
  tried(t);
  try { return t.f(); } catch (e) { if (inVain(e)) t.hard = true; throw e; }
}
// True where a value that was tried is not to be had however many steps it is given: something in it is not. Each value on the way there is told, or the next that reads one goes all the way again.
function inVain(e) { return FUEL.n > 0 && !(e instanceof RangeError) && stopped(e); }
// While a value is tried, each other that it needs is a step, and one that was not to be had is not tried again.
function tried(t) { if (t.hard || --FUEL.n < 0) throw TOO_LONG; }
// Counts the places a call may stop at, and is true where it is to: at the one it was told, or after many effects.
function stops() { return ++STOP.n === STOP.at || SAID.n > ${RELIEF}; }
// What only the machine can evaluate.
function L() { throw LATE; }
// What is worked out in it performs nothing: \`perform\`, in index.ts, then gives the call back to the machine. That is so of what
// is put in a structure or handed to a function that is a value, as whoever reads it takes it for pure. \`told\`: it came to nothing in one.
function quietly(f) { HUSH.n++; try { return f(); } catch (e) { HUSH.told = true; throw e; } finally { HUSH.n--; } }
function hushed(t) {
  // Once is enough: in a chain of functions each hands on what it is given.
  if (!(t instanceof Thunk) || t.v !== undefined || t.quiet) return t;
  const { f, d } = t;
  const it = new Thunk((w) => w ? (t.v !== undefined ? t.v : f) : quietly(() => force(t)), d === undefined ? undefined : function* () { if (t.v !== undefined) return t.v; HUSH.n++; try { return yield t; } catch (e) { HUSH.told = true; throw e; } finally { HUSH.n--; } });
  // What the machine handed over is given back as it was. It may wait, and whoever reads it does not know that.
  it.from = t.from;
  it.quiet = true;
  return it;
}
function F(x) { return x instanceof Thunk ? force(x) : x; }

// Code for deep recursion is made of generators, which yield each call, and each value put off that they need, to be
// worked out here. So what waits is kept in a list, and not on the host's stack.
const WAITING = { n: 0 };
// Each value that is being worked out here is not to be had: \`inVain\`.
function allHard(waits, filling) {
  if (filling !== undefined) filling.hard = true;
  for (let i = 1; i < waits.length; i += 2) if (waits[i] !== undefined) waits[i].hard = true;
}
function drive(cur) {
  const waits = [], before = WAITING.n;
  let v, filling;
  for (;;) {
    let r;
    try {
      r = cur.next(v);
    } catch (e) {
      // Those that wait are told what it waits for, each by the one inside it: a value put off is to know that it need not be tried again until then.
      let why = e;
      if (blocks(e)) for (let i = waits.length - 2; i >= 0; i -= 2) if (waits[i].throw !== undefined) try { waits[i].throw(why); } catch (outer) { why = outer; }
      if (FUEL.trying && inVain(e)) allHard(waits, filling);
      WAITING.n = before;
      throw why;
    }
    if (r.done) {
      v = r.value;
      if (filling !== undefined) { filling.v = v; filling.f = null; filling.d = undefined; }
      if (waits.length === 0) return v;
      filling = waits.pop();
      cur = waits.pop();
      WAITING.n--;
    } else {
      if (++WAITING.n > ${DEEPEST}) { WAITING.n = before; throw new RangeError("too many calls wait"); }
      waits.push(cur, filling);
      v = undefined;
      if (r.value instanceof Thunk) { if (FUEL.trying) { if (r.value.hard) allHard(waits); tried(r.value); } filling = r.value; cur = filling.d(); } else { filling = undefined; cur = r.value; }
    }
  }
}
// A value, or what is to be yielded for it.
function open(x) { return x instanceof Thunk ? x.v !== undefined ? x.v : x.d !== undefined ? x : force(x) : x; }
function put_off(d, left) { return new Thunk((w) => w ? left() : drive(d()), d); }
// What is yielded for a call of a function that is a value.
function called(f, arity) { return f instanceof Code && f.arity === arity ? f.deep ?? atOnce(f.code) : R(); }
function atOnce(code) { return (...args) => ({ next: () => ({ done: true, value: code(...args) }) }); }
function spreadDeep(f, l) {
  if (!(l instanceof Structure)) R();
  const args = l instanceof List ? l.items.slice(0, l.length) : [];
  return called(f, args.length)(...args);
}
function entryOpen(o, k) {
  if (!(o instanceof Structure)) R();
  const at = k instanceof Sym ? 0 : typeof k === "number" || typeof k === "bigint" ? Number(k) : -1;
  if (at < 0 || k instanceof Sym && !properties.has(k)) R();
  const v = k instanceof Sym ? entryIn(o, properties.get(k)) : o instanceof List || o instanceof Table ? at < o.length ? o.items[at] : undefined : o[o.names[at]];
  return v === undefined ? R() : open(v);
}

class Float { constructor(x) { this.x = x; } }
// \`now\`, where it has one, gives its value from arguments that are at hand, and undefined where that takes more than
// a little work. An argument that is not at hand is undefined. It takes them without the fields it does not look at.
// \`deep\`: what gives a generator for a call, in code for deep recursion.
class Code { constructor(code, arity, now, left, deep) { this.code = code; this.arity = arity; this.now = now; this.left = left; this.deep = deep; } }
function code(f, arity) { return f instanceof Code && f.arity === arity ? f.code : R(); }

// A structure with keys has a property for each, and their names in order. A list has its items: the
// first of them, as many as its length. A longer list made from it may hold the same ones.
class Structure {}
class List extends Structure { constructor(items) { super(); this.items = items; this.length = items.length; } }
// One with many keys, so that one that grows is not copied for each. Tables may share their items, as lists do, and
// apart from that their keys: the names, the symbols, and the place of each name. Of all these the first are a table's
// own, as many as its length.
class Table extends Structure { constructor(shape, items, length) { super(); this.shape = shape; this.items = items; this.length = length; } }
function shapeOf(names, keys) { return { names, keys, places: new Map(names.map((name, i) => [name, i])) }; }
function placeOf(o, name) {
  const at = o.shape.places.get(name);
  return at !== undefined && at < o.length ? at : -1;
}
function entryIn(o, name) { return o instanceof Table ? o.items[placeOf(o, name)] : o[name]; }
function forced(o, name) {
  if (o instanceof Table) {
    const at = placeOf(o, name);
    return at < 0 ? R() : forced(o.items, at);
  }
  let v = o[name];
  if (v === undefined) R();
  if (v instanceof Thunk) v = entry(o, name, v);
  return v;
}
function get(o, k) {
  if (!(o instanceof Structure)) R();
  if (k instanceof Sym) return properties.has(k) ? forced(o, properties.get(k)) : R();
  const at = typeof k === "number" || typeof k === "bigint" ? Number(k) : -1;
  if (at < 0) R();
  if (o instanceof List || o instanceof Table) return at < o.length ? forced(o.items, at) : R();
  return at < o.names.length ? forced(o, o.names[at]) : R();
}
function count(o) { return o instanceof List || o instanceof Table ? o.length : o instanceof Structure ? o.names.length : R(); }
function keyAt(o, place) {
  const at = Number(place);
  if (at < 0 || at >= count(o)) R();
  return o instanceof List ? new List([]) : (o instanceof Table ? o.shape : o).keys[at];
}
// A structure with some entries keyed and some not is the machine's.
function added(o, k, v) {
  if (k instanceof List && k.length === 0) {
    if (!(o instanceof List)) R();
    // The entry goes at the end of the same items where nothing has been added there yet.
    const shares = o.items.length === o.length;
    if (!shares) charge(o.length);
    const items = shares ? o.items : o.items.slice(0, o.length);
    items.push(v);
    return new List(items);
  }
  if (!(k instanceof Sym) || count(o) > 0 && o instanceof List) R();
  const p = property(k);
  if (o instanceof Table) return addedTo(o, k, p, v);
  const [names, keys] = o instanceof List ? [[], []] : [o.names, o.keys];
  if (names.length >= ${MANY}) {
    // One put in place of another is charged where the items are copied for it.
    if (!names.includes(p)) charge(names.length);
    return addedTo(new Table(shapeOf([...names], [...keys]), names.map((name) => o[name]), names.length), k, p, v);
  }
  const s = new Structure();
  for (const name of names) s[name] = o[name];
  const old = names.includes(p);
  s.names = old ? names : [...names, p];
  s.keys = old ? keys : [...keys, k];
  s[p] = v;
  return s;
}
function addedTo(o, k, p, v) {
  const { length } = o;
  const at = placeOf(o, p);
  let { shape, items } = o;
  // As with a list, the entry goes at the end of the same items where nothing has been added there yet.
  if (at >= 0 || items.length !== length) {
    charge(length);
    items = items.slice(0, length);
  }
  if (at >= 0) {
    items[at] = v;
    return new Table(shape, items, length);
  }
  items.push(v);
  // Another table with these keys may have added the same one already.
  if (shape.names[length] !== p) {
    if (shape.names.length !== length) shape = shapeOf(shape.names.slice(0, length), shape.keys.slice(0, length));
    shape.names.push(p);
    shape.keys.push(k);
    shape.places.set(p, length);
  }
  return new Table(shape, items, length + 1);
}
// A call with the entries of a list as its arguments, evaluated or not. An entry with a key is none.
function spread(f, l) {
  if (!(l instanceof Structure)) R();
  const args = l instanceof List ? l.items.slice(0, l.length) : [];
  return code(f, args.length)(...args);
}
function symbolOf(t) { return t.length === 0 ? R() : symbolNamed(t); }
function spelled(x) { return x instanceof Sym ? spelling(x) : R(); }
function kind(x) {
  return x instanceof Sym ? kinds.symbol : x instanceof Structure ? kinds.structure : x instanceof Code ? kinds.function : kinds.bits;
}

// 64 bits, however they are held.
const word = new DataView(new ArrayBuffer(8));
function put(x) {
  if (typeof x === "number" || typeof x === "bigint") word.setBigInt64(0, BigInt(x));
  else if (x instanceof Float) {
    if (x.x === x.x) word.setFloat64(0, x.x);
    else word.setBigInt64(0, 0x7ff8000000000000n);
  } else if (typeof x === "string" && x.length === 8) for (let i = 0; i < 8; i++) word.setUint8(i, x.charCodeAt(i));
  else R();
}
function toFloat(x) {
  if (x instanceof Float) return x.x;
  put(x);
  const y = word.getFloat64(0);
  // JavaScript does not keep which pattern stands for what is not a number.
  return y === y || word.getBigInt64(0) === 0x7ff8000000000000n ? y : R();
}
function toBool(x) { return typeof x === "boolean" ? x : R(); }
function toText(x) {
  if (typeof x === "string") return x;
  put(x);
  let t = "";
  for (let i = 0; i < 8; i++) t += String.fromCharCode(word.getUint8(i));
  return t;
}

function sameText(a, b) {
  if (a.length === b.length) charge(a.length * 8);
  return a === b;
}
// The host lays a joined text out when it is read, as the machine does, which charges it then. Here that cannot
// be seen, so a long one is charged when it is joined: a step for each 64 bytes of the shorter part. That is
// little for a text that grows at its end, and stops one that is doubled again and again.
function join(a, b) {
  const t = a + b;
  if (t.length > 1024) charge(Math.min(a.length, b.length));
  return t;
}
function same(a, b) {
  const [s, t] = [typeof a, typeof b];
  if (s !== "object" && s === t) return s === "string" ? sameText(a, b) : a === b;
  if (a instanceof Sym && b instanceof Sym) return a === b;
  if ((s === "object" && !(a instanceof Float)) || (t === "object" && !(b instanceof Float))) return R();
  // Both are bits, held in two ways or as two floats: equal only where both are 64 bits, and those the same.
  if (s === "boolean" || t === "boolean" || (s === "string" && a.length !== 8) || (t === "string" && b.length !== 8)) return false;
  return toText(a) === toText(b);
}
function sameSymbol(x, s) { return x === s || (x instanceof Sym ? false : R()); }

// Parts that are no whole bytes are the machine's.
function slice(t, from, n) {
  const [a, l] = [Number(from), Number(n)];
  return a < 0 || l < 0 || a % 8 !== 0 || l % 8 !== 0 || a + l > t.length * 8 ? R() : t.substring(a / 8, (a + l) / 8);
}
// What a parser's terminals stand on: each reads a text from a place, which may be its end.
function placeIn(t, from) {
  const at = Number(from);
  return at < 0 || at > t.length ? R() : at;
}
function starts(t, from, part) { return t.startsWith(part, placeIn(t, from)); }
function byteAt(t, from) {
  const at = placeIn(t, from);
  return at === t.length ? -1 : t.charCodeAt(at);
}
function until(t, from, part) {
  const at = placeIn(t, from);
  if (part.length === 0) R();
  const i = t.indexOf(part, at);
  return (i < 0 ? t.length : i) - at;
}
// The ranges are pairs of characters, the lowest and the highest of each.
function span(t, from, ranges) {
  const at = placeIn(t, from);
  if (ranges.length % 2 !== 0) R();
  let end = at;
  scan: for (; end < t.length; end++) {
    const c = t.charCodeAt(end);
    for (let r = 0; r < ranges.length; r += 2) if (c >= ranges.charCodeAt(r) && c <= ranges.charCodeAt(r + 1)) continue scan;
    break;
  }
  return end - at;
}
function intIn(t) {
  if (!/^-?[0-9]+$/.test(t)) R();
  const n = BigInt(t);
  return n === BigInt.asIntN(64, n) ? n : R();
}
function floatText(x) { return x !== x ? "nan" : x === Infinity ? "inf" : x === -Infinity ? "-inf" : Object.is(x, -0) ? "-0" : String(x); }

// What can be told without evaluating anything, and undefined where it cannot: an entry or an argument
// that is already there to be worked out is, so what is put off does not pile up.
// \`MISS\`: how many were asked for that were tried and are not to be had. What is put off as it reads one is not tried itself (\`late\`): in a loop that would be once a turn.
const MISS = { n: 0 };
function seen(x) {
  if (!(x instanceof Thunk)) return x;
  if (x.v === undefined && !x.looked) { const { n } = MISS; look(x); MISS.n = n; }
  if (x.v === undefined && x.hard) MISS.n++;
  return x.v;
}
function late(missed, t) { if (missed > 0) t.hard = true; return t; }
function look(x) {
  x.looked = true;
  return x.from !== undefined && atHand(x.from) ? force(x) : attempt(x);
}
// Works out what was put off, as something is to be made of it: else that is put off too, and in a loop so is all that comes
// after. Nothing may need it, so it is given few steps, and stays put off where they do not do, or it refuses or decides a claim.
function attempt(x) {
  if (x.hard) return undefined;
  const { n, most, at } = CALLS, waiting = WAITING.n, hush = HUSH.n, told = HUSH.told, { uses, forks, from } = HOLD;
  try {
    FUEL.attempt(() => { force(x); });
  } catch (e) {
    if (!stopped(e)) throw e;
    x.hard = true;
    WAITING.n = waiting;
    HUSH.n = hush;
    HUSH.told = told;
    [HOLD.uses, HOLD.forks, HOLD.from] = [uses, forks, from];
  }
  CALLS.n = n;
  CALLS.most = most;
  CALLS.at = at;
  return x.v;
}
function itemSeen(o, at) { return o instanceof List && (typeof at === "number" || typeof at === "bigint") && at >= 0 && at < o.length ? seen(o.items[Number(at)]) : undefined; }
function sameSeen(a, b) { return typeof a !== "object" && typeof a === typeof b && a !== undefined ? a === b : undefined; }
function allSeen(make, ...all) { return all.includes(undefined) ? undefined : make(...all); }
function nothing() { return undefined; }
// What is not a number is left to toFloat, which refuses all such patterns but one.
function floatOnly(x) {
  if (x instanceof Float) return x;
  const y = floatIn(x);
  return y === undefined || y !== y ? undefined : new Float(y);
}
function boolOnly(x) { return typeof x === "boolean" ? x : undefined; }
function textOnly(x) { return typeof x === "string" ? x : undefined; }
function nowOf(f, arity, at) { return f instanceof Code && f.arity === arity && f.now !== undefined ? first(f.now, at) : nothing; }
// One may call others, or itself. So many (\`most\`) are called for one value, and then it is not at hand. That is many as long as
// it pays at that place in the code: there the calls of a value that was found are gained, and where the limit is met it is lost.
// One is gained each time, so that many are tried again now and then. \`n\`: how many are left.
class Place { constructor() { this.gained = ${FEW * MANY_CALLS}; } }
const CALLS = { n: 0, most: 0, at: new Place() };
function first(f, at) {
  if (CALLS.n >= 0) CALLS.at.gained += CALLS.most - CALLS.n;
  at.gained = Math.min(at.gained + 1, ${FEW * MANY_CALLS});
  CALLS.at = at;
  CALLS.n = CALLS.most = at.gained >= ${MANY_CALLS} ? ${MANY_CALLS} : ${FEW};
  return f === undefined ? nothing : f;
}
function next(f) {
  if (f === undefined) return nothing;
  if (--CALLS.n >= 0) return f;
  if (CALLS.n === -1 && CALLS.most === ${MANY_CALLS}) CALLS.at.gained -= ${MANY_CALLS};
  return nothing;
}
function nextOf(f, arity) { return f instanceof Code && f.arity === arity ? next(f.now) : nothing; }
function joinSeen(a, b) { return typeof a === "string" && typeof b === "string" && a.length + b.length <= 1024 ? a + b : undefined; }
// Nothing tells the kind of 64 bits handed over. Here they are read as a float, as the primitive reads them. Which
// pattern stands for what is not a number does not matter, as what is worked out from any of them is the same.
function floatIn(x) {
  if (x instanceof Float) return x.x;
  if (typeof x !== "number" && typeof x !== "bigint" && !(typeof x === "string" && x.length === 8)) return undefined;
  put(x);
  return word.getFloat64(0);
}
function floatSeen(a, b, f) { return (a = floatIn(a)) !== undefined && (b = floatIn(b)) !== undefined ? f(a, b) : undefined; }
`;

const OWN: Readonly<Record<Mode, string>> = {
  numbers: `function C(t) { return t <= 9007199254740991 && t >= -9007199254740991 ? t : X(); }
function D(a, b) { return b === 0 ? R() : (a - a % b) / b + 0; }
function M(a, b) { return b === 0 ? R() : a % b + 0; }
function I(x) { return x - x === 0 ? C(Math.trunc(x) + 0) : R(); }
function N(x) { return x === x ? -x : R(); }
function toInt(x) {
  if (typeof x === "number") return x;
  put(x);
  return C(Number(word.getBigInt64(0)));
}
function intOnly(x) { return typeof x === "number" ? x : undefined; }
function intSeen(a, b, f) {
  if (typeof a !== "number" || typeof b !== "number") return undefined;
  const t = f(a, b);
  // One too large is worked out in the other way of holding integers. Put off, each turn of a loop would add to it.
  return typeof t === "number" ? C(t) : t;
}
`,
  bigint: `function W(t) { return BigInt.asIntN(64, t); }
function D(a, b) { return b === 0n ? R() : W(a / b); }
function M(a, b) { return b === 0n ? R() : a % b; }
function I(x) {
  if (x - x !== 0) return R();
  const n = BigInt(Math.trunc(x));
  return n === W(n) ? n : R();
}
function N(x) { return x === x ? -x : R(); }
function toInt(x) {
  if (typeof x === "bigint") return x;
  put(x);
  return word.getBigInt64(0);
}
function intOnly(x) { return typeof x === "bigint" ? x : undefined; }
function intSeen(a, b, f) {
  if (typeof a !== "bigint" || typeof b !== "bigint") return undefined;
  const t = f(a, b);
  return typeof t === "bigint" ? W(t) : t;
}
`,
};

// For code that may meet fields. A value that carries some is held, where its kind
// is "any", as a Carrying: the value, one field, and the fields written before it. What is held as an
// integer, a float, a truth or a text carries nothing. `from` is what the kernel has for a value: one
// that is answered goes back as that, with whatever is in it.
const FIELDS = `class Carrying { constructor(value, name, held, rest) { this.value = value; this.name = name; this.held = held; this.rest = rest; this.from = undefined; } }
function U(x) { return x instanceof Carrying ? x.value : x; }
function heldAt(x, name) {
  for (let c = x instanceof Carrying ? x : undefined; c !== undefined; c = c.rest) if (c.name === name) return c.held;
  return undefined;
}
function heldOpen(x, name) { return name instanceof Sym ? open(heldAt(x, name)) : R(); }
function heldIn(x, name) { return name instanceof Sym ? F(heldAt(x, name)) : R(); }
// A field written again keeps its place among the others.
function again(x, name, held) { return x.name === name ? new Carrying(x.value, name, held, x.rest) : new Carrying(x.value, x.name, x.held, again(x.rest, name, held)); }
// What carries no field: the machine refutes one written on it.
function bare(x) { return x instanceof Sym || (x instanceof Code && isPrimitive(x.from)); }
function carry(x, name, held) {
  if (bare(x)) R();
  if (!(x instanceof Carrying)) return new Carrying(x, name, held, undefined);
  return heldAt(x, name) === undefined ? new Carrying(x.value, name, held, x) : again(x, name, held);
}
function carrySeen(x, name, held) { return x === undefined || bare(x) ? undefined : carry(x, name, held); }
function heldSeen(x, name, otherwise) {
  if (x === undefined) return undefined;
  const held = heldAt(x, name);
  return held === undefined ? otherwise : seen(held);
}
function from(x, v) {
  if ((x instanceof Structure || x instanceof Carrying || x instanceof Code) && x.from === undefined) x.from = v;
  return x;
}
`;

/** What the runtime gives the code compiled on it, by name. */
export const runtimeNames = (mode: Mode): readonly string[] => [...(COMMON + OWN[mode] + FIELDS).matchAll(/^(?:function|class|const) (\w+)/gm)].map((m) => m[1]);

/**
 * The text of a function body that takes HOST and gives the runtime: one for all the code compiled for a
 * kernel in one way of holding an integer, so that values pass from one function compiled to another as
 * they are. Code that meets no fields uses none of what is for them.
 */
export const runtime = (mode: Mode): string => `"use strict";\n${COMMON}${OWN[mode]}${FIELDS}return { ${runtimeNames(mode).join(", ")} };\n`;
