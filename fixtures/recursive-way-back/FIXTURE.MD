# Ways back to a recursive contract

Pins MATCHING.MD "Leading back to the contract" with the Next.js example of
design/RECURSION.MD: beneath `app/[segment](0..)/`, a slot `@[slot]/`, a group
`([group])/` and a parameter directory `'['[param]']'/` each lead back with
`{segment}(0..)`, and `_[private]/` has no way back, so nothing beneath it is
a route.

The five rows of the captures table: a slot's own `default.tsx` captures the
segments down to the level it is in, `segment: ["dashboard"]`, and occupies
that level; a page in the slot is the contract's at the slot's own level,
`segment: ["dashboard", "@a"]`; a page beneath the slot is a further level,
`segment: ["dashboard", "@a", "x"]`; a group at depth zero joins the array,
`segment: ["(shop)", "cart"]`; and `app/_lib/x/page.tsx` is `unexpected_path`
at `_[private]`. In `dashboard/@a/x/@b/` the slot is bound twice and has its
nearest value, `"b"`.

A slot is instantiated by any governed file beneath it, so a slot that exists
requires its `default.tsx`: `@missing/` in an occupied level, and `@side/` in
`(shop)/`, which no file of the contract occupies. The aggregate beneath the
contract runs once for every level, those reached through a way back
included, with the array that names each.
