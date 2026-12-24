# build: espaliers that need approval and that do not, nested

Pins APPROVAL.MD and build "Operational guidance". In the outer espalier rules
need approval from the root down. It uses a custom output filename and folds its
subtree into the root document; its authored prose and structural rules remain
present. Its child that asks too states the same boundary, its child that does not
carries only the guidance for rules that are free to change, and its suppressed child
emits only authored and structural guidance. Each child keeps its own setting when
built as part of the parent: `needsApproval` is not inherited across an espalier
boundary.

The golden documents pin the complete text, including what may be done without
approval and how to ask. No map here has a mark, since none of it is about files.
