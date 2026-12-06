# A declared parent that must exist, and one that may be absent

Pins INSTANCES.MD "Declaring the parent": the directory holding a
`[segment](0..)` contract, declared an instance of it, must exist and be
complete. `api/` is declared and absent, so it is
`missing_required_directory`, and the contract's `handler.ts` is missing in
it. `routes/` is declared with `optional = true`,
which lets it be absent and nothing else: while it is absent nothing in it is
required, its own `index.ts` included.

The second run adds `routes/index.ts`, the parent's own file. `routes/` then
exists, so it must be complete: it holds none of the contract's files and
still lacks both of them.

`explain .` draws both parents as the rule tree declares them, per
cli/build/README.MD "Suffixes": `routes/` is tagged `(optional)` and carries
`"optional":true` in the JSON, while `api/` and the contract's files, which
are required where they apply, carry no tag, and the legend says once that a
named file or directory must exist unless it is tagged `(optional)`.
