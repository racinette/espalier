# The directory holding a `[name]+` contract declared an instance of it

Pins INSTANCES.MD "Declaring the parent": only the directory holding a
`[segment](0..)` contract is one of its levels and can be declared one.
Under `[segment]+` the directory holding the contract is never an instance,
so `routes/ESPALIER.mjs` exporting `instanceOf = "[segment]+"` is refused.
