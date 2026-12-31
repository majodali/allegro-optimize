// Refuted with "a value that needs itself to be known", where `late` comes after the start. It is 25: with `late` there from the start it is.
input late
v = 3 + late
then(v, 100 / v)
