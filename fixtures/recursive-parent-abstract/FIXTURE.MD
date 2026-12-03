# An abstract contract that reaches its parent

Pins INSTANCES.MD "Abstract contracts at depth" and "Declaring the parent":
`abstract = true` on a `[segment](0..)` contract asks every instance to be
declared, the parent among them. `routes/` holds the contract's files, so it
is an instance, and with no declaration it is `undeclared_instance` on the
directory; the message names the module to write and the line it needs,
`instanceOf` naming the contract. `routes/orders/` is undeclared as any level
is, and `referrals/` is declared at its own path.

The second run adds `espalier/routes/ESPALIER.mjs` with that line: the parent
is then a declared instance, and only `routes/orders/` is reported.
