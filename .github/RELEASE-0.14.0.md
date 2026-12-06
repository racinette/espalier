# Espalier 0.14.0

A folded document no longer repeats a contract under each of its instances:
an instance that says nothing of its own is its row in the layout and its
line under the contract. Two fixes come with it, one to declaring an instance
beneath a parameter directory and one to `espalier lint --base` in a
workspace.

A document that folds declared instances in with their contract changes, so
`espalier build --check` fails there until `espalier build` is run. Other
documents are unchanged.

## Compact instances in a folded document

Folded into the document that states its contract, each declared instance
used to repeat the contract's files beneath its row and to get a section of
generated sentences that were the same for all. An instance that says nothing
of its own is now compact:

```text
└─ routes/                      the HTTP routes
   │
   ├─ health/                   liveness (instance of [segment]+/)
   │
   ├─ markets/                  (level of [segment]+/)
   │  │
   │  └─ candles/               prices over time (instance of [segment]+/)
   │
   └─ [segment]+/ 📋🔁          an endpoint
      │
      ├─ route.ts               the handler
      │
      └─ schema.ts              the response schema
```

- **Its row stays, and nothing it only inherits is drawn beneath it.** What
  the rule tree names beneath it is still drawn: a deeper declared instance,
  a named level, and the directories on the way to them.
- **It has no section.** Its line under the contract's "Concrete instances"
  remains, and that list is followed by "An instance listed without a section
  of its own has exactly the contract's files."
- **An instance that says something of its own is rendered in full**, as
  before. That is one whose directory module carries `guidance`, a
  `referenceImplementation`, or a `locked`, `frozen` or `sealed` export, one
  with a constraint, and one with any rule module of its own beneath it, such
  as a restated file. A `description` or `optional = true` alone does not
  count, since the row carries both.
- **It applies to** a declared instance of a recursive directory at any
  depth, a named instance of a dynamic directory, a declared instance of a
  child that leads back, and a named level with a directory module.
- **Only where the instance and its contract share a document.** An instance
  with a document of its own beside its files is rendered as before, and
  `explain` still lists everything an instance inherits.

`espalier help build`, "Folding subtrees", is the specification.

## Fixes

- **An instance beneath a parameter directory under a masked contract.**
  With `routes/[segment@kebab]+/` and a child such as
  `'['[param@camel]']'/{segment}(0..)/`, declaring
  `routes/markets/'[address]'/candles/` stopped with `invalid_instance`:
  "`[address]` is not a name `[segment@kebab]+` admits". The declaration was
  the one `undeclared_instance` asked for. A step now competes only for a
  name its own mask admits, so the child takes `[address]` as
  `espalier help matching` describes, and the declaration is accepted. An
  unmasked `[segment]+` used as a workaround can take its mask back.
- **`lint --base` and a package installed above the project.** In a
  workspace npm installs most packages in the repository's `node_modules/`
  and some in the workspace's own. The base was read with only the nearest
  `node_modules/` linked beside it, so a rule module importing a package from
  the one above stopped with `base_unreadable: Cannot find package`. Every
  `node_modules/` at or above the project is now linked around the base,
  nearest first, as resolution tries them.
- **A way back beneath a literal name in the layout.** Under a directory
  named with real brackets, such as `[address]/`, the way back was drawn
  detached, as a second last entry after a spacer. It is now that
  directory's closing entry.

## Upgrading from 0.13.0

```bash
npm install --save-exact espalier@0.14.0
npx espalier build
npx espalier lint
```

No migration is needed. Commit the regenerated guidance where `build`
changed it: a document that folds instances in with their contract, or one
whose layout draws a way back beneath a literal name.

Full changes: https://github.com/racinette/espalier/compare/v0.13.0...v0.14.0
