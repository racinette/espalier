# A directory module declares its directory

Two directories that the rule tree describes with a directory module and
nothing else. `packages/` holds only a child espalier, `packages/api/`, and
`notes/` folds into the root document and is not there at all.

**Each is a directory of the layout.** The root map draws both rows with
their descriptions. `packages/` gets a document of its own, which carries its
prose and names the child it defers to. `notes/` folds, so its prose is a
section of the root document. `explain` recognizes both and answers with the
prose; it exits `1`, since neither prefix holds a declaration.

**What such a directory may hold is still undeclared.** An ordinary directory
is required by what it declares, and these declare nothing, so lint is clean
while `notes/` is absent. `packages/` holds nothing but the child, whose
files are the child's, so the outer espalier has nothing there to report. A
file added to `packages/` is `unexpected_path`, and the walk recognizes
`packages/` on the way.

**The outer run places no document inside the child.** Each child builds as
itself, and the prose of `packages/` stops at `packages/AGENTS.MD`.

Pins: MATCHING.MD "Node kinds" and "What must exist", cli/build/README.MD
"Where files go" and "Nested espaliers", cli/explain/README.MD "A prefix".
