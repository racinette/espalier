# A masked contract with a parameter directory

Pins MATCHING.MD "Naming the steps": `[segment@kebab]+` refuses a directory
named `[address]`, so parameter directories are a child that leads back,
`'['[param@camel]']'/{segment}+`. A step is then a kebab-case name or a
camel-case name in brackets. `routes/markets/[address]/candles/route.ts` is
owned with `segment: ["markets", "[address]", "candles"]` and
`param: "address"`. `[Address]` is refused by the parameter's case style and
is no step either, and `Candles` beneath the parameter is refused by the
contract's.

The aggregate beneath the contract runs for the endpoint reached through the
parameter directory, whose array holds a name the contract's mask refuses:
only the names the contract's segment matched are held to its mask.

design/RECURSION.MD writes the way back here as `{segment}(0..)` under
`[segment@kebab]+`, which its own rule refuses: a way back takes whichever
repetition the contract takes. This fixture writes `{segment}+`, so the
parameter directory is not a level itself.
