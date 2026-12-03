# A slot's refinement follows its level, and its own file the slot

Pins MATCHING.MD "The parent as a level" and "Leading back to the contract":
beneath `app/[segment](0..)/`, a slot `@[slot]/` leads back with
`{segment}(0..)`, so it is a level of the contract as well. Its
`page.tsx.mjs` has the name of the contract's optional `page.tsx` and
refines it at the slot's level, making it required there; its
`default.tsx.mjs` is the slot's own.

The refinement demands its file only where the slot's level is an instance,
as everything at a level is: `@a/` holds only its `default.tsx`, is not
occupied, and needs no page; `@b/` holds the contract's `layout.tsx`, so it is
an instance and lacks its page. The slot's own file keeps its rule: a slot
that exists requires its `default.tsx`, so `@c/`, which holds only a page,
lacks it.
