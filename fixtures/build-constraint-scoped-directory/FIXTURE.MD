# A placeholder directory that only a constraint reaches

Each placeholder directory here has a directory module and, beneath it,
only a constraint. The module does not declare its directory, so no map draws
a row for it and `explain` recognizes nothing there. Its prose goes where the
constraint goes, as a section headed by the directory's pattern and
description, before the constraint sections it scopes.

- `tools/[tool]/` gives `tools/AGENTS.MD` a `[tool]/` section beside the
  constraint `no-imports`.
- `a/[x]/` and `a/[x]/b/` both lie on the path of `no-network`. Each is
  rendered once in `a/AGENTS.MD`, the outermost first, and a static name
  beneath a placeholder is a placeholder directory too.
- `quiet/[q]/` exports only `needsApproval`, so it renders nothing, and
  `quiet/AGENTS.MD` holds the constraint alone.
- `notes/` folds into the root document, and the `[topic]/` section moves
  with the constraint it scopes, under `notes/`.

Pins: MATCHING.MD "Node kinds", cli/build/README.MD "Where files go" and
"Folding subtrees".
