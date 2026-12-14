# Espalier 0.15.2

One fix: an espalier and the espalier enclosing it now agree on whether it is
nested. `build` could write a root document claiming a parent that had
excluded the subtree. Nothing else changes: no rule-module exports,
configuration keys or matching.

## An excluded espalier builds as standalone

A config the outer `.espalierignore` matches is not a child: the outer run
ignores the subtree and does not recurse into it. But `espalier build` run
inside that subtree looked only for a config in some directory above, found
one, and wrote a root document with **Governance boundary**, saying the parent
delegates the subtree and carries the shared workflow. The parent did neither.

`build` now asks the enclosing espalier whether it would discover this one,
using that espalier's own `.espalierignore` files, `ignoreFiles`, espalier root
and linked-worktree exclusion, along the path between them. An espalier the
enclosing one would not discover is standalone, and its root document carries
**Working with Espalier** like any other root. Both sides give the same answer,
whichever of them is run.

Only `build` reads nested status. `lint`, `explain`, `create`, `adopt` and
`migrate` are unaffected.

## A config ignored as content is passed over

Ignoring a config file alone, and not its directory, demotes it to plain
content: the outer espalier keeps governing that directory, and a real
espalier below it is the outer espalier's child. That child now asks the outer
espalier, not the demoted config. The demoted config is never read, so it may
be invalid, as a config stored as data often is.

A config whose whole directory is excluded is different. The outer espalier
never looks inside, so that config is a standalone espalier and is the one its
own children ask.

## An unreadable enclosing configuration refuses the build

To answer, `build` reads the configurations of the espaliers enclosing this
one and the ignore files they name. If one of them cannot be read, the build
exits 2 and writes nothing. The failure carries the code of the underlying
problem, such as `config_malformed` or `ignore_file_missing`, and its message
names the configuration that could not be read. Guessing either answer would
write a document that says the wrong thing about who governs the subtree.

This is new: before, a broken configuration above an espalier did not affect a
build run inside it.

## Upgrading from 0.15.1

```bash
npm install --save-exact espalier@0.15.2
npx espalier lint
npx espalier build
```

No migration is needed. Run `build` once: in a repository where an enclosing
espalier excludes a nested one, that nested espalier's root document changes
from **Governance boundary** to **Working with Espalier**, and
`build --check` reports it as stale until it is rebuilt. Other repositories
see no change in generated documents.

An espalier run with `--config` naming a file other than
`espalier.config.yaml`, in a directory that holds no `espalier.config.yaml`,
is now standalone as well, because no enclosing espalier could discover it.

Full changes: https://github.com/racinette/espalier/compare/v0.15.1...v0.15.2
