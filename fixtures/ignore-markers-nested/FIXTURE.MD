# ignore-markers-nested

Pins [cli/lint/README.MD](../../docs/cli/lint/README.MD#ignoring-a-warning):
*"Each espalier applies the markers in the files it governs to the issues it
reported itself, so in a repository with child espaliers a marker inside a
child is applied by the child, once."*

- The root ignores its own warning on `main.ts`, and the child ignores its
  own on `packages/web/index.ts`. Both come back once, with `ignored`, and
  with the `espalier` that reported them.
- The root's rule attaches `root_reach` to line 3 of
  `packages/web/index.ts`, where a marker names it. That file is the child's,
  not the root's, so the root does not read it for markers and the warning
  stands. The child, which does read it, reported no `root_reach`, so for the
  child the marker is unused.

The human golden pins the summary across both runs: two warnings shown, two
ignored, each counted once.
