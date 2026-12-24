# Compact instances in a folded document

Pins build/README.MD "Folding subtrees": a directory instance folded into the
document that states its contract, and that says nothing of its own, is
compact.

`routes/` and `features/` fold into the root document, so every instance there
shares a document with its contract. `routes/health/`, the optional
`routes/status/`, `routes/catalog/[sku]/detail/` and
`routes/markets/[address]/candles/`, declared instances of the recursive
`[segment@kebab]+/` with only a description, keep their rows, with nothing they
inherit drawn beneath them, and have no section; so do `routes/catalog/[sku]/`,
a declared instance of the child that leads back, whose way back is not drawn,
`features/checkout/`, a named instance of `[feature]/`, and `routes/markets/`,
a named level with only a description. Each contract's list still names its
instances and adds the one sentence saying that an instance listed without a
section has exactly the contract's files.

Saying something keeps the full rendering: `routes/orders/`, `features/cart/`
and the nested `routes/health/deep/` carry guidance, `routes/users/` restates
`route.ts`, and the files of `routes/legacy/` need approval, so each keeps its section and its
inherited entries in the map. `deep/` beneath the compact `health/`, and the
quoted `[address]/` and `[sku]/` on the way to deeper instances, are still
drawn. Beneath `[address]/`, a child named at its real path that is not an
instance, its way back is drawn as the last of its entries, after
`candles/`.

`explain` is unchanged: its map of `routes/health/` still lists what the
instance inherits. A document an instance has of its own, unfolded, is pinned
unchanged by build-recursive.
