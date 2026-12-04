# A Next.js `app/` directory: a contract that reaches its parent

Pins MATCHING.MD "The parent as a level" with the `app/` tree of its example,
less the declaration, build/README.MD "Recursive directories" and
explain/README.MD "Beneath a recursive directory".

`app/[segment](0..)/` has three optional leaves. `app/` is its level of depth
zero: `app/page.tsx` and `app/blog/[slug]/page.tsx` are owned by the one
`page.tsx` rule, with `segment: []` and `segment: ["blog", "[slug]"]`.
`app/layout.tsx.mjs` refines the contract's optional layout and makes it
required at the root alone, where the root is an instance, as it is here, so
`app/layout.tsx` is owned by the parent's module with the contract's in its
inherited chain; `app/dashboard/layout.tsx`
stays the contract's and optional. `app/globals.css.mjs` is the parent's own.
`app/api/` holds no file of the contract and is a path directory.

The aggregate beneath the contract checks that one segment does not hold both
a page and a route handler, at the parent as at any level: once
`app/api/health/page.tsx` joins its `route.ts`, and `app/layout.tsx` is gone,
both are reported.

The parent's document states the contract once, with the 🔁 legend saying
that a `(0..)` contract reaches the directory holding it, the closing note
naming `app/` as a level itself, and the refined layout's section naming what
it inherits. `explain` answers `app/` as the directory holding the contract
and an instance of it.
