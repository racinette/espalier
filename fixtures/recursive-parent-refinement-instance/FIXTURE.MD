# The parent as an instance, with a refinement that adds guidance

Pins MATCHING.MD "The parent as a level": the companion of
`recursive-parent-refinement-demand`. `routes/` holds all four of the
contract's files, so it is an instance and complete. `routes/route.ts.mjs`
refines the contract's `route.ts` with guidance and a check: it owns
`routes/route.ts`, with the contract's rule in its inherited chain, and the
contract's check runs on the file, then the parent's.
