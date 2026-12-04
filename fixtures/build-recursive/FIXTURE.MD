# Generated guidance and explain for recursive directories

Pins build/README.MD "Recursive directories" and explain/README.MD "Beneath a
recursive directory".

`routes/[segment]+/` is stated once, in `routes/AGENTS.MD`: its map marks it
🔁, and the legend says once what that means; its section lists the declared
instance `markets/[address]/candles/` by path and says how a directory at any
depth joins the contract. The two constraints beneath it are described there
as applying within an instance, the aggregate to each instance separately.
The declared instance has a document that opens by naming the contract and
the document that states its guidance, and so does the named level
`markets/`, whose own guidance is beside it. The layouts tag that named level
and the quoted `[address]/` on the way to the declaration
`(level of [segment]+/)`, as they tag the declared instance
`(instance of [segment]+/)`, and explain's map carries it as `levelOf`.
`docs/[chapter@kebab]+/` is
abstract, so its section says each instance is declared first.

`explain` reports `routes/orders/history/` as an instance occupied by the
contract's files, `routes/markets/` as a path directory where none of the
contract's files is required, though the declared instance beneath it still
is, and the declared instance with the module that declares it, for a
directory and for a file in it. A file nothing owns beneath the contract is
answered from the contract at the last step, or from a named level the
rule tree names.
