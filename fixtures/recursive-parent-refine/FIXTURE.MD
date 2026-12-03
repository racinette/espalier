# What the parent of a `(0..)` contract declares

Pins MATCHING.MD "The parent as a level" and "Constraints beneath the
contract". `routes/` holds `routes/[segment](0..)/`, so it is a level of the
contract and keeps declarations of its own:

- `routes/schema.ts.mjs` refines the contract's `schema.ts` at depth zero: the
  contract's check runs on `routes/schema.ts`, then the parent's, and explain
  names the parent's module with the contract's in the inherited chain.
- `routes/present.ts.mjs` restates the contract's optional `present.ts`
  without `optional`, which makes it required in `routes/` alone.
- `routes/components/` has the name of the contract's static directory, so it
  is that directory at depth zero: its `[name].ts` refines the contract's, and
  both checks run on `routes/components/chart.ts`, which occupies `routes/`.
  Deeper, `routes/orders/components/table.ts` answers to the contract alone.
- `routes/[doc].md.mjs` is the parent's own: it shares no name with the
  contract's `[helper].ts`, so the two are accepted as siblings.
- `referrals/` is a declared instance and `markets/` a path directory, as
  under `[segment]+`.

The aggregate beneath the contract runs once for each instance: `routes/`,
which the contract's files occupy, and `orders/`, `markets/btc/` and
`referrals/`; the path directory `markets/` gets no run.
