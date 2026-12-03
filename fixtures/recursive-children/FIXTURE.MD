# Children of a recursive directory

Pins MATCHING.MD "How steps are matched" and "Instances are occupied
directories" for the contract's own child directories. The static child
`components/` owns its name at every level, and a file in it occupies the
directory it belongs to: `app/docs/` holds only `components/Card.tsx`, is an
instance, and so needs `components/index.ts`. Requirements of a static
subdirectory apply per instance, so `app/blog/[slug]/` needs one too. The
dynamic child `_[private]/` is a strict subset of an unmasked step and takes
`_lib/`; beneath it nothing is a step, so `_lib/x/page.tsx` is unexpected.
`app/shop/` is a path directory and requires nothing, and `app/page.tsx` is
unexpected because the parent is never a step.
