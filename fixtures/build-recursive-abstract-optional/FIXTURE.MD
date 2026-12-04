# An abstract recursive contract that requires no file

Pins build/README.MD "Recursive directories" for a contract that is abstract
and whose leaves are all optional: `docs/[chapter]+/` has an optional
`index.md` and a collection of figures that may be empty. Its closing
sub-section says that a directory holding any of the contract's files is an
instance and that every instance is declared at its own path, and points to
no `espalier create`, since an instance has nothing to complete. INSTANCES.MD
"Abstract contracts at depth" holds for it as for any abstract contract: the
occupied `docs/drafts/` with no declaration is `undeclared_instance`, while
`docs/reference/`, which only leads to the declared `docs/reference/api/`,
needs no declaration.

`explain` carries `requiresNothing` on `recursive`. It says of the path
directory `docs/reference/` that it becomes an instance once it holds one of
the contract's files and that none of them is required, without the "which
then needs every file the contract requires" a contract with required files
gets, and reports none of the rules required in the declared `docs/guide/`.
