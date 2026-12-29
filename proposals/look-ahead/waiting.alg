// Correct: nothing is refuted. While the claim waits for `late`, the kernel looks over what is after it, in more than 2^17 steps.
// Run with --later late=1
capability output
input late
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
claim(late > 0)
output.write(int.text(f(x16)))
