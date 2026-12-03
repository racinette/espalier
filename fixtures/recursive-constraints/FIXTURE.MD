# Constraints beneath a recursive directory

Pins MATCHING.MD "Constraints beneath the contract". Three constraints check
`routes/[segment]+/`, which has a static `components/` child; `markets/` is a
path directory with a module of its own, and `referrals/` a declared instance.

- `endpoint`, an aggregate beneath the contract, runs once per instance with
  that instance's own files: `markets/btc/` gets its `components/chart.ts`
  with its `schema.ts` and `queries.ts`, and none of the nested
  `markets/btc/trades/`, which gets a run of its own. `markets/` is a path
  directory and `routes/` holds the contract, so neither gets a run. Its
  `targets` are relative to each instance, which its `patterns` show.
- `captures`, a per-file constraint beneath the contract, runs once on each
  selected file with the instance's `segment` and the `path` within it.
- `above`, at `routes/[...path]/`, is a constraint above the contract and
  runs as any constraint does, over every owned file it selects beneath
  `routes/`.

Once `referrals/` holds none of the contract's files, its declaration still
makes it an instance: the aggregate runs there with no matches, beside the
three files it is missing.
