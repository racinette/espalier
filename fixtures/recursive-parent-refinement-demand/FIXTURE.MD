# A refinement in the parent demands its file only in an instance

Pins MATCHING.MD "The parent as a level": a module of the parent of a
`[segment](0..)` contract that refines one of the contract's leaves demands its
file only when the parent is an instance. `routes/route.ts.mjs` gives the root
handler guidance and nothing else, and the contract's four files are all
required.

With only `routes/markets/` holding the four files, `routes/` holds none of
the contract's files, is not an instance, and requires nothing: the guidance
does not make a root endpoint exist. Once `routes/schema.ts` is added, the
root is occupied, so it is an instance and lacks the other three, the refined
`route.ts` among them.
