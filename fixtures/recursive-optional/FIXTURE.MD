# Recursive directory with optional leaves

Pins MATCHING.MD "What an instance requires": a contract whose leaves are all
optional requires nothing in any directory. `app/blog/` and
`app/blog/[slug]/` are instances with a `page.tsx` and no `layout.tsx`,
`app/api/` is a path directory, and `app/api/health/` holds only a
`route.ts`; none of them is missing anything. The parent's own
`app/layout.tsx` is a static rule beside the contract, which a leaf of the
contract does not compete with.
