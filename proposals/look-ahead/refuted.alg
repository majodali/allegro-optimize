// Refuted by the line `1 / 0`. The kernel then looks over the last line, and takes more than 2^17 steps for its 16 sums.
// Three things are needed: something refuted, a call of `f` after it, and in that call names that rest on another call of `f`.
f(x) => x + 1
x0 = f(1)
x1 = x0 + x0
x2 = x1 + x1
x3 = x2 + x2
x4 = x3 + x3
x5 = x4 + x4
x6 = x5 + x5
x7 = x6 + x6
x8 = x7 + x7
x9 = x8 + x8
x10 = x9 + x9
x11 = x10 + x10
x12 = x11 + x11
x13 = x12 + x12
x14 = x13 + x13
x15 = x14 + x14
x16 = x15 + x15
1 / 0
f(x16)
