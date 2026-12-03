# The parent as a level of an all-required contract

Pins MATCHING.MD "The parent as a level": under `[segment](0..)` the
directory holding the contract is a level of it, an instance when it is
occupied. `routes/route.ts` is the contract's file at depth zero, with
`segment: []`, so `routes/` is an instance and lacks `schema.ts`. A stray
`routes/notes.md` occupies nothing. `routes/index.ts` is the parent's own
file, owned by its own rule, and does not occupy it either. Once
`routes/route.ts` is gone `routes/` holds none of the contract's files and
requires nothing, as any unoccupied level.
