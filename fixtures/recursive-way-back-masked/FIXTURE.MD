# A masked contract with a parameter directory

Pins MATCHING.MD "Naming the steps" with the example of design/RECURSION.MD:
`[segment@kebab]+` refuses a directory named `[address]`, so parameter
directories are a child that leads back, `'['[param@camel]']'/{segment}(0..)`.
A step is then a kebab-case name or a camel-case name in brackets.
`routes/markets/[address]/candles/route.ts` is owned with
`segment: ["markets", "[address]", "candles"]` and `param: "address"`.
`[Address]` is refused by the parameter's case style and is no step either,
and `Candles` beneath the parameter is refused by the contract's.

The way back takes `(0..)` under a contract that takes `+`: its repetition
says whether the child is a level, and the contract's whether the parent is.
So a parameter directory is an endpoint when it holds the contract's files:
`routes/markets/[address]/` holds all four, with
`segment: ["markets", "[address]"]`, while `routes/` is not a level.

The aggregate beneath the contract runs for each endpoint, the parameter
directory and the one reached through it included, whose arrays hold a name
the contract's mask refuses: only the names the contract's segment matched
are held to its mask.
