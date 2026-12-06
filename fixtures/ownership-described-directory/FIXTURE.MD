# ownership: a directory module declares its directory

`packages/legacy/` is described by a directory module and nothing else, beside
the dynamic `packages/[package]/`. A static directory of the rule tree that
holds a directory module is a directory of the layout, and a static directory
beats a dynamic sibling, so `packages/legacy/` is its own directory and not an
instance of `[package]/`. It declares nothing, so `packages/legacy/index.ts`
is `unexpected_path` and the walk recognizes `packages/legacy/`, while
`packages/api/index.ts` belongs to `[package]/`.

The second run declares the directory an instance with `instanceOf`, which is
how a described directory follows its dynamic sibling's contract, and the file
is owned.

`tools/[tool]/` is a placeholder directory whose module has only a constraint
beneath it. That is accepted: the constraint selects there. A placeholder
directory does not become a directory of the layout through its module, so
nothing owns `tools/lint/run.ts` and the walk recognizes nothing on its way.

Pins: MATCHING.MD "Node kinds" and "Ownership".
