# Espalier 0.18.0

A project that extends a locked base can now describe that base's members and
declare its own without asking anyone: a lock in a base stops an overlay from
bypassing its rules, not from filling them in. Locks also stay with the layer
that sets them, which changes what some projects using `extends` may add and
what `lint --base` reports for them. An espalier without `extends` behaves as
before. See [Upgrading from 0.17.0](#upgrading-from-0170).

## Filling in a locked base

An overlay could add no module at a new path in a directory its base locked,
apart from a directory module where the base had none. A project on a locked
framework could create `src/clients/cache/`, but not give it guidance. It may
now add an instance of a base's contract, a module inside one, a group
declaration, and the modules on the way to them:

```js
// the base: espalier/src/clients/[service]/client.ts.mjs, in a locked src/

// the project: espalier/src/clients/cache/client.ts.mjs
export const guidance = "Redis. Every key has a time to live.";
```

`instanceOf` is not needed there. Under a base's lock a name one of its
contracts admits always follows that contract, so its checks still run and
nothing it requires becomes optional. What would escape the base's rules stays
`locked_base_directory`: a name no contract admits, a new pattern, or a new
constraint. Where a base leaves a directory unlocked, nothing is implicit and
an overlay may add any module, as before. See CONFIG.MD "Building on a locked
base" and INSTANCES.MD "Under a base's lock".

An instance cannot reopen what the base closes: in a directory the base locks,
`frozen = false` or `sealed = false` on one is `layer_weakens_base`. Where the
base does not lock the directory, an instance may still thaw its own files.

## Each layer keeps its own locks

`locked` no longer merges across layers. A layer's lock limits what the layers
above may add, and asks for authorization of changes to that layer's own
modules only, in that layer's own espalier. A package can therefore leave its
composable layers unlocked and lock the last one, and a project's own instances
stay unlocked under it unless the project locks them. LOCKS.MD "Across layers".

`lint --base` in a project covers the project's own files:

- Adding, editing or removing an overlay module under a base's lock alone is
  no longer reported. It is where the project's own lock covers it.
- Editing a base is never reported by a project that extends it. A base in the
  same repository was reported when extended by a relative path and not when
  extended by package name; both are now silent. A base is the source code of
  whoever develops it, and its lock keeps projects from escaping its rules
  rather than asking for approval of its development. LOCKS.MD "With
  `extends`".
- A revision whose overlay an upgraded base now refuses is still read, so one
  change can upgrade a base and mend the overlay. LOCKS.MD "Reading a revision
  after a base upgrade".

## Generated guidance

An espalier that extends a base with locks now tells the reader that the
base's rules cannot be edited there and what may be added to them. The
paragraph on authorization appears only where the project has locks of its
own, and names the modules that set them.

## Smaller changes

- `guard --open`, `--edit` and `--add` on what a base keeps closed fail with
  `guard_invalid_target`, naming the flag, the target and the module that
  closes it, rather than `guard_invalid`.
- `guard --close` and `--lock` no longer write `locked = true` over a base's
  `locked = false`. `--close`, `--freeze` and `--seal` close what a base
  reopens even where the project has a module there that says nothing of it.
- `lint --base` finds the packages a base in the same repository installs in a
  `node_modules/` of its own, and reports `lint.bases` as changed only where
  the project's own configuration sets it, not when a base's does.

## Upgrading from 0.17.0

```bash
npm install --save-exact espalier@0.18.0
npx espalier lint
npx espalier build
```

No migration is needed, and an espalier without `extends` has nothing to do.
For one that extends a base:

- **Rebuild the generated documents.** Their marks, legend and instructions
  change wherever the base or the project has a lock, so `build --check` fails
  until they are rebuilt.
- **A project that relied on its base's lock for approval of its own
  overlay** no longer gets it. Export `locked = true` from the project's own
  `espalier/ESPALIER.mjs`, or from the directories to protect.
- **A project that locks its root** is no longer opened up by a `locked =
  false` in its base: overlay modules in that directory need authorization
  too. Export `locked = false` there from the project itself, which is allowed
  where no base locks the directory.
- **A base whose lower layer reopens a directory** with `locked = false` no
  longer keeps it open under a later layer that locks its root. A new pattern
  or constraint a project added there is now `locked_base_directory`, and a
  name of its own follows the base's contract. Export `locked = false` from
  the layer that locks, or drop the module.
- **A base that locked an abstract contract's directory to keep its member
  list closed** finds the list open: a project may declare members. Write each
  permitted member as a named rule, with no pattern beside them.
- **A repository that relied on `lint --base` in a project to report changes
  to a base beside it**, extended by a relative path, no longer gets those
  reports. Require a review on the base's folder, or run `lint --base` in the
  base itself, which reports changes to its modules by its own locks.

Full changes: https://github.com/racinette/espalier/compare/v0.17.0...v0.18.0
