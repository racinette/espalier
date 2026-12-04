# A Next.js `app/` directory declared a level of its contract

Pins INSTANCES.MD "Declaring the parent" with the example of MATCHING.MD
"The parent as a level": `app/ESPALIER.mjs` exports
`instanceOf = "[segment](0..)"`, so `app/` is a declared instance of the
contract at depth zero. It must exist and be complete, so `app/layout.tsx`,
which `app/layout.tsx.mjs` makes required at the root, is required although
`app/` holds no other file of the contract: `app/blog/page.tsx` occupies
`app/blog/`, and `app/globals.css` is the parent's own.

Without the declaration, which the second run deletes, `app/` is an instance
only when the contract's files occupy it, and nothing is required there.

The parent's document opens by saying it is a declared instance, the root
document marks `app/` as a directory that must exist, and the contract's
section lists `app/` among its instances. `explain` answers `app/` as a
declared instance.
