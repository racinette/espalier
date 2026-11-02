# Espalier 0.11.1

Two fixes to `espalier lint --base`. Nothing else changes: no rule-module
exports, configuration, matching or generated guidance.

## A root nested in its repository

When `espalier.config.yaml` sits below the top of its git repository, as in a
monorepo's `contracts/`, any frozen file made `lint --base` stop with
`base_unreadable`: git read the paths of the frozen files to compare from the
repository's top level rather than from the root, and found none. They are now
compared where they are. Locks and seals were never affected.

## A base from before 0.11

A base whose configuration still sets `build.guidanceMode` or `build.inline`
is read without them, as one recording `pin` or `version` already was, instead
of stopping with `base_unreadable`. No earlier version had locks, freezes or
seals, so such a base has none in force, and the change that adds the first
`locked` export is reported as `lock_changed`. A base whose modules the
installed espalier cannot load, such as one still exporting `rule` from before
0.10, is still `base_unreadable`.

## Upgrading from 0.11.0

```bash
npm install --save-exact espalier@0.11.1
npx espalier lint
npx espalier build --check
```

No migration is needed.

Full changes: https://github.com/racinette/espalier/compare/v0.11.0...v0.11.1
