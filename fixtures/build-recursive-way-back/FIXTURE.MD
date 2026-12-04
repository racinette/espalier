# Ways back in generated guidance

Pins build/README.MD "Recursive directories" and explain/README.MD "Beneath
a recursive directory" for the Next.js tree of MATCHING.MD "Leading back to
the contract". The layout shows each way back as its rule tree writes it,
`{segment}(0..)/`, marked 🔙, under the child that holds it, and the legend
explains the mark once. The way back's guidance has a section of its own. The
declared slot `dashboard/@analytics/` is listed under `@[slot]/` and gets a
document that names the child it is an instance of and says that it leads
back to the contract.

`explain` on the slot answers it as a directory of `@[slot]/` that is a level
of the contract too, occupied by the page in it; a page beneath the slot
captures the slot in the array, `segment: ["dashboard", "@analytics",
"weekly"]`.

The contract's directory module exports `referenceImplementation =
"app/blog/[slug]/"`, an instance reached through the way back under
`'['[param]']'/`, and its section prints it as "Reference implementation:
app/blog/[slug]/" (TYPES.MD "referenceImplementation"). The page rule names
`app/blog/[slug]/page.tsx`, a file the contract owns at depth, and gets a
section for it. The legend's quoting note takes `[slug]` from those paths as
its example of a name `'['[param]']'` matches. `explain app/blog/` shows the
contract's reference implementation, says of that path directory that none
of the contract's files is required, and carries the example on the map
entry for `'['[param]']'/`.
